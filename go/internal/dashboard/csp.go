package dashboard

// CSP tile endpoints (server.py /api/csp/* 5741-5994 and /api/csp-audit 5143).
// These are read-only proxies: each fetches one or more Infoblox REST feeds
// through the shared rest.Client, runs the matching _norm_* shaper, and returns
// the exact response body Python emits — including the error/empty/ok status
// trichotomy. They live here (not a separate package) to reuse the coercion
// helpers (asMap/orStr/num/…) and normAudit that already back the /api/data
// shapers, so there is one implementation of each pattern, no duplication.

import (
	"context"
	"encoding/json"
	"log"
	"sort"
	"strconv"
	"strings"
	"time"

	"bloxsmith/internal/rest"
)

// --- CSP-specific coercion helpers (mirror server.py 3367-3374/3449) ---------

// num is _num (server.py:3367): int(x) only when str(x) is all digits, else 0.
// isDigit/vToStr already render an integer-valued JSON float as "42" (no ".0"),
// so a JSON integer coerces exactly as Python's int does.
func num(v any) int {
	if isDigit(v) {
		return toInt(v)
	}
	return 0
}

// maskEmail is _mask_email (server.py:3371): PII guard keeping only the
// local-part before "@". Never emits a full email.
func maskEmail(v any) string {
	s := getStr(v)
	if i := strings.Index(s, "@"); i >= 0 {
		return s[:i]
	}
	return s
}

// toFloat parses a cube measure to float64, matching float(x or 0) with the
// TypeError/ValueError guard (server.py:3471-3474).
func toFloat(v any) float64 {
	switch t := v.(type) {
	case float64:
		return t
	case int:
		return float64(t)
	case string:
		if f, err := strconv.ParseFloat(strings.TrimSpace(t), 64); err == nil {
			return f
		}
	}
	return 0
}

// cubeRow is _cube_row (server.py:3449): cubejs rows are keyed "Cube.field";
// strip everything up to and including the first ".".
func cubeRow(m map[string]any) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		if i := strings.Index(k, "."); i >= 0 {
			out[k[i+1:]] = v
		} else {
			out[k] = v
		}
	}
	return out
}

// strList returns body[key] when it is a JSON array, else [] (server.py:3501).
func strList(b any, key string) []any {
	if v, ok := asMap(b)[key].([]any); ok {
		return v
	}
	return []any{}
}

// cubeData pulls result.data (a list) from a cubejs response body.
func cubeData(body any) []any {
	if d, ok := asMap(asMap(body)["result"])["data"].([]any); ok {
		return d
	}
	return []any{}
}

// errored is the `http is None or http >= 400` sub-call gate (a network error
// yields status 0). Used per REST call across every tile below.
func errored(status int, err error) bool { return err != nil || status == 0 || status >= 400 }

// rowsResp builds the standard {rows,count,status} body with the ok/empty split.
func rowsResp(rows []map[string]any) map[string]any {
	st := "ok"
	if len(rows) == 0 {
		st = "empty"
	}
	return map[string]any{"rows": rows, "count": len(rows), "status": st}
}

// Row limits of the four list feeds that can be longer than one read.
const (
	leaseListLimit    = 5000
	authZoneListLimit = 5000
	rpzListLimit      = 500
	lbdnListLimit     = 500
)

// onePast is the _limit to send for a list of at most `limit` rows. The extra
// row separates "there are exactly 5000" from "there are more than 5000"
// (fetchHubSecurity does the same).
func onePast(limit int) string { return strconv.Itoa(limit + 1) }

// cutToLimit drops the extra row onePast asked for and says whether it came.
func cutToLimit(raw []any, limit int) (rows []any, more bool) {
	if len(raw) > limit {
		return raw[:limit], true
	}
	return raw, false
}

// cutRowsResp is rowsResp for a list read with onePast. `truncated` is said
// only when a row past the limit really arrived, so count is then a floor, not
// the size of the list; `limit` is how many rows were kept.
func cutRowsResp(rows []map[string]any, more bool, limit int) map[string]any {
	resp := rowsResp(rows)
	if more {
		resp["truncated"] = true
		resp["limit"] = limit
	}
	return resp
}

func errRows() map[string]any {
	return map[string]any{"rows": []any{}, "count": 0, "status": "error"}
}

// dataRowsResp builds the attack-surface {data:{rows,count},status:"ok"} body.
// Unlike rowsResp these tiles have no empty state — a successful call is "ok"
// even with zero rows; only an upstream error flips status to "error".
func dataRowsResp(rows []map[string]any) map[string]any {
	return map[string]any{"data": map[string]any{"rows": rows, "count": len(rows)}, "status": "ok"}
}

func dataErr() map[string]any {
	return map[string]any{"data": map[string]any{}, "status": "error"}
}

// --- attack-surface availability tri-state -----------------------------------
//
// The attack-surface feeds (exposures/hostnames/IPs) can each fail in a way
// that a plain ok/error boolean hides: the fetch can succeed with rows but no
// trustworthy total (e.g. a paged POST that only ever returns page 1), or it
// can fail outright (e.g. a 429 from upstream's own size cap). Collapsing
// either case into "empty" or "error" misreports the attack surface, so these
// feeds report one of three explicit availability states instead:
//
//   - "ok": rows fetched, and upstream's own total_count/has_more passed the
//     consistency checks below, so data.total_available can be trusted.
//   - "metadata-degraded": rows fetched fine — the feed itself is healthy —
//     but the total is missing or inconsistent, so no total is emitted at
//     all. Never substitute the fetched row count for the missing total.
//   - "error": the fetch itself failed. No rows, an operator-safe
//     reason, and the raw upstream error text stays server-side (log.Printf
//     only) so it never lands in a client-facing response body.
//
// data.rows / data.count are always present and always mean "rows actually
// fetched", never "the total attack surface" — that distinction is the whole
// point of this type.

