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

// proxbloxPaths are routes whose job moved to Proxblox on 2026-12-25. They
// answer 410 the same way, and the sentence says where the job went.
var proxbloxPaths = []string{
	// Create a network.
	"/api/provision/stream",
	// Compare a site, and the site templates it read.
	"/api/templates", "/api/templates/validate", "/api/drift/check",
}

// checkedDeletePaths deleted an item straight by its id until 2026-12-26, with
// no check and no confirm code. Only DELETE is gone: POST and PATCH on them
// still run. The one delete is POST /api/made/delete (made.go).
var checkedDeletePaths = []string{"/api/dns/records/", "/api/ipam/addresses/", "/api/edit/"}

const (
	noLongerDone    = "Bloxsmith no longer does this, so nothing was sent to Infoblox."
	movedToProxblox = "This job is now in Proxblox, so nothing was sent to Infoblox."
	deleteIsChecked = "Bloxsmith deletes an item only after checking it, so nothing was sent to Infoblox. Open the item in Bloxsmith and use its Delete."
)

// onPathList says whether path is on list. An entry ending in "/" covers what
// is under it.
func onPathList(list []string, path string) bool {
	for _, p := range list {
		if path == p || (strings.HasSuffix(p, "/") && strings.HasPrefix(path, p)) {
			return true
		}
	}
	return false
}

// goneToProxblox answers a request for a job that is now in Proxblox.
func (d *Deps) goneToProxblox(w http.ResponseWriter, r *http.Request) {
	d.json(w, r, http.StatusGone, map[string]any{"ok": false, "error": movedToProxblox})
}

// retiredOr answers a retired path with 410 and hands everything else on.
func (d *Deps) retiredOr(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch path := r.URL.Path; {
		case onPathList(proxbloxPaths, path):
			d.goneToProxblox(w, r)
		case onPathList(retiredPaths, path):
			d.json(w, r, http.StatusGone, map[string]any{"ok": false, "error": noLongerDone})
		case r.Method == http.MethodDelete && onPathList(checkedDeletePaths, path):
			d.json(w, r, http.StatusGone, map[string]any{"ok": false, "error": deleteIsChecked})
		default:
			next.ServeHTTP(w, r)
		}
	})
}
