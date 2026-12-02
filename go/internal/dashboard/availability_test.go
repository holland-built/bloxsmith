package dashboard

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
)

// A failed read and a genuinely empty one must not look the same to the page:
// availability is "error" for the first and "ok" for the second.

func mcpOnlyService(t *testing.T, h http.HandlerFunc) *Service {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return &Service{Cache: cache.New(), Mcp: mcp.New(srv.URL, func() string { return "Bearer test" })}
}

func wantAvailability(t *testing.T, got map[string]any, want string) {
	t.Helper()
	if got["availability"] != want {
		t.Fatalf("availability = %v, want %q; %v", got["availability"], want, got)
	}
}

// A 404 on the MCP handshake means the list was never read.
func TestFetchActions_FailedReadIsAnError(t *testing.T) {
	s := mcpOnlyService(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	})
	wantAvailability(t, s.FetchActions(context.Background()), "error")
}

func TestFetchActions_GenuineEmptyIsNotAnError(t *testing.T) {
	f := &fakeMCP{listPages: map[float64]map[string]any{
		0: {"success": true, "actions": []any{},
			"pagination": map[string]any{"limit": float64(actionsPageSize), "offset": float64(0), "has_more": false}},
	}}
	s := mcpOnlyService(t, f.handler(t))
	wantAvailability(t, s.FetchActions(context.Background()), "ok")
}

// Decodes fine but matches no search shape the client knows.
func TestThreatLookup_FailedReadIsAnError(t *testing.T) {
	f := &fakeMCP{searchRawText: `{"unexpected":"shape"}`}
	s := mcpOnlyService(t, f.handler(t))
	wantAvailability(t, s.ThreatLookup(context.Background(), "acme"), "error")
}

func TestThreatLookup_GenuineEmptyIsNotAnError(t *testing.T) {
	f := &fakeMCP{searchRawText: `[]`}
	s := mcpOnlyService(t, f.handler(t))
	wantAvailability(t, s.ThreatLookup(context.Background(), "acme"), "ok")
}
