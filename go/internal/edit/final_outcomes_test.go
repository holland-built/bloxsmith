package edit

import (
	"strings"
	"testing"
)

func TestAllocateName_UnknownIsNotCalledFailed(t *testing.T) {
	for _, tc := range []struct {
		st   int
		want string
	}{{500, "may or may not"}, {202, "may or may not"}, {403, "could not be set"}} {
		f := newAllocFake(t, allocConfig{nameStatus: tc.st})
		res, _ := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false, "name": "printer"})
		if !strings.Contains(pyStr(res["warning"]), tc.want) {
			t.Fatalf("status %d: warning = %v", tc.st, res["warning"])
		}
	}
}

func TestAllocate_EmptyAnswerIsUnknown(t *testing.T) {
	for _, body := range []string{`{"results":[]}`, `{}`} {
		f := newAllocFake(t, allocConfig{allocBody: body})
		res, status := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false})
		if resultOK(res) || status < 500 || !strings.Contains(pyStr(res["error"]), "may or may not") {
			t.Fatalf("%s: = %d %v", body, status, res)
		}
	}
}

func TestAllocate_EmptyAnswerIsMarkedUnknown(t *testing.T) {
	f := newAllocFake(t, allocConfig{allocBody: `{"results":[]}`})
	res, _ := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false})
	if res["outcome"] != "unknown" {
		t.Fatalf("result = %v", res)
	}
}

// An allocate with an empty or unreadable reply may have reserved an address,
// so it is marked unknown and the route writes an audit row for it.
func TestAllocate_UnreadableAnswerIsMarkedUnknown(t *testing.T) {
	f := newAllocFake(t, allocConfig{allocBody: "not json"})
	res, _ := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false})
	if res["outcome"] != "unknown" {
		t.Fatalf("result = %v", res)
	}
}

// An allocate with no clear answer may have reserved an address, so it is
// marked unknown. A clear refusal is not.
func TestAllocate_NoClearStatusIsMarkedUnknown(t *testing.T) {
	for _, tc := range []struct {
		st      int
		unknown bool
	}{{500, true}, {504, true}, {202, true}, {204, true}, {403, false}, {409, false}} {
		f := newAllocFake(t, allocConfig{allocStatus: tc.st, allocBody: `{}`})
		res, _ := f.client().SelfserviceAllocate(M{"subnet_id": "s-42", "count": float64(1), "dry": false})
		if (res["outcome"] == "unknown") != tc.unknown {
			t.Fatalf("status %d: result = %v", tc.st, res)
		}
	}
}
