package server

import (
	"sync"
	"testing"
	"time"
)

// A busy plan (its lock held by a long removal) must not stall the cleanup
// that every Check runs; an idle expired plan is still dropped.
func TestZoneCopy_CleanupSkipsBusyPlan(t *testing.T) {
	t.Parallel()
	var m sync.Map
	busy := &zoneCopyPlan{at: time.Now().Add(-2 * previewLife)}
	idle := &zoneCopyPlan{at: time.Now().Add(-2 * previewLife)}
	m.Store("busy", busy)
	m.Store("idle", idle)
	busy.mu.Lock()
	defer busy.mu.Unlock()

	done := make(chan struct{})
	go func() { dropExpiredZoneCopies(&m); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("cleanup waited on a busy plan")
	}
	if _, ok := m.Load("idle"); ok {
		t.Error("the idle expired plan was kept")
	}
	if _, ok := m.Load("busy"); !ok {
		t.Error("the busy plan was dropped while in use")
	}
}
