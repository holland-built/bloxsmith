package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
)

func TestAssetCounts_ErrorIsRetried(t *testing.T) {
	for _, tc := range []struct {
		name, measure string
		fetch         func(*Service, context.Context) map[string]any
	}{
		{"insights", "AssetInsight.count", (*Service).CSPAssetInsights},
		{"discovery", "AssetDiscoveryStatus.count", (*Service).CSPDiscoveryStatus},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var recovered atomic.Bool
			var calls atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/cubejs/v1/query" {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				calls.Add(1)
				if !recovered.Load() {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": []map[string]any{{tc.measure: "7"}}}})
			}))
			t.Cleanup(srv.Close)
			s := &Service{Mcp: mcp.New(srv.URL+"/mcp", func() string { return "Token k" }), Cache: cache.New()}
			ctx := context.Background()
			if got := tc.fetch(s, ctx); got["status"] != "error" {
				t.Fatalf("first read = %v, want error", got)
			}
			recovered.Store(true)
			if got := tc.fetch(s, ctx); got["status"] != "ok" || got["total"] != 7 {
				t.Fatalf("recovered read = %v, want ok with total 7", got)
			}
			before := calls.Load()
			if got := tc.fetch(s, ctx); got["total"] != 7 || calls.Load() != before {
				t.Fatalf("successful count was not cached: %v, calls %d -> %d", got, before, calls.Load())
			}
		})
	}
}
