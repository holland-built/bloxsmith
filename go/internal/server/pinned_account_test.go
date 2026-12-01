package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/demo"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

// A request's calls use the credential it was pinned to when it arrived, so
// every account check it makes must be about that credential's account. These
// switch the account after the pin and before the handler's check.

// authSeen records the Authorization of every call that reaches Infoblox.
type authSeen struct {
	mu   sync.Mutex
	vals []string
}

func (a *authSeen) list() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.vals...)
}

func pinnedDeps(t *testing.T) (*Deps, *fakeTenant, *authSeen) {
	t.Helper()
	d, f, _ := newDeskDeps(t)
	seen := &authSeen{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.mu.Lock()
		seen.vals = append(seen.vals, r.Header.Get("Authorization"))
		seen.mu.Unlock()
		f.handler(w, r)
	}))
	t.Cleanup(srv.Close)
	d.Auth = rest.NewAuth("Token A", nil)
	d.Rest = rest.New(srv.URL, d.Auth)
	d.Edit = edit.New(d.Rest)
	return d, f, seen
}

// pinThen pins the request, then runs during, then the handler.
func pinThen(d *Deps, method, path, body string, during func(), h http.HandlerFunc) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr, r.Host = "127.0.0.1:12345", "localhost:8080"
	rr := httptest.NewRecorder()
	d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		during()
		h(w, r)
	})).ServeHTTP(rr, r)
	return rr
}

func pinnedRun() runs.Run {
	return runs.Run{ID: "r-1", Tenant: "env/-", Status: runs.Built, Created: "2026-11-20T00:00:00Z",
		Objects: []runs.Object{{ID: "ipam/address/a-1", Kind: "address", Label: "10.7.0.4", State: runs.Created}}}
}

// Pinned to B, switched back to A before the check: the calls would go to B,
// whose 404 would mark A's item gone.
func TestPinnedAccount_SwitchedBackBeforeTheCheckIsRefused(t *testing.T) {
	for _, tc := range []struct{ name, method, path, body string }{
		{"remove preview", "POST", "/api/desk/remove", `{"run":"r-1","dry":true}`},
		{"remove", "POST", "/api/desk/remove", `{"run":"r-1","dry":false}`},
		{"delete preview", "POST", "/api/made/delete", `{"kind":"address","id":"ipam/address/a-1","dry":true}`},
		{"delete", "POST", "/api/made/delete", `{"kind":"address","id":"ipam/address/a-1","dry":false}`},
		{"demo tear down preview", "GET", "/api/teardown/demo/stream?dry=1&change=" + demoChange, ""},
		{"demo tear down", "GET", "/api/teardown/demo/stream?dry=0&change=" + demoChange, ""},
		{"demo remove preview", "POST", "/api/desk/remove", `{"demo_change":"` + demoChange + `","dry":true}`},
		{"demo remove", "POST", "/api/desk/remove", `{"demo_change":"` + demoChange + `","dry":false}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, _, seen := pinnedDeps(t)
			v := demoDeps(t)
			d.Vault, d.Audit = v.Vault, v.Audit
			before := pinnedRun()
			if err := d.ledger().Add(before); err != nil {
				t.Fatal(err)
			}
			if err := d.demoStore().Save(&demo.Run{Change: demoChange, Status: "failed", Tenant: "env/-"}); err != nil {
				t.Fatal(err)
			}
			h := map[string]http.HandlerFunc{"/api/desk/remove": d.body(d.deskRemove), "/api/made/delete": d.body(d.madeDelete)}[tc.path]
			if h == nil {
				h = d.demoTeardownStream
			}
			d.Auth.SetOverride("Bearer B")
			rr := pinThen(d, tc.method, tc.path, tc.body, func() { d.Auth.SetOverride("") }, h)
			if !strings.Contains(rr.Body.String(), "annot tell which") || (tc.method == "POST" && rr.Code != 409) {
				t.Errorf("%d %s, want refused because the account is not known", rr.Code, rr.Body.String())
			}
			if got := seen.list(); len(got) != 0 {
				t.Errorf("calls reached Infoblox as %v, want none", got)
			}
			if got := onlyRun(t, d); !reflect.DeepEqual(got, before) {
				t.Errorf("run = %+v, want it unchanged", got)
			}
			if got, _ := d.demoStore().Load(demoChange); got.Status != "failed" {
				t.Errorf("demo = %+v, want it unchanged", got)
			}
		})
	}
}

// Pinned to A, switched away before the check: A's request finishes on A.
func TestPinnedAccount_SwitchedAwayBeforeTheCheckStaysOnItsAccount(t *testing.T) {
	for _, tc := range []struct{ name, path, body string }{
		{"remove preview", "/api/desk/remove", `{"run":"r-1","dry":true}`},
		{"remove", "/api/desk/remove", `{"run":"r-1","dry":false}`},
		{"delete preview", "/api/made/delete", `{"kind":"address","id":"ipam/address/a-1","dry":true}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, f, seen := pinnedDeps(t)
			f.exists["ipam/address/a-1"] = true
			if err := d.ledger().Add(pinnedRun()); err != nil {
				t.Fatal(err)
			}
			h := d.body(d.deskRemove)
			if tc.path == "/api/made/delete" {
				h = d.body(d.madeDelete)
			}
			rr := pinThen(d, "POST", tc.path, tc.body, func() { d.Auth.SetOverride("Bearer B") }, h)
			if rr.Code != 200 {
				t.Errorf("%d %s, want 200", rr.Code, rr.Body.String())
			}
			got := seen.list()
			if len(got) == 0 {
				t.Error("no call reached Infoblox")
			}
			for _, a := range got {
				if a != "Token A" {
					t.Errorf("a call went out as %q, want Token A", a)
				}
			}
		})
	}
}

