package sitelists

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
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

func TestEditPreservesOtherSettingsAndRefusesDamagedFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "site_lists.json")
	s := Open(dir)
	raw := []byte(`{"a":{"watches":{"7":{"added":["old.example"]}}},"b":{"never_add":["other.example"]}}`)
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"one.example", "two.example"} {
		if _, err := s.ChangeNeverAdd("a", name, true); err != nil {
			t.Fatal(err)
		}
	}
	if left, err := s.ChangeNeverAdd("a", "one.example", false); err != nil || !slices.Equal(left, []string{"two.example"}) {
		t.Fatalf("%v %v", left, err)
	}
	got, err := os.ReadFile(path)
	var before, after map[string]any
	if err != nil || json.Unmarshal(raw, &before) != nil || json.Unmarshal(got, &after) != nil {
		t.Fatal("cannot read settings")
	}
	delete(after["a"].(map[string]any), "never_add")
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("unrelated settings changed: %s", got)
	}
	if err := os.WriteFile(path, []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ChangeNeverAdd("a", "new.example", true); err == nil {
		t.Fatal("wrote over broken settings")
	}
	if got, _ := os.ReadFile(path); string(got) != "{" {
		t.Fatal("lost original settings")
	}
}
