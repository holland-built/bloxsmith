package server

import (
	"fmt"
	"reflect"
	"testing"

	"bloxsmith/internal/runs"
)

// Every way of writing an id that the parsers accept is the same item to the
// record of what was made: none of them gets past the account check.
func TestMadeDelete_EveryFormOfAnIDIsTheSameItem(t *testing.T) {
	for _, tc := range []struct {
		kind, recorded, tenant string
		forms                  []string
	}{
		{"list_item", "42/a.com", "", []string{"042/a.com", "+42/a.com", " 42/a.com ", "42/A.com", "42/a.com.", "42/ a.com", "0042/ A.COM. "}},
		{"dns_record", "dns/record/r-1", "other/-", []string{"r-1", "/dns/record/r-1", "dns/record/r-1/", "/r-1/", " r-1 ", "\tdns/record/r-1\n", "R-1", "dns/record/R-1"}},
		{"address", "ipam/address/a-1", "other/-", []string{"a-1", "/a-1", "ipam/address/a-1/", "ipam/address/A-1"}},
		// Recorded in the bare form, asked for in the full one.
		{"dns_record", "r-1", "other/-", []string{"dns/record/r-1", "r-1"}},
	} {
		for _, form := range tc.forms {
			for _, dry := range []bool{true, false} {
				t.Run(fmt.Sprintf("%s %q as %q dry=%v", tc.kind, tc.recorded, form, dry), func(t *testing.T) {
					d, f := newMadeDeps(t)
					calls := countUpstream(t, d, f.handler)
					f.lists["42"] = listWithSites()
					f.objs["dns/record/r-1"] = recA
					before := runs.Run{ID: "r-1", Source: "address", Tenant: tc.tenant, Created: "2026-11-20T00:00:00Z", Status: runs.Built,
						Objects: []runs.Object{{ID: tc.recorded, Kind: tc.kind, State: runs.Created}}}
					if err := d.ledger().Add(before); err != nil {
						t.Fatal(err)
					}
					code, res := madePost(t, d, map[string]any{"kind": tc.kind, "id": form, "dry": dry})
					if code != 409 || calls.Load() != 0 || res["confirm"] != nil {
						t.Errorf("%d %v after %d calls, want refused with none", code, res, calls.Load())
					}
					if got := onlyRun(t, d); !reflect.DeepEqual(got, before) {
						t.Errorf("run = %+v, want it unchanged", got)
					}
				})
			}
		}
	}
}

// An id in another form deletes, and marks, the item that was recorded here,
// and a confirm for one form is good for the other.
func TestMadeDelete_AnotherFormOfAnIDMadeHereIsMade(t *testing.T) {
	for _, tc := range []struct{ kind, recorded, form, again, write string }{
		{"dns_record", "dns/record/r-1", "r-1", " /dns/record/r-1 ", "DELETE /api/ddi/v1/dns/record/r-1"},
		{"custom_list", "42", "042", "+42", "DELETE /api/atcfw/v1/named_lists/42"},
		{"list_item", "42/a.com", "042/A.com.", "42/a.com", "PATCH /api/atcfw/v1/named_lists/42/items"},
		{"policy_rule", "7/bloxsmith-test/action_log", "07/bloxsmith-test/action_log", "+7/bloxsmith-test/action_log", "PUT /api/atcfw/v1/security_policies/7"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			d, f := newMadeDeps(t)
			f.objs["dns/record/r-1"] = recA
			f.lists["42"] = listWithSites()
			if tc.kind == "custom_list" {
				f.lists["42"]["policies"] = []any{}
			}
			recordOne(t, d, runs.Object{ID: tc.recorded, Kind: tc.kind})
			_, pre := madePost(t, d, map[string]any{"kind": tc.kind, "id": tc.form, "dry": true})
			if pre["made"] != true {
				t.Fatalf("preview = %v, want made by Bloxsmith", pre)
			}
			code, res := madePost(t, d, map[string]any{"kind": tc.kind, "id": tc.again, "dry": false, "confirm": pre["confirm"]})
			if w := f.wrote(); code != 200 || len(w) != 1 || w[0] != tc.write {
				t.Fatalf("delete = %d %v, writes %v, want %s", code, res, w, tc.write)
			}
			rs, _ := d.ledger().List()
			for _, r := range rs {
				if o := r.Objects[0]; o.ID != tc.recorded || o.State != runs.Deleted {
					t.Errorf("recorded %+v, want %s removed", o, tc.recorded)
				}
			}
		})
	}
}

// An id that cannot be put in its one form is refused before any read.
func TestMadeDelete_AnIDWithNoOneFormIsRefused(t *testing.T) {
	for _, b := range []struct{ kind, id string }{
		{"dns_record", "dns/record/../r-1"}, {"dns_record", "ipam/address/r-1"}, {"dns_record", "r 1"}, {"dns_record", "dns//record/r-1"},
		{"address", "dns/record/r-1"}, {"custom_list", "x"}, {"custom_list", "0"}, {"custom_list", "-4"}, {"custom_list", "4.0"},
		{"list_item", "42/a.com.."}, {"list_item", "42/a.com ."}, {"list_item", "42"}, {"list_item", "0/a.com"}, {"list_item", "42/not a site"}, {"policy_rule", "7/x"}, {"policy_rule", "0/x/y"},
	} {
		for _, dry := range []bool{true, false} {
			d, f := newMadeDeps(t)
			calls := countUpstream(t, d, f.handler)
			if code, res := madePost(t, d, map[string]any{"kind": b.kind, "id": b.id, "dry": dry}); code != 400 || calls.Load() != 0 {
				t.Errorf("%s %q: %d %v after %d calls, want 400 and none", b.kind, b.id, code, res, calls.Load())
			}
		}
	}
}
