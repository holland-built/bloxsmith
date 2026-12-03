package dashboard

import (
	"net/http"
	"sync/atomic"
	"testing"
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
