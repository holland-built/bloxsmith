package server

import (
	"strings"
	"testing"
)

// Routes that nothing in the app or its AI tools called, removed 2026-12-01.
// Zone copy moved to Proxblox on 2026-12-24.
func TestRetiredRoutesStayRemoved(t *testing.T) {
	for _, route := range allRoutes(t) {
		for _, gone := range []string{"/api/ipam/availability", "/api/sources", "/api/source/{sid}",
			"/api/dns/zone-copy/targets", "/api/dns/zone-copy/check", "/api/dns/zone-copy/stream", "/api/dns/zone-copy/remove"} {
			if strings.HasSuffix(route, " "+gone) {
				t.Errorf("%s is registered again", route)
			}
		}
	}
}
