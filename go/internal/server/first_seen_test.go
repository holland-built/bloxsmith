package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"bloxsmith/internal/store"
)

func firstSeenDeps(t *testing.T) (*Deps, string) {
	t.Helper()
	d := incidentsTestDeps(t, func(w http.ResponseWriter, r *http.Request) { t.Errorf("asked Infoblox for %s", r.URL) })
	dir := t.TempDir()
	d.Store = store.New(dir)
	return d, dir
}

func TestStampList_OnlyProblemsAndNeverTheSharedRows(t *testing.T) {
	d, _ := firstSeenDeps(t)
	r := httptest.NewRequest("GET", "/", nil)
	shared := map[string]any{"availability": "ok", "connectors": []map[string]any{
		{"name": "azure-prod", "type": "Azure", "state": "failing"},
		{"name": "aws-prod", "type": "AWS", "state": "ok"},
	}}
	rows := d.stampList(r, "syncs", shared, "connectors", failingSync)["connectors"].([]map[string]any)
	first, ok := rows[0]["first_seen"].(float64)
	if !ok || first == 0 {
		t.Fatalf("a failing sync has no first_seen: %v", rows[0])
	}
	if _, ok := rows[1]["first_seen"]; ok {
		t.Fatalf("a working sync has a first_seen: %v", rows[1])
	}
	if _, ok := shared["connectors"].([]map[string]any)[0]["first_seen"]; ok {
		t.Fatal("the read other callers share was changed")
	}
	again := d.stampList(r, "syncs", shared, "connectors", failingSync)["connectors"].([]map[string]any)
	if again[0]["first_seen"] != first {
		t.Fatalf("the second read moved first_seen from %v to %v", first, again[0]["first_seen"])
	}
}

func TestStampList_UnreadableHistoryGivesNoTime(t *testing.T) {
	d, dir := firstSeenDeps(t)
	if err := os.WriteFile(filepath.Join(dir, "first_seen.json"), []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	res := map[string]any{"connectors": []map[string]any{{"name": "a", "state": "failing"}}}
	row := d.stampList(httptest.NewRequest("GET", "/", nil), "syncs", res, "connectors", failingSync)["connectors"].([]map[string]any)[0]
	if _, ok := row["first_seen"]; ok {
		t.Fatalf("an unreadable history gave a time: %v", row)
	}
}

func TestHighLoad(t *testing.T) {
	for _, tc := range []struct {
		metric string
		value  any
		want   bool
	}{{"host_cpu", 90.0, true}, {"host_cpu", 85.0, false}, {"host_memory", 85.0, true}, {"host_memory", nil, false}, {"host_disk", 99.0, false}} {
		if got := highLoad(map[string]any{"host": "h", "metric_name": tc.metric, "avg_value": tc.value}) != ""; got != tc.want {
			t.Errorf("%s at %v = %v, want %v", tc.metric, tc.value, got, tc.want)
		}
	}
}

func TestOfflineServers(t *testing.T) {
	d, _ := firstSeenDeps(t)
	r := httptest.NewRequest("GET", "/", nil)
	hosts := []map[string]any{{"id": "infra/host/1", "status": "offline"}, {"id": "infra/host/2", "status": "online"}, {"id": "infra/host/3", "status": "pending"}}
	got := d.offlineServers(r, map[string]any{"_meta": map[string]any{"hosts": "ok"}, "hosts": hosts})
	if len(got) != 1 || got["infra/host/1"] == 0 {
		t.Fatalf("first seen = %v, want only the offline server", got)
	}
	if got := d.offlineServers(r, map[string]any{"_meta": map[string]any{"hosts": "error"}, "hosts": hosts}); len(got) != 0 {
		t.Fatalf("a failed read was recorded: %v", got)
	}
}

// The server's own page follows the Servers list, and does not pass on the
// fields it was worked out from.
func TestItemServerOfflineSince(t *testing.T) {
	status := "error"
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"results":[{"id":"infra/host/7","composite_status":"` + status + `","disconnected_at":"2026-09-23T18:14:00Z","configs":[{"status":{"message":"Disconnected"}}]}]}`))
	})
	defer closeSrv()
	get := func() map[string]any {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/server?id=infra/host/7", nil)
		req.SetPathValue("kind", "server")
		d.itemGet(rr, req)
		return decodeBody(t, rr)["rows"].([]any)[0].(map[string]any)
	}
	row := get()
	if row["composite_status"] != "offline" || row["offline_since"] != "2026-09-23T18:14:00Z" || row["configs"] != nil || row["disconnected_at"] != nil {
		t.Fatalf("row = %v", row)
	}
	status = "online"
	if row := get(); row["offline_since"] != nil {
		t.Fatalf("an online server has an offline time: %v", row)
	}
}
