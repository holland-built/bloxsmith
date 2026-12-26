package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/config"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

const viewsPath = "/api/ddi/v1/dns/view"

// viaUpstream plays the Infoblox API and the Infoblox MCP. refuse makes the
// MCP answer 403 to everything, as for an account without MCP permission.
func viaUpstream(t *testing.T, refuse *atomic.Bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/mcp" {
			_, _ = w.Write([]byte(`{"results":[{"id":"api"}]}`))
			return
		}
		if refuse.Load() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var req struct {
			ID     *int   `json:"id"`
			Method string `json:"method"`
			Params struct {
				Name string `json:"name"`
			} `json:"params"`
		}
		_ = json.Unmarshal(body, &req)
		if req.ID == nil {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		text := `{"table_name":"views.parquet","row_count":1}`
		switch req.Params.Name {
		case "infoblox-portal_query_stored_data":
			text = `{"columns":["id"],"data":[["mcp"]]}`
		case "infoblox-portal_app_ping":
			text = `{"ok":true}`
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": *req.ID,
			"result": map[string]any{"content": []map[string]any{{"text": text}}}})
	}))
	t.Cleanup(srv.Close)
	return srv
}

// viaDeps is a Deps with the MCP router wired as main.go wires it, and no AI
// provider at all: the MCP needs only the Infoblox key.
func viaDeps(srv *httptest.Server) *Deps {
	router := mcp.NewRouter(srv.URL + "/mcp").WithChecked(viewsPath)
	rc := rest.New(srv.URL, rest.NewAuth("Token test", nil)).WithRouter(router)
	ds := dashboard.New(rc, cache.New())
	ds.Mcp = mcp.New(srv.URL+"/mcp", func() string { return "Token test" })
	ds.McpFor = router.ClientFor
	return &Deps{Cfg: &config.Config{Port: "8080"}, Rest: rc, Dashboard: ds}
}

func viaOf(t *testing.T, rr *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode %q: %v", rr.Body.String(), err)
	}
	v, _ := m["_via"].(map[string]any)
	if v == nil {
		t.Fatalf("the reply must carry _via, got %s", rr.Body.String())
	}
	if rr.Header().Get(ViaHeader) == "" {
		t.Fatalf("the reply must carry the %s header", ViaHeader)
	}
	return v
}

// A reply says which way its data came, and still says so when it is served
// without making the call again (from the cache). No AI key is configured.
func TestRepliesSayWhichWayTheirDataCame(t *testing.T) {
	var refuse atomic.Bool
	srv := viaUpstream(t, &refuse)
	d := viaDeps(srv)
	if d.AI != nil {
		t.Fatal("this test runs with no AI provider")
	}
	calls := 0
	h := d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls == 0 {
			_, _, _ = d.restFor(r).GetEx(viewsPath, nil)
		}
		calls++
		d.json(w, r, 200, map[string]any{"ok": true})
	}))

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/views-test", nil))
	if v := viaOf(t, rr); v["mcp"] != float64(1) || v["api"] != float64(0) {
		t.Fatalf("want used=mcp, got %v", v)
	}

	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/views-test", nil))
	if v := viaOf(t, rr); v["mcp"] != float64(1) {
		t.Fatalf("a reply served without a new call must repeat the last answer, got %v", v)
	}
}

// Test MCP clears the remembered refusal, asks again, and says how it went.
func TestMCPTestButtonClearsTheMemory(t *testing.T) {
	var refuse atomic.Bool
	refuse.Store(true)
	srv := viaUpstream(t, &refuse)
	d := viaDeps(srv)
	h := d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/mcp/test" {
			d.mcpTest(w, r)
			return
		}
		_, _, _ = d.restFor(r).GetEx(viewsPath, nil)
		d.json(w, r, 200, map[string]any{})
	}))

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/x", nil))
	if v := viaOf(t, rr); v["why"] != "this account doesn't have MCP permission" {
		t.Fatalf("want the permission reason, got %v", v)
	}
	key := d.Dashboard.McpFor("Token test")
	if key.Skip(1) == "" {
		t.Fatal("the refusal must be remembered before the test")
	}

	refuse.Store(false)
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/mcp/test", nil))
	var got map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &got)
	if got["ok"] != true {
		t.Fatalf("want the MCP to answer the test, got %s", rr.Body.String())
	}
	if w := key.Skip(1); w != "" {
		t.Fatalf("Test MCP must clear the memory, still skipping: %q", w)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/x", nil))
	if v := viaOf(t, rr); v["mcp"] != float64(1) {
		t.Fatalf("after the test the MCP must be used again, got %v", v)
	}
}

