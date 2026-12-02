package dashboard

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

// A request's copy of the service sends its MCP calls (Block domain, cube
// reads, search) with the key the request was pinned to, even after the shared
// slot moved to another account. Before, Service.Mcp read the live slot.
func TestWithPinsTheMCPToTheRequestsKey(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Header.Get("Authorization"))
		mu.Unlock()
		w.WriteHeader(http.StatusForbidden)
	}))
	defer srv.Close()

	active := "Token A"
	auth := rest.NewAuth("", func() string { mu.Lock(); defer mu.Unlock(); return active })
	router := mcp.NewRouter(srv.URL + "/mcp")
	s := New(rest.New(srv.URL, auth), cache.New())
	s.Mcp = mcp.New(srv.URL+"/mcp", auth.Value)
	s.McpFor = router.ClientFor

	reqA := s.With(s.Rest.Pin())
	mu.Lock()
	active = "Token B"
	mu.Unlock()
	_ = reqA.Mcp.Initialize(context.Background())

	mu.Lock()
	defer mu.Unlock()
	if len(seen) == 0 {
		t.Fatal("no MCP call was made")
	}
	for _, a := range seen {
		if a != "Token A" {
			t.Fatalf("request A's MCP call carried %q, want its own key", a)
		}
	}
}
