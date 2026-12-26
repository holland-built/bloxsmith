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
	s.CachedReadFor("/api/best-practices", time.Minute, nil, read)
	s.CachedReadFor("/api/best-practices", time.Minute, nil, read)
	if runs != 1 {
		t.Fatalf("a good read ran %d times inside its keep time, want 1", runs)
	}
	failed := 0
	bad := func() map[string]any { failed++; return map[string]any{"availability": "error"} }
	s.CachedReadFor("/api/csp/asset-connectors", time.Minute, nil, bad)
	s.CachedReadFor("/api/csp/asset-connectors", time.Minute, nil, bad)
	if failed != 2 {
		t.Fatalf("a failed read ran %d times, want 2: it must not be kept", failed)
	}
}

// A setup check whose host list could not be read is not kept for minutes:
// the next refresh reads it again.
func TestASetupCheckThatCouldNotReadIsNotKept(t *testing.T) {
	s := &Service{Rest: rest.New("http://127.0.0.1:1", rest.NewAuth("k", nil)), Cache: cache.New()}
	runs := 0
	read := func() map[string]any {
		runs++
		return map[string]any{"checks": []bpCheck{unknown(bpCheck{ID: "hosts-down"}, false, "host list")}}
	}
	s.CachedReadFor("/api/best-practices", 5*time.Minute, SetupCheckWhole, read)
	s.CachedReadFor("/api/best-practices", 5*time.Minute, SetupCheckWhole, read)
	if runs != 2 {
		t.Fatalf("a setup check that could not read ran %d times, want 2", runs)
	}
	good := map[string]any{"checks": []bpCheck{{ID: "hosts-down", Status: "passed"}}}
	if !SetupCheckWhole(good) || SetupCheckWhole(map[string]any{"checks": []bpCheck{}}) {
		t.Fatal("a whole setup check must be kept and an empty one must not")
	}
}
