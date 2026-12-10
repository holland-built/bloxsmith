package edit

import (
	"net/http"
	"reflect"
	"testing"
)

// Change reference: stamped on live writes only, only when the request carries
// one. With no reference every body must be exactly what it was before.

const testRef = "CHG0012345"

func TestValidChangeRef(t *testing.T) {
	good := []string{"CHG0012345", "a", "INC-77_x", "  CHG1  "}
	for _, s := range good {
		if _, ok := ValidChangeRef(s); !ok {
			t.Errorf("%q should be valid", s)
		}
	}
	if got, _ := ValidChangeRef("  CHG1  "); got != "CHG1" {
		t.Errorf("not trimmed: %q", got)
	}
	long := make([]byte, 65)
	for i := range long {
		long[i] = 'a'
	}
	bad := []string{"", "   ", "CHG 1", "CHG;1", "a/b", "é", string(long), "x\ny"}
	for _, s := range bad {
		if _, ok := ValidChangeRef(s); ok {
			t.Errorf("%q should be invalid", s)
		}
	}
}

func TestStampComment(t *testing.T) {
	if got := stampComment("dhcp pool", ""); got != "dhcp pool" {
		t.Errorf("no ref changed the comment: %q", got)
	}
	if got := stampComment("dhcp pool", testRef); got != "[CHG0012345] dhcp pool" {
		t.Errorf("got %q", got)
	}
	if got := stampComment("", testRef); got != "[CHG0012345]" {
		t.Errorf("got %q", got)
	}
}

func okRoute(path string) func(builderReq) (int, string) {
	return func(r builderReq) (int, string) {
		if r.Method == http.MethodPost && r.Path == path {
			return 201, `{"result":{"id":"x/1"}}`
		}
		return 500, `{"error":"unrouted request"}`
	}
}

func TestChangeRef_ZoneCreate(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/dns/auth_zone"))
	_, st := f.client().ZoneCreate(M{"fqdn": "example.com.", "view": "v1", "comment": "c", "change_ref": testRef, "dry": false})
	if st != 201 {
		t.Fatalf("status %d", st)
	}
	req := f.wantOneCall(t)
	builderWantField(t, req, "comment", "[CHG0012345] c")
	builderWantField(t, req, "tags", map[string]any{"made_by": "bloxsmith", "change_ref": testRef})
}

func TestChangeRef_ZoneCreate_NoRefIsUnchanged(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/dns/auth_zone"))
	f.client().ZoneCreate(M{"fqdn": "example.com.", "view": "v1", "comment": "c", "dry": false})
	req := f.wantOneCall(t)
	builderWantField(t, req, "comment", "c")
	builderWantField(t, req, "tags", map[string]any{"made_by": "bloxsmith"})
}

func TestChangeRef_PreviewNeverStamped(t *testing.T) {
	f := builderRefuseAll(t)
	res, st := f.client().ZoneCreate(M{"fqdn": "example.com.", "view": "v1", "comment": "c", "change_ref": testRef, "dry": true})
	if st != 200 {
		t.Fatalf("status %d", st)
	}
	if w := asMap(res["would_create"]); w["comment"] != "c" || w["tags"] != nil {
		t.Fatalf("preview was stamped: %#v", w)
	}
	f.wantNoCalls(t, "a preview")
}

func TestChangeRef_RangeCreate(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/ipam/range"))
	f.client().RangeCreate(M{"start": "10.0.0.10", "end": "10.0.0.20", "space": "sp1",
		"comment": "pool", "tags": M{"Env": "prod"}, "change_ref": testRef, "dry": false})
	req := f.wantOneCall(t)
	builderWantField(t, req, "comment", "[CHG0012345] pool")
	builderWantField(t, req, "tags", map[string]any{"Env": "prod", "made_by": "bloxsmith", "change_ref": testRef})
}

func TestChangeRef_HostCreate(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/ipam/host"))
	f.client().HostCreate(M{"name": "h1", "change_ref": testRef, "dry": false,
		"addresses": []any{M{"address": "10.0.0.5", "space": "sp1"}}})
	req := f.wantOneCall(t)
	builderWantField(t, req, "comment", "[CHG0012345]")
	builderWantField(t, req, "tags", map[string]any{"made_by": "bloxsmith", "change_ref": testRef})
}

