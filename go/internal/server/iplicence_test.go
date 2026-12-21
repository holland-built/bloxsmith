package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/mcp"
)

func TestIPLicenceRoutesGETOnlyAndReadOnly(t *testing.T) {
	var mu sync.Mutex
	queries := 0
	d, closeServer := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/mcp" {
			w.WriteHeader(503)
			return
		}
		if r.URL.Path != "/api/cubejs/v1/query" || r.Method != "POST" {
			t.Errorf("unexpected upstream write: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(500)
			return
		}
		var body struct {
			Query string `json:"query"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || !strings.Contains(body.Query, `"measures"`) {
			t.Errorf("not a read query: %+v %v", body, err)
		}
		mu.Lock()
		queries++
		mu.Unlock()
		_, _ = w.Write([]byte(`{"result":{"data":[]}}`))
	})
	defer closeServer()
	d.Dashboard = dashboard.New(d.Rest, cache.New())
	d.Dashboard.Mcp = mcp.New(d.Rest.BaseURL()+"/mcp", func() string { return "Token test" })
	mux := http.NewServeMux()
	d.registerCSPRoutes(mux)
	for _, path := range []string{"/api/csp/ip-history?cqid=asset-1", "/api/csp/licence-use"} {
		for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, httptest.NewRequest(method, path, nil))
			if rr.Code != 405 {
				t.Errorf("%s %s = %d, want 405", method, path, rr.Code)
			}
		}
	}
	if queries != 0 {
		t.Fatalf("writes triggered %d upstream reads", queries)
	}
	for _, path := range []string{"/api/csp/ip-history?cqid=asset-1", "/api/csp/ip-history?ip=2001:db8::1", "/api/csp/licence-use"} {
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, httptest.NewRequest("GET", path, nil))
		if rr.Code != 200 || decodeBody(t, rr)["availability"] != "empty" {
			t.Errorf("GET %s: %d %s", path, rr.Code, rr.Body.String())
		}
	}
	if queries != 9 {
		t.Errorf("got %d queries, want 2 history + 7 licence", queries)
	}
	for _, path := range []string{"/api/csp/ip-history", "/api/csp/licence-use"} {
		if got, ok := groupByPath[path]; !ok || (got != grpDashboard && path != "/api/csp/ip-history") || (path == "/api/csp/ip-history" && got != grpAlways) {
			t.Errorf("%s is in the wrong part: %v %v", path, got, ok)
		}
	}
}
