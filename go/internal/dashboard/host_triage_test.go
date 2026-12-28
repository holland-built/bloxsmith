package dashboard

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestRankHosts_PendingWaitsForSetup(t *testing.T) {
	rows := rankHosts([]any{
		map[string]any{"display_name": "degraded", "composite_status": "degraded"},
		map[string]any{"display_name": "pending", "composite_status": "pending"},
	})
	if rows[0]["name"] != "pending" || !reflect.DeepEqual(rows[0]["reasons"], []string{"Waiting to be set up"}) {
		t.Fatalf("pending must rank first and wait for setup: %v", rows)
	}
}

func TestRankHosts_StatusOrderAndUnknown(t *testing.T) {
	raw := []any{
		map[string]any{"display_name": "healthy", "composite_status": "online"},
		map[string]any{"display_name": "unknown"},
		map[string]any{"display_name": "degraded", "composite_status": "degraded"},
		map[string]any{"display_name": "offline", "composite_status": "offline"},
		map[string]any{"display_name": "error", "composite_status": "error"},
	}
	got := rankHosts(raw)
	var names []string
	for _, row := range got {
		names = append(names, row["name"].(string))
	}
	if !reflect.DeepEqual(names, []string{"error", "offline", "degraded", "unknown", "healthy"}) {
		t.Fatalf("rank = %v", names)
	}
	if got[3]["status"] != "unknown" || !reflect.DeepEqual(got[3]["reasons"], []string{"Status not reported"}) {
		t.Fatalf("missing status = %v; must not be healthy or offline", got[3])
	}
	if _, exists := raw[0].(map[string]any)["reasons"]; exists {
		t.Fatal("rankHosts changed its input")
	}
}

func TestHostTriage_GroupsThresholdsAndSingleRead(t *testing.T) {
	calls := 0
	s := newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/api/infra/v1/detail_hosts" || r.Method != "GET" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		q := r.URL.Query()
		if q.Get("_fields") != "id,ophid,display_name,composite_status,connectivity_monitor,host_version,ip_address,nat_ip,location,host_type,configs,disconnected_at" || q.Get("_limit") != "1000" || q.Get("_is_total_size_needed") != "true" {
			t.Errorf("wrong host request: %v", q)
		}
		writeResultsWithPage(w, []map[string]any{
			{"id": "infra/host/1", "ophid": "op1", "display_name": "offline", "composite_status": "offline", "location": "Dallas", "host_version": "1.2", "nat_ip": "192.0.2.1", "host_type": 6},
			{"display_name": "healthy", "composite_status": "online", "location": "Dallas", "host_version": "1.2"},
			{"display_name": "unknown", "location": " ", "host_version": ""},
		}, map[string]any{"total_size": 3})
	})
	got := s.HostTriage()
	if calls != 1 {
		t.Fatalf("host reads = %d, want one", calls)
	}
	wantGroups := map[string]map[string]int{
		"by_reason":   {"Not online": 1, "Status not reported": 1},
		"by_location": {"Dallas": 2},
		"by_version":  {"1.2": 2},
	}
	if !reflect.DeepEqual(got["groups"], wantGroups) {
		t.Fatalf("groups = %v, want %v", got["groups"], wantGroups)
	}
	if !reflect.DeepEqual(got["thresholds"], map[string]int{"cpu": 90, "memory": 80}) {
		t.Fatalf("thresholds = %v", got["thresholds"])
	}
	rows := got["rows"].([]map[string]any)
	if rows[1]["location"] != "-" || rows[1]["version"] != "-" {
		t.Fatalf("missing details = %v", rows[1])
	}
	if rows[0]["nat_ip"] != "192.0.2.1" || rows[0]["ophid"] != "op1" || rows[0]["host_type"] != "6" {
		t.Fatalf("troubleshoot keys lost: %v", rows[0])
	}
}

func TestHostTriage_ReadOnlyResponse(t *testing.T) {
	s := newDashboardTestService(t, func(w http.ResponseWriter, _ *http.Request) {
		writeResults(w, []map[string]any{{"display_name": "h", "restart": true, "reboot": true, "run": "/diagnostic", "actions": []string{"restart"}}})
	})
	b, err := json.Marshal(s.HostTriage())
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"restart", "reboot", "run", "actions", "diagnostic", "score", "confidence"} {
		if strings.Contains(string(b), `"`+field+`"`) {
			t.Fatalf("response contains action or score field %s: %s", field, b)
		}
	}
}

func TestHostTriage_FailedReadHasNoRows(t *testing.T) {
	s := newDashboardTestService(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})
	got := s.HostTriage()
	if got["status"] != "error" || got["reason"] == "" || got["reason"] == nil {
		t.Fatalf("failed read must be an error with a reason: %v", got)
	}
	if rows, ok := got["rows"].([]map[string]any); !ok || len(rows) != 0 {
		t.Fatalf("failed read has rows: %v", got["rows"])
	}
	if got["total"] != nil {
		t.Fatalf("failed read invented a total: %v", got["total"])
	}
}

func TestHostTriage_TruncationAndUnknownTotal(t *testing.T) {
	for _, tc := range []struct {
		name      string
		total     int
		wantTotal any
		truncated bool
	}{
		{"truncated", 1200, 1200, true},
		{"complete", 4, 4, false},
		{"no total", -1, nil, false},
		{"inconsistent total", 2, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newDashboardTestService(t, hostsFake(t, 4, tc.total))
			got := s.HostTriage()
			if got["total"] != tc.wantTotal || got["truncated"] != tc.truncated {
				t.Fatalf("total/truncation = %v / %v", got["total"], got["truncated"])
			}
			wantReason := ""
			if tc.truncated {
				wantReason = hostsReason
			}
			if got["reason"] != wantReason {
				t.Fatalf("reason = %v, want %q", got["reason"], wantReason)
			}
		})
	}
}

// Overview counts servers from the whole host read, Servers lists this one. A
// host whose only status is its connectivity must be offline in both, so the
// count and the list agree.
func TestHostTriage_SameStatusAsTheWholeRead(t *testing.T) {
	host := map[string]any{"id": "infra/host/1", "display_name": "edge", "connectivity_monitor": map[string]any{"status": "offline"}}
	s := newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) {
		sent := map[string]any{}
		fields := r.URL.Query().Get("_fields")
		for k, v := range host {
			if fields == "" || strings.Contains(","+fields+",", ","+k+",") {
				sent[k] = v
			}
		}
		writeResultsWithPage(w, []map[string]any{sent}, map[string]any{"total_size": 1})
	})
	whole, _, _, err := s.fetchHosts("")
	if err != nil {
		t.Fatal(err)
	}
	want := normHosts(whole)[0]["status"]
	if want != "offline" {
		t.Fatalf("whole read = %v, want offline", want)
	}
	if got := s.HostTriage()["rows"].([]map[string]any)[0]["status"]; got != want {
		t.Errorf("Servers list says %v, Overview says %v", got, want)
	}
}