func TestChangeRef_BlockCreate_StampsRefOnly(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/ipam/address_block"))
	f.client().BlockCreate(M{"address": "10.9.0.0", "cidr": float64(16), "space": "sp1", "comment": "b", "change_ref": testRef, "dry": false})
	req := f.wantOneCall(t)
	builderWantField(t, req, "comment", "[CHG0012345] b")
	builderWantField(t, req, "tags", map[string]any{"change_ref": testRef})
}

func TestChangeRef_SubnetCreate_TagPatch(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		switch {
		case r.Method == http.MethodPost && r.Path == "/api/ddi/v1/ipam/address_block/block-1/nextavailablesubnet":
			return 201, `{"results":[{"id":"ipam/subnet/s1","address":"10.0.5.0"}]}`
		case r.Method == http.MethodPatch && r.Path == "/api/ddi/v1/ipam/subnet/s1":
			return 200, `{"result":{"id":"ipam/subnet/s1","address":"10.0.5.0"}}`
		}
		return 500, `{}`
	})
	f.client().SubnetCreate(M{"block_id": "ipam/address_block/block-1", "cidr": float64(24),
		"name": "n", "comment": "c", "change_ref": testRef, "dry": false})
	calls := f.calls()
	if len(calls) != 2 {
		t.Fatalf("%d calls", len(calls))
	}
	builderWantField(t, calls[1], "comment", "[CHG0012345] c")
	builderWantField(t, calls[1], "tags", map[string]any{"Name": "n", "made_by": "bloxsmith", "change_ref": testRef})
}

func TestChangeRef_DNSRecordCreate(t *testing.T) {
	f := builderFakeServer(t, okRoute("/api/ddi/v1/dns/record"))
	f.client().DNSRecordCreate(M{"zone_id": "dns/auth_zone/z1", "type": "A", "name_in_zone": "www",
		"value": "10.0.0.5", "comment": "c", "change_ref": testRef, "dry": false})
	var post builderReq
	for _, c := range f.calls() {
		if c.Method == http.MethodPost {
			post = c
		}
	}
	builderWantField(t, post, "comment", "[CHG0012345] c")
	builderWantField(t, post, "tags", map[string]any{"made_by": "bloxsmith", "change_ref": testRef})
}

// An update has no made tag today. With a reference it reads the object first
// and merges: the existing tags and comment are kept, never replaced.
func TestChangeRef_HostUpdate_MergesTagsAndComment(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		switch r.Method {
		case http.MethodGet:
			return 200, `{"result":{"id":"ipam/host/h1","comment":"old","tags":{"Env":"prod"}}}`
		case http.MethodPatch:
			return 200, `{"result":{"id":"ipam/host/h1"}}`
		}
		return 500, `{}`
	})
	res, st := f.client().HostUpdate(M{"id": "ipam/host/h1", "name": "n2", "change_ref": testRef, "dry": false})
	if st != 200 || res["ok"] != true {
		t.Fatalf("(%v, %d)", res, st)
	}
	var patch builderReq
	for _, c := range f.calls() {
		if c.Method == http.MethodPatch {
			patch = c
		}
	}
	builderWantField(t, patch, "comment", "[CHG0012345] old")
	builderWantField(t, patch, "tags", map[string]any{"Env": "prod", "change_ref": testRef})
}

func TestChangeRef_Update_UnreadableObjectRefusesWithoutWriting(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		if r.Method == http.MethodGet {
			return 500, `{}`
		}
		t.Errorf("wrote %s after a failed read", r.Method)
		return 200, `{}`
	})
	res, st := f.client().HostUpdate(M{"id": "ipam/host/h1", "name": "n2", "change_ref": testRef, "dry": false})
	if st < 400 || res["ok"] == true {
		t.Fatalf("expected refusal, got (%v, %d)", res, st)
	}
}

func TestChangeRef_Update_NoRefIsUnchanged(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		return 200, `{"result":{"id":"ipam/host/h1"}}`
	})
	f.client().HostUpdate(M{"id": "ipam/host/h1", "name": "n2", "dry": false})
	req := f.wantOneCall(t) // one PATCH, no extra read
	if !reflect.DeepEqual(req.Body, M{"name": "n2"}) {
		t.Fatalf("body changed: %#v", req.Body)
	}
}
