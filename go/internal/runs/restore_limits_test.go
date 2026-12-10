package runs

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestRestoreBodiesExpireOnRewrite(t *testing.T) {
	l := Open(t.TempDir())
	old := Run{ID: "old", Created: time.Now().Add(-31 * 24 * time.Hour).UTC().Format(time.RFC3339), Objects: []Object{{Kind: "dns_record", State: Deleted, Before: json.RawMessage(`{"type":"A"}`)}}}
	if err := l.Add(old); err != nil {
		t.Fatal(err)
	}
	got, _, _ := l.Get("old")
	if len(got.Objects[0].Before) != 0 {
		t.Fatal("31-day-old saved body survived a ledger rewrite")
	}
}

func TestRestoreBodiesCapDropsOldest(t *testing.T) {
	l := Open(t.TempDir())
	now := time.Now()
	err := l.update(func(rs []Run) ([]Run, error) {
		for i := 0; i < 502; i++ {
			rs = append(rs, Run{ID: fmt.Sprint(i), Created: now.Add(time.Duration(i) * time.Second).UTC().Format(time.RFC3339), Objects: []Object{{Kind: "dns_record", State: Deleted, Before: json.RawMessage(`{"type":"A"}`)}}})
		}
		return rs, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	rs, _ := l.List()
	count := 0
	for _, r := range rs {
		if len(r.Objects[0].Before) > 0 {
			count++
		}
	}
	if count != 500 {
		t.Fatalf("saved bodies=%d, want 500", count)
	}
	for _, id := range []string{"0", "1"} {
		r, _, _ := l.Get(id)
		if len(r.Objects[0].Before) > 0 {
			t.Fatalf("oldest body %s retained", id)
		}
	}
}

func TestRestoreBodiesOnlyForSupportedKinds(t *testing.T) {
	l := Open(t.TempDir())
	for _, kind := range []string{"address", "fixed_address", "custom_list", "policy_rule"} {
		if err := l.Add(Run{ID: kind, Objects: []Object{{Kind: kind, Before: json.RawMessage(`{"secret":"discard"}`)}}}); err != nil {
			t.Fatal(err)
		}
		r, _, _ := l.Get(kind)
		if len(r.Objects[0].Before) > 0 {
			t.Errorf("%s retained a body", kind)
		}
	}
}

func TestRestoreClaimAfterRestartIsUnclear(t *testing.T) {
	dir := t.TempDir()
	l := Open(dir)
	for _, state := range []string{"restored", "restoring"} {
		if err := l.Add(Run{ID: state, Objects: []Object{{Kind: "dns_record", State: state, Before: json.RawMessage(`{"type":"A"}`)}}}); err != nil {
			t.Fatal(err)
		}
	}
	l = Open(dir)
	for _, id := range []string{"restored", "restoring"} {
		r, _, _ := l.Get(id)
		o := r.Objects[0]
		if o.State != "restored" || o.Outcome != "unknown" || !strings.Contains(o.Error, "Check Infoblox") {
			t.Errorf("restart left claim unexplained: %+v", o)
		}
	}
}
