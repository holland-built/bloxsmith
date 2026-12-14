package server

import (
	"net/http"
	"os"
	"strings"
	"testing"

	"bloxsmith/internal/runs"
)

// A delete that was sent, but whose result could not be recorded, says outcome
// "unknown": ui/src/lib/writeFailure.js isUnclear reads that key, so the delete
// is not offered again before somebody looked.
func TestMadeDelete_AResultThatCannotBeSavedIsUnclear(t *testing.T) {
	var state string
	f := newMadeFake()
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "DELETE" {
			if err := os.Chmod(state, 0o500); err != nil {
				t.Error(err)
			}
		}
		f.handler(w, r)
	})
	state = t.TempDir()
	d.StateDir = state
	t.Cleanup(func() { os.Chmod(state, 0o700) })
	f.objs["dns/record/r-1"] = map[string]any{"id": "dns/record/r-1", "absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.5"}}
	recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
	if code != 500 || res["outcome"] != "unknown" || !strings.Contains(anyStr(res["error"]), "could not be saved") {
		t.Fatalf("delete = %d %v, want an unclear 500", code, res)
	}
}
