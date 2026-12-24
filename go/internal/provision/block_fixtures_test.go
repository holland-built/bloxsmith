package provision

import (
	"net/http"
	"net/http/httptest"

	"bloxsmith/internal/rest"
)

// newTestEngine wires an Engine to a rest.Client pointed at the given
// httptest server, mirroring edit package's newTestClient helper.
func newTestEngine(srv *httptest.Server) *Engine {
	auth := rest.NewAuth("test-key", func() string { return "" })
	return New(rest.New(srv.URL, auth), "")
}

// answerFreecheckRead answers freecheck's full inventory reads (the only
// requests that send _order_by) with an empty tenant, so a fake built for one
// create path need not know every list. It reports whether it answered.
func answerFreecheckRead(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet || r.URL.Query().Get("_order_by") == "" {
		return false
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(`{"results":[]}`))
	return true
}
