package dashboard

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

var testLicenceGroups = map[string][]string{
	"TokenUtilManagementV1":        {"object_type"},
	"TokenUtilManagementObjectsV1": {"object_type", "object_sub_type", "category"},
	"TokenUtilReportingV1":         {"category"},
	"TokenUtilSecurityLatestV1":    {"category", "type", "sub_type"},
	"TokenUtilProtoSrvSMV1":        {"instance_type"},
	"TokenUtilProtoSrvAASV1":       {"instance_type"},
	"TokenUtilNiosLatestV1":        {"object_type", "grid_name"},
}

func licenceTestService(t *testing.T, answer func(string, map[string]any) (int, []map[string]any)) *Service {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(503)
			return
		}
		if r.Method != "POST" {
			t.Errorf("cube query method: %s", r.Method)
		}
		var req struct {
			Query string `json:"query"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		var q map[string]any
		if err := json.Unmarshal([]byte(req.Query), &q); err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		cube := strings.Split(q["measures"].([]any)[0].(string), ".")[0]
		status, rows := answer(cube, q)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": rows}})
	}))
	t.Cleanup(srv.Close)
	return &Service{Mcp: mcp.New(srv.URL+"/mcp", func() string { return "Token test" }), Rest: rest.New(srv.URL, rest.NewAuth("test", nil)), Cache: cache.New()}
}

func licenceRow(cube, group, timestamp string, tokens any) map[string]any {
	r := map[string]any{cube + ".timestamp": timestamp, cube + ".tokens": tokens}
	for _, d := range testLicenceGroups[cube] {
		r[cube+"."+d] = group
	}
	if cube == "TokenUtilManagementV1" {
		r[cube+".last_updated"] = "2026-12-10T09:58:00.000"
	}
	return r
}

func TestLicenceUseBoundedV1QueriesLatestGroupsAndCache(t *testing.T) {
	var mu sync.Mutex
	seen := map[string]int{}
	allStarted := make(chan struct{})
	s := licenceTestService(t, func(cube string, q map[string]any) (int, []map[string]any) {
		mu.Lock()
		seen[cube]++
		if len(seen) == 7 {
			close(allStarted)
		}
		mu.Unlock()
		select {
		case <-allStarted:
		case <-time.After(3 * time.Second):
			t.Error("pool reads did not run side by side")
		}
		groups, ok := testLicenceGroups[cube]
		if !ok {
			t.Errorf("unexpected/deprecated cube: %s", cube)
		}
		td, ok := q["timeDimensions"].([]any)
		if !ok || len(td) != 1 {
			t.Errorf("unbounded query: %v", q)
		} else {
			d := td[0].(map[string]any)
			if d["dimension"] != cube+".timestamp" || d["dateRange"] != "last 7 days" {
				t.Errorf("range: %v", d)
			}
		}
		dims, _ := json.Marshal(q["dimensions"])
		for _, d := range append(groups, "timestamp") {
			if !strings.Contains(string(dims), `"`+cube+"."+d+`"`) {
				t.Errorf("missing group %s: %s", d, dims)
			}
		}
		if q["order"].(map[string]any)[cube+".timestamp"] != "desc" {
			t.Errorf("order: %v", q)
		}
		return 200, []map[string]any{licenceRow(cube, "A", "2026-12-09T10:00:00.000", 999), licenceRow(cube, "B", "2026-12-10T10:00:00.000", "7"), licenceRow(cube, "A", "2026-12-10T10:00:00.000", 5)}
	})
	for range 2 {
		out := s.CSPLicenceUse()
		if out["availability"] != "ok" || out["as_of"] != "2026-12-10T09:58:00.000" {
			t.Fatalf("%v", out)
		}
		pools := out["pools"].([]map[string]any)
		if len(pools) != 7 {
			t.Fatalf("pools: %v", pools)
		}
		for _, p := range pools {
			if p["availability"] != "ok" || p["tokens"] != float64(12) {
				t.Errorf("latest grouped tokens: %v", p)
			}
		}
		b, _ := json.Marshal(out)
		if strings.Contains(string(b), `"percent"`) || strings.Contains(string(b), `"total"`) || out["purchased"] != nil {
			t.Errorf("guessed entitlement or total: %s", b)
		}
	}
	if licenceUseTTL != time.Hour {
		t.Errorf("cache TTL = %s", licenceUseTTL)
	}
	for cube, n := range seen {
		if n != 1 {
			t.Errorf("%s read %d times", cube, n)
		}
	}
}

func TestLicenceUseFailedPoolKeepsOthersAndRetries(t *testing.T) {
	var mu sync.Mutex
	seen := map[string]int{}
	s := licenceTestService(t, func(cube string, _ map[string]any) (int, []map[string]any) {
		mu.Lock()
		seen[cube]++
		n := seen[cube]
		mu.Unlock()
		if cube == "TokenUtilReportingV1" && n == 1 {
			return 503, nil
		}
		return 200, []map[string]any{licenceRow(cube, "A", "2026-12-10T10:00:00.000", 4)}
	})
	out := s.CSPLicenceUse()
	if out["availability"] != "error" {
		t.Fatalf("%v", out)
	}
	for _, p := range out["pools"].([]map[string]any) {
		if p["cube"] == "TokenUtilReportingV1" {
			if p["availability"] != "error" || p["reason"] == "" || p["tokens"] != nil {
				t.Errorf("failure hidden: %v", p)
			}
		} else if p["availability"] != "ok" || p["tokens"] != float64(4) {
			t.Errorf("healthy pool lost: %v", p)
		}
	}
	if _, ok := out["total"]; ok {
		t.Fatal("partial grand total")
	}
	if retry := s.CSPLicenceUse(); retry["availability"] != "ok" {
		t.Errorf("failure cached: %v", retry)
	}
	for cube, n := range seen {
		want := 1
		if cube == "TokenUtilReportingV1" {
			want = 2
		}
		if n != want {
			t.Errorf("%s: %d reads, want %d", cube, n, want)
		}
	}
}

func TestLicenceUseEmptyAndMalformedAreNotZero(t *testing.T) {
	for _, bad := range []bool{false, true} {
		s := licenceTestService(t, func(cube string, _ map[string]any) (int, []map[string]any) {
			if bad {
				return 200, []map[string]any{licenceRow(cube, "A", "2026-12-10T10:00:00.000", nil)}
			}
			return 200, []map[string]any{}
		})
		want := "empty"
		if bad {
			want = "error"
		}
		out := s.CSPLicenceUse()
		if out["availability"] != want {
			t.Errorf("%v", out)
		}
		for _, p := range out["pools"].([]map[string]any) {
			if p["availability"] != want || p["reason"] == "" || p["tokens"] != nil {
				t.Errorf("%v", p)
			}
		}
	}
}

func TestLicenceUseAsOfPreservesNumericLastUpdated(t *testing.T) {
	s := licenceTestService(t, func(cube string, _ map[string]any) (int, []map[string]any) {
		a := licenceRow(cube, "A", "2026-12-10T00:00:00.000", 2)
		b := licenceRow(cube, "B", "2026-12-10T00:00:00.000", 3)
		a[cube+".last_updated"], b[cube+".last_updated"] = 1796896680, 1796896700
		return 200, []map[string]any{a, b}
	})
	out := s.CSPLicenceUse()
	if out["as_of"] != float64(1796896700) {
		t.Fatalf("lost numeric last_updated: %v", out["as_of"])
	}
}
