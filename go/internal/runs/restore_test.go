package runs

import (
	"encoding/json"
	"testing"
)

func TestLedgerPreservesDeleteSnapshotAndOldRuns(t *testing.T) {
	dir := t.TempDir()
	l := Open(dir)
	before := json.RawMessage(`{"id":"dns/record/old","rdata":{"address":"10.0.0.8"},"extra":{"kept":true}}`)
	for _, r := range []Run{{ID: "old", Source: "delete", Status: Built, Objects: []Object{{ID: "dns/record/older", Kind: "dns_record", State: Deleted}}}, {ID: "new", Source: "delete", Status: Built, Objects: []Object{{ID: "dns/record/old", Kind: "dns_record", State: "restored", Before: before, NewID: "dns/record/new"}}}} {
		if err := l.Add(r); err != nil {
			t.Fatal(err)
		}
	}
	l = Open(dir)
	old, found, err := l.Get("old")
	if err != nil || !found || len(old.Objects[0].Before) != 0 {
		t.Fatalf("old run: %+v %v", old, err)
	}
	fresh, found, err := l.Get("new")
	if err != nil || !found || fresh.Objects[0].NewID != "dns/record/new" {
		t.Fatalf("new run: %+v %v", fresh, err)
	}
	var body map[string]any
	if err := json.Unmarshal(fresh.Objects[0].Before, &body); err != nil || body["extra"].(map[string]any)["kept"] != true {
		t.Fatalf("saved body=%s err=%v", fresh.Objects[0].Before, err)
	}
}
