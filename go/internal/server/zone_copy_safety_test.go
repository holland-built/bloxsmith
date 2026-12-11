package server

import (
	"bloxsmith/internal/vault"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestZoneCopy_DestinationZoneDriftBlocksVerification(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.afterPost = func() { f.mu.Lock(); defer f.mu.Unlock(); f.destZone["view"] = "dns/view/elsewhere" }
	done := f.stream(t, f.plan(t, true), "")
	if done["verified"] == true {
		t.Fatal("verified destination that moved to another view")
	}
}
func TestZoneCopy_DestinationZoneDriftBlocksRemoval(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	plan := f.plan(t, true)
	if done := f.stream(t, plan, ""); done["verified"] != true {
		t.Fatal(done)
	}
	f.destZone["fqdn"] = "renamed.example."
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
	if rr.Code < 400 || len(f.deletes) > 0 {
		t.Fatalf("removed source after destination renamed: %d %v", rr.Code, f.deletes)
	}
}
func TestZoneCopy_ExtraDestinationValueIsAClash(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.existingDest()
	f.dest = []map[string]any{zcRecord("same", "web", "A", "192.0.2.1"), zcRecord("extra", "web", "A", "192.0.2.2")}
	check := f.check(t, true)
	if zcCount(check, "clashes") != 1 {
		t.Fatalf("different same-name value not disclosed: %v", check)
	}
	if done := f.stream(t, anyStr(check["plan_id"]), ""); done["verified"] == true {
		t.Fatal("extra same-name data verified")
	}
}
func TestZoneCopy_StreamRejectsCrossSiteGET(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	id := f.plan(t, false)
	r := httptest.NewRequest(http.MethodGet, "/api/dns/zone-copy/stream?plan="+id, nil)
	r.RemoteAddr = "127.0.0.1:1234"
	rr := httptest.NewRecorder()
	f.h.ServeHTTP(rr, r)
	if rr.Code != 403 || len(f.writes) != 0 {
		t.Fatalf("cross-site stream wrote: %d %v", rr.Code, f.writes)
	}
}
func TestZoneCopy_WriteTargetUnchangedForOtherPaths(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	for _, path := range []string{"/api/dns/records", "/api/provision/site/stream", "/api/dns/zone-copy/remove", "/api/dns/zone-copy/streaming"} {
		r := httptest.NewRequest("POST", path, nil)
		want, why := f.d.requestIdentity(r)
		got, unknown := f.d.writeTarget(r, path)
		if got != want || unknown != why {
			t.Fatalf("%s identity changed: %q %q", path, got, unknown)
		}
	}
}

func TestZoneCopy_DuplicateSavedConnectionCannotMoveOntoItself(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.sameTenant = true
	f.dstTenant = anyStr(f.d.Vault.AddTenant("Source again", "source-key-123456", nil)["id"])
	f.destZone = f.sourceZone
	rr := f.request("POST", "/api/dns/zone-copy/check", map[string]any{"zone_id": "dns/auth_zone/src", "dest_tenant": f.dstTenant, "dest_view": "dns/view/dest", "dest_fqdn": "source.example.", "move": true})
	if rr.Code < 400 {
		t.Fatalf("same upstream zone accepted through another saved connection: %s", rr.Body.String())
	}
}
func TestZoneCopy_SourceChangeWhileCheckingDestinationBlocksRemoval(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	plan := f.plan(t, true)
	if done := f.stream(t, plan, ""); done["verified"] != true {
		t.Fatal(done)
	}
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	f.afterDestRead = func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.source = append(f.source, zcRecord("late", "late", "A", "192.0.2.99"))
	}
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
	if rr.Code < 400 || len(f.deletes) > 0 {
		t.Fatalf("deleted an uncopied change during remove: %d %v", rr.Code, f.deletes)
	}
}
