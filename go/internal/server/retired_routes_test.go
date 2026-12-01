package server

import (
	"strings"
	"testing"
)

// Routes that nothing in the app or its AI tools called, removed 2026-12-01.
func TestRetiredRoutesStayRemoved(t *testing.T) {
	for _, route := range allRoutes(t) {
		for _, gone := range []string{"/api/ipam/availability", "/api/sources", "/api/source/{sid}"} {
			if strings.HasSuffix(route, " "+gone) {
				t.Errorf("%s is registered again", route)
			}
		}
	}
}
