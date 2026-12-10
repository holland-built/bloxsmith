package dashboard

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"time"
)

const licenceUseTTL = time.Hour
const licenceRowLimit = 50000

type licencePool struct {
	id, name, cube string
	groups         []string
}

// Management objects is a breakdown of management, not an additional purchase
// pool. Never add these readings into a grand total or infer an entitlement.
var licencePools = []licencePool{
	{"management", "Management", "TokenUtilManagementV1", []string{"object_type"}},
	{"management-objects", "Management objects (breakdown)", "TokenUtilManagementObjectsV1", []string{"object_type", "object_sub_type", "category"}},
	{"reporting", "Reporting", "TokenUtilReportingV1", []string{"category"}},
	{"security", "Security", "TokenUtilSecurityLatestV1", []string{"category", "type", "sub_type"}},
	{"protocol-self-managed", "Protocol servers (self-managed)", "TokenUtilProtoSrvSMV1", []string{"instance_type"}},
	{"protocol-as-a-service", "Protocol servers (as a service)", "TokenUtilProtoSrvAASV1", []string{"instance_type"}},
	{"nios", "NIOS", "TokenUtilNiosLatestV1", []string{"object_type", "grid_name"}},
}

// CSPLicenceUse reads each pool independently. Healthy readings stay cached for
// an hour; failures remain visible and retry without rereading healthy pools.
func (s *Service) CSPLicenceUse() map[string]any {
	pools := make([]map[string]any, len(licencePools))
	tasks := make([]func(), len(licencePools))
	for i, spec := range licencePools {
		pools[i] = licencePoolError(spec, "The licence lookup failed unexpectedly.")
		tasks[i] = func() {
			fetch := func() (any, error) {
				out := s.readLicencePool(spec)
				if out["availability"] == "error" {
					return out, errReadFailed
				}
				return out, nil
			}
			var value any
			if s != nil && s.Cache != nil {
				value, _ = s.Cache.DoTTL("licence-use|"+s.Rest.TenantTag()+"|"+spec.id, licenceUseTTL, fetch)
			} else {
				value, _ = fetch()
			}
			if out, ok := value.(map[string]any); ok {
				pools[i] = out
			}
		}
	}
	fanOut(len(tasks), tasks...)
	state, reason := "empty", "Infoblox has no licence use readings in the last 7 days."
	var asOf any
	for _, pool := range pools {
		if pool["id"] == "management" {
			asOf = pool["as_of"]
		}
		if pool["availability"] == "error" {
			state, reason = "error", "One or more licence pools couldn't be read; other readings are shown."
		} else if pool["availability"] == "ok" && state != "error" {
			state, reason = "ok", ""
		}
	}
	return map[string]any{"availability": state, "reason": reason, "pools": pools, "purchased": nil,
		"purchased_note": "Purchased amount not available", "as_of": asOf,
		"as_of_source": "Management last_updated", "window": "last 7 days"}
}

func licencePoolError(spec licencePool, reason string) map[string]any {
	return map[string]any{"id": spec.id, "name": spec.name, "cube": spec.cube, "availability": "error", "reason": reason,
		"tokens": nil, "purchased": nil, "as_of": nil, "rows": []map[string]any{}}
}

func (s *Service) readLicencePool(spec licencePool) map[string]any {
	out := licencePoolError(spec, "The Infoblox connection is not available.")
	if s == nil || s.Mcp == nil {
		return out
	}
	dims := []string{spec.cube + ".timestamp"}
	for _, group := range spec.groups {
		dims = append(dims, spec.cube+"."+group)
	}
	measures := []string{spec.cube + ".tokens"}
	if spec.id == "management" {
		measures = append(measures, spec.cube+".last_updated")
	}
	rows, err := s.Mcp.QueryCubeErr(context.Background(), spec.cube, measures, map[string]any{
		"dimensions": dims,
		// QueryCubeErr translates this MCP option to Cube.js timeDimensions.
		"time_dimensions": []map[string]any{{"dimension": spec.cube + ".timestamp", "dateRange": "last 7 days"}},
		"order":           map[string]string{spec.cube + ".timestamp": "desc"}, "limit": licenceRowLimit,
	})
	if err != nil || rows == nil {
		out["reason"] = failReason(err, "Infoblox could not read this licence pool.")
		return out
	}
	if len(rows) == 0 {
		out["availability"], out["reason"] = "empty", "No readings in the last 7 days."
		return out
	}
	if len(rows) >= licenceRowLimit {
		out["reason"] = "The licence reading reached its row limit; a reliable pool total is unavailable."
		return out
	}
	// Sort a copy: never change the slice owned by an upstream reader/cache.
	rows = append([]map[string]any(nil), rows...)
	sort.SliceStable(rows, func(i, j int) bool {
		a, _ := cubeTimestamp(rows[i][spec.cube+".timestamp"])
		b, _ := cubeTimestamp(rows[j][spec.cube+".timestamp"])
		return a.After(b)
	})
	seen := map[string]bool{}
	latest := []map[string]any{}
	tokens := 0.0
	for _, row := range rows {
		stamp := getStr(row[spec.cube+".timestamp"])
		if _, valid := cubeTimestamp(stamp); !valid {
			out["reason"] = "Infoblox returned a licence reading without a valid timestamp."
			return out
		}
		group := make([]any, len(spec.groups))
		clean := map[string]any{"timestamp": stamp}
		for i, field := range spec.groups {
			group[i] = row[spec.cube+"."+field]
			clean[field] = group[i]
		}
		key, _ := json.Marshal(group)
		if seen[string(key)] {
			continue
		}
		seen[string(key)] = true
		var n float64
		switch value := row[spec.cube+".tokens"].(type) {
		case float64:
			n = value
		case string:
			n, err = strconv.ParseFloat(value, 64)
		default:
			out["reason"] = "Infoblox returned a licence reading without a token count."
			return out
		}
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) || n < 0 {
			out["reason"] = "Infoblox returned an invalid token count."
			return out
		}
		tokens += n
		clean["tokens"] = n
		latest = append(latest, clean)
		if updated := row[spec.cube+".last_updated"]; licenceUpdateOrder(updated) > licenceUpdateOrder(out["as_of"]) {
			out["as_of"] = updated
		}
	}
	out["availability"], out["reason"], out["tokens"], out["rows"] = "ok", "", tokens, latest
	return out
}

// last_updated is a numeric measure in the management cube. Preserve its raw
// value rather than guessing an epoch unit; date strings are also preserved.
func licenceUpdateOrder(value any) float64 {
	if n, ok := value.(float64); ok {
		return n
	}
	if n, err := strconv.ParseFloat(getStr(value), 64); err == nil {
		return n
	}
	if stamp, ok := cubeTimestamp(value); ok {
		return float64(stamp.Unix())
	}
	return 0
}
