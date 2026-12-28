package dashboard

import (
	"context"
	"net/http"
	"testing"

	"bloxsmith/internal/rest"
)

// A request pinned to account A can reach the cache only after the switch to B
// has emptied it. What it reads must not answer B, whose first-seen records
// would then be kept from A's rows.
func TestCachedReadsKeepAccountsApart(t *testing.T) {
	s, srv := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		who := r.Header.Get("Authorization")
		writeResultsWithPage(w, []map[string]any{{"id": "x/" + who, "display_name": who, "name": who, "service_type": "dns", "composite_status": "stopped"}}, map[string]any{"total_size": "1"})
	})
	a, b := s.With(rest.New(srv.URL, rest.NewAuth("key-a", nil))), s.With(rest.New(srv.URL, rest.NewAuth("key-b", nil)))
	host := func(s *Service) any { return s.FetchDashboardData(nil)["hosts"].([]map[string]any)[0]["name"] }
	service := func(s *Service) any {
		for _, bucket := range s.FetchHubHealth() {
			if rows, _ := bucket["not_running"].([]map[string]any); len(rows) > 0 {
				return rows[0]["name"]
			}
		}
		return nil
	}
	s.Cache.Rotate()
	if ha, hb := host(a), host(b); ha == hb {
		t.Errorf("B was given A's hosts: %v", hb)
	}
	if sa, sb := service(a), service(b); sa == sb {
		t.Errorf("B was given A's services: %v", sb)
	}
}

// Each read that first-seen records are kept from says when it was made; one
// that does not would never start a record.
func TestReadsSayWhenTheyWereMade(t *testing.T) {
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cubejs/v1/query" {
			w.Write([]byte(`{"result":{"data":[]}}`))
			return
		}
		writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
	})
	for name, res := range map[string]map[string]any{
		"data":        asMap(s.FetchDashboardData(nil)["_totals"]),
		"services":    s.FetchHubHealth()[0],
		"connections": s.FetchConnectorHealth(context.Background()),
		"metrics":     s.FetchHostMetrics(context.Background()),
		"setup":       s.BestPractices(context.Background()),
	} {
		if at, _ := res[ReadAt].(float64); at == 0 {
			t.Errorf("%s: no read time in %v", name, res)
		}
	}
}
