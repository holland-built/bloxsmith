package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/provision"
)

// previewedWrite is one write with a preview that does not go through
// /api/desk/run (desk_account_test.go covers that one).
type previewedWrite struct {
	method, path, body string // body has no dry and no account
	handler            func(*Deps) func(http.ResponseWriter, *http.Request, map[string]any)
	upstream           func() http.HandlerFunc // nil: a tenant that accepts everything
}

var previewedWrites = map[string]previewedWrite{
	"reserve an IP":    {"POST", "/api/selfservice/allocate", deskInputs["ip"], func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.selfserviceAllocate }, nil},
	"add a DNS record": {"POST", "/api/dns/records", deskInputs["dns"], func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.dnsRecordCreate }, nil},
	"edit a DNS record": {"PATCH", "/api/dns/records", `{"id":"dns/record/r-1","value":"10.1.2.4","expected":{"value":"10.1.2.3"}}`,
		func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.dnsRecordUpdate }, nil},
	"create an item": {"POST", "/api/edit/dns_zone", `{"fqdn":"look.example.com.","view":"dns/view/v-1"}`,
		func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.editCreate }, nil},
	"change an item": {"PATCH", "/api/edit/host/ipam/host/h-1", `{"comment":"new"}`,
		func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.editUpdate }, nil},
	"change tags": {"POST", "/api/retag/block", `{"template":"` + retagTemplate + `","status":"reserved"}`,
		func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.retagBlock }, func() http.HandlerFunc { return partialRetagUpstream(false) }},
	"block or allow websites": {"POST", "/api/lists/apply", `{"domains":["google.com"],"list":{"name":"top-sites"},"policy_id":7,"action":"action_block_nolog","position":0}`,
		func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.listsApply }, func() http.HandlerFunc { return listsUpstream(200) }},
}

// one record or host that can be read and changed, and any create.
func acceptingTenant() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		p := strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")
		switch {
		case strings.HasSuffix(p, "/nextavailableip"):
			io.WriteString(w, `{"results":[{"id":"ipam/address/a-1","address":"10.1.2.9"}]}`)
		case p == "dns/record/r-1":
			io.WriteString(w, `{"result":{"id":"dns/record/r-1","type":"A","dns_rdata":"10.1.2.3","rdata":{"address":"10.1.2.3"},"name_in_zone":"www","zone":"dns/auth_zone/z-1"}}`)
		case r.Method == "GET" && strings.Count(p, "/") < 2:
			io.WriteString(w, `{"results":[]}`)
		default:
			io.WriteString(w, `{"result":{"id":"`+p+`/new-1","name":"look"}}`)
		}
	}
}

type previewedRun struct {
	d       *Deps
	logPath string
	mu      sync.Mutex
	sent    []string
}

func newPreviewedRun(t *testing.T, job previewedWrite) *previewedRun {
	t.Helper()
	p := &previewedRun{}
	p.d, p.logPath = newDeleteDeps(t, func(http.ResponseWriter, *http.Request) {})
	p.d.StateDir = t.TempDir()
	up := acceptingTenant()
	if job.upstream != nil {
		up = job.upstream()
	}
	countUpstream(t, p.d, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(b))
		p.mu.Lock()
		p.sent = append(p.sent, r.Method+" "+r.URL.RequestURI()+" "+r.Header.Get("Authorization")+" "+string(b))
		p.mu.Unlock()
		up(w, r)
	})
	p.d.Provision = provision.New(p.d.Rest, "../../templates")
	p.d.Dashboard = &dashboard.Service{Rest: p.d.Rest, Cache: cache.New()}
	return p
}

func (p *previewedRun) send(t *testing.T, job previewedWrite, more map[string]any) (int, map[string]any) {
	t.Helper()
	b := map[string]any{}
	if err := json.Unmarshal([]byte(job.body), &b); err != nil {
		t.Fatal(err)
	}
	for k, v := range more {
		b[k] = v
	}
	raw, _ := json.Marshal(b)
	r := httptest.NewRequest(job.method, job.path, bytes.NewReader(raw))
	r.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	p.d.body(job.handler(p.d))(rr, r)
	return rr.Code, decodeBody(t, rr)
}

// calls is what reached Infoblox since the last time, sorted: some reads run
// side by side.
func (p *previewedRun) calls() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := p.sent
	p.sent = nil
	sort.Strings(out)
	return out
}

func recordedRuns(t *testing.T, p *previewedRun) int {
	t.Helper()
	rs, err := p.d.ledger().List()
	if err != nil {
		t.Fatal(err)
	}
	return len(rs)
}

// The preview of every job names the account it was made for.
func TestPreviewedWrites_ThePreviewNamesItsAccount(t *testing.T) {
	for name, job := range previewedWrites {
		t.Run(name, func(t *testing.T) {
			p := newPreviewedRun(t, job)
			code, res := p.send(t, job, map[string]any{"dry": true})
			if code != 200 || res["account"] != accountNow(t, p.d) {
				t.Fatalf("preview = %d %v, want 200 naming %s", code, res, accountNow(t, p.d))
			}
			p.d.Auth.SetOverride("Bearer switched")
			if _, res = p.send(t, job, map[string]any{"dry": true}); res["account"] != "" {
				t.Fatalf("preview on an unknown account said %v, want an empty account", res["account"])
			}
		})
	}
}

