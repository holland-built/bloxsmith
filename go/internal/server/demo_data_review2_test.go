package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/demo"
)

// Review 2-1: Remove on Made with Bloxsmith (/api/desk/remove) has no owner
// or demo server check, so it refuses demo data runs and points to the demo
// data Remove, which has both.
func TestDemoData_MadeRemoveRefusesDemoDataRuns(t *testing.T) {
	d, f := demoDataDeps(t)
	setUp(t, d)
	id := demoDataRuns(t, d)[0].ID
	d.Auth.SetFallback("Token B") // another person on the same account
	before := len(f.writeLog())
	for _, body := range []string{`{"run":"` + id + `","dry":true}`, `{"run":"` + id + `","dry":false}`} {
		code, res := ddCall(t, d, "POST", "/api/desk/remove", body)
		if code != 409 || !strings.Contains(anyStr(res["error"]), "demo data") {
			t.Fatalf("Made remove of a demo data run %s = %d %v", body, code, res)
		}
	}
	if w := f.writeLog(); len(w) != before {
		t.Fatalf("Made remove deleted %v", w[before:])
	}
}

func holdNetSpace(t *testing.T, d *Deps, spaceID string) {
	t.Helper()
	dir := filepath.Join(d.StateDir, "demo", "net")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	st := `{"version":4,"resources":[{"type":"bloxone_ipam_ip_space","name":"demo","instances":[{"attributes":{"id":"` + spaceID + `","name":"bloxsmith-demo-jsmith"}}]}]}`
	if err := os.WriteFile(filepath.Join(dir, "terraform.tfstate"), []byte(st), 0o600); err != nil {
		t.Fatal(err)
	}
}

// Review 2-3: a same-named space with no owner tag may be someone else's
// (the same login elsewhere), so Set up refuses it, unless this machine's
// Demo server state holds it. Then it is used, never owned or removed.
func TestDemoData_UntaggedSpaceIsAConflictUnlessTheDemoServerHoldsIt(t *testing.T) {
	d, f := demoDataDeps(t)
	sp := f.add("ipam/ip_space", map[string]any{"name": "bloxsmith-demo-jsmith", "tags": map[string]any{"managed_by": "bloxsmith"}})
	if code, body := setupLive(t, d); code != 409 || body["conflict"] != true || len(f.writeLog()) != 0 {
		t.Fatalf("set up next to an untagged space = %d %v, writes %v", code, body, f.writeLog())
	}

	holdNetSpace(t, d, sp)
	body := setUp(t, d)
	if idOf(body["space"]) != sp {
		t.Fatalf("set up did not use the Demo server's space: %v", body["space"])
	}
	for _, o := range demoDataRuns(t, d)[0].Objects {
		if o.ID == sp {
			t.Fatal("the Demo server's space was recorded as demo data")
		}
	}
	if code, res, _ := removeAll(t, d); code != 200 || !f.has(sp) {
		t.Fatalf("remove = %d %v; the Demo server's space must stay", code, res)
	}
}

// Review 2-4: a Demo server run left "building" by a server that stopped,
// with no build holding the lock, is recovered, not waited on forever.
func TestDemoData_AStuckDemoServerRunIsRecovered(t *testing.T) {
	d, _ := demoDataDeps(t)
	if err := d.demoStore().Save(&demo.Run{Change: demoChange, Status: "building", Tenant: "env/-"}); err != nil {
		t.Fatal(err)
	}
	if code, body := setupLive(t, d); code != 200 {
		t.Fatalf("set up after a stuck demo server run = %d %v", code, body)
	}
	if r, _ := d.demoStore().Load(demoChange); r.Status != "failed" {
		t.Fatalf("the stuck run = %+v, want recovered as failed", r)
	}
}
