package server

import (
	"strings"
	"testing"
)

// The confirm step says what the item is and which IP space or DNS view it is
// in, so the check answers both from Infoblox, and the code it gives is good
// only while neither has changed.

func scopedFake(t *testing.T) (*Deps, *madeFake) {
	t.Helper()
	d, f := newMadeDeps(t)
	f.objs["ipam/ip_space/corp"] = map[string]any{"id": "ipam/ip_space/corp", "name": "Corporate"}
	f.objs["ipam/ip_space/lab"] = map[string]any{"id": "ipam/ip_space/lab", "name": "Lab"}
	f.objs["dns/view/v1"] = map[string]any{"id": "dns/view/v1", "name": "internal"}
	f.objs["ipam/subnet/n1"] = map[string]any{"address": "10.30.0.0", "cidr": 24, "name": "users", "space": "ipam/ip_space/corp"}
	f.objs["dns/auth_zone/z1"] = map[string]any{"fqdn": "corp.example.com.", "view": "dns/view/v1"}
	return d, f
}

func TestMadeDelete_TheCheckNamesTheItemAndItsScope(t *testing.T) {
	d, f := scopedFake(t)
	f.objs["ipam/address/a1"] = map[string]any{"address": "10.30.0.25", "space": "ipam/ip_space/lab"}
	f.objs["ipam/address/a2"] = map[string]any{"address": "10.30.0.26", "space": "ipam/ip_space/lab", "names": []any{map[string]any{"name": "printer-2f", "type": "user"}, map[string]any{"name": "scan-2f", "type": "dns"}}}
	f.objs["dns/record/r-9"] = map[string]any{"absolute_name_spec": "web.example.com.", "name_in_zone": "web", "dns_rdata": "10.0.0.5", "type": "A", "view": "dns/view/v1", "rdata": map[string]any{"address": "10.0.0.5"}}
	for _, tc := range []struct{ kind, id, value, name, where, scope, scopeID string }{
		{"subnet", "ipam/subnet/n1", "10.30.0.0/24", "users", "IP space", "Corporate", "ipam/ip_space/corp"},
		{"address", "ipam/address/a1", "10.30.0.25", "", "IP space", "Lab", "ipam/ip_space/lab"},
		{"address", "ipam/address/a2", "10.30.0.26", "printer-2f, scan-2f", "IP space", "Lab", "ipam/ip_space/lab"},
		{"dns_zone", "dns/auth_zone/z1", "corp.example.com.", "", "DNS view", "internal", "dns/view/v1"},
		{"dns_record", "dns/record/r-9", "web.example.com.", "", "DNS view", "internal", "dns/view/v1"},
		{"ip_space", "ipam/ip_space/lab", "Lab", "", "", "", ""},
	} {
		_, pre := madePost(t, d, map[string]any{"kind": tc.kind, "id": tc.id, "dry": true})
		it, _ := pre["item"].(map[string]any)
		if it == nil || it["value"] != tc.value || it["name"] != tc.name || it["where"] != tc.where || it["scope"] != tc.scope || it["scope_id"] != tc.scopeID {
			t.Errorf("%s: item = %v, want %+v", tc.kind, pre["item"], tc)
		}
	}
}

func TestMadeDelete_ARecordCheckGivesItsTypeAndValue(t *testing.T) {
	d, f := scopedFake(t)
	f.objs["dns/record/r-9"] = map[string]any{"absolute_name_spec": "web.example.com.", "name_in_zone": "web", "dns_rdata": "10.0.0.5", "type": "A", "view": "dns/view/v1"}
	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-9", "dry": true})
	if it, _ := pre["item"].(map[string]any); it == nil || it["type"] != "A" || it["data"] != "10.0.0.5" {
		t.Errorf("item = %v, want type A and value 10.0.0.5", pre["item"])
	}
}

func TestMadeDelete_AChangedNameOrScopeRefusesTheDelete(t *testing.T) {
	for name, change := range map[string]func(*madeFake){
		"moved to another IP space": func(f *madeFake) { f.objs["ipam/subnet/n1"]["space"] = "ipam/ip_space/lab" },
		"its IP space was renamed":  func(f *madeFake) { f.objs["ipam/ip_space/corp"]["name"] = "Old corporate" },
		"it was renamed":            func(f *madeFake) { f.objs["ipam/subnet/n1"]["name"] = "servers" },
	} {
		d, f := scopedFake(t)
		_, pre := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": true})
		change(f)
		body := map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": false, "confirm": pre["confirm"], "account": pre["account"]}
		if code, _ := madePost(t, d, body); code != 409 {
			t.Errorf("%s: code %d, want 409", name, code)
		}
		if w := f.wrote(); len(w) != 0 {
			t.Errorf("%s: writes = %v, want none", name, w)
		}
	}
}

