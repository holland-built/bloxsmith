package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/httpx"
)

func groupDeps(t *testing.T) *Deps {
	t.Helper()
	d, done := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {})
	t.Cleanup(done)
	d.StateDir = t.TempDir()
	d.Audit = audit.New(filepath.Join(t.TempDir(), "audit_log.jsonl"), "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})
	return d
}

func TestGroupDefaultsAndSaved(t *testing.T) {
	d := groupDeps(t)
	if got := d.groups(); got != (groupSwitches{Product: true, Health: true}) {
		t.Fatalf("defaults = %+v", got)
	}
	want := groupSwitches{Health: true, Demo: true}
	if err := d.saveGroups(want); err != nil {
		t.Fatal(err)
	}
	// A restart is a new Deps on the same state folder.
	if got := (&Deps{StateDir: d.StateDir}).groups(); got != want {
		t.Fatalf("after restart = %+v, want %+v", got, want)
	}
}

func TestGroupDemoStartsOnWhereDemoWasUsed(t *testing.T) {
	for name, file := range map[string][2]string{
		"demo server run": {"demo/runs/CHG1/run.json", `{}`},
		"demo ready":      {"desk_runs.json", `[{"id":"r-1","job":"demo","status":"built"}]`},
		"demo data":       {"desk_runs.json", `[{"id":"r-1","job":"demo-data","status":"built"}]`},
		"seeded":          {"audit_log.jsonl", `{"event":"provision-seed-demo"}`},
		"settings saved":  {"audit_log.jsonl", `{"event":"demo-settings"}`},
	} {
		d := groupDeps(t)
		p := filepath.Join(d.StateDir, file[0])
		_ = os.MkdirAll(filepath.Dir(p), 0o700)
		if err := os.WriteFile(p, []byte(file[1]), 0o600); err != nil {
			t.Fatal(err)
		}
		if !d.groups().Demo {
			t.Errorf("%s: Demo started off", name)
		}
	}
}

func TestEveryRouteHasAGroup(t *testing.T) {
	for _, p := range allRoutes(t) {
		_, path := splitPattern(p)
		// The /api/csp/ reads are Product by prefix, except those listed.
		if _, ok := groupByPath[path]; !ok && !strings.HasPrefix(path, "/api/csp/") {
			t.Errorf("%s has no group in routeGroups", p)
		}
	}
}

func TestGroupOffRefuses(t *testing.T) {
	d := groupDeps(t)
	run := func(sw groupSwitches, method, target, body string) bool {
		if err := d.saveGroups(sw); err != nil {
			t.Fatal(err)
		}
		reached := false
		h := d.withGroups(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { reached = true }))
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest(method, target, strings.NewReader(body)))
		if !reached && rr.Code != 403 {
			t.Fatalf("%s %s refused with %d", method, target, rr.Code)
		}
		return reached
	}
	product := groupSwitches{Product: true}
	health := groupSwitches{Health: true}
	demo := groupSwitches{Demo: true}
	none := groupSwitches{}
	for _, c := range []struct {
		sw                   groupSwitches
		method, target, body string
		want                 bool
	}{
		{product, "GET", "/api/provision/demo/stream?dry=0", "", false},
		{product, "GET", "/api/teardown/seed-demo/stream", "", false},
		{product, "POST", "/api/demo-data", "{}", false},
		{product, "POST", "/api/vault/demo", "{}", false},
		{product, "POST", "/api/lab/build", "{}", false},
		{demo, "POST", "/api/lab/build", "{}", true},
		{product, "POST", "/api/desk/run", `{"job":"demo"}`, false},
		{product, "POST", "/api/desk/run", `{"job":"branch"}`, true},
		{demo, "POST", "/api/desk/run", `{"job":"demo"}`, true},
		{demo, "POST", "/api/desk/run", `{"job":"network"}`, false},
		{product, "POST", "/api/desk/remove", `{"demo_change":"CHG1"}`, false},
		{health, "POST", "/api/edit/subnet", "{}", false},
		{health, "DELETE", "/api/dns/records/abc", "", false},
		{health, "GET", "/api/csp/threats", "", false},
		{product, "GET", "/api/best-practices", "", false},
		{product, "POST", "/api/drift/check", "{}", false},
		{health, "GET", "/api/protected-names", "", true},
		{health, "GET", "/api/protected-names?demo=1", "", false},
		{demo, "GET", "/api/protected-names", "", false},
		{demo, "GET", "/api/protected-names?demo=1", "", true},
		{health, "POST", "/api/protected-names/apply", `{"demo":true}`, false},
		{demo, "POST", "/api/protected-names/apply?demo=1", `{"demo":false}`, false},
		{demo, "POST", "/api/protected-names/apply", `{"demo":true}`, true},
		{health, "GET", "/api/ipam/spaces", "", true},
		{health, "GET", "/api/hub/security", "", true},
		{none, "GET", "/api/vault/status", "", true},
		{none, "POST", "/api/groups", "{}", true},
		{none, "GET", "/api/data", "", true},
		{none, "GET", "/api/ipam/spaces", "", false},
	} {
		if got := run(c.sw, c.method, c.target, c.body); got != c.want {
			t.Errorf("%+v %s %s %s: reached=%v, want %v", c.sw, c.method, c.target, c.body, got, c.want)
		}
	}
}

func TestGroupSaveNeedsAdmin(t *testing.T) {
	d := groupDeps(t)
	d.Guard = &httpx.Guard{Port: "8080", Token: "tok"}
	mux := http.NewServeMux()
	d.registerGroupRoutes(mux)
	post := func(token string) int {
		req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"demo":true}`))
		req.Header.Set("X-Auth-Token", token)
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		return rr.Code
	}
	if c := post(""); c != 403 || d.groups().Demo {
		t.Fatalf("no token: %d, demo=%v", c, d.groups().Demo)
	}
	if c := post("tok"); c != 200 || !d.groups().Demo {
		t.Fatalf("admin: %d, demo=%v", c, d.groups().Demo)
	}
}
