package mcp

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/rest"
	"bloxsmith/internal/via"
)

// fakeInfoblox is one test server playing both sides: the Infoblox API at
// /api/... and the Infoblox MCP at /mcp. mcpMode picks how the MCP behaves.
type fakeInfoblox struct {
	apiCalls, mcpCalls int32
	mcpMode            string // "" answers, "403" refuses, "slow" sleeps past ReadDeadline
	mu                 sync.Mutex
	mcpAuth            []string
}

const subnetPath = "/api/ddi/v1/ipam/subnet"

func (f *fakeInfoblox) start(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/mcp" {
			atomic.AddInt32(&f.apiCalls, 1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"results":[{"id":"api-1"}]}`))
			return
		}
		atomic.AddInt32(&f.mcpCalls, 1)
		f.mu.Lock()
		f.mcpAuth = append(f.mcpAuth, r.Header.Get("Authorization"))
		f.mu.Unlock()
		switch f.mcpMode {
		case "403":
			w.WriteHeader(http.StatusForbidden)
			return
		case "slow":
			select {
			case <-r.Context().Done():
			case <-time.After(2 * time.Second):
			}
			return
		}
		var req struct {
			Method string `json:"method"`
			Params struct {
				Name string         `json:"name"`
				Args map[string]any `json:"arguments"`
			} `json:"params"`
		}
		_ = json.Unmarshal(body, &req)
		reply := func(result any) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": requestID(body), "result": result})
		}
		text := func(s string) map[string]any { return map[string]any{"content": []map[string]any{{"text": s}}} }
		switch {
		case req.Method == "initialize":
			w.Header().Set("Mcp-Session-Id", "s1")
			reply(map[string]any{})
		case req.Method != "tools/call":
			w.WriteHeader(http.StatusAccepted)
		case req.Params.Name == "infoblox-portal_make_get_request":
			if req.Params.Args["endpoint"] == "/dns/auth_zone/abc/dnssec_key_status" && req.Params.Args["service_name"] == "DnsConfig" {
				reply(text(f.mcpMode))
				return
			}
			if req.Params.Args["service_name"] != "Ipamsvc" || req.Params.Args["endpoint"] != "/ipam/subnet" {
				t.Errorf("want Ipamsvc /ipam/subnet, got %v", req.Params.Args)
			}
			reply(text(`{"table_name":"ipamsvc_subnet.parquet","row_count":2}`))
		case req.Params.Name == "infoblox-portal_query_stored_data":
			if req.Params.Args["sql_query"] == `SELECT * FROM "zone.parquet" LIMIT 100 OFFSET 0` {
				reply(text(`{"columns":["aggregate_key_statuses"],"data":[[[{"type":"KSK","key_id":17,"status":"ACTIVE"}]]]}`))
				return
			}
			reply(text(`{"columns":["id","address"],"data":[["mcp-1","10.0.0.0"],["mcp-2","10.0.1.0"]]}`))
		case req.Params.Name == "infoblox-portal_app_ping":
			reply(text(`{"ok":true}`))
		default:
			t.Errorf("unexpected tool %q", req.Params.Name)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func routedClient(srv *httptest.Server, key string, checked ...string) (*rest.Client, *via.Trace) {
	tr := via.New()
	c := rest.New(srv.URL, rest.NewAuth(key, nil)).
		WithRouter(NewRouter(srv.URL + "/mcp").WithChecked(checked...)).
		WithTrace(tr)
	return c, tr
}

func firstID(t *testing.T, body any) any {
	t.Helper()
	rows := rest.Unwrap(body)
	if len(rows) == 0 {
		t.Fatalf("no rows in %v", body)
	}
	return rows[0].(map[string]any)["id"]
}

// A read on the checked list goes to the MCP, comes back shaped as the API's
// reply, and the trace says the MCP answered.
func TestRouterCheckedReadGoesToTheMCP(t *testing.T) {
	f := &fakeInfoblox{}
	srv := f.start(t)
	c, tr := routedClient(srv, "Token a", subnetPath)

	body, status, err := c.GetEx(subnetPath, map[string]string{"_limit": "100"})
	if err != nil || status != 200 || firstID(t, body) != "mcp-1" || len(rest.Unwrap(body)) != 2 {
		t.Fatalf("want the MCP's two rows, got %v %d %v", body, status, err)
	}
	if f.apiCalls != 0 {
		t.Fatalf("the API must not be asked when the MCP answers, got %d calls", f.apiCalls)
	}
	if s := tr.Summary(); s == nil || s.MCP != 1 || s.API != 0 {
		t.Fatalf("want used=mcp, got %+v", s)
	}
	rows, err := c.GetStrict(subnetPath, map[string]string{"_limit": "100"})
	if err != nil || len(rows) != 2 {
		t.Fatalf("GetStrict must take the MCP's rows too, got %v %v", rows, err)
	}
}

// A 403 falls back to the API with the permission wording, and is remembered:
// the second read does not ask the MCP at all.
func TestRouter403FallsBackAndIsRemembered(t *testing.T) {
	f := &fakeInfoblox{mcpMode: "403"}
	srv := f.start(t)
	c, tr := routedClient(srv, "Token a", subnetPath)

	body, _, err := c.GetEx(subnetPath, nil)
	if err != nil || firstID(t, body) != "api-1" {
		t.Fatalf("want the API's row, got %v %v", body, err)
	}
	if s := tr.Summary(); s == nil || s.API != 1 || s.Why != via.Denied {
		t.Fatalf("want the permission reason, got %+v", s)
	}
	if via.Denied != "this account doesn't have MCP permission" {
		t.Fatalf("the words on screen changed: %q", via.Denied)
	}
	asked := atomic.LoadInt32(&f.mcpCalls)
	if _, _, err := c.GetEx(subnetPath, nil); err != nil {
		t.Fatal(err)
	}
	if got := atomic.LoadInt32(&f.mcpCalls); got != asked {
		t.Fatalf("a 403 must be remembered for the key: the MCP was asked again (%d then %d)", asked, got)
	}
	// Another key is another account: it is asked.
	other, _ := routedClient(srv, "Token b", subnetPath)
	_, _, _ = other.GetEx(subnetPath, nil)
	if atomic.LoadInt32(&f.mcpCalls) == asked {
		t.Fatal("one account's refusal must not stop another account's MCP calls")
	}
}

func shortDeadline(t *testing.T) {
	old := ReadDeadline
	ReadDeadline = 100 * time.Millisecond
	t.Cleanup(func() { ReadDeadline = old })
}

// A timeout falls back with "didn't answer".
func TestRouterTimeoutFallsBackAsDidntAnswer(t *testing.T) {
	shortDeadline(t)
	f := &fakeInfoblox{mcpMode: "slow"}
	srv := f.start(t)
	c, tr := routedClient(srv, "Token a", subnetPath)

	start := time.Now()
	body, _, err := c.GetEx(subnetPath, nil)
	if err != nil || firstID(t, body) != "api-1" {
		t.Fatalf("want the API's row, got %v %v", body, err)
	}
	if d := time.Since(start); d > time.Second {
		t.Fatalf("the MCP's deadline must bound the wait, took %s", d)
	}
	if s := tr.Summary(); s == nil || s.Why != via.Quiet || via.Quiet != "the MCP didn't answer" {
		t.Fatalf("want %q, got %+v", via.Quiet, s)
	}
}

// Three timeouts in a row skip the MCP for two minutes, then it is asked again.
func TestRouterThreeTimeoutsSkipTheMCPForTwoMinutes(t *testing.T) {
	shortDeadline(t)
	now := time.Now()
	clock = func() time.Time { return now }
	t.Cleanup(func() { clock = time.Now })
	f := &fakeInfoblox{mcpMode: "slow"}
	srv := f.start(t)
	c, _ := routedClient(srv, "Token a", subnetPath)

	for i := 0; i < 3; i++ {
		_, _, _ = c.GetEx(subnetPath, nil)
	}
	asked := atomic.LoadInt32(&f.mcpCalls)
	_, _, _ = c.GetEx(subnetPath, nil)
	if got := atomic.LoadInt32(&f.mcpCalls); got != asked {
		t.Fatalf("after three timeouts the MCP must be skipped, but it was asked (%d then %d)", asked, got)
	}
	now = now.Add(quietFor + time.Second)
	_, _, _ = c.GetEx(subnetPath, nil)
	if atomic.LoadInt32(&f.mcpCalls) == asked {
		t.Fatal("after two minutes the MCP must be asked again")
	}
}

// Reads the MCP cannot do, or that are not on the checked list, use the API
// and say why, without asking the MCP.
func TestRouterUnsuitableReadsUseTheAPIWithTheirReason(t *testing.T) {
	f := &fakeInfoblox{}
	srv := f.start(t)
	cases := []struct {
		name    string
		read    func(c *rest.Client)
		checked bool
		want    string
	}{
		{"not on the checked list", func(c *rest.Client) { _, _, _ = c.GetEx(subnetPath, nil) }, false, via.NotChecked},
		{"nested-field filter", func(c *rest.Client) {
			_, _, _ = c.GetEx(subnetPath, map[string]string{"_filter": `dhcp_config.lease_time > 60 and name == 'a.b'`})
		}, true, via.NestedField},
		{"tag filter", func(c *rest.Client) { _, _, _ = c.GetEx(subnetPath, map[string]string{"_tfilter": `site=="x"`}) }, true, via.TagFilter},
		{"too many rows", func(c *rest.Client) { _, _, _ = c.GetEx(subnetPath, map[string]string{"_limit": "5000"}) }, true, via.TooMany},
		{"needs the ETag", func(c *rest.Client) { _, _, _, _ = c.GetETag(subnetPath, nil) }, true, via.NeedsETag},
		{"needs page totals", func(c *rest.Client) { _, _, _ = c.GetPageStrict(subnetPath, nil) }, true, via.NeedsPages},
		{"no MCP service", func(c *rest.Client) { _, _, _ = c.GetEx("/api/nowhere/v1/thing", nil) }, true, via.NoService},
	}
	for _, tc := range cases {
		checked := []string{}
		if tc.checked {
			checked = append(checked, subnetPath, "/api/nowhere/v1/thing")
		}
		c, tr := routedClient(srv, "Token a", checked...)
		tc.read(c)
		if s := tr.Summary(); s == nil || s.API != 1 || s.Why != tc.want {
			t.Errorf("%s: want API because %q, got %+v", tc.name, tc.want, s)
		}
	}
	if f.mcpCalls != 0 {
		t.Fatalf("none of these may ask the MCP, got %d calls", f.mcpCalls)
	}
	// A filter on top-level fields is fine, quoted dots included.
	if paramsWhy(map[string]string{"_filter": `name == 'a.b' and address == "10.0.0.0"`}) != "" {
		t.Fatal("a top-level filter with dots inside quotes must go to the MCP")
	}
}

// Each MCP call carries the key of the request it serves: a request pinned to
// account A sends A's key even after the shared slot moved to account B.
func TestRouterSendsThePinnedKeyNeverAnother(t *testing.T) {
	f := &fakeInfoblox{}
	srv := f.start(t)
	active := "Token A"
	var mu sync.Mutex
	auth := rest.NewAuth("", func() string { mu.Lock(); defer mu.Unlock(); return active })
	shared := rest.New(srv.URL, auth).WithRouter(NewRouter(srv.URL + "/mcp").WithChecked(subnetPath))

	pinnedA := shared.Pin()
	mu.Lock()
	active = "Token B"
	mu.Unlock()
	pinnedB := shared.Pin()

	_, _, _ = pinnedA.GetEx(subnetPath, nil)
	_, _, _ = pinnedB.GetEx(subnetPath, nil)
	f.mu.Lock()
	defer f.mu.Unlock()
	sawA, sawB := false, false
	for i, a := range f.mcpAuth {
		switch a {
		case "Token A":
			sawA = true
			if sawB {
				t.Fatalf("call %d: request A's call came after B's started; order is wrong", i)
			}
		case "Token B":
			sawB = true
		default:
			t.Fatalf("call %d sent %q", i, a)
		}
	}
	if !sawA || !sawB {
		t.Fatalf("want both keys used, each by its own request: %v", f.mcpAuth)
	}
}

// The gateway's limit is respected by going to the API, not by queueing.
func TestRouterNearTheRateLimitUsesTheAPI(t *testing.T) {
	f := &fakeInfoblox{}
	srv := f.start(t)
	c, tr := routedClient(srv, "Token a", subnetPath)
	tag := credTag(srv.URL+"/mcp", "Token a")
	for i := 0; i < rateCalls; i++ {
		countCall(tag)
	}
	_, _, _ = c.GetEx(subnetPath, nil)
	if s := tr.Summary(); s == nil || s.Why != via.Busy {
		t.Fatalf("want the busy reason, got %+v", s)
	}
	if f.mcpCalls != 0 {
		t.Fatalf("the MCP must not be asked past its limit, got %d", f.mcpCalls)
	}
}

// Forget (Test MCP) clears a remembered refusal, so the MCP is asked again.
func TestForgetClearsTheMemory(t *testing.T) {
	f := &fakeInfoblox{mcpMode: "403"}
	srv := f.start(t)
	c, _ := routedClient(srv, "Token a", subnetPath)
	_, _, _ = c.GetEx(subnetPath, nil)
	m := New(srv.URL+"/mcp", func() string { return "Token a" })
	if m.Skip(1) != via.Denied {
		t.Fatalf("the refusal must be remembered, got %q", m.Skip(1))
	}
	m.Forget()
	if w := m.Skip(1); w != "" {
		t.Fatalf("after Forget the MCP must be asked again, got %q", w)
	}
}

// Writes stay on the API and say why.
func TestWritesRecordTheAPIWithTheApprovalReason(t *testing.T) {
	f := &fakeInfoblox{}
	srv := f.start(t)
	c, tr := routedClient(srv, "Token a", subnetPath)
	_, _, _ = c.Write("POST", subnetPath, map[string]any{"address": "10.0.0.0"}, nil)
	if s := tr.Summary(); s == nil || s.API != 1 || s.Why != via.Write || f.mcpCalls != 0 {
		t.Fatalf("a write must go to the API and say %q, got %+v (mcp calls %d)", via.Write, s, f.mcpCalls)
	}
}

// The service list maps API paths to the MCP's service and endpoint.
func TestLookupService(t *testing.T) {
	for path, want := range map[string][2]string{
		"/api/ddi/v1/ipam/subnet":      {"Ipamsvc", "/ipam/subnet"},
		"/api/ddi/v1/dns/auth_zone":    {"DnsConfig", "/dns/auth_zone"},
		"/api/infra/v1/detail_hosts":   {"Infrastructure", "/detail_hosts"},
		"/api/atcfw/v1/named_lists":    {"Atcfw", "/named_lists"},
		"/api/ddi/v1/ipam/subnet/s-1":  {"Ipamsvc", "/ipam/subnet/s-1"},
		"/api/not-a-service/v1/things": {"", ""},
	} {
		svc, ep := lookupService(path)
		if svc != want[0] || ep != want[1] {
			t.Errorf("%s: want %v, got %s %s", path, want, svc, ep)
		}
	}
}

// Cube.js ranges: the MCP takes the last 30 days, no further back.
func TestCubeWhy(t *testing.T) {
	td := func(dr any) map[string]any {
		return map[string]any{"time_dimensions": []any{map[string]any{"dimension": "C.t", "dateRange": dr}}}
	}
	day := time.Now().Add(-10 * 24 * time.Hour).Format("2006-01-02")
	old := time.Now().Add(-60 * 24 * time.Hour).Format("2006-01-02")
	for _, tc := range []struct {
		opts map[string]any
		want string
	}{
		{nil, ""},
		{td("last 7 days"), ""},
		{td("last 24 hours"), ""},
		{td("last 30 days"), ""},
		{td("last 31 days"), via.LongRange},
		{td("last 400 days"), via.LongRange},
		{td([]any{day, day}), ""},
		{td([]any{old, day}), via.LongRange},
		{td("from " + old + " to " + day), via.LongRange},
		{td("sometime"), via.LongRange},
	} {
		if got := cubeWhy(tc.opts); got != tc.want {
			t.Errorf("%v: want %q, got %q", tc.opts, tc.want, got)
		}
	}
}

func TestZoneKeyRoute(t *testing.T) {
	for _, tc := range []struct {
		reply string
		count int
	}{
		{`{"aggregate_key_statuses":[{"type":"ZSK","key_id":42,"status":"PUBLISHED"}]}`, 1},
		{`{"aggregate_key_statuses":[]}`, 0},
		{`{"results":[{"aggregate_key_statuses":[]}]}`, 0},
		{`{"table_name":"zone.parquet","row_count":1}`, 1},
		{`{"table_name":"keys.parquet","row_count":2}`, -1},
		{`{"host_key_statuses":[]}`, -1},
		{`{"aggregate_key_statuses":[{"key_id":42}]}`, -1},
		{`{"aggregate_key_statuses":[{"type":"KSK","key_id":"42","status":"ACTIVE"}]}`, -1},
	} {
		f := &fakeInfoblox{mcpMode: tc.reply}
		srv := f.start(t)
		tr := via.New()
		c := rest.New(srv.URL, rest.NewAuth("Token zones", nil)).WithRouter(NewRouter(srv.URL + "/mcp")).WithTrace(tr)
		body, _, err := c.GetEx("/api/ddi/v1/dns/auth_zone/abc/dnssec_key_status", nil)
		s := tr.Summary()
		if err != nil || f.mcpCalls == 0 || s == nil {
			t.Fatalf("MCP not tried: %+v %v", s, err)
		}
		if tc.count < 0 {
			if f.apiCalls != 1 || s.API != 1 || s.MCP != 0 {
				t.Errorf("want fallback: %+v", s)
			}
			continue
		}
		keys, ok := body.(map[string]any)["aggregate_key_statuses"].([]any)
		if !ok || len(keys) != tc.count || f.apiCalls != 0 || s.MCP != 1 || s.API != 0 {
			t.Errorf("want MCP aggregate, got %v %+v", body, s)
		}
	}
}
