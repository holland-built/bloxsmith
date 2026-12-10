package edit

import (
	"net/http"
	"reflect"
	"testing"
)

// Allocate: each reserved address gets the tag and comment on the follow-up
// PATCH; with no reference the PATCH carries no comment.
func TestChangeRef_Allocate_StampsEachAddress(t *testing.T) {
	f := newAllocFake(t, allocConfig{})
	f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(2), "name": "web", "change_ref": testRef, "dry": false})
	patches := f.byMethod(http.MethodPatch)
	if len(patches) != 2 {
		t.Fatalf("PATCHes = %d", len(patches))
	}
	for _, p := range patches {
		if !reflect.DeepEqual(p.body["tags"], map[string]any{"made_by": "bloxsmith", "change_ref": testRef}) || p.body["comment"] != "[CHG0012345]" {
			t.Fatalf("not stamped: %v", p.body)
		}
	}
}

func TestChangeRef_Allocate_NoRefNoComment(t *testing.T) {
	f := newAllocFake(t, allocConfig{})
	f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "name": "web", "dry": false})
	for _, p := range f.byMethod(http.MethodPatch) {
		if _, has := p.body["comment"]; has {
			t.Fatalf("comment appeared with no ref: %v", p.body)
		}
	}
}

// An update that sets tags itself still keeps the object's other tags.
func TestChangeRef_Update_SuppliedTagsAreMergedNotReplacing(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		if r.Method == http.MethodGet {
			return 200, `{"result":{"id":"ipam/host/h1","tags":{"Env":"prod","Owner":"net"}}}`
		}
		return 200, `{"result":{"id":"ipam/host/h1"}}`
	})
	f.client().HostUpdate(M{"id": "ipam/host/h1", "tags": M{"Env": "dev"}, "change_ref": testRef, "dry": false})
	var patch builderReq
	for _, c := range f.calls() {
		if c.Method == http.MethodPatch {
			patch = c
		}
	}
	builderWantField(t, patch, "tags", map[string]any{"Env": "dev", "Owner": "net", "change_ref": testRef})
}

// DNS record update already reads the record, so it merges from that read.
func TestChangeRef_DNSRecordUpdate_Merges(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		if r.Method == http.MethodGet {
			return 200, `{"result":{"id":"dns/record/r1","type":"A","comment":"old","tags":{"Env":"prod"}}}`
		}
		return 200, `{"result":{"id":"dns/record/r1"}}`
	})
	f.client().DNSRecordUpdate(M{"id": "dns/record/r1", "ttl": float64(300), "change_ref": testRef, "dry": false})
	var patch builderReq
	for _, c := range f.calls() {
		if c.Method == http.MethodPatch {
			patch = c
		}
	}
	builderWantField(t, patch, "comment", "[CHG0012345] old")
	builderWantField(t, patch, "tags", map[string]any{"Env": "prod", "change_ref": testRef})
}
