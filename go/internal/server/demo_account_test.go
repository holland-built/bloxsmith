package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/demo"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
)

// The demo jobs that stream. Each previews with dry=1 and runs with dry=0.
var demoStreams = map[string]struct {
	path, done string
	handler    func(*Deps) http.HandlerFunc
}{
	"build a demo server":     {"/api/provision/demo/stream?", "made", func(d *Deps) http.HandlerFunc { return d.demoBuildStream }},
	"tear down a demo server": {"/api/teardown/demo/stream?change=" + demoChange + "&", "removed", func(d *Deps) http.HandlerFunc { return d.demoTeardownStream }},
	"make regional sites":     {"/api/provision/seed-demo/stream?regions=amer&", "made", func(d *Deps) http.HandlerFunc { return d.provisionSeedDemoStream }},
	"delete regional sites":   {"/api/teardown/seed-demo/stream?regions=amer&confirm=DELETE&", "removed", func(d *Deps) http.HandlerFunc { return d.teardownSeedDemoStream }},
	"tear down a site":        {"/api/teardown/site/stream?template=amer/lab/site-amer-lab.yaml&confirm=amer-lab&", "removed", func(d *Deps) http.HandlerFunc { return d.teardownSiteStream }},
	"build one site":          {"/api/provision/site/stream?template=amer/lab/site-amer-lab.yaml&", "made", func(d *Deps) http.HandlerFunc { return d.provisionSiteStream }},
	"make one network":        {"/api/provision/stream?block=ipam/address_block/blk-1&cidr=25&name=made-up&make_zone=1&", "made", func(d *Deps) http.HandlerFunc { return d.provisionSubnetStream }},
}

// oneBlockUpstream is seedSuccessUpstream plus a read of the block itself.
func oneBlockUpstream() http.HandlerFunc {
	others := seedSuccessUpstream()
	return emptyInventory(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/ipam/address_block/blk-1") {
			w.Header().Set("Content-Type", "application/json")
			io.WriteString(w, `{"result":{"id":"ipam/address_block/blk-1","address":"10.1.0.0","cidr":16,"space":"ipam/ip_space/sp-1"}}`)
			return
		}
		others(w, r)
	})
}

func demoStreamRun(t *testing.T) *previewedRun {
	t.Helper()
	p := newPreviewedRun(t, previewedWrite{upstream: oneBlockUpstream})
	p.d.Vault = demoDeps(t).Vault // no demo server settings, so nothing can be built
	if err := p.d.demoStore().Save(&demo.Run{Change: demoChange, Status: "ready"}); err != nil {
		t.Fatal(err)
	}
	return p
}

// writes is every change sent to Infoblox so far, in the order it was sent.
func (p *previewedRun) writes() (out []string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, x := range p.sent {
		if !strings.HasPrefix(x, "GET ") {
			out = append(out, x)
		}
	}
	return out
}

