package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

func TestHostTriageRoute_GetOnlyRegisteredAndGrouped(t *testing.T) {
	if !slices.Contains(allRoutes(t), "GET /api/csp/host-triage") {
		t.Fatal("GET /api/csp/host-triage is not registered")
	}
	if groupByPath["/api/csp/host-triage"] != grpDashboard {
		t.Fatal("host triage must be classified as Product")
	}
	// The same route registration as production, without unrelated auth/write
	// middleware obscuring which methods this read-only endpoint accepts.
	mux := http.NewServeMux()
	(&Deps{}).registerCSPRoutes(mux)
	for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, httptest.NewRequest(method, "/api/csp/host-triage", nil))
		if rr.Code != http.StatusMethodNotAllowed {
			t.Errorf("%s: HTTP %d, want 405", method, rr.Code)
		}
	}
}

func TestHostTriageRoute_ReadsOnceAndCaches(t *testing.T) {
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/api/infra/v1/detail_hosts" {
			return false
		}
		_, _ = io.WriteString(w, `{"results":[{"display_name":"host-a","composite_status":"offline"}],"page":{"total_size":1}}`)
		return true
	}}
	h, _ := newCachedChassis(t, up)
	for range 2 {
		rr := get(h, "/api/csp/host-triage")
		var got map[string]any
		if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if rr.Code != 200 || got["status"] != "ok" {
			t.Fatalf("GET: HTTP %d %s", rr.Code, rr.Body.String())
		}
		rows, ok := got["rows"].([]any)
		if !ok || len(rows) != 1 || rows[0].(map[string]any)["name"] != "host-a" {
			t.Fatalf("rows = %v", got["rows"])
		}
	}
	if calls := up.total("/api/"); calls != 1 {
		t.Fatalf("upstream reads = %d, want one", calls)
	}
}
