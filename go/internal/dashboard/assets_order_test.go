package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
)

func TestAssetInventoryOrderKeepsChosenKeyBeforeCqid(t *testing.T) {
	for sortKey, dim := range assetSortDims {
		for _, dir := range []string{"asc", "desc"} {
			t.Run(sortKey+"/"+dir, func(t *testing.T) {
				orders := make(chan string, 1)
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path != "/api/cubejs/v1/query" {
						w.WriteHeader(http.StatusForbidden)
						return
					}
					var body struct{ Query string }
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Error(err)
						w.WriteHeader(400)
						return
					}
					var q struct {
						Dimensions []string
						Order      json.RawMessage
					}
					if err := json.Unmarshal([]byte(body.Query), &q); err != nil {
						t.Error(err)
						w.WriteHeader(400)
						return
					}
					rows := countRows("0")
					if len(q.Dimensions) > 0 {
						orders <- string(q.Order)
						rows = []map[string]any{}
					}
					_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": rows}})
				}))
				defer srv.Close()
				s := &Service{Mcp: mcp.New(srv.URL+"/mcp", func() string { return "Token k" }), Cache: cache.New()}
				got := s.FetchAssetInventory(context.Background(), "", "", sortKey, dir, 1, "")
				if got["availability"] != "ok" {
					t.Fatalf("inventory = %v", got)
				}
				want := fmt.Sprintf("{%q:%q,%q:%q}", dim, dir, assetsCube+".cqid", "asc")
				select {
				case order := <-orders:
					if order != want {
						t.Fatalf("order = %s, want %s", order, want)
					}
				default:
					t.Fatal("no list query sent")
				}
			})
		}
	}
}