func lastFrame(t *testing.T, h http.HandlerFunc, path string) map[string]any {
	t.Helper()
	r := httptest.NewRequest("GET", path, nil)
	r.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	h(rr, r)
	frames := parseSSEFrames(t, rr.Body.String())
	if len(frames) == 0 {
		t.Fatalf("no frames from %s: %d %s", path, rr.Code, rr.Body.String())
	}
	raw, _ := json.Marshal(frames[len(frames)-1])
	out := map[string]any{}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestDemoStreams_ThePreviewNamesItsAccount(t *testing.T) {
	for name, s := range demoStreams {
		t.Run(name, func(t *testing.T) {
			p := demoStreamRun(t)
			end := lastFrame(t, s.handler(p.d), s.path+"dry=1")
			if end["done"] != true || end["account"] != accountNow(t, p.d) {
				t.Fatalf("preview ended with %v, want it to name %s", end, accountNow(t, p.d))
			}
		})
	}
}

// Previewed on one account and confirmed on another, or where the account
// cannot be told: nothing is sent to Infoblox at all.
func TestDemoStreams_RefuseAPreviewFromAnotherAccount(t *testing.T) {
	for name, s := range demoStreams {
		for _, tc := range []struct {
			name, account, want string
			unknown             bool
		}{
			{"another account", "other/-", "another Infoblox account", false},
			{"preview could not tell", "", "Press Preview again", false},
			{"current account unknown", "env/-", "cannot tell which Infoblox account", true},
		} {
			t.Run(name+"/"+tc.name, func(t *testing.T) {
				p := demoStreamRun(t)
				if tc.unknown {
					p.d.Auth.SetOverride("Bearer switched")
				}
				end := lastFrame(t, s.handler(p.d), s.path+"dry=0&account="+url.QueryEscape(tc.account))
				why := anyStr(end["error"])
				if !strings.Contains(why, tc.want) || !strings.Contains(why, "nothing was "+s.done) || end["outcome"] != "not-sent" {
					t.Errorf("refusal = %v, want %q and nothing was %s", end, tc.want, s.done)
				}
				if sent := p.calls(); len(sent) != 0 {
					t.Errorf("Infoblox was called: %v", sent)
				}
			})
		}
	}
}

// The account in the address changes nothing about what Infoblox is sent.
func TestRegionalSites_SameRequestsWithTheAccountNamed(t *testing.T) {
	for _, name := range []string{"make regional sites", "delete regional sites", "build one site", "make one network", "tear down a site"} {
		s := demoStreams[name]
		plain, named := demoStreamRun(t), demoStreamRun(t)
		lastFrame(t, s.handler(plain.d), s.path+"dry=0")
		lastFrame(t, s.handler(named.d), s.path+"dry=0&account="+url.QueryEscape(accountNow(t, named.d)))
		if a, b := plain.writes(), named.writes(); strings.Join(a, "\n") != strings.Join(b, "\n") {
			t.Errorf("%s: the changes differ or come in another order:\n%v\n%v", name, a, b)
		}
		a, b := plain.calls(), named.calls()
		if len(a) == 0 || strings.Join(a, "\n") != strings.Join(b, "\n") {
			t.Errorf("%s: %d requests without the account, %d with it, or they differ", name, len(a), len(b))
		}
	}
}

// One regional job at a time, whichever way round; a preview is never held up.
func TestRegionalSites_OneAtATime(t *testing.T) {
	for _, name := range []string{"make regional sites", "delete regional sites", "tear down a site", "build one site"} {
		s, p := demoStreams[name], demoStreamRun(t)
		p.d.regionalMu.Lock()
		if end := lastFrame(t, s.handler(p.d), s.path+"dry=0"); end["outcome"] != "not-sent" || !strings.Contains(anyStr(end["error"]), "already being made or deleted") {
			t.Errorf("%s beside another: %v", name, end)
		}
		if sent := p.calls(); len(sent) != 0 {
			t.Errorf("%s beside another called Infoblox: %v", name, sent)
		}
		if end := lastFrame(t, s.handler(p.d), s.path+"dry=1"); end["done"] != true {
			t.Errorf("%s preview was held up: %v", name, end)
		}
		p.d.regionalMu.Unlock()
		if end := lastFrame(t, s.handler(p.d), s.path+"dry=0"); end["done"] != true {
			t.Errorf("%s after the other ended: %v", name, end)
		}
	}
}

// Build a demo's check says how big the server would be, from the settings.
func TestKitServerCheck_NamesTheSize(t *testing.T) {
	p := newPreviewedRun(t, previewedWrite{})
	p.d.Vault = demoDeps(t).Vault
	r := httptest.NewRequest("POST", "/api/desk/run", nil)
	if got := p.d.kitServerCheck(r); got["ready"] != false || got["ram"] != nil {
		t.Fatalf("with no settings: %v", got)
	}
	p.d.Auth.SetOverride("Token made-up")
	js, _ := json.Marshal(demo.Config{PVE: "root@10.0.0.2", PVEName: "pve1", PVEIP: "10.0.0.2", Pool: "local-zfs", Bridge: "vmbr9",
		Subnet: "10.99.0.0/24", Gateway: "10.99.0.1", Image: "/tmp/x.qcow2", Owner: "jsmith", JoinToken: demoJoinToken, RAM: 8192, Cores: 4, Disk: "128G"})
	if res := p.d.Vault.SetDemo(string(js)); res["ok"] != true {
		t.Fatal(res)
	}
	got := p.d.kitServerCheck(r)
	if got["ready"] != true || got["ram"] != 8192 || got["cores"] != 4 || got["disk"] != "128G" {
		t.Fatalf("with settings: %v", got)
	}
	for k := range got {
		if k != "ready" && k != "ram" && k != "cores" && k != "disk" {
			t.Errorf("the check also says %q", k)
		}
	}
}

// What went wrong with a demo server can hold the join token. The page never
// gets it, and neither does the record of changes.
func TestDemoStreams_HideASecretInTheError(t *testing.T) {
	up := func() http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.Path, "/infra/v1/hosts/") {
				io.WriteString(w, `{"result":{"ip_address":"10.99.0.77"}}`)
				return
			}
			io.WriteString(w, `{"result":{"email":"jsmith@example.com","name":"J Smith"}}`)
		}
	}
	for name, run := range map[string]demo.Run{
		"build a demo server":     {Status: "ready", Subnet: demoJoinToken},
		"tear down a demo server": {Status: "ready", HostID: demoJoinToken, IP: "10.99.0.4"},
	} {
		p := newPreviewedRun(t, previewedWrite{upstream: up})
		p.d.Vault = demoDeps(t).Vault
		p.d.Auth = rest.NewAuth("Token made-up", p.d.Vault.ActiveKey)
		p.d.Rest = rest.New(p.d.Rest.BaseURL(), p.d.Auth)
		js, _ := json.Marshal(demo.Config{PVE: "root@10.0.0.2", PVEName: "pve1", PVEIP: "10.0.0.2", Pool: "local-zfs", Bridge: "vmbr9",
			Subnet: "10.99.0.0/24", Gateway: "10.99.0.1", Image: "/tmp/x.qcow2", Owner: "jsmith", JoinToken: demoJoinToken})
		if res := p.d.Vault.SetDemo(string(js)); res["ok"] != true {
			t.Fatal(res)
		}
		run.Change, run.Tenant = demoChange, accountNow(t, p.d)
		if err := p.d.demoStore().Save(&run); err != nil {
			t.Fatal(err)
		}
		end := lastFrame(t, demoStreams[name].handler(p.d), demoStreams[name].path+"dry=0")
		if why := anyStr(end["error"]); strings.Contains(why, demoJoinToken) || !strings.Contains(why, "[hidden]") {
			t.Errorf("%s: the error sent to the page is %q", name, why)
		}
		if log, _ := os.ReadFile(p.logPath); strings.Contains(string(log), demoJoinToken) {
			t.Errorf("%s: the record of changes holds the join token", name)
		}
	}
}

