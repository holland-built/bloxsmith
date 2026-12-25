package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/runs"
)

func TestDeskRemove_RefusedRetryAfterUnknownStaysUnknown(t *testing.T) {
	d, f, _ := newDeskDeps(t)
	run := seedNetworkRun(t, d, f)
	f.refuseDelete, f.refuseStatus = true, 504
	deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"`+run.ID+`","dry":false}`)
	f.refuseStatus = 403
	deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"`+run.ID+`","dry":false}`)
	got := onlyRun(t, d)
	if o := got.Objects[0]; o.State != runs.Error || o.Outcome != outcomeUnknown || !strings.Contains(o.Error, "may or may not") {
		t.Fatalf("object = %+v", o)
	}
	if strings.Contains(got.Error, "not removed") {
		t.Fatalf("summary = %q", got.Error)
	}
}

func TestAllocateRoute_EmptyAnswerIsAuditedAsUnknown(t *testing.T) {
	for _, body := range []string{`{"results":[]}`, `{}`} {
		d, logPath := newDeleteDeps(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.Method == http.MethodPost {
				io.WriteString(w, body)
				return
			}
			io.WriteString(w, `{"results":[]}`)
		})
		r := httptest.NewRequest("POST", "/api/selfservice/allocate", nil)
		r.RemoteAddr = "127.0.0.1:12345"
		rr := httptest.NewRecorder()
		d.selfserviceAllocate(rr, r, map[string]any{"subnet_id": "s-42", "count": float64(1), "dry": false})
		if rr.Code < 500 {
			t.Fatalf("%s: = %d %s", body, rr.Code, rr.Body.String())
		}
		detail := uaOnly(t, logPath, "selfservice-allocate-unknown", "the allocation may have landed")
		if _, claimed := detail["still_reserved"]; claimed || detail["outcome"] != "unknown" {
			t.Fatalf("%s: audit = %v", body, detail)
		}
	}
}
