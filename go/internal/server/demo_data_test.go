package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/config"
	demo "bloxsmith/internal/democleanup"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

// ddiFake is a small in-memory Infoblox: lists filtered by `a=="b" and ...`,
// reads and deletes by ID, creates with unique names, and /v2/current_user
// answering by Authorization header.
type ddiFake struct {
	mu         sync.Mutex
	objs       map[string]map[string]any // id -> object
	coll       map[string]string         // id -> collection, e.g. ipam/ip_space
	seq        int
	users      map[string]string // Authorization -> email
	userCalls  int
	failPost   map[string]int  // collection -> status
	failDelete map[string]int  // id -> status
	loseReply  map[string]bool // collection -> create it, but answer 504
	writes     []string        // "POST coll" / "DELETE id", in order
	onWrite    func()          // called at each write, under mu
}

func newDDIFake() *ddiFake {
	return &ddiFake{objs: map[string]map[string]any{}, coll: map[string]string{}, failPost: map[string]int{},
		failDelete: map[string]int{}, loseReply: map[string]bool{}, users: map[string]string{"Token A": "jsmith@example.com", "Token B": "mjones@example.com"}}
}

func (f *ddiFake) add(coll string, obj map[string]any) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.addLocked(coll, obj)
}

func (f *ddiFake) addLocked(coll string, obj map[string]any) string {
	f.seq++
	id := coll + "/x-" + strconv.Itoa(f.seq)
	obj["id"] = id
	f.objs[id], f.coll[id] = obj, coll
	return id
}

func (f *ddiFake) has(id string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.objs[id] != nil
}

func (f *ddiFake) drop(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.objs, id)
}

func (f *ddiFake) count(coll string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for id := range f.objs {
		if f.coll[id] == coll {
			n++
		}
	}
	return n
}

func (f *ddiFake) find(coll, field, value string) map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, o := range f.objs {
		if f.coll[id] == coll && fmt.Sprint(o[field]) == value {
			return o
		}
	}
	return nil
}

func (f *ddiFake) writeLog() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.writes...)
}

func fakeStr(v any) string {
	if n, ok := v.(float64); ok {
		return strconv.FormatFloat(n, 'f', -1, 64)
	}
	return fmt.Sprint(v)
}

func matches(o map[string]any, filter string) bool {
	if filter == "" {
		return true
	}
	for _, part := range strings.Split(filter, " and ") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "==")
		if !ok {
			return false
		}
		if fakeStr(o[strings.TrimSpace(k)]) != strings.Trim(strings.TrimSpace(v), `"`) {
			return false
		}
	}
	return true
}

func (f *ddiFake) handler(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if r.URL.Path == "/v2/current_user" {
		f.userCalls++
		email, ok := f.users[r.Header.Get("Authorization")]
		if !ok {
			w.WriteHeader(500)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"email": email}})
		return
	}
	p := strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")
	segs := strings.Split(p, "/")
	switch {
	case r.Method == "GET" && len(segs) == 2:
		rows := []any{}
		for id, o := range f.objs {
			if f.coll[id] == p && matches(o, r.URL.Query().Get("_filter")) {
				rows = append(rows, o)
			}
		}
		json.NewEncoder(w).Encode(map[string]any{"results": rows})
	case r.Method == "GET" && len(segs) == 3:
		if o := f.objs[p]; o != nil {
			json.NewEncoder(w).Encode(map[string]any{"result": o})
			return
		}
		w.WriteHeader(404)
	case r.Method == "POST" && len(segs) == 2:
		f.writes = append(f.writes, "POST "+p)
		if f.onWrite != nil {
			f.onWrite()
		}
		if st := f.failPost[p]; st != 0 {
			w.WriteHeader(st)
			io.WriteString(w, `{"error":[{"message":"refused by the test"}]}`)
			return
		}
		var b map[string]any
		json.NewDecoder(r.Body).Decode(&b)
		for id, o := range f.objs {
			if f.coll[id] != p {
				continue
			}
			dup := (p == "ipam/ip_space" || p == "dns/view") && o["name"] == b["name"]
			dup = dup || (p == "dns/auth_zone" && o["fqdn"] == b["fqdn"] && o["view"] == b["view"])
			if dup {
				w.WriteHeader(409)
				io.WriteString(w, `{"error":[{"message":"already exists"}]}`)
				return
			}
		}
		f.addLocked(p, b)
		if f.loseReply[p] {
			w.WriteHeader(504)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"result": b})
	case r.Method == "DELETE" && len(segs) == 3:
		f.writes = append(f.writes, "DELETE "+p)
		if f.onWrite != nil {
			f.onWrite()
		}
		if st := f.failDelete[p]; st != 0 {
			w.WriteHeader(st)
			io.WriteString(w, `{"error":[{"message":"refused by the test"}]}`)
			return
		}
		if f.objs[p] == nil {
			w.WriteHeader(404)
			return
		}
		delete(f.objs, p)
		w.WriteHeader(204)
	default:
		w.WriteHeader(500)
		io.WriteString(w, `{"error":"unexpected `+r.Method+` `+r.URL.Path+`"}`)
	}
}

