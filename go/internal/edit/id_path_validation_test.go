package edit

// Tests for the two builders that paste a CALLER-SUPPLIED id into an upstream
// path: SelfserviceAllocate (subnet_id -> .../nextavailableip) and RestoreSubnet
// (block_id -> address block lookup). Issues #73 and #74.
//
// Two separate promises are proved here, and they need each other:
//
//   1. THE PATH IS RIGHT FOR THE ID SHAPE CSP ACTUALLY RETURNS. Every CSP list
//      endpoint hands back a FULL-FORM id ("ipam/subnet/<uuid>"), and both ways
//      into SelfserviceAllocate carry one — the UI's Subnet select posts e.id
//      straight from GET /api/ipam/subnets, and the tag_key/tag_value branch
//      reads it off a CSP list. The old code prefixed "ipam/subnet/" onto it
//      anyway, so the live request went to
//      /api/ddi/v1/ipam/subnet/ipam/subnet/<uuid>/nextavailableip. Every test in
//      this package used a BARE id, which no tenant ever returns, so the whole
//      suite was green while no live allocation could work. That is why the
//      assertions below are on the EXACT outgoing path, and why each one is run
//      twice — once with the real full-form id, once bare.
//
//   2. THE ID CANNOT AIM THE REQUEST SOMEWHERE ELSE. Go's transport does not
//      clean ".." out of a request path, so an unvalidated id reached an
//      arbitrary CSP path under the server's own tenant key. The refusal tests
//      therefore assert ZERO upstream requests, not merely a 400: a 400 returned
//      after the request was already on the wire would still have made the call.
//
// All upstream traffic is an httptest fake. Nothing here may be pointed at a
// live tenant.

import (
	"net/http"
	"testing"
)

// --- SelfserviceAllocate: the reservation path -------------------------------

// oneAddress is a single-reservation nextavailableip response.
const oneAddress = `{"results":[{"id":"ipam/address/a-1","address":"10.7.0.4"}]}`

// TestAllocatePathIsNotDoubledForRealIDs is the headline for #73. The wanted
// path is identical for both id shapes: that is the point of routing through
// ObjectPath rather than special-casing one form.
//
// Mutation: restore the old `"/api/ddi/v1/ipam/subnet/"+subnetID+...`
// concatenation and the full-form case fails with the doubled path.
func TestAllocatePathIsNotDoubledForRealIDs(t *testing.T) {
	const wantPath = "/api/ddi/v1/ipam/subnet/s-42/nextavailableip"
	cases := []struct {
		name     string
		subnetID string
	}{
		{"full-form id, the shape CSP returns", "ipam/subnet/s-42"},
		{"bare id, still accepted", "s-42"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := builderFakeServer(t, func(r builderReq) (int, string) {
				return 200, oneAddress
			})
			res, status := f.client().SelfserviceAllocate(M{"subnet_id": tc.subnetID, "dry": false})
			if status != 200 || res["ok"] != true {
				t.Fatalf("SelfserviceAllocate = (%v, %d), want ok:true 200", res, status)
			}
			calls := f.calls()
			// The reservation, then the made-by tag on the address it returned.
			if len(calls) != 2 {
				t.Fatalf("%d upstream requests, want 2: %+v", len(calls), calls)
			}
			builderWantMethodPath(t, calls[0], http.MethodPost, wantPath)
			builderWantMethodPath(t, calls[1], http.MethodPatch, "/api/ddi/v1/ipam/address/a-1")
		})
	}
}