// A reload or a second tab asks the server about the regional job: the one
// running now, then what it did, and only on the account it ran on.
func TestRegionalJob_KeptForItsOwnAccount(t *testing.T) {
	jobNow := func(d *Deps) map[string]any {
		t.Helper()
		rr := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/demo/regional-job", nil)
		r.RemoteAddr = "127.0.0.1:12345"
		d.regionalJobState(rr, r)
		job, _ := decodeBody(t, rr)["job"].(map[string]any)
		return job
	}
	for name, want := range map[string]string{"make regional sites": "make", "delete regional sites": "remove", "tear down a site": "remove", "build one site": "make"} {
		s, p := demoStreams[name], demoStreamRun(t)
		if lastFrame(t, s.handler(p.d), s.path+"dry=1"); jobNow(p.d) != nil {
			t.Errorf("%s: a preview was kept as a run", name)
		}
		// Asked while it runs: the upstream answers only after the question.
		var during map[string]any
		var once sync.Once
		up := oneBlockUpstream()
		countUpstream(t, p.d, func(w http.ResponseWriter, r *http.Request) {
			once.Do(func() { during = jobNow(p.d) })
			up(w, r)
		})
		p.d.Provision = provision.New(p.d.Rest, "../../templates")
		end := lastFrame(t, s.handler(p.d), s.path+"dry=0")
		if during == nil || during["kind"] != want || during["ended"] != nil {
			t.Errorf("%s while running: %v", name, during)
		}
		job := jobNow(p.d)
		frames, _ := job["frames"].([]any)
		if job["ended"] == nil || len(frames) == 0 || !reflect.DeepEqual(frames[len(frames)-1], any(end)) {
			t.Errorf("%s: kept %v, the page was sent %v last", name, job, end)
		}
		if strings.HasSuffix(name, " site") && job["site"] != "amer-lab" {
			t.Errorf("site = %v", job["site"])
		}
		p.d.Auth.SetOverride("Bearer switched")
		if other := jobNow(p.d); other != nil {
			t.Errorf("%s is shown on another account: %v", name, other)
		}
	}
}

