package server

import (
	"strings"
	"testing"

	"bloxsmith/internal/demo"
)

// The demo data's reverse zone covers 10.250.0.0/16, so a reverse (PTR) record
// for a demo address has somewhere to go.
const testRevZone = "250.10.in-addr.arpa."

func TestDemoData_PreviewListsTheReverseZone(t *testing.T) {
	d, f := demoDataDeps(t)
	_, body := ddCall(t, d, "POST", "/api/demo-data", `{"dry":true}`)
	found := false
	for _, x := range asList(body["would_make"]) {
		m, _ := x.(map[string]any)
		if m["kind"] == "dns_zone" && m["name"] == testRevZone {
			found = true
		}
	}
	if !found {
		t.Fatalf("preview would_make = %v, want the reverse zone %s", body["would_make"], testRevZone)
	}
	if w := f.writeLog(); len(w) != 0 {
		t.Fatalf("a preview wrote %v", w)
	}
}

func TestDemoData_SetupMakesTheReverseZoneTagged(t *testing.T) {
	d, f := demoDataDeps(t)
	body := setUp(t, d)
	vw := f.find("dns/view", "name", "bloxsmith-demo-jsmith")
	rz := f.find("dns/auth_zone", "fqdn", testRevZone)
	if rz == nil || vw == nil || rz["view"] != vw["id"] || rz["primary_type"] != "cloud" || ownerTag(rz) != "jsmith@example.com" {
		t.Fatalf("reverse zone = %v, want %s in view %v, cloud, tagged for jsmith", rz, testRevZone, vw)
	}
	if idOf(body["reverse_zone"]) != rz["id"] {
		t.Fatalf("reported reverse_zone %v, made %v", body["reverse_zone"], rz["id"])
	}
	rs := demoDataRuns(t, d)
	held := false
	for _, o := range rs[0].Objects {
		if o.ID == rz["id"] && o.Kind == "dns_zone" && strings.Contains(o.Label, testRevZone) {
			held = true
		}
	}
	if !held {
		t.Fatalf("run objects %+v do not hold the reverse zone %v", rs[0].Objects, rz["id"])
	}
}

func TestDemoData_RepeatSetupAdoptsTheReverseZoneOnlyWhenTagged(t *testing.T) {
	for _, tc := range []struct {
		name  string
		tags  map[string]any
		adopt bool
	}{
		{"tagged for this person", map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, f := demoDataDeps(t)
			vw := f.add("dns/view", map[string]any{"name": "bloxsmith-demo-jsmith", "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
			rz := map[string]any{"fqdn": testRevZone, "view": vw}
			if tc.tags != nil {
				rz["tags"] = tc.tags
			}
			rzID := f.add("dns/auth_zone", rz)
			body := setUp(t, d)
			if idOf(body["reverse_zone"]) != rzID {
				t.Fatalf("reverse_zone = %v, want the one already there %s", body["reverse_zone"], rzID)
			}
			if n := f.count("dns/auth_zone"); n != 2 {
				t.Fatalf("%d zones, want the forward zone and the one reverse zone", n)
			}
			held := false
			for _, o := range demoDataRuns(t, d)[0].Objects {
				held = held || o.ID == rzID
			}
			if held != tc.adopt {
				t.Fatalf("run holds the reverse zone = %t, want %t", held, tc.adopt)
			}
		})
	}
}

func TestDemoData_RemoveDeletesTheReverseZoneInOrder(t *testing.T) {
	d, f := demoDataDeps(t)
	body := setUp(t, d)
	vw, zn, rz := idOf(body["view"]), idOf(body["zone"]), idOf(body["reverse_zone"])
	if rz == "" {
		t.Fatalf("no reverse zone made: %v", body)
	}
	ptr := f.add("dns/record", map[string]any{"zone": rz, "type": "PTR", "name_in_zone": "5.1"})
	soa := f.add("dns/record", map[string]any{"zone": rz, "type": "SOA", "name_in_zone": ""})
	before := len(f.writeLog())
	code, res, prev := removeAll(t, d)
	if code != 200 || res["ok"] != true {
		t.Fatalf("remove = %d %v", code, res)
	}
	listed := map[string]bool{}
	for _, x := range asList(prev["would_remove"]) {
		listed[idOf(x)] = true
	}
	if !listed[rz] || !listed[ptr] || listed[soa] {
		t.Fatalf("remove preview %v: want the reverse zone and its PTR, not its SOA", prev["would_remove"])
	}
	pos := map[string]int{}
	for i, w := range f.writeLog()[before:] {
		pos[strings.TrimPrefix(w, "DELETE ")] = i + 1
	}
	if pos[ptr] == 0 || pos[rz] == 0 || pos[vw] == 0 || pos[ptr] > pos[rz] || pos[rz] > pos[vw] || pos[zn] > pos[vw] {
		t.Fatalf("deletes = %v, want the PTR, then the reverse zone, then the view", f.writeLog()[before:])
	}
	if f.has(rz) {
		t.Fatalf("reverse zone %s still there", rz)
	}
}

func TestDemoData_SomeoneElsesReverseZoneIsAConflict(t *testing.T) {
	d, f := demoDataDeps(t)
	vw := f.add("dns/view", map[string]any{"name": "bloxsmith-demo-jsmith", "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
	rz := f.add("dns/auth_zone", map[string]any{"fqdn": testRevZone, "view": vw, "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@partner.com"}})
	if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["conflict"] != true {
		t.Fatalf("status = %v, want conflict", st)
	}
	if code, body := setupLive(t, d); code != 409 || body["conflict"] != true {
		t.Fatalf("set up = %d %v, want 409 conflict", code, body)
	}
	code, prev := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`)
	if code != 409 {
		t.Fatalf("remove preview = %d %v, want 409", code, prev)
	}
	ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
	if w := f.writeLog(); len(w) != 0 || !f.has(rz) {
		t.Fatalf("someone else's reverse zone: writes %v, still there %t", w, f.has(rz))
	}
}

// An untagged zone of the demo names in the person's view was not made for
// them: Remove would skip it and then never delete the view, so it is a
// conflict, like an untagged IP space, and nothing touches it.
func TestDemoData_UntaggedDemoZoneIsAConflict(t *testing.T) {
	for _, fqdn := range []string{testRevZone, "jsmith.bloxsmith-demo.test."} {
		t.Run(fqdn, func(t *testing.T) {
			d, f := demoDataDeps(t)
			vw := f.add("dns/view", map[string]any{"name": "bloxsmith-demo-jsmith", "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
			z := f.add("dns/auth_zone", map[string]any{"fqdn": fqdn, "view": vw})
			if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["conflict"] != true || st["ready"] != false {
				t.Fatalf("status = %v, want conflict", st)
			}
			if code, body := setupLive(t, d); code != 409 || body["conflict"] != true {
				t.Fatalf("set up = %d %v, want 409 conflict", code, body)
			}
			if code, body := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`); code != 409 {
				t.Fatalf("remove preview = %d %v, want 409", code, body)
			}
			if w := f.writeLog(); len(w) != 0 || !f.has(z) {
				t.Fatalf("untagged zone: writes %v, still there %t", w, f.has(z))
			}
		})
	}
}

// The server's reverse zone name is the one the edit package's PTR check finds.
func TestDemoData_ReverseZoneNameMatchesDemoPackage(t *testing.T) {
	if demo.ReverseZone != testRevZone {
		t.Fatalf("demo.ReverseZone = %q, want %q", demo.ReverseZone, testRevZone)
	}
}
