package server

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"bloxsmith/internal/runs"
)

// A refused container names what is inside, says whether Bloxsmith made each,
// and the screen offers Delete on each (owner, 2026-12-09: "offer to delete,
// suggest to do"). The server only lists; the delete still refuses.

func insideOf(t *testing.T, pre map[string]any) []map[string]any {
	t.Helper()
	raw, _ := pre["inside"].([]any)
	out := []map[string]any{}
	for _, x := range raw {
		m, _ := x.(map[string]any)
		out = append(out, m)
	}
	return out
}

func blockRow(i int) map[string]any {
	return map[string]any{"id": "ipam/address_block/c" + strconv.Itoa(i), "address": "10.250." + strconv.Itoa(i) + ".0", "cidr": 24}
}

func TestMadeInside_ARefusedSpaceListsWhatIsInsideWithWhoMadeIt(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	ours, theirs := blockRow(1), blockRow(2)
	recordOne(t, d, runs.Object{ID: anyStr(ours["id"]), Kind: "address_block", Label: "10.250.1.0/24", Look: lookOf("address_block", ours)})
	f.kids = map[string][]any{"ipam/address_block": {ours, theirs}}
	pre := previewC(t, d, spaceC)
	if !strings.Contains(anyStr(pre["blocked"]), "2 address block(s)") {
		t.Fatalf("blocked = %q, want the same counts as before", pre["blocked"])
	}
	in := insideOf(t, pre)
	if len(in) != 2 {
		t.Fatalf("inside = %v, want 2 items", pre["inside"])
	}
	if in[0]["kind"] != "address_block" || in[0]["id"] != ours["id"] || in[0]["label"] != "10.250.1.0/24" || in[0]["made"] != true {
		t.Fatalf("inside[0] = %v, want our block, made", in[0])
	}
	if in[1]["id"] != theirs["id"] || in[1]["made"] != false {
		t.Fatalf("inside[1] = %v, want the other block, not made by Bloxsmith", in[1])
	}
	if pre["more"] != float64(0) {
		t.Fatalf("more = %v, want 0", pre["more"])
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("listing wrote: %v", f.wrote())
	}
}

func TestMadeInside_MadeNeedsThisAccountAndTheSameLook(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	other, changed := blockRow(1), blockRow(2)
	// Recorded on another account; and recorded, but it looks different now.
	if err := d.ledger().Add(runs.Run{ID: runs.NewID(time.Now()), Source: "address", Tenant: "another/-", Created: "2026-11-13T10:00:00Z", Status: runs.Built,
		Objects: []runs.Object{{ID: anyStr(other["id"]), Kind: "address_block", State: runs.Created, Look: lookOf("address_block", other)}}}); err != nil {
		t.Fatal(err)
	}
	recordOne(t, d, runs.Object{ID: anyStr(changed["id"]), Kind: "address_block", Look: "10.9.9.0/24"})
	f.kids = map[string][]any{"ipam/address_block": {other, changed}}
	in := insideOf(t, previewC(t, d, spaceC))
	if len(in) != 2 {
		t.Fatalf("inside = %v, want 2 items", in)
	}
	for _, it := range in {
		if it["made"] != false {
			t.Fatalf("%v: made = true, want false", it)
		}
	}
}

func TestMadeInside_ListIsCappedAtTenAndSaysHowManyMore(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	rows := []any{}
	for i := 0; i < 13; i++ {
		rows = append(rows, blockRow(i))
	}
	f.kids = map[string][]any{"ipam/address_block": rows}
	pre := previewC(t, d, spaceC)
	if in := insideOf(t, pre); len(in) != 10 || pre["more"] != float64(3) {
		t.Fatalf("inside has %d, more = %v, want 10 and 3", len(in), pre["more"])
	}
	if pre["more_at_least"] != false {
		t.Fatalf("more_at_least = %v, want false: every search was read in full", pre["more_at_least"])
	}
}

