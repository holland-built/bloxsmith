package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/runs"
)

// subnetStreamUpstream is a block with one free /24. answer may take over any
// write; shared makes the pick also used in another IP space.
func subnetStreamUpstream(shared bool, answer func(w http.ResponseWriter, r *http.Request) bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if answer(w, r) {
			return
		}
		q := r.URL.Query()
		switch {
		case r.Method == http.MethodDelete:
			io.WriteString(w, `{}`)
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/nextavailablesubnet"):
			io.WriteString(w, `{"results":[{"id":"ipam/subnet/new-1","address":"172.16.128.0","cidr":24}]}`)
		case r.Method == http.MethodPost:
			io.WriteString(w, `{"result":{"id":"x/made"}}`)
		case strings.HasSuffix(r.URL.Path, "/"+uaBlockID):
			io.WriteString(w, `{"result":{"address":"172.16.128.0","cidr":21,"space":"ipam/ip_space/sp-1"}}`)
		case q.Get("_order_by") != "" && q.Get("_offset") != "0":
			io.WriteString(w, `{"results":[]}`)
		case shared && strings.HasSuffix(r.URL.Path, "/ipam/subnet"):
			io.WriteString(w, `{"results":[`+subnetRow("other", "172.16.128.0", "ipam/ip_space/sp-2")+`],"page":{"total_size":"1"}}`)
		default:
			io.WriteString(w, `{"results":[]}`)
		}
	}
}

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

func TestEditCreate_UnknownPickDeleteKeepsItsID(t *testing.T) {
	d, logPath := newInventoryDeps(t, subnetStreamUpstream(true, func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method == http.MethodDelete {
			w.WriteHeader(503)
			return true
		}
		return false
	}))
	d.StateDir = t.TempDir()
	d.Edit = edit.New(d.Rest)
	rr := httptest.NewRecorder()
	d.editCreate(rr, editRequest("POST", "/api/edit/subnet"), map[string]any{"block_id": uaBlockID, "cidr": float64(24), "dry": false})
	if !strings.Contains(rr.Body.String(), "may or may not have been removed") {
		t.Fatalf("= %d %s", rr.Code, rr.Body.String())
	}
	detail := uaOnly(t, logPath, "edit-subnet-create-unreadable", "the pick may still be there")
	if detail["id"] != "ipam/subnet/new-1" || detail["outcome"] != "unknown" {
		t.Fatalf("audit = %v", detail)
	}
	o := onlyRun(t, d).Objects[0]
	if o.ID != "ipam/subnet/new-1" || o.State != runs.Error || o.Outcome != outcomeUnknown {
		t.Fatalf("object = %+v", o)
	}
}
