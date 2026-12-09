package server

import (
	"strconv"
	"strings"
	"testing"

	"bloxsmith/internal/runs"
)

// Address blocks on Made with Bloxsmith (owner, 2026-12-09: "you can create but
// not delete?"). A block is refused while it holds anything, whoever made it.

const blockID = "ipam/address_block/b-1"

var blockObj = map[string]any{"id": blockID, "address": "10.251.0.0", "cidr": 16}

func blockWorld(t *testing.T, made bool) (*Deps, *madeFake) {
	t.Helper()
	d, f := newMadeDeps(t)
	f.objs[blockID] = blockObj
	if made {
		recordOne(t, d, runs.Object{ID: blockID, Kind: "address_block", Label: "10.251.0.0/16", Look: lookOf("address_block", blockObj)})
	}
	return d, f
}

func previewBlock(t *testing.T, d *Deps) map[string]any {
	t.Helper()
	code, pre := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": true})
	if code != 200 {
		t.Fatalf("preview = %d %v", code, pre)
	}
	return pre
}

func TestMadeBlock_EmptyBlockBloxsmithMadeIsPreviewedThenDeleted(t *testing.T) {
	d, f := blockWorld(t, true)
	pre := previewBlock(t, d)
	if pre["made"] != true || pre["blocked"] != "" || pre["label"] != "10.251.0.0/16" {
		t.Fatalf("preview = %v, want made, not blocked, labelled 10.251.0.0/16", pre)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("a preview wrote: %v", f.wrote())
	}
	code, res := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	if w := f.wrote(); len(w) != 1 || w[0] != "DELETE /api/ddi/v1/"+blockID {
		t.Fatalf("writes = %v, want the one DELETE of the block", w)
	}
}

func TestMadeBlock_RefusedWhileItHoldsAnything(t *testing.T) {
	for _, c := range []struct {
		name, path string
		rows       []any
		want       string
	}{
		{"a network", "ipam/subnet", []any{map[string]any{"id": "ipam/subnet/s1"}, map[string]any{"id": "ipam/subnet/s2"}}, "2 network(s)"},
		{"a child block", "ipam/address_block", []any{map[string]any{"id": "ipam/address_block/b-2"}}, "1 address block(s)"},
		{"an address", "ipam/address", []any{map[string]any{"id": "ipam/address/a1"}}, "1 address(es)"},
		{"a DHCP range", "ipam/range", []any{map[string]any{"id": "ipam/range/r1"}}, "1 DHCP range(s)"},
		{"a reverse zone", "dns/auth_zone", []any{map[string]any{"id": "dns/auth_zone/z1", "fqdn": "251.10.in-addr.arpa."}}, "1 reverse DNS zone(s)"},
	} {
		t.Run(c.name, func(t *testing.T) {
			d, f := blockWorld(t, true)
			f.kids = map[string][]any{c.path: c.rows}
			pre := previewBlock(t, d)
			why := anyStr(pre["blocked"])
			if !strings.Contains(why, c.want) || !strings.Contains(why, "first") {
				t.Fatalf("blocked = %q, want it to say %q and what to do first", why, c.want)
			}
			if code, res := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]}); code != 409 {
				t.Fatalf("delete = %d %v, want 409", code, res)
			}
			if len(f.wrote()) != 0 {
				t.Fatalf("a refused block was deleted: %v", f.wrote())
			}
		})
	}
}

func TestMadeBlock_AZoneOutsideTheBlockDoesNotBlockIt(t *testing.T) {
	d, f := blockWorld(t, true)
	// "51.10.in-addr.arpa." is another block's zone, though the name search would find it.
	f.kids = map[string][]any{"dns/auth_zone": {map[string]any{"id": "dns/auth_zone/z9", "fqdn": "51.10.in-addr.arpa."}}}
	if why := anyStr(previewBlock(t, d)["blocked"]); why != "" {
		t.Fatalf("blocked = %q, want a zone of another block ignored", why)
	}
}

func TestMadeBlock_ReverseSuffix(t *testing.T) {
	for _, c := range []struct {
		addr string
		cidr int
		want string
	}{{"10.251.0.0", 16, "251.10.in-addr.arpa"}, {"10.251.4.0", 24, "4.251.10.in-addr.arpa"}, {"10.0.0.0", 8, "10.in-addr.arpa"}, {"10.0.0.0", 7, ""}, {"fd00::", 48, ""}} {
		if got := reverseSuffix(c.addr, c.cidr); got != c.want {
			t.Errorf("reverseSuffix(%s,%d) = %q, want %q", c.addr, c.cidr, got, c.want)
		}
	}
}