// A search stops at 50 rows, so with 75 networks inside, "more" is only what
// was seen and the response says it is a lower bound.
func TestMadeInside_ASearchThatHitsItsLimitSaysMoreIsAtLeast(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	rows := []any{}
	for i := 0; i < 75; i++ {
		rows = append(rows, map[string]any{"id": "ipam/subnet/n" + strconv.Itoa(i), "address": "10.1." + strconv.Itoa(i) + ".0", "cidr": 24})
	}
	f.kids = map[string][]any{"ipam/subnet": rows}
	pre := previewC(t, d, spaceC)
	if in := insideOf(t, pre); len(in) != 10 || pre["more"] != float64(40) || pre["more_at_least"] != true {
		t.Fatalf("inside has %d, more = %v, more_at_least = %v, want 10, 40 and true", len(in), pre["more"], pre["more_at_least"])
	}
}

func TestMadeInside_KindsMadeCannotDeleteAreCountedNotListed(t *testing.T) {
	d, f := containerWorld(t, viewC, true)
	f.kids = map[string][]any{
		"dns/forward_zone": {map[string]any{"id": "dns/forward_zone/f1", "fqdn": "corp.example."}},
		"dns/auth_zone":    {map[string]any{"id": "dns/auth_zone/z1", "fqdn": "lab.example."}},
	}
	pre := previewC(t, d, viewC)
	why := anyStr(pre["blocked"])
	if !strings.Contains(why, "1 zone(s)") || !strings.Contains(why, "1 forward zone(s)") {
		t.Fatalf("blocked = %q, want both counted", why)
	}
	in := insideOf(t, pre)
	if len(in) != 1 || in[0]["kind"] != "dns_zone" || in[0]["label"] != "lab.example." {
		t.Fatalf("inside = %v, want only the zone", pre["inside"])
	}
	// Only a forward zone inside: counted, and there is nothing to list.
	f.kids = map[string][]any{"dns/forward_zone": {map[string]any{"id": "dns/forward_zone/f1"}}}
	pre = previewC(t, d, viewC)
	if !strings.Contains(anyStr(pre["blocked"]), "1 forward zone(s)") || len(insideOf(t, pre)) != 0 {
		t.Fatalf("preview = %v, want counted and nothing listed", pre)
	}
}

func TestMadeInside_AnAddressBlockListsItsRealReverseZoneNotALookAlike(t *testing.T) {
	d, f := blockWorld(t, true)
	f.kids = map[string][]any{
		"ipam/subnet": {map[string]any{"id": "ipam/subnet/s1", "address": "10.251.1.0", "cidr": 24}},
		"dns/auth_zone": {
			map[string]any{"id": "dns/auth_zone/la", "fqdn": "1251.10.in-addr.arpa."},
			map[string]any{"id": "dns/auth_zone/real", "fqdn": "1.251.10.in-addr.arpa."},
		},
	}
	in := insideOf(t, previewBlock(t, d))
	if len(in) != 2 || in[0]["kind"] != "subnet" || in[0]["label"] != "10.251.1.0/24" || in[1]["id"] != "dns/auth_zone/real" {
		t.Fatalf("inside = %v, want the network and the real zone only", in)
	}
}

func TestMadeInside_AFailedReadListsNothingAndStillRefuses(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	f.kids = map[string][]any{"ipam/address_block": {blockRow(1)}}
	f.failKids = map[string]bool{"ipam/address": true}
	pre := previewC(t, d, spaceC)
	if !strings.Contains(anyStr(pre["blocked"]), "could not check") || len(insideOf(t, pre)) != 0 {
		t.Fatalf("preview = %v, want could not check and no list", pre)
	}
}

func TestMadeInside_TheDeleteStillRefusesAndSendsNothing(t *testing.T) {
	d, f := containerWorld(t, spaceC, true)
	f.kids = map[string][]any{"ipam/address_block": {blockRow(1)}}
	pre := previewC(t, d, spaceC)
	code, res := madePost(t, d, map[string]any{"kind": "ip_space", "id": spaceC.id, "dry": false, "confirm": pre["confirm"]})
	if code != 409 || !strings.Contains(anyStr(res["error"]), "address block(s)") || len(f.wrote()) != 0 {
		t.Fatalf("delete = %d %v, writes %v, want 409 naming the block and no write", code, res, f.wrote())
	}
}

func TestMadeInside_AnEmptyContainerHasNoList(t *testing.T) {
	d, _ := containerWorld(t, spaceC, true)
	if pre := previewC(t, d, spaceC); pre["inside"] != nil {
		t.Fatalf("inside = %v, want none when nothing blocks", pre["inside"])
	}
}