func TestMadeDelete_AScopeThatCannotBeReadIsNotGuessed(t *testing.T) {
	d, f := scopedFake(t)
	// Not allowed to read it, or it is not there: the answer has no name, never the id in its place.
	f.objStatus = map[string]int{"ipam/ip_space/corp": 403}
	_, pre := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": true})
	if it, _ := pre["item"].(map[string]any); it == nil || it["scope"] != "" || it["where"] != "IP space" {
		t.Errorf("item = %v, want no scope name", pre["item"])
	}
	// The server refuses too, not only the screen: a reason, and no code to delete with.
	if _, sent := pre["confirm"]; sent || !strings.Contains(anyStr(pre["blocked"]), "which IP space") || strings.Contains(anyStr(pre["blocked"]), "ip_space/") {
		t.Errorf("check = %v, want blocked with a plain reason and no confirm code", pre)
	}
	tenant, _ := d.writeIdentity()
	for _, code := range []string{"", confirmCode(tenant, "subnet", "ipam/subnet/n1", strings.Join([]string{"10.30.0.0/24", "", "10.30.0.0/24", "users", "ipam/ip_space/corp", ""}, "\x00"), false)} {
		if st, res := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": false, "confirm": code}); st != 409 || len(f.wrote()) != 0 {
			t.Errorf("delete with no known IP space = %d %v, writes %v; want 409 and none", st, res, f.wrote())
		}
	}
	// The same when Infoblox answers with no IP space at all.
	f.objs["ipam/subnet/n2"] = map[string]any{"address": "10.31.0.0", "cidr": 24, "space": ""}
	if _, none := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n2", "dry": true}); none["confirm"] != nil || !strings.Contains(anyStr(none["blocked"]), "which IP space") {
		t.Errorf("check = %v, want blocked when no IP space is given", none)
	}
	// A block that also holds things lists none of them: deleting those first would not help.
	f.objs["ipam/address_block/b1"] = map[string]any{"address": "10.30.0.0", "cidr": 16, "space": "ipam/ip_space/corp"}
	f.kids = map[string][]any{"ipam/subnet": {map[string]any{"id": "ipam/subnet/n1", "address": "10.30.0.0", "cidr": 24}}}
	if _, blk := madePost(t, d, map[string]any{"kind": "address_block", "id": "ipam/address_block/b1", "dry": true}); blk["inside"] != nil || blk["confirm"] != nil || !strings.Contains(anyStr(blk["blocked"]), "which IP space") {
		t.Errorf("block check = %v, want only the IP space reason", blk)
	}
	// Infoblox failed: say so rather than call the item changed.
	f.objStatus["ipam/ip_space/corp"] = 500
	code, res := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": false, "confirm": pre["confirm"]})
	if code != 502 || !strings.Contains(anyStr(res["error"]), "IP space") || len(f.wrote()) != 0 {
		t.Errorf("code %d %v, writes %v; want 502 naming the IP space and no write", code, res, f.wrote())
	}
}

// A released address is confirmed with who holds it, so the code dies with a change of holder.
func TestMadeDelete_AnAddressThatChangedHolderIsNotReleased(t *testing.T) {
	d, f := scopedFake(t)
	f.objs["ipam/address/a1"] = map[string]any{"address": "10.30.0.25", "space": "ipam/ip_space/lab", "names": []any{map[string]any{"name": "printer-2f"}}}
	_, pre := madePost(t, d, map[string]any{"kind": "address", "id": "ipam/address/a1", "dry": true})
	f.objs["ipam/address/a1"]["names"] = []any{map[string]any{"name": "badge-reader"}}
	code, _ := madePost(t, d, map[string]any{"kind": "address", "id": "ipam/address/a1", "dry": false, "confirm": pre["confirm"], "account": pre["account"]})
	if code != 409 || len(f.wrote()) != 0 {
		t.Errorf("code %d, writes %v; want 409 and none", code, f.wrote())
	}
}

// The confirm step names the item from this answer, so with no name there is
// no code either. The id is never sent as something that can be confirmed.
func TestMadeDelete_AnItemWithNoNameCannotBeDeleted(t *testing.T) {
	d, f := scopedFake(t)
	f.objs["ipam/subnet/n1"] = map[string]any{"space": "ipam/ip_space/corp"}
	_, pre := madePost(t, d, map[string]any{"kind": "subnet", "id": "ipam/subnet/n1", "dry": true})
	if _, sent := pre["confirm"]; sent || !strings.Contains(anyStr(pre["blocked"]), "did not say what this network is called") {
		t.Errorf("check = %v, want blocked with the reason and no code", pre)
	}
}
