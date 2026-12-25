package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

// Routes that nothing in the app or its AI tools called, removed 2026-12-01.
// Zone copy moved to Proxblox, and the address block template routes went, on 2026-12-24.
var retiredRequests = []struct{ method, path string }{
	{"GET", "/api/ipam/availability"}, {"GET", "/api/sources"}, {"GET", "/api/source/one"}, {"DELETE", "/api/source/one"},
	{"GET", "/api/dns/zone-copy/targets"}, {"POST", "/api/dns/zone-copy/check"},
	{"GET", "/api/dns/zone-copy/stream?zone=example.com"}, {"POST", "/api/dns/zone-copy/remove"},
	{"POST", "/api/provision/block"}, {"POST", "/api/teardown/block"},
	{"GET", "/present.html"}, {"GET", "/present.html?stop=2"},
}

func TestRetiredRoutesStayRemoved(t *testing.T) {
	for _, route := range allRoutes(t) {
		_, path := splitPattern(route)
		if isRetired(concretePath(path)) {
			t.Errorf("%s is registered again", route)
		}
	}
	for _, req := range retiredRequests {
		if !isRetired(strings.Split(req.path, "?")[0]) {
			t.Errorf("%s is not in retiredPaths", req.path)
		}
	}
	// Kept: the one-network stream and Tags on one address block.
	for _, kept := range []string{"/api/provision/stream", "/api/retag/block", "/api/dns/zones", "/api/sourcesx"} {
		if isRetired(kept) {
			t.Errorf("%s is called retired", kept)
		}
	}
}

// The real answer of each retired URL through the whole server, on a writable
// account: 410 with a reason when the vault is open, the vault's own 503 for APIs when
// it is locked, and never a call to Infoblox either way.
func TestRetiredRoutesAnswerGoneAndSendNothing(t *testing.T) {
	for _, locked := range []bool{false, true} {
		_, d, hits := lockedTestServer(t)
		tenant, _ := d.writeIdentity()
		d.Vault.SetWritable(tenant, true)
		d.Vault.SetRequireRef(tenant, false)
		d.Cfg.VaultMode = true
		if locked {
			d.Vault.Lock()
		}
		h := New(d)
		for _, req := range retiredRequests {
			r := lockReq(req.method, req.path)
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, r)
			want := 410
			if locked && strings.HasPrefix(req.path, "/api/") {
				want = 503
			}
			if rr.Code != want {
				t.Errorf("locked=%v %s %s = %d, want %d: %s", locked, req.method, req.path, rr.Code, want, rr.Body.String())
				continue
			}
			if want == 410 {
				var body map[string]any
				if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil || body["error"] != "Bloxsmith no longer does this, so nothing was sent to Infoblox." {
					t.Errorf("%s %s body = %s", req.method, req.path, rr.Body.String())
				}
			}
		}
		if *hits != 0 {
			t.Fatalf("locked=%v: retired routes reached Infoblox %d times", locked, *hits)
		}
	}
}
