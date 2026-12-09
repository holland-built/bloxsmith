package server

import (
	"strings"
	"testing"

	"bloxsmith/internal/runs"
)

// IP spaces and DNS views on Made with Bloxsmith (owner, 2026-12-09: "if
// bloxsmith creates it, can delete"). Each is refused while it holds anything,
// whoever made it.

type container struct {
	kind, id, label string
	obj             map[string]any
}

var spaceC = container{"ip_space", "ipam/ip_space/sp-1", "bloxsmith-demo-sholland",
	map[string]any{"id": "ipam/ip_space/sp-1", "name": "bloxsmith-demo-sholland"}}
var viewC = container{"dns_view", "dns/view/v-1", "bloxsmith-demo-sholland",
	map[string]any{"id": "dns/view/v-1", "name": "bloxsmith-demo-sholland"}}

func containerWorld(t *testing.T, c container, made bool) (*Deps, *madeFake) {
	t.Helper()
	d, f := newMadeDeps(t)
	f.objs[c.id] = c.obj
	if made {
		recordOne(t, d, runs.Object{ID: c.id, Kind: c.kind, Label: c.label, Look: lookOf(c.kind, c.obj)})
	}
	return d, f
}

func previewC(t *testing.T, d *Deps, c container) map[string]any {
	t.Helper()
	code, pre := madePost(t, d, map[string]any{"kind": c.kind, "id": c.id, "dry": true})
	if code != 200 {
		t.Fatalf("preview = %d %v", code, pre)
	}
	return pre
}

func TestMadeContainer_EmptyIsPreviewedThenDeletedWithOneDelete(t *testing.T) {
	for _, c := range []container{spaceC, viewC} {
		t.Run(c.kind, func(t *testing.T) {
			d, f := containerWorld(t, c, true)
			pre := previewC(t, d, c)
			if pre["made"] != true || pre["blocked"] != "" || pre["label"] != c.label {
				t.Fatalf("preview = %v, want made, not blocked, labelled %s", pre, c.label)
			}
			if len(f.wrote()) != 0 {
				t.Fatalf("a preview wrote: %v", f.wrote())
			}
			code, res := madePost(t, d, map[string]any{"kind": c.kind, "id": c.id, "dry": false, "confirm": pre["confirm"]})
			if code != 200 || res["ok"] != true {
				t.Fatalf("delete = %d %v", code, res)
			}
			if w := f.wrote(); len(w) != 1 || w[0] != "DELETE /api/ddi/v1/"+c.id {
				t.Fatalf("writes = %v, want the one DELETE", w)
			}
		})
	}
}

func TestMadeContainer_RefusedWhileItHoldsAnything(t *testing.T) {
	row := func(id string) []any { return []any{map[string]any{"id": id}} }
	for _, tc := range []struct {
		name string
		c    container
		path string
		rows []any
		want string
	}{
		{"space: a block", spaceC, "ipam/address_block", row("ipam/address_block/b1"), "1 address block(s)"},
		{"space: a network", spaceC, "ipam/subnet", append(row("ipam/subnet/s1"), row("ipam/subnet/s2")...), "2 network(s)"},
		{"space: a range", spaceC, "ipam/range", row("ipam/range/r1"), "1 DHCP range(s)"},
		{"space: an address", spaceC, "ipam/address", row("ipam/address/a1"), "1 address(es)"},
		{"view: a zone", viewC, "dns/auth_zone", row("dns/auth_zone/z1"), "1 zone(s)"},
		{"view: a forward zone", viewC, "dns/forward_zone", row("dns/forward_zone/f1"), "1 forward zone(s)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, f := containerWorld(t, tc.c, true)
			f.kids = map[string][]any{tc.path: tc.rows}
			pre := previewC(t, d, tc.c)
			why := anyStr(pre["blocked"])
			if !strings.Contains(why, tc.want) || !strings.Contains(why, "first") {
				t.Fatalf("blocked = %q, want %q and what to do first", why, tc.want)
			}
			if code, res := madePost(t, d, map[string]any{"kind": tc.c.kind, "id": tc.c.id, "dry": false, "confirm": pre["confirm"]}); code != 409 {
				t.Fatalf("delete = %d %v, want 409", code, res)
			}
			if len(f.wrote()) != 0 {
				t.Fatalf("a refused item was deleted: %v", f.wrote())
			}
		})
	}
}

// A full page is only proof it is not empty: a space with 50 or more things in
// it is refused and says so.
func TestMadeContainer_AFullPageIsRefusedAs50OrMore(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	rows := []any{}
	for i := 0; i < 60; i++ {
		rows = append(rows, map[string]any{"id": "ipam/subnet/s" + strings.Repeat("x", i)})
	}
	f.kids = map[string][]any{"ipam/subnet": rows}
	if why := anyStr(previewC(t, d, spaceC)["blocked"]); !strings.Contains(why, "50 or more network(s)") {
		t.Fatalf("blocked = %q, want 50 or more", why)
	}
}

