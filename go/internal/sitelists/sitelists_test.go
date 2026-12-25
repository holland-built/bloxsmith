package sitelists

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestReadExistingExclusionsWithoutChangingLists(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "site_lists.json")
	state := Open(dir)
	if got, err := state.NeverAdd("first"); err != nil || len(got) != 0 {
		t.Fatalf("missing file: exclusions %v, error %v", got, err)
	}
	const saved = `{
		"first": {"never_add":["keep.example"],"watches":{"7":{"list_id":7,"added":["old.example"]}}},
		"second": {"never_add":["other.example"]}
	}`
	if err := os.WriteFile(path, []byte(saved), 0600); err != nil {
		t.Fatal(err)
	}
	for account, want := range map[string][]string{
		"first": {"keep.example"}, "second": {"other.example"}, "new": nil,
	} {
		got, err := state.NeverAdd(account)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%s: exclusions %v, error %v, want %v", account, got, err, want)
		}
	}
	if got, err := os.ReadFile(path); err != nil || string(got) != saved {
		t.Fatalf("existing list data changed or became unreadable: %v", err)
	}
	if err := os.WriteFile(path, []byte(`{"first":`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := state.NeverAdd("first"); err == nil {
		t.Fatal("a broken file must not be treated as an empty list")
	}
}
