package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestAuditCountSurvivesRequestCancellationAndCachesResult(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/api/auditlog/v1/logs" {
			return false
		}
		once.Do(func() { close(started) })
		select {
		case <-release:
		case <-r.Context().Done():
			return true
		}
		rows := []map[string]any{}
		if r.URL.Query().Get("_offset") == "0" {
			rows = append(rows, map[string]any{"user_name": "person@example.com", "http_code": 200})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": rows})
		return true
	}}
	h, _ := newCachedChassis(t, up)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	defer unblock()
	first := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.ServeHTTP(first, httptest.NewRequest("GET", "/api/csp-audit-count", nil).WithContext(ctx))
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("count did not start")
	}
	cancel()
	unblock()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("count did not finish")
	}
	before := up.total("/api/auditlog/v1/logs")
	next := get(h, "/api/csp-audit-count")
	var result map[string]any
	if err := json.Unmarshal(next.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if next.Code != 200 || result["status"] != "ok" || result["total"] != float64(1) || result["people"] != float64(1) || result["complete"] != true {
		t.Fatalf("next caller = %d %s, want complete count of 1", next.Code, next.Body.String())
	}
	if after := up.total("/api/auditlog/v1/logs"); after != before {
		t.Fatalf("next caller repeated upstream count: calls %d -> %d; cancelled caller got %s", before, after, first.Body.String())
	}
	if first.Body.String() != next.Body.String() {
		t.Fatalf("callers got different results: %s / %s", first.Body.String(), next.Body.String())
	}
}