// totalConsistencyCheck applies sanity checks — NOT verification of ground
// truth — to an upstream-reported total_count/has_more pair. Upstream can
// report a plausible-but-wrong total and still pass every check here; this
// only catches internally-inconsistent responses (missing/non-integer/
// negative/smaller-than-what-we-already-have). ok=false means "don't trust
// this total", not "upstream lied".
func totalConsistencyCheck(body any, offset, returned int) (total int, ok bool) {
	m := asMap(body)
	tv, present := m["total_count"]
	if !present || !isDigit(tv) {
		return 0, false
	}
	total = toInt(tv)
	if total < 0 {
		return 0, false
	}
	have := offset + returned
	if total < have {
		return 0, false
	}
	hasMore := truthy(m["has_more"])
	if hasMore && total <= have {
		return 0, false
	}
	return total, true
}

// exposureFeedResp builds the three-state response body for an
// attack-surface feed given the rows already fetched and the outcome of
// totalConsistencyCheck.
func exposureFeedResp(rows []map[string]any, total int, haveTotal bool) map[string]any {
	data := map[string]any{"rows": rows, "count": len(rows)}
	if haveTotal {
		data["total_available"] = total
		return map[string]any{"data": data, "status": "ok", "availability": "ok"}
	}
	return map[string]any{"data": data, "status": "ok", "availability": "metadata-degraded"}
}

// exposureFeedUnavailable builds the "error" state: no rows, an
// operator-safe reason, and — deliberately — no raw upstream error text.
// Callers must log.Printf the raw detail themselves before calling this.
func exposureFeedUnavailable(reason string) map[string]any {
	return map[string]any{
		"data":         map[string]any{},
		"status":       "error",
		"availability": "error",
		"reason":       reason,
	}
}

// --- shapers (server.py 3376-3528) ------------------------------------------

func normHostHealth(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		h := asMap(item)
		out = append(out, map[string]any{
			"name":     getStr(h["display_name"]),
			"status":   getStr(h["composite_status"]),
			"version":  getStr(h["host_version"]),
			"ip":       getStr(h["ip_address"]),
			"nat_ip":   getStr(h["nat_ip"]),
			"location": getStr(h["location"]),
		})
	}
	return out
}

func normOnpremHosts(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		h := asMap(item)
		appsIn := asSlice(h["applications"])
		apps := make([]any, 0, len(appsIn))
		for _, a := range appsIn {
			if m, ok := a.(map[string]any); ok {
				if n, has := m["name"]; has {
					apps = append(apps, n)
				} else {
					apps = append(apps, m)
				}
			} else {
				apps = append(apps, a)
			}
		}
		out = append(out, map[string]any{
			"name":      getStr(h["display_name"]),
			"ophid":     getStr(h["ophid"]),
			"app_count": len(appsIn),
			"apps":      apps,
		})
	}
	return out
}

func normJobs(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		j := asMap(item)
		out = append(out, map[string]any{
			"id":         idOf(j["id"]),
			"created_at": getStr(j["created_at"]),
			"type":       orStr(j["task_type"], j["type"], ""),
			"status":     getStr(j["status"]),
			"user":       maskEmail(j["user_email"]), // PII: local-part only
		})
	}
	return out
}

func normDFP(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		d := asMap(item)
		out = append(out, map[string]any{
			"id":     idOf(d["id"]),
			"name":   getStr(d["name"]),
			"status": orStr(d["status"], d["state"], ""),
		})
	}
	return out
}

func normDNSServices(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		s := asMap(item)
		out = append(out, map[string]any{
			"id":      idOf(s["id"]),
			"name":    getStr(s["name"]),
			"comment": getStr(s["comment"]),
			"pool_id": getStr(s["pool_id"]),
		})
	}
	return out
}

func normIpamUtil(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		i := asMap(item)
		util := asMap(i["utilization"])
		out = append(out, map[string]any{
			"id":    idOf(i["id"]),
			"label": getStr(i["label"]),
			"used":  num(util["used"]),
			"total": num(util["total"]),
			"pct":   orAny(util["utilization"], util["percent"], util["pct"], ""),
		})
	}
	return out
}

func normDHCPLeases(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		l := asMap(item)
		out = append(out, map[string]any{
			"address":  getStr(l["address"]),
			"hostname": getStr(l["hostname"]),
			"ends":     getStr(l["ends"]),
			"hardware": getStr(l["hardware"]),
			"state":    getStr(l["state"]),
		})
	}
	return out
}

func normThreats(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		flat := cubeRow(asMap(item))
		out = append(out, map[string]any{
			"action":   getStr(flat["action"]),
			"day":      orStr(flat["timestamp"], flat["day"], ""),
			"requests": num(flat["requests"]),
		})
	}
	return out
}

func normDNSQps(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		flat := cubeRow(asMap(item))
		out = append(out, map[string]any{
			"hour":      orStr(flat["timestamp"], flat["hour"], ""),
			"avg_value": toFloat(orAny(flat["avg_value"], 0)),
		})
	}
	return out
}

func normCtemExposure(stats, counts, matrix any) map[string]any {
	s, c, m := asMap(stats), asMap(counts), asMap(matrix)
	mrows := asSlice(m["matrix"])
	mat := make([]map[string]any, 0, len(mrows))
	for _, r := range mrows {
		mr := asMap(r)
		mat = append(mat, map[string]any{
			"severity": getStr(mr["severity"]),
			"priority": getStr(mr["priority"]),
			"count":    num(mr["count"]),
		})
	}
	hourly := []any{}
	for _, x := range asSlice(c["hourly_counts"]) {
		hourly = append(hourly, num(x))
	}
	return map[string]any{
		"total_exposures": num(orAny(c["count_7d"], c["count_24h"])),
		"count_24h":       num(c["count_24h"]),
		"count_7d":        num(c["count_7d"]),
		"count_30d":       num(c["count_30d"]),
		"hourly_counts":   hourly,
		"last_scan_at":    getStr(s["last_scan_at"]),
		"matrix":          mat,
	}
}

func normCtemAssets(providers, technologies, ports, count any) map[string]any {
	return map[string]any{
		"providers":    strList(providers, "providers"),
		"technologies": strList(technologies, "technologies"),
		"ports":        strList(ports, "ports"),
		"asset_count":  num(asMap(count)["count"]),
	}
}

