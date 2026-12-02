package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/config"
	"bloxsmith/internal/demo"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/vault"
)

const demoJoinToken = "JOINTOKEN-abcdefghijklmnopqrstuvwxyz.ibjt"

func demoDeps(t *testing.T) *Deps {
	t.Helper()
	v := vault.New(filepath.Join(t.TempDir(), "vault.json"))
	if err := v.Init("correct-horse-battery-staple"); err != nil {
		t.Fatalf("vault init: %v", err)
	}
	return &Deps{
		Cfg:      &config.Config{Port: "8080", VaultMode: true},
		Vault:    v,
		Auth:     rest.NewAuth("", v.ActiveKey),
		Rest:     rest.New("http://127.0.0.1:1", rest.NewAuth("", v.ActiveKey)),
		Guard:    &httpx.Guard{Port: "8080", Host: "localhost", MutatingPaths: httpx.DefaultMutatingPaths()},
		StateDir: t.TempDir(),
		Static:   http.NotFoundHandler(),
		Audit:    audit.New(filepath.Join(t.TempDir(), "audit.jsonl"), "v-test", "test", audit.Options{TrustDir: t.TempDir()}),
	}
}

func demoDo(t *testing.T, d *Deps, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	d.registerAll(mux)
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Host = "localhost:8080"
	req.Header.Set("Origin", "http://localhost:8080")
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	return rr
}

// The join token is a secret: it is stored, never sent back, and a save that
// leaves it blank keeps the stored one rather than wiping it.
func TestDemoSettingsNeverSendTheJoinTokenBack(t *testing.T) {
	d := demoDeps(t)
	save := `{"pve":"root@10.0.0.2","pveName":"pve1","pveIp":"10.0.0.2","pool":"local-zfs","bridge":"vmbr9",
	  "subnet":"10.99.0.0/24","gateway":"10.99.0.1","image":"/tmp/x.qcow2","owner":"jsmith","joinToken":"` + demoJoinToken + `"}`
	if rr := demoDo(t, d, "POST", "/api/vault/demo", save); rr.Code != 200 || strings.Contains(rr.Body.String(), demoJoinToken) {
		t.Fatalf("save: %d %s", rr.Code, rr.Body.String())
	}
	resave := strings.Replace(save, demoJoinToken, "", 1)
	if rr := demoDo(t, d, "POST", "/api/vault/demo", resave); rr.Code != 200 {
		t.Fatalf("resave: %d %s", rr.Code, rr.Body.String())
	}
	rr := demoDo(t, d, "GET", "/api/demo/status", "")
	if strings.Contains(rr.Body.String(), demoJoinToken) {
		t.Fatal("status sent the join token to the page")
	}
	if !strings.Contains(rr.Body.String(), `"hasJoinToken":true`) {
		t.Fatalf("a blank token on save wiped the stored one: %s", rr.Body.String())
	}
	if d.demoConfig().JoinToken != demoJoinToken {
		t.Fatal("stored token changed")
	}
}

// A run ID that is a path must not reach the store.
func TestDemoTeardownRefusesAPathAsRunID(t *testing.T) {
	d := demoDeps(t)
	rr := demoDo(t, d, "GET", "/api/teardown/demo/stream?dry=1&change=../../etc", "")
	if !strings.Contains(rr.Body.String(), "No demo run") {
		t.Fatalf("expected a refusal, got %s", rr.Body.String())
	}
}

const demoChange = "c-20261101-100000"

