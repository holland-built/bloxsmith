package dashboard

import (
	"reflect"
	"testing"
)

func TestActionsAsyncDeduplicatesIDsKeepingFirstAndMissingIDs(t *testing.T) {
	first := map[string]any{"id": "a", "name": "first"}
	noID := map[string]any{"name": "no id"}
	emptyID := map[string]any{"id": "", "name": "empty id"}
	nullID := map[string]any{"id": nil}
	zeroID := map[string]any{"id": float64(0), "name": "zero"}
	second := map[string]any{"id": "b"}
	f := &fakeMCP{listPages: map[float64]map[string]any{
		0:               {"actions": []any{first, noID, emptyID, nullID, zeroID}, "pagination": map[string]any{"has_more": true}},
		actionsPageSize: {"actions": []any{map[string]any{"id": "a", "name": "later"}, second, noID, emptyID, nullID, zeroID}, "pagination": map[string]any{"has_more": false}},
	}}
	got := mergedActions(t, f)
	want := []any{first, noID, emptyID, nullID, zeroID, second, noID, emptyID, nullID}
	if !reflect.DeepEqual(got["actions"], want) {
		t.Fatalf("merged actions = %v, want %v", got["actions"], want)
	}
	if actionsTruncatedOf(t, got) {
		t.Fatal("finished pages reported truncated")
	}
}

func TestActionsAsyncRepeatedIDsStillStopAtFetchCap(t *testing.T) {
	pages := map[float64]map[string]any{}
	for off := 0; off <= actionsMaxFetch; off += actionsPageSize {
		pages[float64(off)] = listPage(0, actionsPageSize, true)
	}
	f := &fakeMCP{listPages: pages}
	got := mergedActions(t, f)
	if n := len(f.callsTo("iq-actions_list_actions")); n != actionsMaxFetch/actionsPageSize {
		t.Fatalf("page reads = %d, want %d", n, actionsMaxFetch/actionsPageSize)
	}
	if n := len(asSlice(got["actions"])); n != actionsPageSize {
		t.Fatalf("merged actions = %d, want %d distinct IDs", n, actionsPageSize)
	}
	if !actionsTruncatedOf(t, got) {
		t.Fatal("fetch cap must report truncation")
	}
}