func demoDataDeps(t *testing.T) (*Deps, *ddiFake) {
	t.Helper()
	f := newDDIFake()
	srv := httptest.NewServer(http.HandlerFunc(f.handler))
	t.Cleanup(srv.Close)
	d := &Deps{Cfg: &config.Config{Port: "8080"}, Guard: &httpx.Guard{Port: "8080"}, StateDir: t.TempDir(),
		Audit: audit.New(filepath.Join(t.TempDir(), "audit_log.jsonl"), "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})}
	d.Auth = rest.NewAuth("Token A", nil)
	d.Rest = rest.New(srv.URL, d.Auth)
	d.Edit = edit.New(d.Rest)
	return d, f
}

// ddCall sends one request through the real routes and the per-request pin.
func ddCall(t *testing.T, d *Deps, method, path, body string) (int, map[string]any) {
	t.Helper()
	mux := http.NewServeMux()
	d.registerAll(mux)
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr, r.Host = "127.0.0.1:12345", "localhost:8080"
	r.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	d.withPinnedTenant(mux).ServeHTTP(rr, r)
	out := map[string]any{}
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr.Code, out
}

func idOf(v any) string {
	m, _ := v.(map[string]any)
	return anyStr(m["id"])
}

func demoDataRuns(t *testing.T, d *Deps) []runs.Run {
	t.Helper()
	l := d.ledger()
	rs, err := l.List()
	if err != nil {
		t.Fatal(err)
	}
	out := []runs.Run{}
	for _, r := range rs {
		if r.Job == "demo-data" {
			out = append(out, r)
		}
	}
	return out
}

// removeAll previews then removes the signed-in person's demo data.
func removeAll(t *testing.T, d *Deps) (int, map[string]any, map[string]any) {
	t.Helper()
	code, prev := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`)
	if code != 200 || prev["confirm"] == nil {
		t.Fatalf("remove preview = %d %v", code, prev)
	}
	code, body := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
	return code, body, prev
}

// Check 1: status names the person, says whether setup is needed, and gives
// the right space, view, zone and subnet with their IDs.
func TestDemoData_StatusReportsThePersonAndTheirIDs(t *testing.T) {
	d, f := demoDataDeps(t)
	f.add("ipam/ip_space", map[string]any{"name": "bloxsmith-demo-mjones"}) // someone else's

	code, body := ddCall(t, d, "GET", "/api/demo-data", "")
	if code != 200 || body["ok"] != true || body["who"] != "jsmith" || body["name"] != "bloxsmith-demo-jsmith" {
		t.Fatalf("empty account = %d %v", code, body)
	}
	if body["ready"] != false || body["partial"] != false || body["space"] != nil || anyStr(body["reason"]) == "" {
		t.Fatalf("empty account should say nothing to remove: %v", body)
	}

	sp := f.add("ipam/ip_space", map[string]any{"name": "bloxsmith-demo-jsmith", "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
	vw := f.add("dns/view", map[string]any{"name": "bloxsmith-demo-jsmith"})
	zn := f.add("dns/auth_zone", map[string]any{"fqdn": "jsmith.bloxsmith-demo.test.", "view": vw, "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
	sn := f.add("ipam/subnet", map[string]any{"space": sp, "address": "10.250.1.0", "cidr": float64(24)})
	_, body = ddCall(t, d, "GET", "/api/demo-data", "")
	if body["ready"] != false || body["partial"] != true || body["block"] != nil {
		t.Fatalf("no address block yet = %v", body)
	}
	bl := f.add("ipam/address_block", map[string]any{"space": sp, "address": "10.250.0.0", "cidr": float64(16)})
	f.add("dns/auth_zone", map[string]any{"fqdn": demo.ReverseZone, "view": vw, "tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}})
	_, body = ddCall(t, d, "GET", "/api/demo-data", "")
	if body["ready"] != true || body["partial"] != false {
		t.Fatalf("full setup = %v", body)
	}
	if idOf(body["space"]) != sp || idOf(body["view"]) != vw || idOf(body["zone"]) != zn || idOf(body["subnet"]) != sn {
		t.Fatalf("ids = %v %v %v %v, want %s %s %s %s", body["space"], body["view"], body["zone"], body["subnet"], sp, vw, zn, sn)
	}
	if z, _ := body["zone"].(map[string]any); z["fqdn"] != "jsmith.bloxsmith-demo.test." {
		t.Fatalf("zone = %v", body["zone"])
	}
	if b, _ := body["block"].(map[string]any); b["id"] != bl || b["cidr"] != "10.250.0.0/16" {
		t.Fatalf("block = %v, want %s 10.250.0.0/16", body["block"], bl)
	}
	if s, _ := body["subnet"].(map[string]any); s["cidr"] != "10.250.1.0/24" {
		t.Fatalf("subnet = %v", body["subnet"])
	}
}

// Check 5: who is signed in is asked once per key, never carried to another
// key, and a failed lookup makes nothing under a shared name.
func TestDemoData_LoginIsCachedPerKeyAndAFailedLookupBlocks(t *testing.T) {
	d, f := demoDataDeps(t)
	ddCall(t, d, "GET", "/api/demo-data", "")
	ddCall(t, d, "GET", "/api/demo-data", "")
	if f.userCalls != 1 {
		t.Fatalf("current_user asked %d times for one key, want 1", f.userCalls)
	}
	d.Auth.SetFallback("Token B")
	if _, body := ddCall(t, d, "GET", "/api/demo-data", ""); body["who"] != "mjones" {
		t.Fatalf("after switching keys, who = %v, want mjones", body["who"])
	}
	d.Auth.SetFallback("Token C") // Infoblox will not say who this is
	_, body := ddCall(t, d, "GET", "/api/demo-data", "")
	if body["ok"] != false || body["who"] != "" || body["name"] != "" || anyStr(body["error"]) == "" {
		t.Fatalf("unknown person = %v", body)
	}
	code, body := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false}`)
	if code == 200 || body["ok"] != false {
		t.Fatalf("setup with an unknown person = %d %v", code, body)
	}
	if w := f.writeLog(); len(w) != 0 {
		t.Fatalf("setup with an unknown person wrote %v", w)
	}
	calls := f.userCalls
	f.mu.Lock()
	f.users["Token C"] = "cdoe@example.com"
	f.mu.Unlock()
	if _, body := ddCall(t, d, "GET", "/api/demo-data", ""); body["who"] != "cdoe" || f.userCalls != calls+1 {
		t.Fatalf("a failed lookup was cached: %v (calls %d -> %d)", body, calls, f.userCalls)
	}
}

// Check 9: the removal preview lists only this setup's data and changes
// nothing; the confirmed removal deletes example contents, then the zone,
// subnet, view and space, in that order, using the new Remove kinds.
func TestDemoData_RemovalListsOnlyItsOwnAndDeletesInOrder(t *testing.T) {
	if removeKinds["ip_space"] != "ipam/ip_space" || removeKinds["dns_view"] != "dns/view" {
		t.Fatalf("Remove kinds = %v", removeKinds)
	}
	if n := len(removeOrder); removeOrder[n-3] != "address_block" || removeOrder[n-2] != "dns_view" || removeOrder[n-1] != "ip_space" {
		t.Fatalf("Remove order = %v, want the view then the space last", removeOrder)
	}
	d, f := demoDataDeps(t)
	body := oldExamples(t, d, f)
	sp, vw, zn, sn := idOf(body["space"]), idOf(body["view"]), idOf(body["zone"]), idOf(body["subnet"])
	bl := idOf(body["block"])
	rec := f.add("dns/record", map[string]any{"zone": zn, "type": "A", "name_in_zone": "www"})
	soa := f.add("dns/record", map[string]any{"zone": zn, "type": "SOA", "name_in_zone": ""})
	addr := f.add("ipam/address", map[string]any{"parent": sn, "address": "10.250.1.5", "space": sp})
	otherSpace := f.add("ipam/ip_space", map[string]any{"name": "lab"})
	otherZone := f.add("dns/auth_zone", map[string]any{"fqdn": "corp.example.", "view": "dns/view/default"})
	otherRec := f.add("dns/record", map[string]any{"zone": otherZone, "type": "A", "name_in_zone": "www"})

	before := len(f.writeLog())
	code, prev := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`)
	if code != 200 || prev["dry_run"] != true || len(f.writeLog()) != before {
		t.Fatalf("preview = %d %v, writes %v", code, prev, f.writeLog()[before:])
	}
	listed := map[string]bool{}
	for _, x := range asList(prev["would_remove"]) {
		listed[idOf(x)] = true
	}
	for _, id := range []string{sp, vw, zn, sn, bl, rec, addr} {
		if !listed[id] {
			t.Errorf("preview does not list %s: %v", id, prev["would_remove"])
		}
	}
	for _, id := range []string{otherSpace, otherZone, otherRec, soa} {
		if listed[id] {
			t.Errorf("preview lists %s, which this setup does not own", id)
		}
	}

	code, _ = ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"wrong"}`)
	if code != 409 || len(f.writeLog()) != before {
		t.Fatalf("a wrong confirm code = %d, writes %v", code, f.writeLog()[before:])
	}

	code, res := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
	if code != 200 || res["ok"] != true {
		t.Fatalf("remove = %d %v", code, res)
	}
	var deletes []string
	for _, w := range f.writeLog()[before:] {
		deletes = append(deletes, strings.TrimPrefix(w, "DELETE "))
	}
	pos := map[string]int{}
	for i, id := range deletes {
		pos[id] = i + 1
	}
	order := []string{rec, zn, sn, bl, vw, sp}
	for i := 1; i < len(order); i++ {
		if pos[order[i-1]] == 0 || pos[order[i]] == 0 || pos[order[i-1]] > pos[order[i]] {
			t.Fatalf("deletes = %v, want records, zone, subnet, view, space in that order", deletes)
		}
	}
	if pos[addr] == 0 || pos[addr] > pos[sn] {
		t.Fatalf("deletes = %v, want the example address before its subnet", deletes)
	}
	for _, id := range []string{otherSpace, otherZone, otherRec} {
		if !f.has(id) || pos[id] != 0 {
			t.Fatalf("an unrelated %s was touched", id)
		}
	}
	rs := demoDataRuns(t, d)
	if len(rs) != 1 || rs[0].Status != runs.Removed {
		t.Fatalf("runs = %+v, want removed", rs)
	}
	if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["ready"] != false || st["partial"] != false {
		t.Fatalf("status after removal = %v", st)
	}
}