// What a request makes is recorded on the account its calls went to, and a
// demo build or teardown started by it carries that account and its key.
func TestPinnedAccount_RecordsUseThePinnedAccount(t *testing.T) {
	d, _, _ := pinnedDeps(t)
	d.Vault = demoDeps(t).Vault
	pinThen(d, "POST", "/api/dns/records", "", func() { d.Auth.SetOverride("Bearer B") }, func(w http.ResponseWriter, r *http.Request) {
		d.recordMade(r, "dns", "a name", []runs.Object{{ID: "dns/record/r-1", Kind: "dns_record", State: runs.Created}}, "", true)
		dm, why := d.demoFor(r)
		if dm.Account != "env/-" || dm.Key != "A" || why != "" {
			t.Errorf("demo account %q key %q (%s), want env/- and A", dm.Account, dm.Key, why)
		}
	})
	if got := onlyRun(t, d); got.Tenant != "env/-" {
		t.Errorf("recorded on %q, want env/-", got.Tenant)
	}
	// And a build started on B, switched back to A, is not recorded on A.
	d.Auth.SetOverride("Bearer B")
	pinThen(d, "POST", "/api/dns/records", "", func() { d.Auth.SetOverride("") }, func(w http.ResponseWriter, r *http.Request) {
		if dm, _ := d.demoFor(r); dm.Account != "" {
			t.Errorf("demo account %q, want none", dm.Account)
		}
	})
}

// A page read is not resolved when it arrives, so it is checked when asked.
func TestPinnedAccount_AReadPinnedElsewhereIsUnknown(t *testing.T) {
	d, _, _ := pinnedDeps(t)
	d.Auth.SetOverride("Bearer B")
	rr := pinThen(d, "GET", "/api/desk/runs", "", func() { d.Auth.SetOverride("") }, d.deskRuns)
	if got := decodeBody(t, rr)["tenant"]; got != "" {
		t.Errorf("tenant = %v, want none", got)
	}
}

// onFirstRead runs fn when the body is first read, which the write lock does
// after the request was pinned.
type onFirstRead struct {
	io.Reader
	fn func()
}

func (o *onFirstRead) Read(p []byte) (int, error) {
	if o.fn != nil {
		o.fn()
		o.fn = nil
	}
	return o.Reader.Read(p)
}

// The write lock too: pinned to an account nobody opened for writing, switched
// to one that is open before the lock looks.
func TestPinnedAccount_WriteLockChecksThePinnedAccount(t *testing.T) {
	h, d, hits := lockedTestServer(t)
	d.Edit = edit.New(d.Rest)
	d.StateDir = t.TempDir()
	home, _ := d.writeIdentity()
	d.Vault.SetWritable(home, true)
	swap := func(id string) {
		if res, err := d.Account.SwitchAccount(id); err != nil || res["ok"] != true {
			t.Fatalf("switch to %s: %v %v", id, res, err)
		}
	}
	swap("acct-here")
	r := lockReq("POST", "/api/desk/remove")
	body := `{"run":"r-1","dry":false}`
	r.Body, r.ContentLength = io.NopCloser(&onFirstRead{strings.NewReader(body), func() { swap("acct-home") }}), int64(len(body))
	before := *hits
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, r)
	if rr.Code != http.StatusForbidden || !strings.HasSuffix(anyStr(bodyOf(t, rr)["tenant"]), "/acct-here") {
		t.Errorf("%d %s, want 403 naming the account the request is pinned to", rr.Code, rr.Body.String())
	}
	if *hits != before {
		t.Errorf("%d calls reached Infoblox, want none", *hits-before)
	}
}

// Pinned with no key, then a key arrives: the calls would use the new key, so
// this request's account is not known.
func TestPinnedAccount_NoKeyWhenPinnedIsUnknown(t *testing.T) {
	d, _, seen := pinnedDeps(t)
	before := pinnedRun()
	if err := d.ledger().Add(before); err != nil {
		t.Fatal(err)
	}
	d.Auth.SetFallback("")
	rr := pinThen(d, "POST", "/api/desk/remove", `{"run":"r-1","dry":false}`, func() { d.Auth.SetFallback("Token C") }, d.body(d.deskRemove))
	if got := onlyRun(t, d); rr.Code != 409 || len(seen.list()) != 0 || !reflect.DeepEqual(got, before) {
		t.Errorf("%d %s, calls %v, run %+v, want 409 and nothing changed", rr.Code, rr.Body.String(), seen.list(), got)
	}
}
