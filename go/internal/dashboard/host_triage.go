package dashboard

import (
	"fmt"
	"sort"
	"strings"
)

// The averages, in percent, from which a host has a CPU or memory warning.
const (
	CPULimit    = 90
	MemoryLimit = 80
)

// HostTriage reads the host inventory once. It never changes a host.
func (s *Service) HostTriage() map[string]any {
	// connectivity_monitor is normHosts' second source of a status. Without it
	// this list and Overview's count, which reads every field, can disagree.
	raw, total, totalOK, err := s.fetchHosts("id,ophid,display_name,composite_status,connectivity_monitor,host_version,ip_address,nat_ip,location,host_type,configs,disconnected_at")
	groups := map[string]map[string]int{"by_reason": {}, "by_location": {}, "by_version": {}}
	resp := map[string]any{
		"status": "ok", "rows": []map[string]any{}, "groups": groups,
		"thresholds": map[string]int{"cpu": CPULimit, "memory": MemoryLimit},
		"total":      nil, "truncated": false, "reason": "",
	}
	if err != nil {
		resp["status"], resp["reason"] = "error", "Host inventory could not be read."
		return resp
	}
	rows := rankHosts(raw)
	resp["rows"] = rows
	for _, row := range rows {
		for _, reason := range row["reasons"].([]string) {
			groups["by_reason"][reason]++
		}
		for _, field := range []string{"location", "version"} {
			if label := getStr(row[field]); label != "-" {
				groups["by_"+field][label]++
			}
		}
	}
	if totalOK && total >= len(raw) {
		resp["total"] = total
	}
	if hostsTruncated(raw, total, totalOK) {
		resp["truncated"], resp["reason"] = true, hostsReason
	}
	return resp
}

// rankHosts only uses inventory facts. The browser adds service and load
// reasons from their existing feeds, without making this read fetch them again.
func rankHosts(raw []any) []map[string]any {
	rows := normHosts(raw)
	for i, row := range rows {
		h := asMap(raw[i])
		row["ophid"] = getStr(h["ophid"])
		row["host_type"] = fmt.Sprint(idOf(h["host_type"]))
		row["nat_ip"] = getStr(h["nat_ip"])
		row["location"] = triageLabel(h["location"])
		row["version"] = triageLabel(h["host_version"])
		delete(row, "type")
		reasons := []string{}
		switch row["status"] {
		case "offline", "error":
			reasons = append(reasons, "Not online")
		case "pending":
			reasons = append(reasons, "Waiting to be set up")
		case "degraded":
			reasons = append(reasons, "Degraded")
		case "unknown":
			reasons = append(reasons, "Status not reported")
		}
		row["reasons"] = reasons
	}
	rank := map[string]int{"offline": 0, "error": 0, "pending": 0, "degraded": 2, "unknown": 4, "online": 5}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if rank[getStr(a["status"])] != rank[getStr(b["status"])] {
			return rank[getStr(a["status"])] < rank[getStr(b["status"])]
		}
		return getStr(a["name"]) < getStr(b["name"])
	})
	return rows
}

func triageLabel(v any) string {
	if s := strings.TrimSpace(getStr(v)); s != "" {
		return s
	}
	return "-"
}