// --- attack-surface shapers (mirror _norm_exposures/_asset_risk/…) ----------

func normExposures(body any) []map[string]any {
	raw := asSlice(asMap(body)["exposures"])
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		e := asMap(item)
		out = append(out, map[string]any{
			"title":         getStr(e["title"]),
			"severity":      getStr(e["severity"]),
			"priority":      getStr(e["priority"]),
			"status":        getStr(e["status"]),
			"assigned_to":   getStr(e["assigned_to"]),
			"first_seen_at": getStr(e["first_seen_at"]),
			"last_seen_at":  getStr(e["last_seen_at"]),
			"id":            idOf(e["id"]),
		})
	}
	return out
}

func normAssetRisk(body any) []map[string]any {
	raw := asSlice(asMap(body)["assets"])
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		a := asMap(item)
		out = append(out, map[string]any{
			"domain_name":  getStr(a["domain_name"]),
			"ip_address":   getStr(a["ip_address"]),
			"exposures":    num(a["exposures"]),
			"status":       getStr(a["status"]),
			"asset_type":   getStr(a["asset_type"]),
			"last_seen_at": getStr(a["last_seen_at"]),
			"ports_count":  len(asSlice(a["ports"])),
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i]["exposures"].(int) > out[j]["exposures"].(int)
	})
	return out
}

func normExposedHostnames(body any) []map[string]any {
	raw := asSlice(asMap(body)["hostnames"])
	out := make([]map[string]any, 0, len(raw))
	for _, h := range raw {
		out = append(out, map[string]any{"hostname": getStr(h)})
	}
	return out
}

func normExposedIPs(body any) []map[string]any {
	raw := asSlice(asMap(body)["ip_addresses"])
	out := make([]map[string]any, 0, len(raw))
	for _, x := range raw {
		out = append(out, map[string]any{"ip": getStr(x)})
	}
	return out
}

// normLicenses shapes /licensing/v1/licenses. The live
// license payload's real column set is: account_id, amended_at, guardrails,
// id, name, packages, security_facets, sku, state — but "sku" is itself a
// nested object ({sku, end_date, start_date, quantity, evaluation, ...}),
// not a string. Expiry lives at sku.end_date, which is why it is absent from
// the flat top-level column list. amended_at/guardrails/security_facets are
// frequently null in live data.
func normLicenses(licenses []any) []map[string]any {
	lic := make([]map[string]any, 0, len(licenses))
	for _, item := range licenses {
		l := asMap(item)
		sku := asMap(l["sku"])
		lic = append(lic, map[string]any{
			"id":         idOf(l["id"]),
			"name":       getStr(l["name"]),
			"sku":        getStr(sku["sku"]),
			"state":      getStr(l["state"]),
			"packages":   joinPackages(l["packages"]),
			"amended_at": getStr(l["amended_at"]),
			"expiry":     getStr(sku["end_date"]),
			"quantity":   toInt(sku["quantity"]),
			"evaluation": truthy(sku["evaluation"]),
		})
	}
	return lic
}

// joinPackages renders the license "packages" field for display: a list of
// package objects ({id, name, properties}) is comma-joined on each item's
// "name" (never Go's default []interface{}/map formatting), a plain string
// passes through, a list of plain strings is comma-joined as-is, anything
// else (including null) is "".
func joinPackages(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		parts := make([]string, 0, len(t))
		for _, p := range t {
			if s, ok := p.(string); ok {
				if s != "" {
					parts = append(parts, s)
				}
				continue
			}
			if s := getStr(asMap(p)["name"]); s != "" {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, ", ")
	}
	return ""
}

// normDNSSEC shapes /api/ddi/v1/dns/auth_zone into id/fqdn/view/dnssec_status/
// dnssec_signing_policy rows, plus a per-status summary count.
func normDNSSEC(raw []any) ([]map[string]any, map[string]int) {
	out := make([]map[string]any, 0, len(raw))
	summary := map[string]int{}
	for _, item := range raw {
		z := asMap(item)
		status := getStr(z["dnssec_status"])
		out = append(out, map[string]any{
			"id":                    idOf(z["id"]),
			"fqdn":                  getStr(z["fqdn"]),
			"view":                  getStr(z["view"]),
			"dnssec_status":         status,
			"dnssec_signing_policy": getStr(z["dnssec_signing_policy"]),
			"public_name":           publicName(getStr(z["fqdn"])),
		})
		summary[status]++
	}
	return out, summary
}

// normRPZ shapes /api/ddi/v1/dns/rpz rows.
func normRPZ(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		z := asMap(item)
		out = append(out, map[string]any{
			"fqdn":            getStr(z["fqdn"]),
			"severity":        getStr(z["severity"]),
			"priority":        getStr(z["priority"]),
			"policy_override": getStr(z["policy_override"]),
			"type":            getStr(z["type"]),
			"disabled":        truthy(z["disabled"]),
			"comment":         getStr(z["comment"]),
		})
	}
	return out
}

// normDtcLbdn shapes /api/ddi/v1/dtc/lbdn rows.
func normDtcLbdn(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		z := asMap(item)
		out = append(out, map[string]any{
			"name":       getStr(z["name"]),
			"view":       getStr(z["view"]),
			"dtc_policy": getStr(z["dtc_policy"]),
			"precedence": num(z["precedence"]),
			"ttl":        num(z["ttl"]),
			"disabled":   truthy(z["disabled"]),
			"comment":    getStr(z["comment"]),
		})
	}
	return out
}

// --- tile handlers (return the full response body) --------------------------

// CSPDnssec lists DNS auth zones with their DNSSEC status, plus a per-status
// summary so the UI can show a breakdown without a second call.
func (s *Service) CSPDnssec() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/dns/auth_zone", map[string]string{
		"_limit":  onePast(authZoneListLimit),
		"_fields": "id,fqdn,view,dnssec_status,dnssec_signing_policy"})
	if errored(st, err) {
		return errRows()
	}
	raw, more := cutToLimit(rest.Unwrap(body), authZoneListLimit)
	rows, summary := normDNSSEC(raw)
	resp := cutRowsResp(rows, more, authZoneListLimit)
	resp["summary"] = summary
	return resp
}

