package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/rest"
)

func labDeps(t *testing.T) (*Deps, http.Handler) {
	d := demoDeps(t)
	d.Auth = rest.NewAuth("Token fake-key", d.Vault.ActiveKey)
	d.Rest = rest.New("http://127.0.0.1:1", d.Auth)
	// The wizard is a Demo page, so that switch has to be on.
	if err := d.saveGroups(groupSwitches{Demos: true}); err != nil {
		t.Fatal(err)
	}
	return d, New(d)
}

func labPost(h http.Handler, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", path, strings.NewReader(body))
	req.Host = "localhost:8080"
	req.Header.Set("Origin", "http://localhost:8080")
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	return rr
}

// A read-only account can preview a teardown but build, resume and remove
// nothing, and a running job asking again is refused too.
func TestLabWritesNeedAWritableAccount(t *testing.T) {
	d, h := labDeps(t)
	for _, path := range []string{"/api/lab/build", "/api/lab/resume", "/api/lab/teardown"} {
		rr := labPost(h, path, `{"id":"x","preview":"x"}`)
		if rr.Code != 403 || !strings.Contains(rr.Body.String(), "tenant-read-only") {
			t.Errorf("%s: %d %s", path, rr.Code, rr.Body.String())
		}
	}
	if rr := labPost(h, "/api/lab/teardown", `{"id":"x","dry":true}`); rr.Code == 403 {
		t.Errorf("listing a teardown was locked: %s", rr.Body.String())
	}
	e, _ := d.labEngine(httptest.NewRequest("POST", "/api/lab/build", nil))
	if err := e.May(); err == nil {
		t.Error("a running job was allowed to write to a read-only account")
	}
}

// A build starts only from a preview this server made.
func TestLabBuildNeedsAPreview(t *testing.T) {
	d, h := labDeps(t)
	id, _ := d.writeIdentity()
	if res := d.Vault.SetWritable(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	rr := labPost(h, "/api/lab/build", `{"preview":"made-up"}`)
	if rr.Code != 409 || !strings.Contains(rr.Body.String(), "Preview again") {
		t.Fatalf("%d %s", rr.Code, rr.Body.String())
	}
}

// With Demo off the wizard builds and removes nothing.
func TestLabIsRefusedWithDemoOff(t *testing.T) {
	d, _ := labDeps(t)
	// Writable, so only the switch is left to refuse it.
	id, _ := d.writeIdentity()
	if res := d.Vault.SetWritable(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	if err := d.saveGroups(groupSwitches{Dashboard: true, Automation: true, Reports: true}); err != nil {
		t.Fatal(err)
	}
	h := New(d)
	for _, path := range []string{"/api/lab/preview", "/api/lab/build", "/api/lab/resume", "/api/lab/teardown"} {
		rr := labPost(h, path, `{}`)
		if rr.Code != 403 || !strings.Contains(rr.Body.String(), "group_off") {
			t.Errorf("%s: %d %s", path, rr.Code, rr.Body.String())
		}
	}
}
