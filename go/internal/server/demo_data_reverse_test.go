package server

import (
	"strings"
	"testing"

	demo "bloxsmith/internal/democleanup"
)

// The demo data's reverse zone covers 10.250.0.0/16, so a reverse (PTR) record
// for a demo address has somewhere to go.
const testRevZone = "250.10.in-addr.arpa."

func TestDemoData_RemoveDeletesTheReverseZoneInOrder(t *testing.T) {
	d, f := demoDataDeps(t)
	body := oldExamples(t, d, f)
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

// The server's reverse zone name is the one the edit package's PTR check finds.
func TestDemoData_ReverseZoneNameMatchesDemoPackage(t *testing.T) {
	if demo.ReverseZone != testRevZone {
		t.Fatalf("demo.ReverseZone = %q, want %q", demo.ReverseZone, testRevZone)
	}
}
