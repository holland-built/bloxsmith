package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/mcp"
)

func TestAuditCF9TenantCaches(t *testing.T) {
	readers := map[string]func(*Service) map[string]any{
		"insights":       func(s *Service) map[string]any { return s.FetchInsights() },
		"best-practices": func(s *Service) map[string]any { return s.BestPractices(context.Background()) },
		"lookalikes":     func(s *Service) map[string]any { return s.FetchLookalikes() },
		"dossier":        func(s *Service) map[string]any { return s.FetchDossier("example.com", "host") },
		"assets":         func(s *Service) map[string]any { return s.FetchAssets(context.Background()) },
	}
	for name, read := range readers {
		t.Run(name, func(t *testing.T) {
			tenant := func() (*Service, *atomic.Int32) {
				calls := &atomic.Int32{}
				s, srv := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					body := `{"results":[],"page":{"total_size":"0"}}`
					switch {
					case r.URL.Path == "/api/v1/insights":
						body = `{"insightList":[]}`
					case strings.Contains(r.URL.Path, "/indicator/"):
						body = `{"job_id":"job"}`
					case strings.Contains(r.URL.Path, "/jobs/"):
						body = `{"results":[{"params":{"source":"atp"},"data":{"records":[{"threat_level":0}]}}]}`
					case r.URL.Path == "/api/ddi/v1/dns/global":
						body = `{"result":{"active_search_enable":true}}`
					case r.URL.Path == "/api/cubejs/v1/query":
						if r.Method == http.MethodPost {
							_, _ = w.Write([]byte(`{"result":{"data":[]}}`))
							return
						}
						q := cubeQueryFromRequest(t, r)
						rows := []any{}
						if len(asSlice(q["dimensions"])) == 0 {
							row := map[string]any{}
							for _, measure := range asSlice(q["measures"]) {
								row[getStr(measure)] = "0"
							}
							rows = append(rows, row)
						}
						_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": rows}})
						return
					}
					_, _ = w.Write([]byte(body))
				})
				s.Rest = s.Rest.Pin()
				s.Mcp = mcp.New(srv.URL+"/mcp", func() string { return "Token test" })
				return s, calls
			}
			a, aCalls := tenant()
			b, bCalls := tenant()
			b.Cache = a.Cache
			a.Cache.Rotate() // The already-pinned A request starts after the switch.
			read(a)
			first := aCalls.Load()
			read(a)
			if first == 0 || aCalls.Load() != first {
				t.Fatalf("tenant A success was not cached: %d -> %d", first, aCalls.Load())
			}
			read(b)
			if bCalls.Load() == 0 {
				t.Fatal("tenant B reused tenant A's cached answer")
			}
			first = bCalls.Load()
			read(b)
			if bCalls.Load() != first {
				t.Fatal("tenant B success was not cached")
			}
		})
	}
}
