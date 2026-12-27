package server

import (
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/edit"
)

// The two answers, written out here and not read from retired.go, so a changed
// sentence fails.
const (
	wantNoLongerDone = "Bloxsmith no longer does this, so nothing was sent to Infoblox."
	wantInProxblox   = "This job is now in Proxblox, so nothing was sent to Infoblox."
)

type retiredRequest struct{ method, path, want string }

// The deletes that went straight to Infoblox by id, with no check and no confirm code.
const wantCheckedDelete = "Bloxsmith deletes an item only after checking it, so nothing was sent to Infoblox. Open the item in Bloxsmith and use its Delete."

// Routes that nothing in the app or its AI tools called, removed 2026-12-01.
// Zone copy moved to Proxblox, and the address block template routes went, on 2026-12-24.
// Create a network, Compare a site and Block websites moved to Proxblox on 2026-12-25.
var retiredRequests = []retiredRequest{
	{"GET", "/api/ipam/availability", wantNoLongerDone},
	{"GET", "/api/sources", wantNoLongerDone},
	{"GET", "/api/source/one", wantNoLongerDone},
	{"DELETE", "/api/source/one", wantNoLongerDone},
	{"GET", "/api/dns/zone-copy/targets", wantNoLongerDone},
	{"POST", "/api/dns/zone-copy/check", wantNoLongerDone},
	{"GET", "/api/dns/zone-copy/stream?zone=example.com", wantNoLongerDone},
	{"POST", "/api/dns/zone-copy/remove", wantNoLongerDone},
	{"POST", "/api/provision/block", wantNoLongerDone},
	{"POST", "/api/teardown/block", wantNoLongerDone},
	{"GET", "/present.html", wantNoLongerDone},
	{"GET", "/present.html?stop=2", wantNoLongerDone},

	{"DELETE", "/api/dns/records/dns/record/r-1", wantCheckedDelete},
	{"DELETE", "/api/dns/records/", wantCheckedDelete},
	{"DELETE", "/api/ipam/addresses/ipam/address/a-1", wantCheckedDelete},
	{"DELETE", "/api/edit/dns_zone/z-1", wantCheckedDelete},
	{"DELETE", "/api/edit/subnet/ipam/subnet/n-1", wantCheckedDelete},

	// Create a network.
	{"GET", "/api/provision/stream?dry=1", wantInProxblox},
	{"GET", "/api/provision/stream?dry=0", wantInProxblox},
	// Compare a site.
	{"GET", "/api/templates", wantInProxblox},
	{"POST", "/api/templates/validate", wantInProxblox},
	{"POST", "/api/drift/check", wantInProxblox},
}

func isRetired(path string) bool {
	return onPathList(retiredPaths, path) || onPathList(proxbloxPaths, path)
}

func TestRetiredRoutesStayRemoved(t *testing.T) {
	for _, route := range allRoutes(t) {
		_, path := splitPattern(route)
		method, _ := splitPattern(route)
		if isRetired(concretePath(path)) || (method == "DELETE" && onPathList(checkedDeletePaths, concretePath(path))) {
			t.Errorf("%s is registered again", route)
		}
	}
	asked := map[string]bool{}
	for _, req := range retiredRequests {
		path := strings.Split(req.path, "?")[0]
		asked[path] = true
		if !isRetired(path) && !(req.method == "DELETE" && onPathList(checkedDeletePaths, path)) {
			t.Errorf("%s is not in retiredPaths or proxbloxPaths", req.path)
		}
	}
	for _, path := range proxbloxPaths {
		if !asked[path] {
			t.Errorf("%s moved to Proxblox but retiredRequests never asks for it", path)
		}
	}
	// Kept: the check before Block this website and Tags on one address block.
	for _, kept := range []string{"/api/lists/suggestions", "/api/lists/inforank", "/api/lists/busiest", "/api/lists/targets", "/api/lists/apply", "/api/lists/watches", "/api/lists/watch", "/api/lists/proposals", "/api/lists/proposal/apply", "/api/lists/never-add", "/api/lists/items", "/api/retag/block", "/api/dns/zones", "/api/sourcesx"} {
		if isRetired(kept) {
			t.Errorf("%s is called retired", kept)
		}
	}
}

