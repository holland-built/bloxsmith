package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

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
	if got := d.groups(); got != (groupSwitches{Dashboard: true, Automation: true, Reports: true}) {
		t.Fatalf("defaults = %+v", got)
	}
	want := groupSwitches{Reports: true}
	if err := d.saveGroups(want); err != nil {
		t.Fatal(err)
	}
	// A restart is a new Deps on the same state folder.
	if got := (&Deps{StateDir: d.StateDir}).groups(); got != want {
		t.Fatalf("after restart = %+v, want %+v", got, want)
	}
}

func TestEveryRouteHasAGroup(t *testing.T) {
	for _, p := range allRoutes(t) {
		_, path := splitPattern(p)
		// The /api/csp/ reads are Dashboard by prefix, except those listed.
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
	automation := groupSwitches{Automation: true}
	dashboard := groupSwitches{Dashboard: true}
	reports := groupSwitches{Reports: true}
	none := groupSwitches{}
	for _, c := range []struct {
		sw                   groupSwitches
		method, target, body string
		want                 bool
	}{
		{automation, "GET", "/api/csp/asset-detail?cqid=x", "", true},
		{automation, "POST", "/api/desk/remove", `{"demo_change":"CHG1"}`, true},
		{reports, "POST", "/api/edit/subnet", "{}", false},
		{reports, "DELETE", "/api/dns/records/abc", "", false},
		{reports, "GET", "/api/csp/threats", "", false},
		{automation, "GET", "/api/best-practices", "", false},
		{automation, "POST", "/api/drift/check", "{}", false},
		{reports, "GET", "/api/protected-names", "", true},
		{reports, "GET", "/api/protected-names?demo=1", "", true},
		{reports, "POST", "/api/protected-names/apply", `{"demo":true}`, true},
		{reports, "POST", "/api/protected-names/apply?demo=1", `{"demo":false}`, false},
		// Reports only reads: a real apply or undo is Automation.
		{reports, "POST", "/api/protected-names/apply", `{"demo":false}`, false},
		{reports, "POST", "/api/protected-names/undo", `{}`, false},
		{reports, "POST", "/api/protected-names/preview", `{}`, true},
		{automation, "POST", "/api/protected-names/apply", `{}`, true},
		{automation, "POST", "/api/protected-names/undo", `{}`, true},
		{reports, "GET", "/api/ipam/spaces", "", true},
		{reports, "GET", "/api/hub/security", "", false},
		{dashboard, "GET", "/api/hub/security", "", true},
		{dashboard, "GET", "/api/actions/a1", "", true},
		// A Dashboard page's own changes are Automation's.
		{dashboard, "POST", "/api/actions/a1/status", "{}", false},
		{dashboard, "POST", "/api/csp/assets/apply", "{}", false},
		{dashboard, "GET", "/api/dns/zone-copy/stream", "", false},
		{dashboard, "POST", "/api/block-domain", "{}", false},
		{dashboard, "POST", "/api/edit/subnet", "{}", false},
		{automation, "POST", "/api/actions/a1/status", "{}", true},
		{automation, "GET", "/api/csp/threats", "", false},
		{reports, "GET", "/api/csp/value-daily", "", true},
		{reports, "GET", "/api/audit/log", "", true},
		{reports, "GET", "/api/desk/runs", "", true},
		{reports, "POST", "/api/desk/run", `{"job":"dns"}`, false},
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
		req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"automation":false}`))
		req.Header.Set("X-Auth-Token", token)
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		return rr.Code
	}
	if c := post(""); c != 403 || !d.groups().Automation {
		t.Fatalf("no token: %d, automation=%v", c, d.groups().Automation)
	}
	if c := post("tok"); c != 200 || d.groups().Automation {
		t.Fatalf("admin: %d, automation=%v", c, d.groups().Automation)
	}
}

func TestGroupRevisionRisesOnlyOnChange(t *testing.T) {
	d := groupDeps(t)
	first := d.groupsAnswer()
	if again := d.groupsAnswer(); again.Rev != first.Rev {
		t.Fatalf("rev moved with nothing changed: %d then %d", first.Rev, again.Rev)
	}
	if err := d.saveGroups(groupSwitches{Automation: true}); err != nil {
		t.Fatal(err)
	}
	if after := d.groupsAnswer(); after.Rev <= first.Rev {
		t.Fatalf("rev did not rise: %d then %d", first.Rev, after.Rev)
	}
}

func TestGroupDamagedFileRefusesAndCanBeSavedAgain(t *testing.T) {
	for name, content := range map[string]string{
		"garbage": "{demo", "empty": "", "half": `{"demo":false}`, "unreadable": "{}",
	} {
		d := groupDeps(t)
		d.Guard = &httpx.Guard{Port: "8080", Token: "tok"}
		mode := os.FileMode(0o600)
		if name == "unreadable" {
			mode = 0
		}
		if err := os.WriteFile(filepath.Join(d.StateDir, "groups.json"), []byte(content), mode); err != nil {
			t.Fatal(err)
		}
		reached := func(path string) bool {
			ok := false
			h := d.withGroups(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { ok = true }))
			h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", path, nil))
			return ok
		}
		for path, want := range map[string]bool{
			"/api/best-practices": false, "/api/csp/threats": false, "/api/lab/state": false,
			"/api/vault/status": true, "/api/groups": true, "/api/ipam/spaces": true,
		} {
			if got := reached(path); got != want {
				t.Errorf("%s: %s reached=%v, want %v", name, path, got, want)
			}
		}
		mux := http.NewServeMux()
		d.registerGroupRoutes(mux)
		req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"reports":true}`))
		req.Header.Set("X-Auth-Token", "tok")
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		if got := d.groups(); rr.Code != 200 || got != (groupSwitches{Reports: true}) {
			t.Errorf("%s: repair %d, then %+v", name, rr.Code, got)
		}
	}
}

