package provision

import (
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestBlockTeardown_NoClearAnswerIsNotCalledFailed(t *testing.T) {
	_, err, _, _ := runBlockTeardown(t, partialParentID) // the fake answers 500
	if err == nil || strings.Contains(err.Error(), "Failed to delete") || !strings.Contains(err.Error(), "may or may not") {
		t.Fatalf("error = %v, want an unknown result", err)
	}
}

// Every create, delete and retag failure in these files goes through the one
// helper, so a new line cannot quietly say Failed on a 500.
func TestProvisionWriteFailuresUseTheHelper(t *testing.T) {
	direct := regexp.MustCompile(`perr\("Failed to (create|delete|retag)`)
	for _, name := range []string{"block.go"} {
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if m := direct.Find(src); m != nil {
			t.Fatalf("%s still builds %q by hand", name, m)
		}
	}
}

func TestRollbackIncompleteStep_CountsEachKind(t *testing.T) {
	got := rollbackIncompleteStep([]any{
		M{"id": "a", "status": 500}, M{"id": "b", "status": 0},
		M{"id": "c", "status": 403},
		M{"id": "", "status": 0, "reason": "no id"},
	})
	for _, want := range []string{"2 may or may not be deleted", "1 refused by Infoblox", "1 never sent"} {
		if !strings.Contains(got, want) {
			t.Fatalf("step = %q, want %q", got, want)
		}
	}
}

// The tests that used to read "Failed to ..." on a 500 now read the unknown
// wording, so this keeps the refused wording pinned for every action.
func TestFailedWrite_OnlyAClearRefusalSaysFailed(t *testing.T) {
	for _, action := range []string{"create host", "delete block", "retag block"} {
		for _, st := range []int{400, 401, 403, 404, 409} {
			if got := failedWrite(action, "x", st).Error(); !strings.HasPrefix(got, "Failed to "+action+" x: status") {
				t.Fatalf("%s %d = %q", action, st, got)
			}
		}
		for _, st := range []int{0, 500, 502, 503, 504, 200, 202, 204} {
			if got := failedWrite(action, "x", st).Error(); !strings.HasPrefix(got, "No clear answer to "+action+" x") {
				t.Fatalf("%s %d = %q", action, st, got)
			}
		}
	}
}

func has(m M, k string) bool { _, ok := m[k]; return ok }

func TestBlockTeardown_AcceptedDeleteIsUnknownAndCarriesOn(t *testing.T) {
	for _, tc := range []struct {
		st      int
		deleted int
		unknown bool
	}{{202, 1, true}, {200, 2, false}, {204, 2, false}} {
		tenant := &partialBlockTenant{failDeleteID: partialChildID, failStatus: tc.st}
		srv := httptest.NewServer(tenant.handler())
		t.Cleanup(srv.Close)
		e := newTestEngine(srv)
		e.Export = &ExportWriter{Dir: t.TempDir()}
		var steps []string
		out, err := e.NewBlockDecommissioner("regional-blocks", "default", false, collectSteps(&steps)).Decommission()
		if err != nil || len(tenant.deletes) != 2 {
			t.Fatalf("status %d: err %v, deletes %v", tc.st, err, tenant.deletes)
		}
		if n := len(getList(out, "blocks_deleted")); n != tc.deleted {
			t.Fatalf("status %d: blocks_deleted = %d, want %d", tc.st, n, tc.deleted)
		}
		if has(out, "unconfirmed") != tc.unknown || strings.Contains(strings.Join(steps, "\n"), "may or may not") != tc.unknown {
			t.Fatalf("status %d: out %v, steps %v", tc.st, out, steps)
		}
	}
}

func TestRetagBlock_AcceptedPatchIsUnknown(t *testing.T) {
	for _, tc := range []struct {
		st      int
		unknown bool
	}{{202, true}, {200, false}, {201, false}, {204, false}} {
		e, f := newBlockAPIHarness(t)
		f.patchStatus = tc.st
		out, err := e.RetagBlock(retagBlockFixture(), "available", false)
		if err != nil {
			t.Fatalf("status %d: %v", tc.st, err)
		}
		if (out["unconfirmed"] == true) != tc.unknown {
			t.Fatalf("status %d: out = %v", tc.st, out)
		}
	}
}