// The real answer of each retired URL through the whole server: 410 with a reason
// when the vault is open, the vault's own 503 for APIs when it is locked, and
// never a call to Infoblox either way. A read-only account gets the same 410 and
// not the write lock's 403, which would say to make the account writable for a
// job that is not here.
func TestRetiredRoutesAnswerGoneAndSendNothing(t *testing.T) {
	for _, tc := range []struct {
		name             string
		writable, locked bool
	}{
		{"writable account", true, false},
		{"read-only account", false, false},
		{"locked vault", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, d, hits := lockedTestServer(t)
			tenant, _ := d.writeIdentity()
			d.Vault.SetWritable(tenant, tc.writable)
			d.Vault.SetRequireRef(tenant, false)
			d.Cfg.VaultMode = true
			if tc.locked {
				d.Vault.Lock()
			}
			h := New(d)
			for _, req := range retiredRequests {
				rr := httptest.NewRecorder()
				h.ServeHTTP(rr, lockReq(req.method, req.path))
				want := 410
				if tc.locked && strings.HasPrefix(req.path, "/api/") {
					want = 503
				}
				if rr.Code != want {
					t.Errorf("%s %s = %d, want %d: %s", req.method, req.path, rr.Code, want, rr.Body.String())
					continue
				}
				if want == 410 {
					if body := bodyOf(t, rr); body["error"] != req.want {
						t.Errorf("%s %s body = %s, want %q", req.method, req.path, rr.Body.String(), req.want)
					}
				}
			}
			if *hits != 0 {
				t.Fatalf("retired routes reached Infoblox %d times", *hits)
			}
		})
	}
}

// Moved jobs shared addresses with something that stays: Create a network
// was one job of /api/desk/run and the item editor, and /api/lists/items read any list by its id.
// Those forms answer 410 too, send nothing, and record no run.
func TestMovedJobsOnSharedRoutesAnswerGoneAndSendNothing(t *testing.T) {
	const network = `"job":"network","input":{"space_id":"ipam/ip_space/s","block_id":"ipam/address_block/b","cidr":24,"name":"one"}`
	for _, tc := range []struct {
		name, method, path, body string
		writable                 bool
	}{
		{"editor preview", "POST", "/api/edit/subnet", `{"block_id":"ipam/address_block/b","cidr":24,"dry":true}`, true},
		{"editor create", "POST", "/api/edit/subnet", `{"block_id":"ipam/address_block/b","cidr":24,"dry":false}`, true},
		{"editor create, read-only account", "POST", "/api/edit/subnet/", `{"block_id":"ipam/address_block/b","cidr":24,"dry":false}`, false},
		{"network preview", "POST", "/api/desk/run", `{` + network + `,"dry":true}`, true},
		{"network build", "POST", "/api/desk/run", `{` + network + `,"dry":false}`, true},
		{"network build, read-only account", "POST", "/api/desk/run", `{` + network + `,"dry":false}`, false},
		{"network preview, read-only account", "POST", "/api/desk/run", `{` + network + `,"dry":true}`, false},
		{"one list's sites", "GET", "/api/lists/items?id=901", `{}`, true},
		{"no list named", "GET", "/api/lists/items?site=example.com", `{}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, d, hits := lockedTestServer(t)
			d.StateDir = t.TempDir()
			d.Edit = edit.New(d.Rest)
			tenant, _ := d.writeIdentity()
			d.Vault.SetWritable(tenant, tc.writable)
			d.Vault.SetRequireRef(tenant, false)
			r := lockReq(tc.method, tc.path)
			r.Body, r.ContentLength = io.NopCloser(strings.NewReader(tc.body)), int64(len(tc.body))
			rr := httptest.NewRecorder()
			New(d).ServeHTTP(rr, r)
			if rr.Code != 410 {
				t.Fatalf("= %d, want 410: %s", rr.Code, rr.Body.String())
			}
			if body := bodyOf(t, rr); body["error"] != wantInProxblox {
				t.Errorf("body = %s, want %q", rr.Body.String(), wantInProxblox)
			}
			if *hits != 0 {
				t.Errorf("reached Infoblox %d times", *hits)
			}
			if rs, err := d.ledger().List(); err != nil || len(rs) != 0 {
				t.Errorf("recorded runs = %v (%v), want none", rs, err)
			}
		})
	}
}