func TestMadeBlock_ConfirmFromAnotherBlockOrBeforeAChildAppearedDeletesNothing(t *testing.T) {
	d, f := blockWorld(t, true)
	f.objs["ipam/address_block/b-9"] = map[string]any{"id": "ipam/address_block/b-9", "address": "10.9.0.0", "cidr": 16}
	pre := previewBlock(t, d)
	if code, _ := madePost(t, d, map[string]any{"kind": "address_block", "id": "ipam/address_block/b-9", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("another block's confirm: code %d, want 409", code)
	}
	// A network appears after the preview: the delete reads again and refuses.
	f.kids = map[string][]any{"ipam/subnet": {map[string]any{"id": "ipam/subnet/new"}}}
	if code, res := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]}); code != 409 || !strings.Contains(anyStr(res["error"]), "network(s)") {
		t.Fatalf("delete = %d %v, want 409 naming the network", code, res)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("writes = %v, want none", f.wrote())
	}
}

func TestMadeBlock_NotMadeByBloxsmithWarnsLikeTheOtherKinds(t *testing.T) {
	d, _ := blockWorld(t, false)
	pre := previewBlock(t, d)
	if pre["made"] != false || pre["changed"] != false {
		t.Fatalf("preview = %v, want not made by Bloxsmith", pre)
	}
	if code, _ := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "wrong"}); code != 409 {
		t.Fatalf("wrong confirm: code %d, want 409", code)
	}
	code, res := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	rs, _ := d.ledger().List()
	if len(rs) != 1 || rs[0].Note != "Not made by Bloxsmith" {
		t.Fatalf("ledger = %+v, want one delete saying not made by Bloxsmith", rs)
	}
}

func TestMadeBlock_ChangedSinceMadeIsNotCalledSafe(t *testing.T) {
	d, f := blockWorld(t, true)
	f.objs[blockID] = map[string]any{"id": blockID, "address": "10.252.0.0", "cidr": 16}
	pre := previewBlock(t, d)
	if pre["made"] != false || pre["changed"] != true {
		t.Fatalf("preview = %v, want made:false changed:true", pre)
	}
}

func TestMadeBlock_GoneAndUnreadable(t *testing.T) {
	d, f := blockWorld(t, true)
	delete(f.objs, blockID)
	if pre := previewBlock(t, d); pre["gone"] != true {
		t.Fatalf("preview = %v, want gone", pre)
	}
	// An IPv6 block cannot have its reverse zones checked: refused, not guessed.
	f.objs[blockID] = map[string]any{"id": blockID, "address": "fd00::", "cidr": 48}
	if why := anyStr(previewBlock(t, d)["blocked"]); !strings.Contains(why, "could not check") {
		t.Fatalf("blocked = %q, want could not check", why)
	}
}

// The zone name search matches text anywhere in a name, so look-alike zones can
// fill a page. A real zone beyond the first page must still refuse the block.
func lookAlikes(n int) []any {
	out := []any{}
	for i := 0; i < n; i++ {
		out = append(out, map[string]any{"id": "dns/auth_zone/la" + strconv.Itoa(i), "fqdn": "1251.10.in-addr.arpa."})
	}
	return out
}

func TestMadeBlock_ARealZoneBeyondTheFirstPageStillRefuses(t *testing.T) {
	d, f := blockWorld(t, true)
	zones := lookAlikes(250)
	zones = append(zones, map[string]any{"id": "dns/auth_zone/real", "fqdn": "4.251.10.in-addr.arpa."})
	f.kids = map[string][]any{"dns/auth_zone": zones}
	pre := previewBlock(t, d)
	if why := anyStr(pre["blocked"]); !strings.Contains(why, "1 reverse DNS zone(s)") {
		t.Fatalf("blocked = %q, want the real zone past the look-alikes found", why)
	}
	if code, _ := madePost(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]}); code != 409 || len(f.wrote()) != 0 {
		t.Fatalf("code %d, writes %v, want refused with nothing deleted", code, f.wrote())
	}
}

func TestMadeBlock_OnlyLookAlikesPastTheLimitAllowsTheBlockAfterAFullRead(t *testing.T) {
	d, f := blockWorld(t, true)
	f.kids = map[string][]any{"dns/auth_zone": lookAlikes(250)}
	if why := anyStr(previewBlock(t, d)["blocked"]); why != "" {
		t.Fatalf("blocked = %q, want look-alikes alone to allow it once every page was read", why)
	}
}

func TestMadeBlock_NotReadingEveryZonePageRefuses(t *testing.T) {
	d, f := blockWorld(t, true)
	// More look-alikes than the page cap can read: the zones were not all seen.
	f.kids = map[string][]any{"dns/auth_zone": lookAlikes(100*50 + 1)}
	if why := anyStr(previewBlock(t, d)["blocked"]); !strings.Contains(why, "could not check every DNS zone") {
		t.Fatalf("blocked = %q, want a refusal because not every zone was read", why)
	}
}
