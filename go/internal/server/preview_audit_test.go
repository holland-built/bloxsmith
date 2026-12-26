package server

import (
	"net/http/httptest"
	"strings"
	"testing"
)

// Codex review of UX round 1: the DNS record Preview (PATCH /api/dns/records
// with "dry": true) sends nothing, so it must not add a "Change allowed" row.
// New gives the write guard the write lock's own Preview test.
func TestDryPreviewIsNotLoggedAsAChange(t *testing.T) {
	h, d, _ := lockedTestServer(t)
	var got []string
	d.Guard.Audit = func(event, actor, method, path string) { got = append(got, method+" "+path) }
	send := func(body string) {
		r := lockReq("PATCH", "/api/dns/records")
		r.Body = httptest.NewRequest("PATCH", "/", strings.NewReader(body)).Body
		h.ServeHTTP(httptest.NewRecorder(), r)
	}
	send(`{"id":"dns/record/r1","dry":true}`)
	if len(got) != 0 {
		t.Fatalf("a dry preview was logged as a change: %v", got)
	}
	send(`{"id":"dns/record/r1"}`)
	if len(got) != 1 {
		t.Fatalf("a real change was not logged once: %v", got)
	}
}
