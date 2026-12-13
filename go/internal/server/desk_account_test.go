package server

import (
	"bytes"
	"io"
	"net/http"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/provision"
)

// One valid answer sheet for every job that goes through /api/desk/run.
var deskInputs = map[string]string{
	"ip":      `{"subnet_id":"ipam/subnet/s-1","name":"printer-02"}`,
	"dns":     `{"zone_id":"dns/auth_zone/z-1","zone_name":"example.com","name_in_zone":"www","type":"A","value":"10.1.2.3"}`,
	"network": networkInput,
	"branch":  `{"template":"amer/lab/site-amer-lab.yaml","site":"branch-boston","space":"ipam/ip_space/sp-1","space_name":"Lab"}`,
	"demo":    `{"customer":"acme-bank","region":"amer","space":"ipam/ip_space/sp-1","space_name":"Lab","include_server":false}`,
}

func deskRunBody(job, dry, account string) string {
	return `{"job":"` + job + `","input":` + deskInputs[job] + `,"dry":` + dry + account + `}`
}

// The preview names the account it was made for, so the page can send it back.
func TestDeskRun_PreviewSaysWhichAccountItWasFor(t *testing.T) {
	if len(deskInputs) != len(deskJobs) {
		t.Fatalf("%d jobs tested, %d exist", len(deskInputs), len(deskJobs))
	}
	d, f, _ := newDeskDeps(t)
	countUpstream(t, d, f.handler)
	_, body := deskPost(t, d, d.deskRun, "/api/desk/run", deskRunBody("ip", "true", ""))
	if body["account"] != accountNow(t, d) {
		t.Fatalf("preview account = %v, want %s", body["account"], accountNow(t, d))
	}
	// An account it cannot tell is sent as empty, which a confirmed run refuses.
	d.Auth.SetOverride("Bearer switched")
	_, body = deskPost(t, d, d.deskRun, "/api/desk/run", deskRunBody("ip", "true", ""))
	if got, sent := body["account"]; !sent || got != "" {
		t.Fatalf("preview on an unknown account said %v (sent %v), want an empty account", got, sent)
	}
}

// Every job: previewed on one account and confirmed on another, or where the
// account cannot be told, makes nothing and asks Infoblox nothing.
func TestDeskRun_RefusesAPreviewFromAnotherAccount(t *testing.T) {
	for job := range deskInputs {
		for _, tc := range []struct {
			name, account string
			unknown       bool
			want          string
		}{
			{"another account", `,"account":"other/-"`, false, "another Infoblox account"},
			{"preview could not tell", `,"account":""`, false, "Press Preview again"},
			{"not a string", `,"account":{"a":1}`, false, "nothing was made"},
			{"current account unknown", `,"account":"env/-"`, true, "cannot tell which Infoblox account"},
		} {
			t.Run(job+" "+tc.name, func(t *testing.T) {
				d, f, logPath := newDeskDeps(t)
				calls := countUpstream(t, d, f.handler)
				if tc.unknown {
					d.Auth.SetOverride("Bearer switched")
				}
				code, res := deskPost(t, d, d.deskRun, "/api/desk/run", deskRunBody(job, "false", tc.account))
				if code != 409 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), tc.want) {
					t.Errorf("run = %d %v, want 409 saying %q", code, res, tc.want)
				}
				if n := calls.Load(); n != 0 {
					t.Errorf("%d calls reached Infoblox, want 0", n)
				}
				if rs, _ := d.ledger().List(); len(rs) != 0 {
					t.Errorf("recorded %v, want nothing", rs)
				}
				if n := len(auditEntries(t, logPath, "desk-build")); n != 0 {
					t.Errorf("%d desk-build audit entries, want 0", n)
				}
			})
		}
	}
}

// An allowed run sends Infoblox exactly what it sent before the field existed.
func TestDeskRun_TheAccountIsNeverSentToInfoblox(t *testing.T) {
	for job := range deskInputs {
		t.Run(job, func(t *testing.T) {
			sent := func(account func(*Deps) string) []string {
				d, f, _ := newDeskDeps(t)
				site := siteUpstream(false)
				var mu sync.Mutex
				var log []string
				countUpstream(t, d, func(w http.ResponseWriter, r *http.Request) {
					b, _ := io.ReadAll(r.Body)
					r.Body = io.NopCloser(bytes.NewReader(b))
					r.Header.Del("Accept-Encoding")
					mu.Lock()
					log = append(log, r.Method+" "+r.URL.RequestURI()+" "+r.Header.Get("Authorization")+" "+string(b))
					mu.Unlock()
					switch {
					case job != "branch" && job != "demo":
						emptyInventory(f.handler)(w, r)
					case strings.HasSuffix(r.URL.Path, "/ipam/host"):
						io.WriteString(w, `{"result":{"id":"ipam/host/h-1"}}`)
					case strings.HasSuffix(r.URL.Path, "/dns/record"):
						io.WriteString(w, `{"result":{"id":"dns/record/r-1"}}`)
					default:
						emptyInventory(site)(w, r)
					}
				})
				d.Provision = provision.New(d.Rest, "../../templates")
				code, res := deskPost(t, d, d.deskRun, "/api/desk/run", deskRunBody(job, "false", account(d)))
				if code != 200 || res["ok"] != true {
					t.Fatalf("run = %d %v, want it built", code, res)
				}
				sort.Strings(log) // some reads run side by side
				return log
			}
			before := sent(func(*Deps) string { return "" })
			after := sent(func(d *Deps) string { return `,"account":"` + accountNow(t, d) + `"` })
			if len(before) == 0 || !reflect.DeepEqual(before, after) {
				t.Fatalf("without the account:\n%s\nwith it:\n%s", strings.Join(before, "\n"), strings.Join(after, "\n"))
			}
		})
	}
}