// A run that stops in a panic frees the place and is marked ended.
func TestRegionalJob_FreedByAPanic(t *testing.T) {
	p := demoStreamRun(t)
	p.d.Provision = nil
	s := demoStreams["delete regional sites"]
	r := httptest.NewRequest("GET", s.path+"dry=0", nil)
	r.RemoteAddr = "127.0.0.1:12345"
	s.handler(p.d)(httptest.NewRecorder(), r)
	if !p.d.regionalMu.TryLock() {
		t.Fatal("the next job is locked out")
	}
	if len(p.d.regional.last) != 1 {
		t.Errorf("kept %d jobs, want 1", len(p.d.regional.last))
	}
	for _, j := range p.d.regional.last {
		if j.Ended == nil {
			t.Error("still shown as running")
		}
	}
}

// With Demos off, a job over several regions keeps its details; one site's build
// is Automation's own and is still found again after a cut.
func TestRegionalJob_DemosOffKeepsARegionalJobToItself(t *testing.T) {
	for name, want := range map[string]bool{"make regional sites": false, "delete regional sites": false, "tear down a site": true, "build one site": true} {
		s, p := demoStreams[name], demoStreamRun(t)
		lastFrame(t, s.handler(p.d), s.path+"dry=0")
		if err := p.d.saveGroups(groupSwitches{Automation: true}); err != nil {
			t.Fatal(err)
		}
		rr := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/demo/regional-job", nil)
		r.RemoteAddr = "127.0.0.1:12345"
		p.d.regionalJobState(rr, r)
		if got := strings.Contains(rr.Body.String(), `"frames"`); got != want {
			t.Errorf("%s: details sent %v, want %v: %.200s", name, got, want, rr.Body.String())
		}
	}
}

// What a job did, and the file a teardown wrote, are for someone who may run
// that job. A viewer is told that one runs or has ended, and nothing more.
func TestRegionalJob_AViewerGetsNoDetail(t *testing.T) {
	const token = "made-up-dashboard-token"
	for _, name := range []string{"make regional sites", "delete regional sites", "tear down a site", "build one site"} {
		s, p := demoStreams[name], demoStreamRun(t)
		lastFrame(t, s.handler(p.d), s.path+"dry=0")
		p.d.Guard.Token = token
		read := func(sent string) string {
			r := httptest.NewRequest("GET", "/api/demo/regional-job", nil)
			r.RemoteAddr = "127.0.0.1:12345"
			if sent != "" {
				r.Header.Set("X-Auth-Token", sent)
			}
			rr := httptest.NewRecorder()
			p.d.regionalJobState(rr, r)
			return strings.TrimSpace(rr.Body.String())
		}
		if got := read(""); got != `{"job":{"hidden":true,"running":false}}` {
			t.Errorf("%s: a viewer was sent %.300s", name, got)
		}
		got := read(token)
		if !strings.Contains(got, `"frames":[{`) || !strings.Contains(got, `"done":true`) {
			t.Errorf("%s: an admin was sent %.300s", name, got)
		}
		if s.done == "removed" && !strings.Contains(got, "teardown-exports") {
			t.Errorf("%s: an admin was not told which file a restore needs", name)
		}
		if log, _ := os.ReadFile(p.logPath); strings.Contains(string(log), "rbac_denied") {
			t.Errorf("%s: a look was recorded as a refusal", name)
		}
	}
}