// CSPRpz lists Response Policy Zones.
func (s *Service) CSPRpz() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/dns/rpz", map[string]string{"_limit": onePast(rpzListLimit)})
	if errored(st, err) {
		return errRows()
	}
	raw, more := cutToLimit(rest.Unwrap(body), rpzListLimit)
	return cutRowsResp(normRPZ(raw), more, rpzListLimit)
}

// CSPDtcLbdn lists DTC LBDNs (load-balanced DNS names).
func (s *Service) CSPDtcLbdn() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/dtc/lbdn", map[string]string{"_limit": onePast(lbdnListLimit)})
	if errored(st, err) {
		return errRows()
	}
	raw, more := cutToLimit(rest.Unwrap(body), lbdnListLimit)
	return cutRowsResp(normDtcLbdn(raw), more, lbdnListLimit)
}

// CSPHostHealth lists the host estate with its composite status. The count it
// reports used to be the _limit it happened to ask for: at 500 rows on a
// measured 532-host tenant the card read "500" with status "ok" and nothing in
// the payload said otherwise (#85). It now asks for the authoritative total and
// says when the list it is showing is not the whole estate.
func (s *Service) CSPHostHealth() map[string]any {
	rows, total, totalOK, err := s.fetchHosts("display_name,composite_status,host_version,ip_address,nat_ip,location")
	if err != nil {
		return errRows()
	}
	resp := rowsResp(normHostHealth(rows))
	if hostsTruncated(rows, total, totalOK) {
		// status stays "ok": the rows are real and the tile must keep drawing
		// them. What changes is that "count" stops being readable as the size
		// of the estate.
		resp["total_available"] = total
		resp["truncated"] = true
		resp["reason"] = hostsReason
	}
	return resp
}

func (s *Service) CSPOnpremHosts() map[string]any {
	body, st, err := s.Rest.GetEx("/api/host_app/v1/on_prem_hosts",
		map[string]string{"_fields": "display_name,ophid,applications"})
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normOnpremHosts(rest.Unwrap(body)))
}

func (s *Service) CSPJobs() map[string]any {
	body, st, err := s.Rest.GetEx("/atlas-jobs-tasks/v1/jobs",
		map[string]string{"_limit": "50", "_filter": "origin=='0'"})
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normJobs(rest.Unwrap(body)))
}

func (s *Service) CSPDFP() map[string]any {
	body, st, err := s.Rest.GetEx("/api/atcdfp/v1/dfp_services", nil)
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normDFP(rest.Unwrap(body)))
}

func (s *Service) CSPMaintenance() map[string]any {
	body, st, err := s.Rest.GetEx("/atlas-maintenance-service/v1/check_global", nil)
	if errored(st, err) {
		return map[string]any{"enabled": false, "status": "error"}
	}
	return map[string]any{"enabled": truthy(asMap(body)["enabled"]), "status": "ok"}
}

func (s *Service) CSPThreats() map[string]any {
	q, _ := json.Marshal(map[string]any{
		"measures":   []string{"PortunusAggThreat_ch.requests"},
		"dimensions": []string{"PortunusAggThreat_ch.action"},
		"timeDimensions": []map[string]any{{
			"dimension": "PortunusAggThreat_ch.timestamp",
			"dateRange": "last 7 days", "granularity": "day"}},
	})
	body, st, err := s.cubeGet(cubeSecurityEndpoint, q)
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normThreats(cubeData(body)))
}

// CSPDNSQps is the DNS query rate, hour by hour. The granularity filter makes
// HostMetricsV1 read its stored hour rows, as the old HostMetrics cube did
// (cube_names.go); without it V1 averages 5-minute rows into other numbers.
func (s *Service) CSPDNSQps() map[string]any {
	q, _ := json.Marshal(map[string]any{
		"measures": []string{"HostMetricsV1.avg_value"},
		"filters": []map[string]any{{
			"member": "HostMetricsV1.metric_name", "operator": "equals",
			"values": []string{"dns_qps_iq"}}, hostTier("hour")},
		"timeDimensions": []map[string]any{{
			"dimension": "HostMetricsV1.timestamp",
			"dateRange": "last 24 hours", "granularity": "hour"}},
	})
	body, st, err := s.Rest.GetEx("/api/cubejs/v1/query", map[string]string{"query": string(q)})
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normDNSQps(cubeData(body)))
}

// dnsHealthMetrics are the HostMetricsV1 series behind CSPDNSHealth, with the
// unit each one is stored in. The units were checked on the live demo tenant
// on 2026-11-20, not taken from a name:
//   - seconds: Infoblox's metric map builds the three dns_latency_* series from
//     onprem_dns_resolution_labeled_seconds_sum / _count, and the live values
//     (0.02-0.06 overall) only make sense as seconds (20-60 ms).
//   - percent (0-100): the *_percent_iq series, and cache_hit_ratio_iq, which
//     read 31-53 over the day, so it is not a 0-1 fraction.
//   - per_second: dns_timeout_rate_iq is built from the counter
//     onprem_dns_resolution_timeouts_total. Every 5-minute sample times 300
//     was a whole number (72 of 72), the same shape as dns_qps_iq, so it is
//     timeouts per second, not a share of queries.
var dnsHealthMetrics = []struct{ Key, Metric, Unit string }{
	{"answer_time", "dns_latency_all_iq", "seconds"},
	{"answer_time_own", "dns_latency_auth_iq", "seconds"},
	{"answer_time_upstream", "dns_latency_upstream_iq", "seconds"},
	{"success", "dns_success_percent_iq", "percent"},
	{"servfail", "dns_servfail_percent_iq", "percent"},
	{"nxdomain", "dns_nxdomain_percent_iq", "percent"},
	{"cache_hit", "cache_hit_ratio_iq", "percent"},
	{"timeouts", "dns_timeout_rate_iq", "per_second"},
}

