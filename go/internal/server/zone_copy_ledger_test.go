package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/runs"
)

// Zone copy left Bloxsmith on 2026-12-24, but copies made before then stay in
// the ledger. A copy to another account was recorded on the DESTINATION
// account. Made in Bloxsmith must still list it, and its Remove must still need
// that account, writes allowed there, and that account's ticket.
func TestOldCrossAccountZoneCopyIsListedAndRemovedOnlyOnItsDestination(t *testing.T) {
	h, d, hits := lockedTestServer(t)
	d.Edit = edit.New(d.Rest)
	d.StateDir = t.TempDir()
	swap := func(id string) {
		t.Helper()
		if res, err := d.Account.SwitchAccount(id); err != nil || res["ok"] != true {
			t.Fatalf("switch to %s: %v %v", id, res, err)
		}
	}
	source, _ := d.writeIdentity()
	swap("acct-here")
	dest, _ := d.writeIdentity()
	if source == dest || dest == "" {
		t.Fatalf("precondition: two accounts, got %q and %q", source, dest)
	}
	run := runs.Run{ID: "r-copy", Job: "zone-copy", Title: "Copy example.com", Source: "dns", Tenant: dest,
		Created: "2026-12-01T00:00:00Z", Status: runs.Built,
		Objects: []runs.Object{{ID: "dns/record/rec-1", Kind: "dns_record", Label: "www.example.com", State: runs.Created}}}
	if err := d.ledger().Add(run); err != nil {
		t.Fatal(err)
	}
	d.Vault.SetWritable(source, true)
	d.Vault.SetRequireRef(source, false)
	d.Vault.SetRequireRef(dest, true)

	remove := func(ref string) *httptest.ResponseRecorder {
		r := lockReq("POST", "/api/desk/remove")
		r.Body = io.NopCloser(strings.NewReader(`{"run":"r-copy","dry":false}`))
		r.ContentLength = -1
		if ref != "" {
			r.Header.Set("X-Change-Ref", ref)
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		return rr
	}

	// Listed while the source account is in use, marked as another account's.
	swap("acct-home")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, lockReq("GET", "/api/desk/runs"))
	list := bodyOf(t, rr)
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"r-copy"`) || list["tenant"] != source {
		t.Fatalf("Made in Bloxsmith = %d %s, want the old copy listed with tenant %q", rr.Code, rr.Body.String(), source)
	}

	// On the source account, even writable and with a ticket: refused.
	before := *hits
	if rr := remove("CHG5"); rr.Code != 409 || !strings.Contains(rr.Body.String(), "another Infoblox account") {
		t.Fatalf("remove on the source account = %d %s, want 409", rr.Code, rr.Body.String())
	}
	// On the destination with writes off: refused by the write lock.
	swap("acct-here")
	if rr := remove("CHG5"); rr.Code != 403 {
		t.Fatalf("remove on a read-only destination = %d %s, want 403", rr.Code, rr.Body.String())
	}
	// Writes on, no ticket: refused by the ticket gate.
	d.Vault.SetWritable(dest, true)
	if rr := remove(""); rr.Code != http.StatusPreconditionRequired {
		t.Fatalf("remove with no ticket = %d %s, want 428", rr.Code, rr.Body.String())
	}
	if *hits != before {
		t.Fatalf("refused removes reached Infoblox %d times", *hits-before)
	}
	// The destination, writable, with its ticket: removed.
	if rr := remove("CHG5"); rr.Code != 200 || *hits == before {
		t.Fatalf("remove on the destination with a ticket = %d %s after %d calls", rr.Code, rr.Body.String(), *hits-before)
	}
	got, _, _ := d.ledger().Get("r-copy")
	if got.Status != runs.Removed {
		t.Fatalf("run status = %q, want removed", got.Status)
	}
}
