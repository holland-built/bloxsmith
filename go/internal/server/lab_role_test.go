package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A viewer is refused by the routes, and by a job asking again, even on a
// writable account.
func TestLabWritesNeedTheOperatorRole(t *testing.T) {
	d, _ := labDeps(t)
	id, _ := d.writeIdentity()
	if res := d.Vault.SetWritable(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	d.Guard.Host = "0.0.0.0"
	viewer := httptest.NewRequest("POST", "/api/lab/build", nil)
	viewer.RemoteAddr = "192.168.1.50:4000"
	viewer.Header.Set("Origin", "http://evil.example")
	for name, h := range map[string]func(http.ResponseWriter, *http.Request, map[string]any){
		"preview": d.labPreview, "build": d.labBuild, "resume": d.labResume, "teardown": d.labTeardown,
	} {
		rr := httptest.NewRecorder()
		h(rr, viewer, map[string]any{})
		if rr.Code != 403 || !strings.Contains(rr.Body.String(), "operator required") {
			t.Errorf("%s: %d %s", name, rr.Code, rr.Body.String())
		}
	}
	e, _ := d.labEngine(viewer)
	if err := e.May(); err == nil || !strings.Contains(err.Error(), "operator") {
		t.Errorf("a running job let a viewer write: %v", err)
	}
}