// A read that fails is never treated as empty.
func TestMadeContainer_AReadThatFailsRefusesBothTimes(t *testing.T) {
	for _, tc := range []struct {
		c    container
		path string
	}{{spaceC, "ipam/address"}, {viewC, "dns/forward_zone"}} {
		t.Run(tc.c.kind, func(t *testing.T) {
			d, f := containerWorld(t, tc.c, true)
			pre := previewC(t, d, tc.c)
			if pre["blocked"] != "" {
				t.Fatalf("blocked = %v before the failure, want empty", pre["blocked"])
			}
			f.failKids = map[string]bool{tc.path: true}
			if why := anyStr(previewC(t, d, tc.c)["blocked"]); !strings.Contains(why, "could not check") {
				t.Fatalf("preview blocked = %q, want could not check", why)
			}
			if code, res := madePost(t, d, map[string]any{"kind": tc.c.kind, "id": tc.c.id, "dry": false, "confirm": pre["confirm"]}); code != 409 || !strings.Contains(anyStr(res["error"]), "could not check") {
				t.Fatalf("delete = %d %v, want 409 could not check", code, res)
			}
			if len(f.wrote()) != 0 {
				t.Fatalf("writes = %v, want none", f.wrote())
			}
		})
	}
}

func TestMadeContainer_ConfirmFromAnotherItemOrBeforeSomethingAppearedDeletesNothing(t *testing.T) {
	for _, tc := range []struct {
		c    container
		path string
	}{{spaceC, "ipam/address_block"}, {viewC, "dns/auth_zone"}} {
		t.Run(tc.c.kind, func(t *testing.T) {
			d, f := containerWorld(t, tc.c, true)
			other := tc.c.id + "-other"
			f.objs[other] = map[string]any{"id": other, "name": "other"}
			pre := previewC(t, d, tc.c)
			if code, _ := madePost(t, d, map[string]any{"kind": tc.c.kind, "id": other, "dry": false, "confirm": pre["confirm"]}); code != 409 {
				t.Fatalf("another item's confirm: code %d, want 409", code)
			}
			// Something appears after the preview: the delete reads again and refuses.
			f.kids = map[string][]any{tc.path: {map[string]any{"id": tc.path + "/new"}}}
			if code, _ := madePost(t, d, map[string]any{"kind": tc.c.kind, "id": tc.c.id, "dry": false, "confirm": pre["confirm"]}); code != 409 {
				t.Fatalf("delete after a child appeared: code %d, want 409", code)
			}
			if len(f.wrote()) != 0 {
				t.Fatalf("writes = %v, want none", f.wrote())
			}
		})
	}
}

func TestMadeContainer_StaleConfirmAfterItChangedIsRefused(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	pre := previewC(t, d, spaceC)
	f.objs[spaceC.id] = map[string]any{"id": spaceC.id, "name": "renamed", "updated_at": "later"}
	if code, _ := madePost(t, d, map[string]any{"kind": "ip_space", "id": spaceC.id, "dry": false, "confirm": pre["confirm"]}); code != 409 || len(f.wrote()) != 0 {
		t.Fatalf("code %d, writes %v, want a refusal with nothing deleted", code, f.wrote())
	}
}

func TestMadeContainer_NotMadeByBloxsmithWarnsLikeTheOtherKinds(t *testing.T) {
	for _, c := range []container{spaceC, viewC} {
		t.Run(c.kind, func(t *testing.T) {
			d, _ := containerWorld(t, c, false)
			pre := previewC(t, d, c)
			if pre["made"] != false || pre["changed"] != false {
				t.Fatalf("preview = %v, want not made by Bloxsmith", pre)
			}
			code, res := madePost(t, d, map[string]any{"kind": c.kind, "id": c.id, "dry": false, "confirm": pre["confirm"]})
			if code != 200 || res["ok"] != true {
				t.Fatalf("delete = %d %v", code, res)
			}
			rs, _ := d.ledger().List()
			if len(rs) != 1 || rs[0].Note != "Not made by Bloxsmith" {
				t.Fatalf("ledger = %+v, want one delete saying not made by Bloxsmith", rs)
			}
		})
	}
}

func TestMadeContainer_GoneIsHandled(t *testing.T) {
	for _, c := range []container{spaceC, viewC} {
		d, f := containerWorld(t, c, true)
		delete(f.objs, c.id)
		if pre := previewC(t, d, c); pre["gone"] != true {
			t.Fatalf("%s preview = %v, want gone", c.kind, pre)
		}
	}
}