// CSPDNSHealth is how healthy and fast DNS was over the last 24 hours: one
// average per metric for the whole tenant, plus one per host where the
// upstream reports the metric per host.
//
// One query per metric, because HostMetricsV1 needs a metric_name filter on
// each (as FetchHostMetrics). No granularity filter (hostTier): these are one
// average over the day, not a chart by hour, and for one total V1 reads the
// same stored 5-minute rows either way (live: 0.031489 without the filter,
// 0.031487 with "hour").
//
// Each metric stands alone. A metric whose read failed, or came back 200 with
// no result.data, is "error" with a null value, which the screens show as
// "not checked"; the others are still shown. A metric that answered with no
// rows, or only null readings, is "empty", also null, never 0.
//
// On the demo tenant every one of these series has a single account-wide row
// (blank host), so "hosts" is empty there.
func (s *Service) CSPDNSHealth() map[string]any {
	results := make([][]map[string]any, len(dnsHealthMetrics))
	tasks := make([]func(), len(dnsHealthMetrics))
	for i, m := range dnsHealthMetrics {
		tasks[i] = func() {
			q, _ := json.Marshal(map[string]any{
				"measures":   []string{cubeHost + ".avg_value", cubeHost + ".count_value"},
				"dimensions": []string{cubeHost + ".host"},
				"filters": []map[string]any{{
					"member": cubeHost + ".metric_name", "operator": "equals",
					"values": []string{m.Metric}}},
				"timeDimensions": []map[string]any{{
					"dimension": cubeHost + ".timestamp", "dateRange": "last 24 hours"}},
			})
			body, st, err := s.Rest.GetEx("/api/cubejs/v1/query", map[string]string{"query": string(q)})
			if errored(st, err) {
				return
			}
			results[i] = strictCubeRows(body)
		}
	}
	mustFanOut(tasks...)

	// Names only when some metric came back per host: on a tenant where every
	// row is account-wide the lookup would be a wasted inventory read.
	var names map[string]string
	for _, rows := range results {
		for _, r := range rows {
			if getStr(r["host"]) != "" && names == nil {
				names = s.hostDisplayNames()
			}
		}
	}

	metrics := map[string]any{}
	ok, failed := 0, 0
	for i, m := range dnsHealthMetrics {
		out := dnsHealthMetric(results[i], names)
		out["metric"], out["unit"] = m.Metric, m.Unit
		switch out["status"] {
		case "ok":
			ok++
		case "error":
			failed++
		}
		metrics[m.Key] = out
	}
	status := "empty"
	switch {
	case failed == len(dnsHealthMetrics):
		status = "error"
	case failed > 0:
		status = "partial"
	case ok > 0:
		status = "ok"
	}
	return map[string]any{"status": status, "window": "last 24 hours", "metrics": metrics}
}

// strictCubeRows is cubeData for a caller that must tell "no rows" from "no
// answer": a body without a result.data list, or with a row that isn't a
// record, is nil (failed); a real empty list is a non-nil empty slice.
func strictCubeRows(body any) []map[string]any {
	raw, ok := asMap(asMap(body)["result"])["data"].([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		m, isMap := item.(map[string]any)
		if !isMap {
			return nil
		}
		out = append(out, cubeRow(m))
	}
	return out
}

// floatOrNil is a cube measure as a number, or nil when it is missing or not
// a number. Unlike toFloat it never turns a missing reading into 0.
func floatOrNil(v any) any {
	switch t := v.(type) {
	case float64:
		return t
	case int:
		return float64(t)
	case string:
		if f, err := strconv.ParseFloat(strings.TrimSpace(t), 64); err == nil {
			return f
		}
	}
	return nil
}

// dnsHealthMetric shapes one metric's rows (nil = the read failed). The
// tenant value is the account-wide row (blank host) when there is one,
// otherwise the per-host averages weighted by how many readings each had,
// which is what the cube's own average over all rows would be.
func dnsHealthMetric(rows []map[string]any, names map[string]string) map[string]any {
	hosts := []map[string]any{}
	if rows == nil {
		return map[string]any{"status": "error", "value": nil, "hosts": hosts}
	}
	var tenant any
	var sum, weight float64
	for _, r := range rows {
		v := floatOrNil(r["avg_value"])
		id := getStr(r["host"])
		if id == "" {
			if v != nil {
				tenant = v
			}
			continue
		}
		name := id
		if n, ok := names[id]; ok {
			name = n
		}
		hosts = append(hosts, map[string]any{"host": id, "host_name": name, "value": v})
		if v != nil {
			w := toFloat(r["count_value"])
			if w <= 0 {
				w = 1
			}
			sum += v.(float64) * w
			weight += w
		}
	}
	if tenant == nil && weight > 0 {
		tenant = sum / weight
	}
	sort.Slice(hosts, func(a, b int) bool { return getStr(hosts[a]["host_name"]) < getStr(hosts[b]["host_name"]) })
	status := "ok"
	if tenant == nil {
		status = "empty"
	}
	return map[string]any{"status": status, "value": tenant, "hosts": hosts}
}

func (s *Service) CSPDNSServices() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/dns/service", map[string]string{"_limit": "200"})
	if errored(st, err) {
		return errRows()
	}
	return rowsResp(normDNSServices(rest.Unwrap(body)))
}

// ipamSpacesLimit is the row limit of the one read CSPIpamUtil makes.
const ipamSpacesLimit = 500

// CSPIpamUtil is the Network tab's "IP spaces, most used" feed: one read of
// the IP-space tree, which the page then ranks by addresses used.
//
// ONE READ IS A SLICE ON A BIG TENANT, AND THIS SAYS SO. Seen live on
// 2026-10-04: exactly 500 rows came back and the "top used" space showed 24
// addresses, while single subnets on the same page used 512. The busiest
// spaces were simply not among the 500 the upstream happened to return, and
// nothing on screen admitted the list was partial.
//
// It is not made complete here, for the reason hosts.go gives: `_offset`,
// `_order_by` and `_is_total_size_needed` have never been sent to this
// endpoint anywhere in this repo, and a param nobody has exercised is how a
// working feed becomes an unavailable one. So the response states the one
// thing that is known: the read came back full. `atLimit` is NOT `truncated`,
// which this package keeps for an authoritative total that exceeds the rows in
// hand; a full read is evidence that there may be more, not proof.
func (s *Service) CSPIpamUtil() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/ipam/htree",
		map[string]string{"view": "SPACE", "_limit": strconv.Itoa(ipamSpacesLimit), "_fields": "id,label,utilization"})
	if errored(st, err) {
		return errRows()
	}
	rows := normIpamUtil(rest.Unwrap(body))
	resp := rowsResp(rows)
	if len(rows) >= ipamSpacesLimit {
		resp["atLimit"] = true
		resp["limit"] = ipamSpacesLimit
	}
	return resp
}

