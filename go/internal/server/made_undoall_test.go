package server

import "testing"

// Undo all (ui/src/lib/undoAll.js) checks every item, then deletes each with
// the code its own check gave. These prove the server side of that: a code is
// good for one item, on one account, in the state the check saw.

func recWith(addr, updated string) map[string]any {
	return map[string]any{"id": "dns/record/r-1", "absolute_name_spec": "web.example.com.", "type": "A",
		"rdata": map[string]any{"address": addr}, "updated_at": updated}
}

// A code used once cannot delete again, and a replacement object that took the
// same id is not deleted by the old code.
func TestMadeDelete_AUsedCodeNeverDeletesAReplacement(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recWith("10.0.0.5", "t1")
	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]}); code != 200 || res["ok"] != true {
		t.Fatalf("first delete = %d %v", code, res)
	}
	// Reused while the item is gone: reported as already gone, nothing written.
	code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["already_gone"] != true || len(f.wrote()) != 1 {
		t.Fatalf("reused code = %d %v, writes %v; want already_gone and no second DELETE", code, res, f.wrote())
	}
	// Someone makes a new object with the same id: the old code is refused.
	f.objs["dns/record/r-1"] = recWith("10.0.0.5", "t2")
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("replacement: code %d, want 409", code)
	}
	if len(f.wrote()) != 1 {
		t.Fatalf("writes = %v, want only the first DELETE", f.wrote())
	}
}

// A code built for another account never fits this one. Codes carry no clock:
// they stay good only while the item is exactly as the check saw it, so a code
// that "ages" is refused the moment the item changes (tested above).
func TestMadeDelete_ACodeFromAnotherAccountIsRefused(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recWith("10.0.0.5", "t1")
	tenant, _ := d.writeIdentity()
	look := lookOf("dns_record", f.objs["dns/record/r-1"]) + "\x00" + "t1"
	other := confirmCode("another-tenant/-", "dns_record", "dns/record/r-1", look, false)
	if other == confirmCode(tenant, "dns_record", "dns/record/r-1", look, false) {
		t.Fatal("two accounts share a code")
	}
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": other}); code != 409 {
		t.Fatalf("code %d, want 409", code)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("writes = %v, want none", f.wrote())
	}
}