func TestGroupSavesAtOnceKeepBoth(t *testing.T) {
	d := groupDeps(t)
	d.Guard = &httpx.Guard{Port: "8080", Token: "tok"}
	mux := http.NewServeMux()
	d.registerGroupRoutes(mux)
	groupsMidSave = func() { time.Sleep(5 * time.Millisecond) }
	t.Cleanup(func() { groupsMidSave = func() {} })
	for round := 0; round < 5; round++ {
		if err := d.saveGroups(groupSwitches{Damaged: true}); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		start := make(chan struct{})
		for _, name := range []string{"dashboard", "automation", "reports"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"`+name+`":true}`))
				req.Header.Set("X-Auth-Token", "tok")
				<-start
				mux.ServeHTTP(httptest.NewRecorder(), req)
			}()
		}
		close(start)
		wg.Wait()
		if got := d.groups(); got != (groupSwitches{Dashboard: true, Automation: true, Reports: true}) {
			t.Fatalf("round %d: a save was undone: %+v", round, got)
		}
	}
}

func TestGroupPartialSaveKeepsTheOthers(t *testing.T) {
	d := groupDeps(t)
	d.Guard = &httpx.Guard{Port: "8080", Token: "tok"}
	if err := d.saveGroups(groupSwitches{Reports: true}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	d.registerGroupRoutes(mux)
	req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"dashboard":true,"automation":true}`))
	req.Header.Set("X-Auth-Token", "tok")
	mux.ServeHTTP(httptest.NewRecorder(), req)
	if got := d.groups(); got != (groupSwitches{Dashboard: true, Automation: true, Reports: true}) {
		t.Fatalf("after saving two: %+v", got)
	}
}

func TestGroupOldFilesCarryOver(t *testing.T) {
	yes := map[bool]string{true: "true", false: "false"}
	for i := 0; i < 8; i++ {
		product, health, demo := i&1 != 0, i&2 != 0, i&4 != 0
		d := groupDeps(t)
		old := `{"product":` + yes[product] + `,"health":` + yes[health] + `,"demo":` + yes[demo] + `}`
		if err := os.WriteFile(filepath.Join(d.StateDir, "groups.json"), []byte(old), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, want := d.groups(), (groupSwitches{Dashboard: product, Automation: product, Reports: health}); got != want {
			t.Errorf("%s: %+v, want %+v", old, got, want)
		}
	}
}

// What an older Bloxsmith, put back in this one's place, makes of the new file.
func TestGroupOlderVersionNeverGainsAChange(t *testing.T) {
	for i := 0; i < 16; i++ {
		s := groupSwitches{Dashboard: i&1 != 0, Automation: i&2 != 0, Reports: i&4 != 0}
		d := groupDeps(t)
		if err := d.saveGroups(s); err != nil {
			t.Fatal(err)
		}
		raw, _ := os.ReadFile(filepath.Join(d.StateDir, "groups.json"))
		var old struct{ Product, Health, Demo *bool }
		if err := json.Unmarshal(raw, &old); err != nil || old.Product == nil || old.Health == nil || old.Demo == nil {
			t.Fatalf("%+v: the older version calls %s damaged", s, raw)
		}
		if *old.Product != (s.Dashboard && s.Automation) || *old.Health != s.Reports || *old.Demo {
			t.Errorf("%+v reads as %v %v %v", s, *old.Product, *old.Health, *old.Demo)
		}
		if got := d.groups(); got != s {
			t.Errorf("read back %+v, want %+v", got, s)
		}
	}
}

func TestGroupNewFileWithAPieceMissingIsDamaged(t *testing.T) {
	for _, content := range []string{
		`{"version":2,"dashboard":true,"automation":true,"reports":true,"product":true,"health":true,"demo":true}`,
		`{"version":3,"dashboard":true,"automation":true,"reports":true,"automation":false,"product":true,"health":true,"demo":true}`,
		`{"dashboard":false,"product":true,"health":true,"demo":true}`,
		`{"version":null,"dashboard":null,"automation":null,"reports":null,"demos":null,"product":true,"health":true,"demo":true}`,
		`{"Version":0,"product":true,"health":true,"demo":true}`,
		`{"automation":null,"product":true,"health":true,"demo":true}`,
		`null`,
	} {
		d := groupDeps(t)
		if err := os.WriteFile(filepath.Join(d.StateDir, "groups.json"), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		if got := d.groups(); got != (groupSwitches{Damaged: true}) {
			t.Errorf("%s: %+v", content, got)
		}
	}
}

func TestGroupLastPartStaysOn(t *testing.T) {
	d := groupDeps(t)
	d.Guard = &httpx.Guard{Port: "8080", Token: "tok"}
	if err := d.saveGroups(groupSwitches{Reports: true}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	d.registerGroupRoutes(mux)
	req := httptest.NewRequest("POST", "/api/groups", strings.NewReader(`{"reports":false}`))
	req.Header.Set("X-Auth-Token", "tok")
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if got := d.groups(); rr.Code != 400 || got != (groupSwitches{Reports: true}) {
		t.Fatalf("%d, then %+v", rr.Code, got)
	}
}