func (s *Service) CSPDHCPLeases() map[string]any {
	body, st, err := s.Rest.GetEx("/api/ddi/v1/dhcp/lease",
		// 200 was an arbitrary cap that silently hid ~1000 leases; the tenant has
		// ~1.2k and the UI now searches/scrolls the full set.
		map[string]string{"_limit": onePast(leaseListLimit), "_fields": "address,hostname,ends,hardware,state"})
	if errored(st, err) {
		return errRows()
	}
	raw, more := cutToLimit(rest.Unwrap(body), leaseListLimit)
	return cutRowsResp(normDHCPLeases(raw), more, leaseListLimit)
}

// CSPCtemExposure merges 3 sub-calls; only counts and matrix are required.
// The sub-calls are independent, so they run at once (fanOut); a panic in one
// still reaches the handler's recover, as it did when they ran in turn.
func (s *Service) CSPCtemExposure() map[string]any {
	var (
		statsB, expB, matB any
		expH, matH         int
		e2, e3             error
	)
	mustFanOut(
		func() { statsB, _, _ = s.Rest.GetEx("/api/attack-surface/v1/account/stats", nil) },
		func() {
			expB, expH, e2 = s.Rest.GetEx("/api/attack-surface/v1/exposures/metrics/counts-by-period", nil)
		},
		func() {
			matB, matH, e3 = s.Rest.GetEx("/api/attack-surface/v1/exposures/metrics/severity-priority-matrix", nil)
		},
	)
	if errored(expH, e2) || errored(matH, e3) {
		return map[string]any{"data": map[string]any{}, "status": "error"}
	}
	data := normCtemExposure(statsB, expB, matB)
	st := "empty"
	if num(data["total_exposures"]) != 0 || len(data["matrix"].([]map[string]any)) > 0 {
		st = "ok"
	}
	return map[string]any{"data": data, "status": st}
}

// CSPCtemAssets merges 4 sub-calls; any sub-error → status=error.
// Run at once, like CSPCtemExposure.
func (s *Service) CSPCtemAssets() map[string]any {
	var (
		provB, techB, portB, cntB any
		provH, techH, portH, cntH int
		e1, e2, e3, e4            error
	)
	mustFanOut(
		func() { provB, provH, e1 = s.Rest.GetEx("/api/attack-surface/v1/providers", nil) },
		func() { techB, techH, e2 = s.Rest.GetEx("/api/attack-surface/v1/technologies", nil) },
		func() { portB, portH, e3 = s.Rest.GetEx("/api/attack-surface/v1/ports", nil) },
		func() {
			cntB, cntH, e4 = s.Rest.GetEx("/api/attack-surface/v1/assets/count", map[string]string{"period": "7d"})
		},
	)
	if errored(provH, e1) || errored(techH, e2) || errored(portH, e3) || errored(cntH, e4) {
		return map[string]any{"data": map[string]any{}, "status": "error"}
	}
	data := normCtemAssets(provB, techB, portB, cntB)
	st := "empty"
	if num(data["asset_count"]) != 0 || len(data["providers"].([]any)) > 0 {
		st = "ok"
	}
	return map[string]any{"data": data, "status": st}
}

// CSPExposures POSTs the attack-surface exposures search (read-only query).
// The request is a single page (offset 0, limit 200); the response's own
// total_count/has_more are read and sanity-checked so a 200-row page is
// never reported as the whole attack surface (server.py/csp.go bug: a fixed
// page size masquerading as a total, third instance of this family).
func (s *Service) CSPExposures() map[string]any {
	const offset = 0
	const path = "/api/attack-surface/v1/exposures"
	if s.entitlementDenied(path) {
		return exposureFeedUnavailable(entitlementReason)
	}
	body, st, err := s.Rest.Write("POST", path, map[string]any{"limit": 200}, nil)
	if st == 403 {
		if s.entitlementMark403(path) {
			log.Printf("csp: exposures fetch failed: status=403 (account not entitled — believed for %v, re-probed after)", entitlementRetry)
		}
		return exposureFeedUnavailable(entitlementReason)
	}
	if errored(st, err) {
		log.Printf("csp: exposures fetch failed: status=%d err=%v body=%v", st, err, body)
		return exposureFeedUnavailable("Infoblox exposures could not be read")
	}
	rows := normExposures(body)
	total, ok := totalConsistencyCheck(body, offset, len(rows))
	return exposureFeedResp(rows, total, ok)
}

// CSPAssetRisk ranks assets by exposure count (rows sorted exposures DESC).
func (s *Service) CSPAssetRisk() map[string]any {
	body, st, err := s.Rest.GetEx("/api/attack-surface/v1/assets/exposureRanking", nil)
	if errored(st, err) {
		return dataErr()
	}
	return dataRowsResp(normAssetRisk(body))
}

