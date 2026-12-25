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
// answer 410 the same way, and the sentence says where the job went. Listed one
// by one, not as /api/lists/, because Block this website still reads
// /api/lists/items.
var proxbloxPaths = []string{
	// Create a network.
	"/api/provision/stream",
	// Compare a site, and the site templates it read.
	"/api/templates", "/api/templates/validate", "/api/drift/check",
	// Block websites: the lists, their watches and their suggestions.
	"/api/lists/inforank", "/api/lists/busiest", "/api/lists/never-add",
	"/api/lists/targets", "/api/lists/apply", "/api/lists/watches",
	"/api/lists/watch", "/api/lists/proposals", "/api/lists/proposal/apply",
}

const (
	noLongerDone    = "Bloxsmith no longer does this, so nothing was sent to Infoblox."
	movedToProxblox = "This job is now in Proxblox, so nothing was sent to Infoblox."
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

func isRetired(path string) bool {
	return onPathList(retiredPaths, path) || onPathList(proxbloxPaths, path)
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
		default:
			next.ServeHTTP(w, r)
		}
	})
}
