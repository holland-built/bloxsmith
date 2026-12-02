package dashboard

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Stop on the Ask AI page ends the request's context. A tool that makes more
// than one Infoblox call must start none after that: get_dns reads views, then
// zones, and a stop while views is on its way must not lead to the zones call.
func TestRunAITool_StopDuringOneCallStartsNoNext(t *testing.T) {
	viewsArrived := make(chan struct{})
	release := make(chan struct{})
	s, paths := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/ddi/v1/dns/view") {
			close(viewsArrived)
			<-release
		}
		writeResults(w, []map[string]any{})
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan string)
	go func() { done <- s.RunAITool(ctx, "get_dns", map[string]any{}) }()
	<-viewsArrived
	cancel()
	// Infoblox answers the views call after all.
	close(release)
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the tool did not return within 10 s of Stop")
	}
	for _, p := range *paths {
		if strings.HasPrefix(p, "/api/ddi/v1/dns/auth_zone") {
			t.Fatalf("a zones call started after Stop: %v", *paths)
		}
	}
}