// CSPExposedHostnames lists internet-exposed hostnames. The upstream endpoint
// serialises its whole response before checking size against its own 4 MiB
// gRPC cap, so a too-large dataset 429s regardless of limit/_limit/offset —
// there is no client-side paging escape here; do not add retry-with-smaller-
// limit logic, it will hit the identical 429 every time.
func (s *Service) CSPExposedHostnames() map[string]any {
	const path = "/api/attack-surface/v1/exposures/hostnames"
	if s.entitlementDenied(path) {
		return exposureFeedUnavailable(entitlementReason)
	}
	body, st, err := s.Rest.GetEx(path, nil)
	if st == 403 {
		if s.entitlementMark403(path) {
			log.Printf("csp: exposed-hostnames fetch failed: status=403 (account not entitled — believed for %v, re-probed after)", entitlementRetry)
		}
		return exposureFeedUnavailable(entitlementReason)
	}
	if errored(st, err) {
		// GetEx discards the parsed error body on a 4xx/5xx (rest.go:127-129),
		// so the raw "grpc: trying to send message larger than max ..." text
		// upstream returns on the 429 isn't available here to log — only the
		// status/err are. It never reaches the response body either way.
		log.Printf("csp: exposed-hostnames fetch failed: status=%d err=%v", st, err)
		return exposureFeedUnavailable("Infoblox sent too much data to read")
	}
	rows := normExposedHostnames(body)
	total, ok := totalConsistencyCheck(body, 0, len(rows))
	return exposureFeedResp(rows, total, ok)
}

// CSPExposedIPs lists internet-exposed IP addresses. Same 4 MiB server-side
// cap as CSPExposedHostnames applies (today at ~1 MB, so headroom, not
// immunity) — same no-client-paging caveat.
func (s *Service) CSPExposedIPs() map[string]any {
	const path = "/api/attack-surface/v1/exposures/ip-addresses"
	if s.entitlementDenied(path) {
		return exposureFeedUnavailable(entitlementReason)
	}
	body, st, err := s.Rest.GetEx(path, nil)
	if st == 403 {
		if s.entitlementMark403(path) {
			log.Printf("csp: exposed-ips fetch failed: status=403 (account not entitled — believed for %v, re-probed after)", entitlementRetry)
		}
		return exposureFeedUnavailable(entitlementReason)
	}
	if errored(st, err) {
		// Same GetEx caveat as CSPExposedHostnames: the error body isn't
		// available here to log, only status/err.
		log.Printf("csp: exposed-ips fetch failed: status=%d err=%v", st, err)
		return exposureFeedUnavailable("Infoblox sent too much data to read")
	}
	rows := normExposedIPs(body)
	total, ok := totalConsistencyCheck(body, 0, len(rows))
	return exposureFeedResp(rows, total, ok)
}

// CSPLicenseAlerts reads the license list; an upstream error → status=error.
// It used to fetch every user alert too (about 1,000 rows, 146 KB on the SE
// tenant), which no screen showed, and any failure of it failed the whole
// answer, so it was dropped (2026-12-03).
func (s *Service) CSPLicenseAlerts() map[string]any {
	licB, licH, le := s.Rest.GetEx("/licensing/v1/licenses", map[string]string{"state": "all"})
	if errored(licH, le) {
		return map[string]any{"licenses": []any{}, "status": "error"}
	}
	lic := normLicenses(rest.Unwrap(licB))
	st := "empty"
	if len(lic) > 0 {
		st = "ok"
	}
	return map[string]any{"licenses": lic, "status": st}
}

// --- /api/csp-audit (server.py:5143) ----------------------------------------

// cspAuditMachine are the machine-token username prefixes (server.py:5168).
var cspAuditMachine = []string{"provider_id", "ngp.device", "service.", "federation", "test."}

// isoAllowed accepts only ISO-ish created_at values (server.py:5177): digits,
// T, Z, colon, dash, dot. Anything else is rejected to "".
func isoAllowed(v string) string {
	if v == "" {
		return ""
	}
	for _, c := range v {
		if !strings.ContainsRune("0123456789TZ:-.", c) {
			return ""
		}
	}
	return v
}

// auditKindClauses is the people/machines username filter, shared by CSPAudit
// (the Changes tab) and CSPAuditCount (the Overview). The Changes tab then also
// drops service and device subjects (auditPeople); the Overview does not.
func auditKindClauses(kind string) []string {
	switch kind {
	case "people":
		out := make([]string, 0, len(cspAuditMachine))
		for _, pref := range cspAuditMachine {
			out = append(out, "not user_name~"+rest.Lit(pref))
		}
		return out
	case "machines":
		ors := make([]string, len(cspAuditMachine))
		for i, p := range cspAuditMachine {
			ors[i] = "user_name~" + rest.Lit(p)
		}
		return []string{"(" + strings.Join(ors, " or ") + ")"}
	}
	return nil
}

// CSPAudit is the on-demand audit-log search (server.py:5143). q/kind/since/
// until go into a _filter EXPRESSION; every user value is neutralised by
// rest.Lit (strip \ and ") since it lands inside a double-quoted literal.
func (s *Service) CSPAudit(q, kind, since, until string) map[string]any {
	q, kind, since, until = strings.TrimSpace(q), strings.TrimSpace(kind), strings.TrimSpace(since), strings.TrimSpace(until)
	var clauses []string
	if q != "" {
		clauses = append(clauses, "(user_name~"+rest.Lit(q)+" or resource_type~"+rest.Lit(q)+")")
	}
	clauses = append(clauses, auditKindClauses(kind)...)
	if v := isoAllowed(since); v != "" {
		clauses = append(clauses, "created_at>="+rest.Lit(v))
	}
	until = isoAllowed(until)
	if until == "" {
		// Pages are read one after another, so the window's end is fixed first:
		// rows written meanwhile cannot shift them. The answer names it, so the
		// next page ("Load earlier", CSPAuditPage) asks for the same end.
		until = time.Now().UTC().Format(time.RFC3339)
	}
	clauses = append(clauses, "created_at<="+rest.Lit(until))
	if kind == "people" {
		return withUntil(s.auditPeople(strings.Join(clauses, " and ")), until)
	}
	return withUntil(s.auditPage(clauses, 0), until)
}

// auditPageMaxOffset bounds how far back "Load earlier" can page: 40 pages.
const auditPageMaxOffset = 20000

