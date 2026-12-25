package server

import (
	"net/http"
	"strings"
)

// retiredPaths are routes Bloxsmith no longer has. They answer 410 with a
// reason, not the file server's bare 404, so an old link or script is told the
// job is gone. Nothing is sent to Infoblox. A path ending in "/" covers what
// is under it.
var retiredPaths = []string{
	// Removed 2026-12-01: nothing in the app or its AI tools called them.
	"/api/ipam/availability", "/api/sources", "/api/source/",
	// Removed 2026-12-24: copying or moving a zone, and address blocks made or
	// torn down from a template.
	"/api/dns/zone-copy/", "/api/provision/block", "/api/teardown/block",
	// Both the demo and its #readiness link used this file. URL fragments
	// stay in the browser, so the server sees the same path for both.
	"/present.html",
}

func isRetired(path string) bool {
	for _, p := range retiredPaths {
		if path == p || (strings.HasSuffix(p, "/") && strings.HasPrefix(path, p)) {
			return true
		}
	}
	return false
}

// retiredOr answers a retired path with 410 and hands everything else on.
func (d *Deps) retiredOr(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isRetired(r.URL.Path) {
			d.json(w, r, http.StatusGone, map[string]any{"ok": false,
				"error": "Bloxsmith no longer does this, so nothing was sent to Infoblox."})
			return
		}
		next.ServeHTTP(w, r)
	})
}