// demoRemovals is every way one demo server can be removed, preview and real:
// the Demo server page's Tear down and Automate's Remove.
func demoRemovals(t *testing.T, d *Deps) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, dry := range []string{"1", "0"} {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/teardown/demo/stream?dry="+dry+"&change="+demoChange, nil)
		req.RemoteAddr, req.Host = "127.0.0.1:12345", "localhost:8080"
		d.demoTeardownStream(rr, req)
		out["tear down dry="+dry] = rr.Body.String()
		_, res := deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"demo_change":"`+demoChange+`","dry":`+map[string]string{"1": "true", "0": "false"}[dry]+`}`)
		out["remove dry="+dry] = fmt.Sprint(res)
	}
	return out
}

func TestDemoAccount_OtherOrUnknownAccountIsRefused(t *testing.T) {
	for _, tc := range []struct {
		name, onRun, onLedger string
		unknown               bool
		want                  string
	}{
		{"recorded on another account", "other/-", "", false, "another Infoblox account"},
		{"Automate recorded another account", "", "other/-", false, "another Infoblox account"},
		{"current account unknown", "", "", true, "cannot tell"},
		{"recorded, current account unknown", "env/-", "", true, "cannot tell"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := demoDeps(t)
			before := &demo.Run{Change: demoChange, Status: "failed", IP: "10.99.0.5", Tenant: tc.onRun}
			if err := d.demoStore().Save(before); err != nil {
				t.Fatal(err)
			}
			if tc.onLedger != "" {
				if err := d.ledger().Add(runs.Run{ID: "r-1", Tenant: tc.onLedger, Status: runs.Built, Created: "2026-11-20T00:00:00Z",
					Objects: []runs.Object{{ID: demoChange, Kind: "demo_server", State: runs.Created}}}); err != nil {
					t.Fatal(err)
				}
			}
			if tc.unknown {
				d.Auth.SetOverride("Bearer switched")
			}
			for how, got := range demoRemovals(t, d) {
				if !strings.Contains(got, tc.want) {
					t.Errorf("%s = %s, want refused saying %q", how, got, tc.want)
				}
			}
			if got, err := d.demoStore().Load(demoChange); err != nil || !reflect.DeepEqual(got, before) {
				t.Errorf("run = %+v (%v), want it unchanged", got, err)
			}
		})
	}
}

// A demo server with no recorded account, or made on this one, gets past the
// account check. The real removal then stops because these tests have no key.
func TestDemoAccount_NotRecordedIsStillRemovable(t *testing.T) {
	for _, tc := range []struct {
		name, onRun string
		inAutomate  bool
	}{{"not recorded", "", false}, {"not recorded, made on Automate", "", true}, {"made on this account", "env/-", false}} {
		t.Run(tc.name, func(t *testing.T) {
			d := demoDeps(t)
			if err := d.demoStore().Save(&demo.Run{Change: demoChange, Status: "failed", IP: "10.99.0.5", Tenant: tc.onRun}); err != nil {
				t.Fatal(err)
			}
			if tc.inAutomate {
				if err := d.ledger().Add(runs.Run{ID: "r-1", Status: runs.Built, Created: "2026-11-05T00:00:00Z",
					Objects: []runs.Object{{ID: demoChange, Kind: "demo_server", State: runs.Created}}}); err != nil {
					t.Fatal(err)
				}
			}
			for how, got := range demoRemovals(t, d) {
				want := "10.99.0.5"
				if strings.HasSuffix(how, "dry=0") {
					want = "No Infoblox API key is active"
				}
				if !strings.Contains(got, want) {
					t.Errorf("%s = %s, want %q", how, got, want)
				}
			}
		})
	}
}

// Remove on an Automate change with no recorded account names the page that
// can still remove its demo server, until that server is gone.
func TestDeskRemove_UnrecordedDemoPointsToTheDemoServerPage(t *testing.T) {
	d := demoDeps(t)
	dr := &demo.Run{Change: demoChange, Status: "ready"}
	if err := d.ledger().Add(runs.Run{ID: "r-1", Status: runs.Built, Created: "2026-11-05T00:00:00Z",
		Objects: []runs.Object{{ID: demoChange, Kind: "demo_server", State: runs.Created}}}); err != nil {
		t.Fatal(err)
	}
	for status, want := range map[string]string{"ready": "Demo server page", "removed": "Infoblox Portal"} {
		dr.Status = status
		if err := d.demoStore().Save(dr); err != nil {
			t.Fatal(err)
		}
		code, res := deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"r-1","dry":true}`)
		if code != 409 || !strings.Contains(anyStr(res["error"]), want) {
			t.Errorf("%s: %d %v, want 409 naming the %s", status, code, res, want)
		}
	}
}

// The pages are told the account of each demo server and the one in use now.
func TestDemoAccount_PagesAreTold(t *testing.T) {
	d := demoDeps(t)
	if err := d.demoStore().Save(&demo.Run{Change: demoChange, Status: "ready", Tenant: "other/-"}); err != nil {
		t.Fatal(err)
	}
	if dm, _ := d.demoFor(httptest.NewRequest("GET", "/", nil)); dm.Account != "env/-" {
		t.Errorf("a build would record account %q, want env/-", dm.Account)
	}
	body := decodeBody(t, demoDo(t, d, "GET", "/api/demo/status", ""))
	if rs := asList(body["runs"]); body["tenant"] != "env/-" || len(rs) != 1 || rs[0].(map[string]any)["tenant"] != "other/-" {
		t.Errorf("demo status = %v", body)
	}
	body = decodeBody(t, demoDo(t, d, "GET", "/api/desk/runs", ""))
	if o := asList(body["older_demos"]); len(o) != 1 || o[0].(map[string]any)["tenant"] != "other/-" {
		t.Errorf("older demos = %v", body["older_demos"])
	}
}