// CSPAuditPage is one more page of the changes list for "Load earlier": the
// 500 changes after the first `offset`, newest first, in the window that
// ends at `until`, the end the first page named. Paging by offset under a
// fixed end means a page full of changes made in the same second cannot come
// back again, and changes written meanwhile land after `until`, outside it.
func (s *Service) CSPAuditPage(q, since, until string, offset int) map[string]any {
	q, since, until = strings.TrimSpace(q), isoAllowed(strings.TrimSpace(since)), isoAllowed(strings.TrimSpace(until))
	if until == "" || offset < 0 || offset > auditPageMaxOffset {
		return map[string]any{"rows": []any{}, "count": 0, "truncated": false, "status": "error", "reason": "bad page"}
	}
	var clauses []string
	if q != "" {
		clauses = append(clauses, "(user_name~"+rest.Lit(q)+" or resource_type~"+rest.Lit(q)+")")
	}
	if since != "" {
		clauses = append(clauses, "created_at>="+rest.Lit(since))
	}
	clauses = append(clauses, "created_at<="+rest.Lit(until))
	return withUntil(s.auditPage(clauses, offset), until)
}

// Keep usable changes from a damaged response, but never treat it as whole.
func historyResults(body any) ([]any, bool) {
	raw, ok := auditResults(body)
	rows := make([]any, 0, len(raw))
	for _, row := range raw {
		if _, record := row.(map[string]any); record {
			rows = append(rows, row)
		}
	}
	return rows, ok && len(rows) == len(raw)
}

func (s *Service) auditPage(clauses []string, offset int) map[string]any {
	params := map[string]string{"_limit": "500", "_order_by": "created_at desc", "_filter": strings.Join(clauses, " and ")}
	if offset > 0 {
		params["_offset"] = strconv.Itoa(offset)
	}
	body, st, err := s.Rest.GetEx("/api/auditlog/v1/logs", params)
	raw, ok := historyResults(body)
	if errored(st, err) || (!ok && len(raw) == 0) {
		return auditReadFailed(st)
	}
	rows := normAudit(raw)
	out := map[string]any{"rows": rows, "count": len(rows),
		"truncated": !ok || len(rows) >= 500, "status": "ok"}
	if !ok {
		out["partial"] = true
	}
	return out
}

func withUntil(out map[string]any, until string) map[string]any {
	if out["status"] != "error" {
		out["until"] = until
	}
	return out
}

func auditReadFailed(st int) map[string]any {
	out := map[string]any{"rows": []any{}, "count": 0, "truncated": false, "status": "error"}
	if st == 401 || st == 403 {
		out["permission_denied"] = true
	}
	return out
}

// isAccountCheck reports a Portal audit row for an account check. The Portal
// logs one under the signed-in person each time the account is checked, so it
// read as that person's change. It changes nothing: change lists and counts
// leave it out, the raw Portal audit keeps it. A real row carries it as the
// action VALIDATEACCOUNT on the resource apiservice; the screen shows
// "Validateaccount API". Either field is enough.
func isAccountCheck(action, resourceType string) bool {
	r := letters(resourceType)
	return letters(action) == "validateaccount" || r == "validateaccount" || r == "validateaccountapi"
}

func letters(s string) string {
	var b strings.Builder
	for _, c := range strings.ToLower(s) {
		if c >= 'a' && c <= 'z' {
			b.WriteRune(c)
		}
	}
	return b.String()
}

// auditPeoplePages bounds how far auditPeople looks for people.
const auditPeoplePages = 10

// auditPeople is CSPAudit's kind=people read: the newest 500 changes by people.
// The username filter goes upstream (auditKindClauses), but an automated
// account can have any name and is then known only by its subject type. The
// audit log has never been seen to filter on subject_type, so those rows are
// dropped here, before the 500 are counted, over at most auditPeoplePages pages
// and auditCountBudget. "truncated" is true whenever an older change by a
// person may not have been read. A failed page is an error, never fewer rows.
func (s *Service) auditPeople(filter string) map[string]any {
	ctx, cancel := context.WithTimeout(context.Background(), auditCountBudget)
	defer cancel()
	rows := []map[string]any{}
	truncated := true
	doubt := false
	var previous time.Time
	var previousID string
	for page := 0; page < auditPeoplePages && len(rows) <= 500; page++ {
		body, st, err := s.Rest.GetExCtx(ctx, "/api/auditlog/v1/logs", map[string]string{
			"_filter": filter, "_limit": strconv.Itoa(auditCountPage),
			"_offset": strconv.Itoa(page * auditCountPage), "_order_by": "created_at desc",
		})
		if page > 0 && st == 0 && ctx.Err() != nil {
			break // out of time: what was read still stands
		}
		raw, ok := historyResults(body)
		if errored(st, err) || (!ok && len(raw) == 0) {
			failed := auditReadFailed(st)
			if len(rows) > 0 {
				failed["rows"], failed["count"], failed["truncated"] = rows, len(rows), true
			}
			return failed
		}
		if len(raw) == 0 || len(raw) > auditCountPage {
			doubt = true
		}
		for i, item := range raw {
			row := asMap(item)
			at, err := time.Parse(time.RFC3339Nano, getStr(row["created_at"]))
			id := strings.TrimSpace(getStr(row["id"]))
			if err != nil || (!previous.IsZero() && at.After(previous)) {
				doubt = true
			}
			// Offset paging can miss or repeat changes within one second.
			if page > 0 && i == 0 && (previous.Unix() <= at.Unix() || previousID == "" || id == "") {
				doubt = true
			}
			previous, previousID = at, id
		}
		for _, r := range normAudit(raw) {
			if kind := r["who_kind"]; kind != "service" && kind != "device" && !isAccountCheck(getStr(r["action"]), getStr(r["resource"])) {
				rows = append(rows, r)
			}
		}
		if !ok {
			break // an invalid entry makes the next offset uncertain
		}
		if len(raw) < auditCountPage {
			truncated = false
			break
		}
	}
	if len(rows) > 500 {
		// Keep every unidentified change already read, even past the cutoff.
		truncated = true
		kept := rows[:500]
		for _, r := range rows[500:] {
			if strings.TrimSpace(getStr(r["id"])) == "" {
				kept = append(kept, r)
			}
		}
		rows = kept
	}
	return map[string]any{"rows": rows, "count": len(rows), "truncated": truncated || doubt, "status": "ok"}
}