// Every job: previewed on one account and confirmed on another, or where the
// account cannot be told, makes nothing and asks Infoblox nothing.
func TestPreviewedWrites_RefuseAPreviewFromAnotherAccount(t *testing.T) {
	for name, job := range previewedWrites {
		for _, tc := range []struct {
			name    string
			account any
			unknown bool
			want    string
		}{
			{"another account", "other/-", false, "another Infoblox account"},
			{"preview could not tell", "", false, "Press Preview again"},
			{"not a string", map[string]any{"a": 1}, false, "nothing was made"},
			{"current account unknown", "env/-", true, "cannot tell which Infoblox account"},
		} {
			t.Run(name+"/"+tc.name, func(t *testing.T) {
				p := newPreviewedRun(t, job)
				if tc.unknown {
					p.d.Auth.SetOverride("Bearer switched")
				}
				code, res := p.send(t, job, map[string]any{"dry": false, "account": tc.account})
				if code != 409 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), tc.want) {
					t.Errorf("apply = %d %v, want 409 saying %q", code, res, tc.want)
				}
				if sent := p.calls(); len(sent) != 0 {
					t.Errorf("Infoblox was called: %v", sent)
				}
				if n := recordedRuns(t, p); n != 0 {
					t.Errorf("%d changes recorded, want none", n)
				}
			})
		}
	}
}

// An allowed change sends Infoblox exactly what it sent before the field existed.
func TestPreviewedWrites_TheAccountIsNeverSentToInfoblox(t *testing.T) {
	for name, job := range previewedWrites {
		t.Run(name, func(t *testing.T) {
			sent := func(withAccount bool) []string {
				p := newPreviewedRun(t, job)
				more := map[string]any{"dry": false}
				_, pre := p.send(t, job, map[string]any{"dry": true})
				if fp := pre["fingerprint"]; fp != nil {
					more["fingerprint"] = fp
				}
				if withAccount {
					more["account"] = pre["account"]
				}
				p.calls()
				code, res := p.send(t, job, more)
				if code != 200 || res["ok"] == false || res["error"] != nil {
					t.Fatalf("apply = %d %v, want it made", code, res)
				}
				return p.calls()
			}
			before, after := sent(false), sent(true)
			wrote := false
			for _, c := range before {
				wrote = wrote || !strings.HasPrefix(c, "GET ")
			}
			if !wrote || !reflect.DeepEqual(before, after) {
				t.Fatalf("without the account:\n%s\nwith it:\n%s", strings.Join(before, "\n"), strings.Join(after, "\n"))
			}
		})
	}
}

// Return an IP, and every other delete: its check names the account, and a
// delete confirmed on another one is refused before anything is read.
func TestMadeDelete_RefusesACheckFromAnotherAccount(t *testing.T) {
	job := previewedWrite{method: "POST", path: "/api/made/delete", body: `{"kind":"address","id":"ipam/address/a-1"}`,
		handler: func(d *Deps) func(http.ResponseWriter, *http.Request, map[string]any) { return d.madeDelete },
		upstream: func() http.HandlerFunc {
			return func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/ipam/address/a-1") {
					io.WriteString(w, `{"result":{"id":"ipam/address/a-1","address":"10.1.2.9","space":"ipam/ip_space/sp-1"}}`)
					return
				}
				io.WriteString(w, `{"results":[],"result":{}}`)
			}
		}}
	p := newPreviewedRun(t, job)
	code, check := p.send(t, job, map[string]any{"dry": true})
	if code != 200 || check["account"] != accountNow(t, p.d) || anyStr(check["confirm"]) == "" {
		t.Fatalf("check = %d %v, want it to name %s", code, check, accountNow(t, p.d))
	}
	p.calls()
	for _, account := range []any{"other/-", ""} {
		code, res := p.send(t, job, map[string]any{"dry": false, "confirm": check["confirm"], "account": account})
		if code != 409 || !strings.Contains(anyStr(res["error"]), "nothing was deleted") {
			t.Fatalf("delete = %d %v, want 409 and nothing deleted", code, res)
		}
	}
	if sent := p.calls(); len(sent) != 0 {
		t.Fatalf("Infoblox was called: %v", sent)
	}
	// The allowed one sends what a caller that names no account sends.
	del := func(more map[string]any) []string {
		p := newPreviewedRun(t, job)
		if code, res := p.send(t, job, more); code != 200 || res["ok"] != true {
			t.Fatalf("delete = %d %v, want it deleted", code, res)
		}
		return p.calls()
	}
	before := del(map[string]any{"dry": false, "confirm": check["confirm"]})
	after := del(map[string]any{"dry": false, "confirm": check["confirm"], "account": check["account"]})
	if !strings.Contains(strings.Join(before, "\n"), "DELETE ") || !reflect.DeepEqual(before, after) {
		t.Fatalf("without the account:\n%v\nwith it:\n%v", before, after)
	}
}
