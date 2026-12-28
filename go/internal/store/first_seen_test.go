package store

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

const acct = "acct-1"

func open(name string, ids ...string) SeenFeed { return SeenFeed{Name: name, Open: ids, Whole: true} }

// writeRecords puts a history on disk, as an earlier run left it.
func writeRecords(t *testing.T, s *Store, recs map[string]map[string]float64) {
	t.Helper()
	b, _ := json.Marshal(recs)
	if err := os.WriteFile(s.firstSeenFile(), b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func key(account, feed, id string) string { return account + firstSeenSep + feed + firstSeenSep + id }

func TestFirstSeen_FirstRunStartsARecordAndKeepsIt(t *testing.T) {
	s := newTestStore(t)
	first := s.FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]
	if first == 0 {
		t.Fatal("a first run gave no time")
	}
	before, err := os.ReadFile(s.firstSeenFile())
	if err != nil {
		t.Fatalf("nothing was saved: %v", err)
	}
	if again := s.FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]; again != first {
		t.Fatalf("first seen moved from %v to %v", first, again)
	}
	// Incidents asks every 20 seconds: a read with nothing new writes nothing.
	if after, _ := os.ReadFile(s.firstSeenFile()); !bytes.Equal(before, after) {
		t.Fatal("a read with nothing new rewrote the file")
	}
	if got := New(s.stateDir).FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]; got != first {
		t.Fatalf("a restart moved first seen from %v to %v", first, got)
	}
}

// The one rule: only a whole read ends a record, and it does so at once.
func TestFirstSeen_OnlyAWholeReadEndsARecord(t *testing.T) {
	old := now() - 3600
	for _, tc := range []struct {
		name string
		read SeenFeed
		kept bool
	}{
		{"a whole read without it", SeenFeed{Name: "dns", Whole: true}, false},
		{"a partial or failed read without it", SeenFeed{Name: "dns"}, true},
		{"a whole read that cannot tell", SeenFeed{Name: "dns", Unsure: []string{"e1"}, Whole: true}, true},
		{"a whole read of something else", SeenFeed{Name: "dhcp", Whole: true}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newTestStore(t)
			writeRecords(t, s, map[string]map[string]float64{key(acct, "dns", "e1"): {"first": old, "last": now()}})
			if got := s.FirstSeen(acct, tc.read)["dns"]["e1"]; got != 0 {
				t.Fatalf("a problem the read does not show has a time: %v", got)
			}
			if got := s.FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]; (got == old) != tc.kept {
				t.Fatalf("first seen = %v, old %v, want kept %v", got, old, tc.kept)
			}
		})
	}
}

func TestFirstSeen_PartialReadStartsNothing(t *testing.T) {
	s := newTestStore(t)
	if got := s.FirstSeen(acct, SeenFeed{Name: "dns", Open: []string{"e1"}}); len(got["dns"]) != 0 {
		t.Fatalf("a partial read started a record: %v", got)
	}
	if _, err := os.Stat(s.firstSeenFile()); err == nil {
		t.Fatal("a partial read wrote the file")
	}
}

// A record belongs to one Portal account. One saved before accounts were
// recorded may be anyone's, so nobody gets it.
func TestFirstSeen_AccountsAreApart(t *testing.T) {
	s := newTestStore(t)
	old := now() - 3600
	writeRecords(t, s, map[string]map[string]float64{
		key(acct, "dns", "e1"): {"first": old, "last": now()},
		"dns\x00e2":            {"first": old, "last": now()},
		"__meta__":             {"last_poll": now()},
	})
	if got := s.FirstSeen("acct-2", open("dns", "e1", "e2"))["dns"]; got["e1"] == old || got["e2"] == old {
		t.Fatalf("another account's or an unscoped record was used: %v", got)
	}
	if got := s.FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]; got != old {
		t.Fatalf("first seen = %v, want this account's own %v", got, old)
	}
}

func TestFirstSeen_NoAccountRecordsNothing(t *testing.T) {
	s := newTestStore(t)
	if got := s.FirstSeen("", open("dns", "e1")); len(got["dns"]) != 0 {
		t.Fatalf("times without an account: %v", got)
	}
	if _, err := os.Stat(s.firstSeenFile()); err == nil {
		t.Fatal("a record was written without an account")
	}
}

func TestFirstSeen_OldRecordsAreDropped(t *testing.T) {
	s := newTestStore(t)
	n := now()
	writeRecords(t, s, map[string]map[string]float64{
		key("gone", "dns", "e1"): {"first": n - 90*86400, "last": n - 31*86400},
		key("away", "dns", "e1"): {"first": n - 90*86400, "last": n - 29*86400},
		"__meta__":               {"last_poll": n},
	})
	s.FirstSeen(acct, open("dns", "e1"))
	b, _ := os.ReadFile(s.firstSeenFile())
	if saved := string(b); strings.Contains(saved, "gone") || strings.Contains(saved, "__meta__") || !strings.Contains(saved, "away") {
		t.Fatalf("saved = %s", saved)
	}
}

// A history that cannot be read is not "nothing has been seen": no time is
// given and what is there is left alone.
func TestFirstSeen_UnreadableHistoryIsLeftAlone(t *testing.T) {
	s := newTestStore(t)
	if err := os.WriteFile(s.firstSeenFile(), []byte("not valid json{{{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := s.FirstSeen(acct, open("dns", "e1")); len(got["dns"]) != 0 {
		t.Fatalf("a time from an unreadable history: %v", got)
	}
	if b, _ := os.ReadFile(s.firstSeenFile()); string(b) != "not valid json{{{" {
		t.Fatalf("the file was changed: %s", b)
	}

	s = newTestStore(t)
	if err := os.MkdirAll(s.firstSeenFile(), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := s.FirstSeen(acct, open("dns", "e1")); len(got["dns"]) != 0 {
		t.Fatalf("a time from an unreadable path: %v", got)
	}
}

func TestFirstSeen_OutsideEditIsReadBack(t *testing.T) {
	s := newTestStore(t)
	s.FirstSeen(acct, open("dns", "e1"))
	n := now()
	writeRecords(t, s, map[string]map[string]float64{key(acct, "dns", "e1"): {"first": n - 600, "last": n}, key("x", "y", "z"): {"last": n}})
	if got := s.FirstSeen(acct, open("dns", "e1"))["dns"]["e1"]; got != n-600 {
		t.Fatalf("first seen = %v, want the edited %v", got, n-600)
	}
}