// TestAllocateRefusesIDsThatEscapeTheirPath is the #74 half. Every case must
// cost the tenant NOTHING — the fake fails the test if it is reached at all.
func TestAllocateRefusesIDsThatEscapeTheirPath(t *testing.T) {
	cases := []struct {
		name     string
		subnetID string
	}{
		{"parent traversal", "../../../atlas/v1/pwn"},
		{"encoded slash", "s-42%2f..%2fadmin"},
		{"wrong kind", "dns/auth_zone/z-1"},
		{"extra segments", "ipam/subnet/s-42/extra"},
		{"backslash", `ipam/subnet/s-42\..`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := builderRefuseAll(t)
			res, status := f.client().SelfserviceAllocate(M{"subnet_id": tc.subnetID, "dry": false})
			if status != 400 {
				t.Fatalf("status = %d, want 400 for %q", status, tc.subnetID)
			}
			if res["error"] != "invalid network id" {
				t.Fatalf("error = %v, want \"invalid network id\"", res["error"])
			}
			if n := len(f.calls()); n != 0 {
				t.Fatalf("%d upstream requests, want 0 — a refusal after the request is on the "+
					"wire has already made the call: %+v", n, f.calls())
			}
		})
	}
}

// TestAllocateRefusesEscapingIDsOnTheDryPathToo. The dry branch sends nothing
// upstream, so this is not a security assertion — it pins the preview to the
// same answer the live run gives. A preview that reports "would allocate" for a
// request the live path refuses is the preview/live divergence this package
// keeps closing, and it is what every other id-validating builder here already
// does (ObjectPath-then-400 ahead of the dry branch).
func TestAllocateRefusesEscapingIDsOnTheDryPathToo(t *testing.T) {
	f := builderRefuseAll(t)
	res, status := f.client().SelfserviceAllocate(M{"subnet_id": "../../../atlas/v1/pwn", "dry": true})
	if status != 400 || res["dry_run"] == true {
		t.Fatalf("= (%v, %d), want a 400 refusal, not a preview", res, status)
	}
	if n := len(f.calls()); n != 0 {
		t.Fatalf("%d upstream requests on a dry run, want 0", n)
	}
}

// TestAllocateValidatesTheIDTheTagLookupReturned covers the second, non-obvious
// way a subnet id arrives: the tag_key/tag_value branch takes it from a CSP list
// response. That id is no more trusted than the caller's — it is still pasted
// into an outgoing path — so it goes through the same validator. Proving it
// needs the lookup to succeed and the allocation POST to never happen.
func TestAllocateValidatesTheIDTheTagLookupReturned(t *testing.T) {
	var posts int
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		if r.Method == http.MethodPost {
			posts++
			return 200, oneAddress
		}
		// the _tfilter subnet lookup
		return 200, `{"results":[{"id":"../../../atlas/v1/pwn"}]}`
	})
	res, status := f.client().SelfserviceAllocate(M{
		"tag_key": "Site", "tag_value": "hq", "dry": false,
	})
	if status != 400 || res["error"] != "invalid network id" {
		t.Fatalf("= (%v, %d), want 400 \"invalid network id\"", res, status)
	}
	if posts != 0 {
		t.Fatalf("%d allocation POSTs, want 0 — the id came off the wire and was used unchecked", posts)
	}
}

// TestRestoreSubnetRefusesIDsThatEscapeTheirPath, on the live AND the preview
// half. The preview is included because a read done with the tenant key against
// an attacker-chosen path is still a request this server should never make.
func TestRestoreSubnetRefusesIDsThatEscapeTheirPath(t *testing.T) {
	ids := []string{"../../../atlas/v1/pwn", "b-1%2f..%2fadmin", "ipam/subnet/s-1", `b-1\..`}
	for _, dry := range []bool{false, true} {
		for _, id := range ids {
			name := id
			if dry {
				name += " (dry)"
			}
			t.Run(name, func(t *testing.T) {
				f := builderRefuseAll(t)
				res, status := f.client().RestoreSubnet(M{
					"block_id": id, "address": "10.0.0.0", "cidr": float64(24), "dry": dry,
				})
				if status != 400 {
					t.Fatalf("status = %d, want 400 for %q", status, id)
				}
				if res["error"] != "invalid block id" {
					t.Fatalf("error = %v, want \"invalid block id\"", res["error"])
				}
				if n := len(f.calls()); n != 0 {
					t.Fatalf("%d upstream requests, want 0: %+v", n, f.calls())
				}
			})
		}
	}
}
