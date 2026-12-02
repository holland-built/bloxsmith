package server

import (
	"strings"
	"testing"
	"time"
)

// Review 3-1: the Demo server's space carries the person's own owner tag
// (Terraform tags it now), yet Set up uses it without recording it, and
// Remove never plans to delete it, so the Demo server's subnet in it does
// not turn every Remove into a failure.
func TestDemoData_TaggedDemoServerSpaceIsNeverOwned(t *testing.T) {
	d, f := demoDataDeps(t)
	sp := f.add("ipam/ip_space", map[string]any{"name": "bloxsmith-demo-jsmith",
		"tags": map[string]any{"managed_by": "bloxsmith", "bloxsmith_demo_owner": "jsmith@example.com"}})
	srvNet := f.add("ipam/subnet", map[string]any{"space": sp, "address": "10.99.0.0", "cidr": float64(24)})
	holdNetSpace(t, d, sp)
	if body := setUp(t, d); idOf(body["space"]) != sp {
		t.Fatalf("set up did not use the Demo server's space: %v", body["space"])
	}
	for _, o := range demoDataRuns(t, d)[0].Objects {
		if o.ID == sp {
			t.Fatal("the Demo server's space was recorded as demo data")
		}
	}
	code, res, _ := removeAll(t, d)
	if code != 200 || !f.has(sp) || !f.has(srvNet) {
		t.Fatalf("remove = %d %v; the Demo server's space and network must stay", code, res)
	}
	for _, w := range f.writeLog() {
		if w == "DELETE "+sp {
			t.Fatal("remove tried to delete the Demo server's space")
		}
	}
}

// Review 3-2: Set up and Remove hold the demo lock a Demo server build
// takes, for the whole run, so a build cannot start between the busy check
// and the writes. A held lock is refused at once with the busy message.
func TestDemoData_HoldsTheDemoServerLock(t *testing.T) {
	d, f := demoDataDeps(t)
	release, err := d.demoStore().Lock(time.Now)
	if err != nil {
		t.Fatal(err)
	}
	code, body := setupLive(t, d)
	if code != 409 || !strings.Contains(anyStr(body["error"]), "demo server") || len(f.writeLog()) != 0 {
		t.Fatalf("set up while a demo server build holds the lock = %d %v, writes %v", code, body, f.writeLog())
	}
	release()

	// While Set up and Remove write, a build could not take the lock.
	free := 0
	f.onWrite = func() {
		if r, err := d.demoStore().Lock(time.Now); err == nil {
			free++
			r()
		}
	}
	setUp(t, d)
	if code, res, _ := removeAll(t, d); code != 200 {
		t.Fatalf("remove = %d %v", code, res)
	}
	f.onWrite = nil
	if free != 0 {
		t.Fatalf("the demo lock was free during %d writes", free)
	}
	r, err := d.demoStore().Lock(time.Now)
	if err != nil {
		t.Fatalf("the demo lock was not released after set up and remove: %v", err)
	}
	r()
}
