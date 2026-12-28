package server

import (
	"maps"
	"net/http"

	"bloxsmith/internal/dashboard"
)

// When Bloxsmith first noticed a problem Infoblox gives no start time for: a
// failing device sync, a service that is not running, a high setup problem, a
// server over its CPU or memory limit, a server that is offline without a time.
// It is what /api/incidents already does for its own findings
// (store.StampFirstSeen), so the screens say "first seen", never "since".
//
// Each feed has records of its own per account, and only a read that succeeded
// reaches them. A read is shared between callers, so the rows are copied.

// firstSeen gives the time each id in one feed was first seen. An id is left
// out when the history could not be read.
func (d *Deps) firstSeen(r *http.Request, feed string, ids []string) map[string]float64 {
	out := map[string]float64{}
	if d.Store == nil {
		return out
	}
	signals := make([]map[string]any, len(ids))
	for i, id := range ids {
		signals[i] = map[string]any{"category": feed, "entity_id": id}
	}
	for _, s := range d.Store.StampFirstSeenIn(feed+"|"+d.dash(r).Rest.TenantTag(), signals) {
		if t, ok := s["detected_at"].(float64); ok {
			out[str(s, "entity_id")] = t
		}
	}
	return out
}

// stampRows copies rows and puts first_seen on each one that id gives an id for.
func (d *Deps) stampRows(r *http.Request, feed string, rows []map[string]any, id func(map[string]any) string) []map[string]any {
	ids := []string{}
	for _, row := range rows {
		if v := id(row); v != "" {
			ids = append(ids, v)
		}
	}
	seen := d.firstSeen(r, feed, ids)
	out := make([]map[string]any, len(rows))
	for i, row := range rows {
		out[i] = maps.Clone(row)
		if t, ok := seen[id(row)]; ok {
			out[i]["first_seen"] = t
		}
	}
	return out
}

// stampList is stampRows over one list of a response whose read succeeded.
func (d *Deps) stampList(r *http.Request, feed string, res map[string]any, key string, id func(map[string]any) string) map[string]any {
	rows, ok := res[key].([]map[string]any)
	if !ok || res["availability"] == "error" {
		return res
	}
	out := maps.Clone(res)
	out[key] = d.stampRows(r, feed, rows, id)
	return out
}

func failingSync(c map[string]any) string {
	if s := c["state"]; s != "failing" && s != "partial" {
		return ""
	}
	return str(c, "type") + "|" + str(c, "name")
}

func highLoad(m map[string]any) string {
	limit := map[string]float64{"host_cpu": dashboard.CPULimit, "host_memory": dashboard.MemoryLimit}[str(m, "metric_name")]
	if v, ok := m["avg_value"].(float64); !ok || limit == 0 || v < limit {
		return ""
	}
	return str(m, "host") + "|" + str(m, "metric_name")
}

func (d *Deps) stampHealth(r *http.Request, buckets []map[string]any) []map[string]any {
	out := make([]map[string]any, len(buckets))
	for i, b := range buckets {
		out[i] = d.stampList(r, "services-"+str(b, "name"), b, "not_running", func(s map[string]any) string {
			return str(s, "name") + "|" + str(s, "host")
		})
	}
	return out
}

// stampSetup adds first_seen, by check id. A check that could not tell says
// nothing about its problem, so its record is left as it was.
func (d *Deps) stampSetup(r *http.Request, res map[string]any) map[string]any {
	seen := map[string]float64{}
	for id, status := range dashboard.SetupCheckStates(res) {
		switch status {
		case "problem":
			maps.Copy(seen, d.firstSeen(r, "setup-"+id, []string{id}))
		case "passed":
			d.firstSeen(r, "setup-"+id, nil)
		}
	}
	out := maps.Clone(res)
	out["first_seen"] = seen
	return out
}

// offlineServers gives the first time each server in /api/data was seen offline
// or in error, by its id.
func (d *Deps) offlineServers(r *http.Request, data map[string]any) map[string]float64 {
	if meta := getMap(data["_meta"]); meta["hosts"] != "ok" && meta["hosts"] != "empty" {
		return map[string]float64{}
	}
	ids := []string{}
	hosts, _ := data["hosts"].([]map[string]any)
	for _, h := range hosts {
		if s := h["status"]; (s == "offline" || s == "error") && str(h, "id") != "" {
			ids = append(ids, str(h, "id"))
		}
	}
	return d.firstSeen(r, "servers", ids)
}