// Check 10: a delete Infoblox refuses, or an object already gone, leaves an
// accurate status and a record Remove can retry; nothing unrelated goes, and
// the Demo server page uses the same per-person space.
func TestDemoData_FailedOrMissingDeletesStayRetryable(t *testing.T) {
	d, f := demoDataDeps(t)
	body := oldExamples(t, d, f)
	sp, vw := idOf(body["space"]), idOf(body["view"])
	other := f.add("ipam/ip_space", map[string]any{"name": "lab"})
	f.drop(vw) // someone deleted the view by hand
	f.failDelete[sp] = 500

	code, prev := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`)
	if code != 200 {
		t.Fatalf("preview = %d %v", code, prev)
	}
	for _, x := range asList(prev["would_remove"]) {
		m, _ := x.(map[string]any)
		if idOf(x) == vw && m["gone"] != true {
			t.Fatalf("the missing view is not shown as gone: %v", m)
		}
	}
	code, res := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
	if code == 200 || res["ok"] != false || anyStr(res["error"]) == "" {
		t.Fatalf("remove with a refused delete = %d %v", code, res)
	}
	rs := demoDataRuns(t, d)
	states := map[string]string{}
	for _, o := range rs[0].Objects {
		states[o.ID] = o.State
	}
	if rs[0].Status != runs.RemoveFailed || states[sp] != runs.Error || states[vw] != runs.Gone {
		t.Fatalf("run after a refused delete = %+v", rs[0])
	}
	if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["partial"] != true || idOf(st["space"]) != sp {
		t.Fatalf("status after a refused delete = %v", st)
	}

	delete(f.failDelete, sp)
	code, res, _ = removeAll(t, d)
	if code != 200 || res["ok"] != true || f.has(sp) {
		t.Fatalf("retry = %d %v", code, res)
	}
	if rs := demoDataRuns(t, d); rs[0].Status != runs.Removed {
		t.Fatalf("after retry run = %+v", rs[0])
	}
	if !f.has(other) {
		t.Fatal("an unrelated space was deleted")
	}

}

// oldExamples recreates a saved run using the fake inventory.
func oldExamples(t *testing.T, d *Deps, f *ddiFake) map[string]any {
	t.Helper()
	p := demo.PersonFor("jsmith@example.com")
	add := func(kind string, obj map[string]any) string {
		obj["tags"] = map[string]any{demoOwnerTag: p.Email}
		return f.add(kind, obj)
	}
	sp := add("ipam/ip_space", map[string]any{"name": p.Name})
	vw := add("dns/view", map[string]any{"name": p.Name})
	add("dns/auth_zone", map[string]any{"fqdn": p.Zone, "view": vw})
	add("dns/auth_zone", map[string]any{"fqdn": demo.ReverseZone, "view": vw})
	add("ipam/subnet", map[string]any{"space": sp, "address": demoNet, "cidr": float64(demoCIDR)})
	add("ipam/address_block", map[string]any{"space": sp, "address": demoBlock, "cidr": float64(demoBlockCIDR)})
	found, err := demoLookup(d.Rest, p)
	if err != nil {
		t.Fatal(err)
	}
	run := runs.Run{ID: "old-demo", Job: demoDataJob, Tenant: accountNow(t, d), Owner: p.Email, Status: runs.Built}
	for _, part := range found.parts(p) {
		run.Objects = append(run.Objects, demoObject(part, part.obj))
	}
	if err := d.ledger().Add(run); err != nil {
		t.Fatal(err)
	}
	_, body := ddCall(t, d, "GET", "/api/demo-data", "")
	return body
}
