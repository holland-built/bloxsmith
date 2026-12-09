package edit

import (
	"net/http"
	"strings"
	"testing"
)

// G3: an unnamed allocation whose stamping PATCH is refused must not report a
// clean success: the addresses were reserved without the reference.
func TestChangeRef_Allocate_RefusedStampIsWarned(t *testing.T) {
	f := newAllocFake(t, allocConfig{nameStatus: 400})
	res, status := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(2), "change_ref": testRef, "dry": false})
	if status != 200 || len(res["addresses"].([]any)) != 2 {
		t.Fatalf("want the reserved address reported, got %d %v", status, res)
	}
	if w := pyStr(res["warning"]); !strings.Contains(w, "change reference") {
		t.Fatalf("want a warning that the reference was not saved, got %v", res)
	}
}

// With no reference and no name there is nothing new to warn about.
func TestChangeRef_Allocate_NoRefNoNameNoNewWarning(t *testing.T) {
	f := newAllocFake(t, allocConfig{nameStatus: 400})
	res, _ := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false})
	if _, has := res["warning"]; has {
		t.Fatalf("warning appeared with no ref and no name: %v", res)
	}
}

// G7: a second edit under the same ticket does not stack the prefix, and a new
// ticket replaces an older leading one.
func TestStampComment_DoesNotStack(t *testing.T) {
	if got := stampComment("[CHG1] note", "CHG1"); got != "[CHG1] note" {
		t.Errorf("same ref stacked: %q", got)
	}
	if got := stampComment("[CHG1] note", "CHG2"); got != "[CHG2] note" {
		t.Errorf("older ref not replaced: %q", got)
	}
	if got := stampComment("[CHG1]", "CHG2"); got != "[CHG2]" {
		t.Errorf("bare older ref: %q", got)
	}
	if got := stampComment("[not a ref] note", "CHG2"); got != "[CHG2] [not a ref] note" {
		t.Errorf("a bracket that is not a reference was eaten: %q", got)
	}
}

func TestChangeRef_HostUpdate_SecondEditUnderSameTicketKeepsComment(t *testing.T) {
	f := builderFakeServer(t, func(r builderReq) (int, string) {
		if r.Method == http.MethodGet {
			return 200, `{"result":{"id":"ipam/host/h1","comment":"[CHG0012345] old","tags":{"change_ref":"CHG0012345"}}}`
		}
		return 200, `{"result":{"id":"ipam/host/h1"}}`
	})
	f.client().HostUpdate(M{"id": "ipam/host/h1", "name": "n2", "change_ref": testRef, "dry": false})
	var patch builderReq
	for _, c := range f.calls() {
		if c.Method == http.MethodPatch {
			patch = c
		}
	}
	builderWantField(t, patch, "comment", "[CHG0012345] old")
}
