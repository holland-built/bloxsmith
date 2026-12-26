package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
)

// Review round: each visit to a server's page read /api/host-metrics afresh,
// two metrics queries and a host lookup every time. It is kept like the other
// page reads (dashboard.CachedRead), so a second visit inside the keep time
// asks Infoblox nothing.
func TestHostMetricsIsKeptLikeOtherReads(t *testing.T) {
	var cube int32
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "cubejs") {
			atomic.AddInt32(&cube, 1)
			w.Write([]byte(`{"result":{"data":[]}}`))
			return
		}
		w.Write([]byte(`{"results":[]}`))
	})
	t.Cleanup(closeSrv)
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: cache.New()}
	for i := 0; i < 2; i++ {
		rr := httptest.NewRecorder()
		d.hostMetrics(rr, httptest.NewRequest("GET", "/api/host-metrics", nil))
		if rr.Code != 200 {
			t.Fatalf("visit %d: status %d", i, rr.Code)
		}
	}
	if n := atomic.LoadInt32(&cube); n != 2 {
		t.Fatalf("two visits made %d metrics queries, want the first visit's 2 only", n)
	}
}
