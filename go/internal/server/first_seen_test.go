package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/config"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/store"
)

// portal answers as an Infoblox account: the key's own account id, and reads by
// path. A read it was not given fails.
func portal(account string, reads map[string]string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if body, ok := reads[r.URL.Path]; ok {
			w.Write([]byte(body))
		} else if r.URL.Path == "/v2/current_user" && account != "" {
			w.Write([]byte(`{"result":{"account_id":"` + account + `"}}`))
		} else {
			w.WriteHeader(http.StatusNotFound)
		}
	}
}

func firstSeenDeps(t *testing.T, account string) (*Deps, string) {
	t.Helper()
	d := incidentsTestDeps(t, portal(account, nil))
	dir := t.TempDir()
	d.Store = store.New(dir)
	return d, dir
}

func anyReq() *http.Request { return httptest.NewRequest("GET", "/", nil) }

func connectorList(rows ...map[string]any) map[string]any {
	return map[string]any{"availability": "ok", "connectors": rows}
}

func TestStampList_OnlyProblemsAndNeverTheSharedRows(t *testing.T) {
	d, _ := firstSeenDeps(t, "acct-1")
	shared := connectorList(
		map[string]any{"id": "1", "name": "azure-prod", "state": "failing"},
		map[string]any{"id": "2", "name": "aws-prod", "state": "ok"},
	)
	rows := d.stampList(anyReq(), "syncs", shared, "connectors", syncProblem)["connectors"].([]map[string]any)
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
	// Renamed, it is the same sync; another of the same name is not.
	again := d.stampList(anyReq(), "syncs", connectorList(
		map[string]any{"id": "1", "name": "azure-new", "state": "partial"},
		map[string]any{"id": "", "name": "azure-prod", "state": "failing"},
	), "connectors", syncProblem)["connectors"].([]map[string]any)
	if again[0]["first_seen"] != first || again[1]["first_seen"] != nil {
		t.Fatalf("rows = %v, want the first time on id 1 only", again)
	}
}

func TestStampList_NoTimeWithoutAnAccountOrAHistory(t *testing.T) {
	failing := func(d *Deps) any {
		return d.stampList(anyReq(), "syncs", connectorList(map[string]any{"id": "1", "state": "failing"}), "connectors", syncProblem)["connectors"].([]map[string]any)[0]["first_seen"]
	}
	d, dir := firstSeenDeps(t, "")
	if got := failing(d); got != nil {
		t.Fatalf("an unknown account got a time: %v", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "first_seen.json")); err == nil {
		t.Fatal("a record was written for an unknown account")
	}
	d, dir = firstSeenDeps(t, "acct-1")
	if err := os.WriteFile(filepath.Join(dir, "first_seen.json"), []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := failing(d); got != nil {
		t.Fatalf("an unreadable history gave a time: %v", got)
	}
}

// The records follow the Portal account: a new key keeps them, another account
// does not get them, and no key reaches the file.
func TestFirstSeen_FollowsTheAccountNotTheKey(t *testing.T) {
	dir := t.TempDir()
	read := func(account, apiKey string) any {
		srv := httptest.NewServer(portal(account, nil))
		defer srv.Close()
		d := &Deps{Cfg: &config.Config{Port: "8080"}, Store: store.New(dir),
			Dashboard: dashboard.New(rest.New(srv.URL, rest.NewAuth(apiKey, nil)), cache.New())}
		signals, _ := d.stampSignals(anyReq(), map[string]any{
			"_meta": map[string]any{"zones": "ok"}, "zones": []map[string]any{{"id": "dns/zone/1", "fqdn": "one.example.", "anomaly": true, "issues": []any{"LOW_TTL"}}}})
		for _, s := range signals {
			if s["category"] == "dns-ttl-anomaly" {
				return s["detected_at"]
			}
		}
		t.Fatalf("no TTL problem in %v", signals)
		return nil
	}
	first := read("acct-1", "key-one")
	if first == nil {
		t.Fatal("no time")
	}
	time.Sleep(2 * time.Millisecond)
	if got := read("acct-1", "key-two"); got != first {
		t.Errorf("a new key moved first seen from %v to %v", first, got)
	}
	if got := read("acct-2", "key-one"); got == first || got == nil {
		t.Errorf("another account got %v, want its own time", got)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "first_seen.json"))
	if saved := string(b); strings.Contains(saved, "key-") || !strings.Contains(saved, "acct-1") {
		t.Errorf("saved = %s", saved)
	}
}