// A builder that drops Write's error says "outcome unknown" for every failed
// write. A turned-down approval form and an unclear one each reach the screen
// in their own words instead.
func TestMCPWriteEndingsReachTheScreenInTheirOwnWords(t *testing.T) {
	for _, err := range []error{rest.ErrFormDiffers, rest.ErrWriteUnclear, rest.ErrApprovalMayWait} {
		var refuse atomic.Bool
		d := viaDeps(viaUpstream(t, &refuse))
		h := d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			c := d.restFor(r).WithRouter(endedWrites{err}).WithMCPWrites(r.Context())
			_, st, _ := c.Write("POST", "/api/ddi/v1/dns/record", map[string]any{"type": "A"}, nil)
			d.json(w, r, 502, map[string]any{"ok": false, "error": rest.OutcomeUnknown, "status": st})
		}))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("POST", "/api/dns/records", nil))
		var got map[string]any
		_ = json.Unmarshal(rr.Body.Bytes(), &got)
		if got["error"] != err.Error() {
			t.Fatalf("want %q on screen, got %v", err.Error(), got["error"])
		}
	}
}

// endedWrites is an MCP whose every write ends with err.
type endedWrites struct{ err error }

func (e endedWrites) Read(context.Context, string, string, map[string]string, string) (any, bool, string) {
	return nil, false, "not used"
}

func (e endedWrites) Write(context.Context, string, string, string, any, map[string]string,
	func(string) (any, int, error)) (any, int, error, bool, string) {
	return nil, 0, e.err, true, ""
}

// The line beside each write button asks which way a write would go before it
// is pressed: the MCP, or the API with the reason once the MCP has refused.
func TestWriteStatusSaysWhichWayAWriteWouldGo(t *testing.T) {
	var refuse atomic.Bool
	srv := viaUpstream(t, &refuse)
	d := viaDeps(srv)
	h := d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/mcp/write-status" {
			d.mcpWriteStatus(w, r)
			return
		}
		_, _, _ = d.restFor(r).GetEx(viewsPath, nil)
		d.json(w, r, 200, map[string]any{})
	}))
	status := func() map[string]any {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/mcp/write-status", nil))
		var got map[string]any
		_ = json.Unmarshal(rr.Body.Bytes(), &got)
		return got
	}
	if got := status(); got["mcp"] != true || got["why"] != "" {
		t.Fatalf("a fresh account writes through the MCP first, got %v", got)
	}
	refuse.Store(true)
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/x", nil))
	if got := status(); got["mcp"] != false || got["why"] != "this account doesn't have MCP permission" {
		t.Fatalf("after a refusal the write goes by the API with the reason, got %v", got)
	}
}

// The palette's record lookup (GET /api/search/dns?q=…&brief=1) is read
// through the MCP first, like every other read: it asks for one short list
// with no page totals, which the MCP can answer. The search page's own
// lookup still needs the total, so it says why it used the API.
func TestPaletteRecordLookupTriesTheMCPFirst(t *testing.T) {
	var refuse atomic.Bool
	srv := viaUpstream(t, &refuse)
	d := viaDeps(srv)
	d.Rest = d.Rest.WithRouter(mcp.NewRouter(srv.URL+"/mcp").WithChecked("/api/ddi/v1/dns/record"))
	h := d.withPinnedTenant(http.HandlerFunc(d.searchDNS))

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/search/dns?q=fileshare&brief=1", nil))
	if v := viaOf(t, rr); v["mcp"] != float64(1) || v["api"] != float64(0) {
		t.Fatalf("the palette lookup must go through the MCP, got %v (%s)", v, rr.Body.String())
	}
	var body map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &body)
	if body["availability"] != "ok" {
		t.Fatalf("want availability ok, got %s", rr.Body.String())
	}

	refuse.Store(true)
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/search/dns?q=other&brief=1", nil))
	if v := viaOf(t, rr); v["api"] != float64(1) || v["why"] == "" {
		t.Fatalf("a fallback must say why, got %v", v)
	}
}
