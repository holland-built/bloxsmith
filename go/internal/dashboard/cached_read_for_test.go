package dashboard

import (
	"testing"
	"time"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/rest"
)

// Overview's look at the setup check is kept for its own time, and a failed
// read is never kept.
func TestCachedReadForKeepsAGoodReadAndNotAFailedOne(t *testing.T) {
	s := &Service{Rest: rest.New("http://127.0.0.1:1", rest.NewAuth("k", nil)), Cache: cache.New()}
	runs := 0
	read := func() map[string]any { runs++; return map[string]any{"checks": []any{}} }
	s.CachedReadFor("/api/best-practices", time.Minute, read)
	s.CachedReadFor("/api/best-practices", time.Minute, read)
	if runs != 1 {
		t.Fatalf("a good read ran %d times inside its keep time, want 1", runs)
	}
	failed := 0
	bad := func() map[string]any { failed++; return map[string]any{"availability": "error"} }
	s.CachedReadFor("/api/csp/asset-connectors", time.Minute, bad)
	s.CachedReadFor("/api/csp/asset-connectors", time.Minute, bad)
	if failed != 2 {
		t.Fatalf("a failed read ran %d times, want 2: it must not be kept", failed)
	}
}
