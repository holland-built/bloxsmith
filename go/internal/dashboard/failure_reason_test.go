package dashboard

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

// refusedService is a tenant whose user lacks the ib-mcp-server-user group:
// every MCP call, the handshake included, and the Cube.js endpoint answer
// HTTP 403 "Authorization denied". The panels must say why, not just fail.
func refusedService(t *testing.T) *Service {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":{"code":-32600,"message":"Authorization denied"}}`))
	}))
	t.Cleanup(srv.Close)
	return &Service{Mcp: mcp.New(srv.URL+"/mcp", func() string { return "Token k" }), Cache: cache.New()}
}

func wantGroupNamed(t *testing.T, what, got string) {
	t.Helper()
	if !strings.Contains(got, "ib-mcp-server-user") || !strings.Contains(got, "PTCI-4674") {
		t.Errorf("%s: want the missing group and ticket named, got %q", what, got)
	}
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

func TestRefusedCallsNameTheMissingGroup(t *testing.T) {
	ctx := context.Background()
	s := refusedService(t)

	wantGroupNamed(t, "asset inventory", str(s.assetInventoryUncached(ctx, AssetQuery{Sort: "name", Dir: "asc"})["reason"]))
	wantGroupNamed(t, "asset filters", str(s.assetFiltersUncached(ctx)["reason"]))
	wantGroupNamed(t, "asset detail", str(s.assetDetailUncached(ctx, "cq-1")["reason"]))
	wantGroupNamed(t, "IQ actions list", str(s.FetchActions(ctx)["unavailable"]))
	wantGroupNamed(t, "IQ action detail", str(s.GetAction(ctx, "a1")["unavailable"]))
	wantGroupNamed(t, "threat lookup", str(s.ThreatLookup(ctx, "example.com")["reason"]))
	wantGroupNamed(t, "ask: search_entity", s.RunAITool(ctx, "search_entity", map[string]any{"query": "example.com"}))
	// Block and Unblock fall back to the API when the MCP refuses
	// (security_verify_test.go), so they are not here.
}

// A Block or Unblock whose approval reply never arrives may already have
// landed. It must not read "rejected" (the Security tab's wording for "nothing
// applied, safe to retry") next to a Retry button, and the API must not send
// it again; it reads "unverified", which asks the person to re-check first.
func TestATimedOutBlockIsUnverifiedNotRejected(t *testing.T) {
	var apiWrites int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/mcp" {
			if r.Method != http.MethodGet {
				atomic.AddInt32(&apiWrites, 1)
			}
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		var req struct {
			Method string `json:"method"`
			ID     int    `json:"id"`
			Params struct {
				Name string         `json:"name"`
				Args map[string]any `json:"arguments"`
			} `json:"params"`
		}
		_ = json.Unmarshal(raw, &req)
		w.Header().Set("Content-Type", "application/json")
		switch {
		case req.Method == "initialize":
			w.Header().Set("Mcp-Session-Id", "s1")
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":` + itoa(req.ID) + `,"result":{}}`))
		case req.Params.Name == "infoblox-portal_make_patch_request":
			var fields []map[string]any
			for k, v := range req.Params.Args["body"].(map[string]any) {
				b, _ := json.Marshal(v)
				fields = append(fields, map[string]any{"label": k, "value": string(b)})
			}
			b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": map[string]any{
				"content": []any{}, "structuredContent": map[string]any{"instance_id": "i1", "fields": fields}}})
			_, _ = w.Write(b)
		case req.Method == "tools/call":
			<-r.Context().Done()
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	t.Cleanup(srv.Close)
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil)).WithRouter(mcp.NewRouter(srv.URL + "/mcp"))}

	for name, call := range map[string]func(context.Context) map[string]any{
		"block":   func(c context.Context) map[string]any { return s.BlockDomain(c, "bad.example.com", "list-1") },
		"unblock": func(c context.Context) map[string]any { return s.UnblockDomain(c, "bad.example.com", "list-1") },
	} {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		res := call(ctx)
		cancel()
		if res["outcome"] != "unverified" {
			t.Fatalf("%s: outcome = %v, want unverified (the write may have landed); error: %v", name, res["outcome"], res["error"])
		}
		if !strings.Contains(str(res["error"]), "refresh and re-check") {
			t.Errorf("%s: want the error to ask for a re-check, got %q", name, str(res["error"]))
		}
	}
	if n := atomic.LoadInt32(&apiWrites); n != 0 {
		t.Fatalf("an unanswered approval must never be sent again by the API, got %d API writes", n)
	}
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}
