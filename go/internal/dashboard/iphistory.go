package dashboard

import (
	"context"
	"net/netip"
	"sort"
	"strings"
)

const ipHistoryLimit = 200

// FetchIPHistory reports recorded asset/IP periods, not a complete ownership
// history: IpHistoryV1 describes currently active pairs and can omit old holders.
func (s *Service) FetchIPHistory(ctx context.Context, cqid, ip string) map[string]any {
	out := map[string]any{
		"availability": "error", "reason": "", "rows": []map[string]any{}, "truncated": false,
		"note": "This is what Infoblox has on record; past holders may be missing.",
	}
	cqid, ip = strings.TrimSpace(cqid), strings.TrimSpace(ip)
	if (cqid == "") == (ip == "") {
		out["reason"] = "Provide either an asset cqid or an IP address, but not both."
		return out
	}
	member, value := "cqid", cqid
	if ip != "" {
		addr, err := netip.ParseAddr(ip)
		if err != nil || addr.Zone() != "" {
			out["reason"] = "Enter a valid IPv4 or IPv6 address without a prefix or zone."
			return out
		}
		member, value = "ip", addr.String()
	}
	if s == nil || s.Mcp == nil {
		out["reason"] = "The Infoblox connection is not available."
		return out
	}
	fields := []string{"name", "ip", "cqid", "resource_type", "categories", "from_time", "to_time", "last_discovered", "first_discovered", "context", "account_id", "doc_id"}
	dims := make([]string, len(fields))
	for i, field := range fields {
		dims[i] = cubeIPHistory + "." + field
	}
	rows, err := s.Mcp.QueryCubeErr(ctx, cubeIPHistory, []string{cubeIPHistory + ".count"}, map[string]any{
		"dimensions": dims,
		"filters":    []map[string]any{{"member": cubeIPHistory + "." + member, "operator": "equals", "values": []string{value}}},
		"order":      map[string]string{cubeIPHistory + ".from_time": "desc"},
		"limit":      ipHistoryLimit + 1,
	})
	if err != nil || rows == nil {
		out["reason"] = failReason(err, "Infoblox could not read the IP history.")
		return out
	}
	if len(rows) == 0 {
		out["availability"], out["reason"] = "empty", "Infoblox has no matching IP history on record."
		return out
	}
	clean := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		r := make(map[string]any, len(fields))
		for _, field := range fields {
			r[field] = row[cubeIPHistory+"."+field]
		}
		addr, err := netip.ParseAddr(getStr(r["ip"]))
		_, validTime := cubeTimestamp(r["from_time"])
		if err != nil || addr.Zone() != "" || !validTime {
			out["reason"] = "Infoblox returned an IP history row without a valid address or start time."
			return out
		}
		r["ip"] = addr.String()
		clean = append(clean, r)
	}
	sort.SliceStable(clean, func(i, j int) bool {
		a, _ := cubeTimestamp(clean[i]["from_time"])
		b, _ := cubeTimestamp(clean[j]["from_time"])
		return a.After(b)
	})
	if len(clean) > ipHistoryLimit {
		out["truncated"] = true
		clean = clean[:ipHistoryLimit]
	}
	out["availability"], out["rows"] = "ok", clean
	return out
}
