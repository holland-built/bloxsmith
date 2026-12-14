package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// G2: previews of the two block routes never ask for a reference.
func TestChangeRef_BlockPreviewsNeverAsk(t *testing.T) {
	for _, path := range []string{"/api/provision/block", "/api/teardown/block"} {
		for _, body := range []string{`{"template":"t","dry":true}`, `{"template":"t"}`} {
			_, h, s := refGate(t, true)
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, refReq("POST", path, body, ""))
			if rr.Code != 200 || !s.called || s.body != body {
				t.Fatalf("%s %s: preview got %d called=%v body=%q", path, body, rr.Code, s.called, s.body)
			}
		}
		_, h, s := refGate(t, true)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, refReq("POST", path, `{"template":"t","dry":false}`, ""))
		if rr.Code != 428 || s.called {
			t.Fatalf("%s live without ref: %d called=%v", path, rr.Code, s.called)
		}
	}
}

// G6: the query value is accepted only on the GET streams. A POST with only
// ?change_ref= is refused, because nothing could stamp it.
func TestChangeRef_QueryAcceptedOnlyOnStreams(t *testing.T) {
	_, h, s := refGate(t, true)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate?change_ref=CHG1", `{"dry":false}`, ""))
	if rr.Code != 428 || s.called {
		t.Fatalf("POST with query only: %d called=%v", rr.Code, s.called)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("DELETE", "/api/edit/zone/z1?change_ref=CHG1", "", ""))
	if rr.Code != 428 {
		t.Fatalf("DELETE with query only: %d", rr.Code)
	}
}

// A live POST with the header and an empty body still carries the reference.
func TestChangeRef_EmptyBodyStillStamped(t *testing.T) {
	_, h, s := refGate(t, true)
	rr := httptest.NewRecorder()
	r := httptest.NewRequest("POST", "/api/lab/resume", strings.NewReader(""))
	r.RemoteAddr = "127.0.0.1:12345"
	r.Header.Set("X-Change-Ref", "CHG5")
	h.ServeHTTP(rr, r)
	if rr.Code != 200 || !strings.Contains(s.body, `"change_ref":"CHG5"`) {
		t.Fatalf("%d body=%q", rr.Code, s.body)
	}
}

// G1: handlers that rebuild their own bodies (desk, seed-demo, the network stream)
// read the accepted reference from the request context.
func TestChangeRef_HandlerSeesAcceptedRefInContext(t *testing.T) {
	d, _, _ := refGate(t, true)
	var got string
	h := d.withWriteLock(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = ctxRef(r)
		_, _ = io.Copy(io.Discard, r.Body)
	}))
	h.ServeHTTP(httptest.NewRecorder(), refReq("POST", "/api/desk/run", `{"job":"ip","dry":false}`, "CHG9"))
	if got != "CHG9" {
		t.Fatalf("ctxRef = %q", got)
	}
}
