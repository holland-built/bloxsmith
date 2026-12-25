package server

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// The last event stream moved to Proxblox. Exercise the panic guard on the
// remaining block operation. No local recover here: without the guard, this
// panic escapes the handler and fails the test.
func TestRetagPanicStopsBeforeWrite(t *testing.T) {
	var patches atomic.Int32
	d, _ := newResidualDeps(t, retagUpstream(1, http.StatusOK, &patches))
	d.Provision = nil // the block lookup will panic after the space lookup succeeds
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(nil))
	body := decodeBody(t, rr)
	if rr.Code != http.StatusInternalServerError || body["ok"] != false || body["error"] != "internal error" || patches.Load() != 0 {
		t.Fatalf("panic returned %d %v, sent %d changes", rr.Code, body, patches.Load())
	}
}
