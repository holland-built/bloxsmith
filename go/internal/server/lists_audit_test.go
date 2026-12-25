package server

import (
	"net/http"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
)

// newListsDeps is newDeleteDeps with a dashboard service, for the pages that
// read through it: Made with Bloxsmith and Protected names.
func newListsDeps(t *testing.T, upstream http.HandlerFunc) (*Deps, string) {
	d, logPath := newDeleteDeps(t, upstream)
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: cache.New()}
	return d, logPath
}
