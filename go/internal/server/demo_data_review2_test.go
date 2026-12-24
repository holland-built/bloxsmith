package server

import (
	"strings"
	"testing"
)

// Review 2-1: Remove on Made with Bloxsmith (/api/desk/remove) has no owner
// or demo server check, so it refuses demo data runs and points to the demo
// data Remove, which has both.
func TestDemoData_MadeRemoveRefusesDemoDataRuns(t *testing.T) {
	d, f := demoDataDeps(t)
	oldExamples(t, d, f)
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