func TestStampSignals_FailedReadKeepsServers(t *testing.T) {
	d, _ := firstSeenDeps(t, "acct-1")
	read := func(meta string, total int, hosts ...map[string]any) map[string]float64 {
		_, servers := d.stampSignals(anyReq(), map[string]any{"_meta": map[string]any{"hosts": meta}, "_totals": map[string]any{"hosts": total}, "hosts": hosts})
		return servers
	}
	down := map[string]any{"id": "infra/host/1", "status": "offline"}
	first := read("ok", 3, down, map[string]any{"id": "infra/host/2", "status": "online"}, map[string]any{"id": "infra/host/3", "status": "pending"})
	if len(first) != 1 || first["infra/host/1"] == 0 {
		t.Fatalf("first seen = %v, want only the offline server", first)
	}
	read("error", 0)
	read("ok", 900) // a cut list says nothing about the servers not in it
	if got := read("ok", 1, down); got["infra/host/1"] != first["infra/host/1"] {
		t.Fatalf("a failed or cut read ended the record: %v, want %v", got, first)
	}
}

func TestStampHealth(t *testing.T) {
	d, _ := firstSeenDeps(t, "acct-1")
	read := func(availability string, rows ...map[string]any) []map[string]any {
		out := d.stampHealth(anyReq(), []map[string]any{{"name": "DNS", "availability": "ok"}, {"name": "DHCP", "availability": availability, "not_running": rows}})
		got, _ := out[1]["not_running"].([]map[string]any)
		return got
	}
	stopped := map[string]any{"id": "s1", "name": "dhcp", "state": "stopped", "host": "a, b"}
	got := read("ok", stopped, map[string]any{"id": "s2", "name": "dhcp-2", "state": ""})
	first := got[0]["first_seen"]
	if first == nil {
		t.Fatalf("a stopped service has no time: %v", got[0])
	}
	if got[1]["first_seen"] != nil {
		t.Fatalf("a service with no status has a time: %v", got[1])
	}
	read("partial")
	if got := read("ok", map[string]any{"id": "s1", "name": "dhcp", "state": "stopped", "host": "b, a"}); got[0]["first_seen"] != first {
		t.Fatalf("the hosts' order or a partial read moved first seen from %v to %v", first, got[0]["first_seen"])
	}
}

func TestProblemStates(t *testing.T) {
	load := func(metric string, v any) map[string]any {
		return map[string]any{"host": "h", "metric_name": metric, "avg_value": v}
	}
	for _, tc := range []struct {
		of   func(map[string]any) (string, itemState)
		row  map[string]any
		want itemState
	}{
		{highLoad, load("host_cpu", 90.0), itemOpen}, {highLoad, load("host_cpu", 85.0), itemFine},
		{highLoad, load("host_memory", 85.0), itemOpen}, {highLoad, load("host_memory", nil), itemUnsure},
		{highLoad, load("host_disk", 99.0), itemFine},
		{syncProblem, map[string]any{"id": "1", "state": "syncing"}, itemUnsure},
		{syncProblem, map[string]any{"id": "1", "state": "off"}, itemFine},
	} {
		if _, got := tc.of(tc.row); got != tc.want {
			t.Errorf("%v = %v, want %v", tc.row, got, tc.want)
		}
	}
}

// Through the route: the rows the read makes must be the kind the stamp takes.
func TestHostMetrics_HighLoadHasAFirstSeen(t *testing.T) {
	d := incidentsTestDeps(t, portal("acct-1", map[string]string{
		"/api/infra/v1/detail_hosts": `{"results":[]}`,
		"/api/cubejs/v1/query":       `{"result":{"data":[{"HostMetricsV1.host":"h1","HostMetricsV1.metric_name_label":"Load","HostMetricsV1.avg_value":"97"}]}}`,
	}))
	mux := http.NewServeMux()
	d.registerNOCRoutes(mux)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest("GET", "/api/host-metrics", nil))
	rows := decodeBody(t, rr)["metrics"].([]any)
	if len(rows) == 0 || rows[0].(map[string]any)["first_seen"] == nil {
		t.Fatalf("metrics = %v, want a first_seen on a host at 97%%", rows)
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
