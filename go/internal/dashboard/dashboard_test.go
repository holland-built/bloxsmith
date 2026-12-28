package dashboard

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/rest"
)

func TestAuditAF4SubnetPageOrder(t *testing.T) {
	var pages atomic.Int32
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ddi/v1/ipam/subnet" && r.URL.Query().Get("_limit") == "500" {
			pages.Add(1)
			if got := r.URL.Query().Get("_order_by"); got != "id" {
				t.Errorf("subnet page _order_by = %q, want id", got)
			}
		}
		_, _ = w.Write([]byte(`{"results":[],"page":{"total_size":"0"}}`))
	})
	s.FetchDashboardData([]string{"subnets"})
	if pages.Load() != int32(subnetPageCount) {
		t.Fatalf("pages = %d", pages.Load())
	}
}

func TestAuditAF5AtRiskPageOrder(t *testing.T) {
	calls := 0
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if got := r.URL.Query().Get("_order_by"); got != "id" {
			t.Errorf("at-risk page _order_by = %q, want id", got)
		}
		if calls == 1 {
			_, _ = w.Write([]byte(`{"results":[{"id":"a"}],"page":{"total_size":"2"}}`))
		} else {
			_, _ = w.Write([]byte(`{"results":[{"id":"b"}],"page":{"total_size":"2"}}`))
		}
	})
	rows, _, _, degraded := s.fetchAtRiskSubnets()
	if calls != 2 || len(rows) != 2 || degraded {
		t.Fatalf("calls=%d rows=%v degraded=%v", calls, rows, degraded)
	}
}

// Infoblox promised two and gave one: the list is short, not whole.
func TestAtRiskShortOfItsTotalIsNotWhole(t *testing.T) {
	calls := 0
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 1 {
			_, _ = w.Write([]byte(`{"results":[{"id":"a"}],"page":{"total_size":"2"}}`))
		} else {
			_, _ = w.Write([]byte(`{"results":[],"page":{"total_size":"2"}}`))
		}
	})
	if rows, _, _, degraded := s.fetchAtRiskSubnets(); len(rows) != 1 || !degraded {
		t.Fatalf("rows=%v degraded=%v", rows, degraded)
	}
}

type subnetGroupingRouter struct {
	t     *testing.T
	calls atomic.Int32
}

func (r *subnetGroupingRouter) Read(_ context.Context, _, path string, params map[string]string, _ string) (any, bool, string) {
	r.calls.Add(1)
	for _, f := range []string{"space", "parent", "tags"} {
		if !strings.Contains(","+params["_fields"]+",", ","+f+",") {
			r.t.Errorf("%s missing %s in %v", path, f, params)
		}
	}
	rows := []any{}
	if params["_offset"] == "0" {
		id := "inventory"
		if params["_filter"] != "" {
			id = "risk"
		}
		rows = append(rows, map[string]any{"id": id, "space": "space1", "parent": "block1", "tags": map[string]any{"site": "West"}})
	}
	return map[string]any{"results": rows, "page": map[string]any{"total_size": "1"}}, true, ""
}

func TestSubnetGroupingThroughRouterAndCache(t *testing.T) {
	router := &subnetGroupingRouter{t: t}
	s := New(rest.New("", rest.NewAuth("test", nil)).WithRouter(router), cache.New())
	for range 2 {
		rows := anyToMaps(s.FetchDashboardData([]string{"subnets"})["subnets"])
		if len(rows) != 2 {
			t.Fatalf("want inventory and risk rows, got %v", rows)
		}
		for _, r := range rows {
			if r["space"] != "space1" || r["parent"] != "block1" || asMap(r["tags"])["site"] != "West" {
				t.Fatalf("lost fields: %v", r)
			}
		}
	}
	if n := router.calls.Load(); n != subnetPageCount+1 {
		t.Fatalf("expected one cached result, got %d upstream reads", n)
	}
}
