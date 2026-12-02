package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/config"
	"bloxsmith/internal/demo"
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

// setupLive previews Set up, then runs it with the preview's confirm code.
// demoCount is how many objects of one collection a full Set up makes: two
// zones (forward and reverse), one of everything else.
func demoCount(coll string) int {
	if coll == "dns/auth_zone" {
		return 2
	}
	return 1
}

func setupLive(t *testing.T, d *Deps) (int, map[string]any) {
	t.Helper()
	_, prev := ddCall(t, d, "POST", "/api/demo-data", `{"dry":true}`)
	return ddCall(t, d, "POST", "/api/demo-data", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
}

// setUp makes the signed-in person's demo data and fails the test if it did not.
func setUp(t *testing.T, d *Deps) map[string]any {
	t.Helper()
	code, body := setupLive(t, d)
	if code != 200 || body["ok"] != true || body["ready"] != true {
		t.Fatalf("set up = %d %v", code, body)
	}
	return body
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
		t.Fatalf("empty account should say setup is needed: %v", body)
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

// Check 2: the preview names what would be made and changes nothing.
func TestDemoData_PreviewNamesItAndChangesNothing(t *testing.T) {
	d, f := demoDataDeps(t)
	code, body := ddCall(t, d, "POST", "/api/demo-data", `{"dry":true}`)
	if code != 200 || body["dry_run"] != true || anyStr(body["confirm"]) == "" {
		t.Fatalf("preview = %d %v", code, body)
	}
	got := map[string]string{}
	for _, x := range asList(body["would_make"]) {
		m, _ := x.(map[string]any)
		if anyStr(m["name"]) == demo.ReverseZone {
			continue // checked in demo_data_reverse_test.go
		}
		got[anyStr(m["kind"])] = anyStr(m["name"])
	}
	want := map[string]string{"ip_space": "bloxsmith-demo-jsmith", "dns_view": "bloxsmith-demo-jsmith",
		"dns_zone": "jsmith.bloxsmith-demo.test.", "subnet": "10.250.1.0/24", "address_block": "10.250.0.0/16"}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("would make %s %q, want %q (all: %v)", k, got[k], v, got)
		}
	}
	if w := f.writeLog(); len(w) != 0 {
		t.Fatalf("a preview wrote to Infoblox: %v", w)
	}
	if rs := demoDataRuns(t, d); len(rs) != 0 {
		t.Fatalf("a preview recorded %d runs", len(rs))
	}
}

// Check 3: setup makes exactly those four, reports their IDs, records one run
// in Made, and a second setup makes nothing more.
func TestDemoData_SetupMakesThemOnceAndRecordsARun(t *testing.T) {
	d, f := demoDataDeps(t)
	body := setUp(t, d)
	sp := f.find("ipam/ip_space", "name", "bloxsmith-demo-jsmith")
	vw := f.find("dns/view", "name", "bloxsmith-demo-jsmith")
	zn := f.find("dns/auth_zone", "fqdn", "jsmith.bloxsmith-demo.test.")
	sn := f.find("ipam/subnet", "address", "10.250.1.0")
	bl := f.find("ipam/address_block", "address", "10.250.0.0")
	if bl == nil || bl["space"] != sp["id"] || fakeStr(bl["cidr"]) != "16" || ownerTag(bl) != "jsmith@example.com" {
		t.Fatalf("address block = %v, want 10.250.0.0/16 in %v tagged for jsmith", bl, sp["id"])
	}
	if idOf(body["block"]) != bl["id"] {
		t.Fatalf("reported block %v, made %v", body["block"], bl["id"])
	}
	if sp == nil || vw == nil || zn == nil || sn == nil {
		t.Fatalf("made %v %v %v %v", sp, vw, zn, sn)
	}
	if zn["view"] != vw["id"] || sn["space"] != sp["id"] || fakeStr(sn["cidr"]) != "24" || zn["primary_type"] != "cloud" {
		t.Fatalf("zone %v not in view %v, or subnet %v not a /24 in space %v", zn, vw["id"], sn, sp["id"])
	}
	if idOf(body["space"]) != sp["id"] || idOf(body["view"]) != vw["id"] || idOf(body["zone"]) != zn["id"] || idOf(body["subnet"]) != sn["id"] {
		t.Fatalf("reported ids %v do not match what was made", body)
	}
	rs := demoDataRuns(t, d)
	if len(rs) != 1 || rs[0].Status != runs.Built || len(rs[0].Objects) != 6 || rs[0].Tenant == "" {
		t.Fatalf("runs = %+v, want one built run with 6 objects", rs)
	}
	kinds := map[string]string{}
	for _, o := range rs[0].Objects {
		if o.Kind == "dns_zone" && strings.HasPrefix(o.Label, "Reverse") {
			continue // checked in demo_data_reverse_test.go
		}
		kinds[o.Kind] = o.ID
	}
	if kinds["ip_space"] != sp["id"] || kinds["dns_view"] != vw["id"] || kinds["dns_zone"] != zn["id"] || kinds["subnet"] != sn["id"] || kinds["address_block"] != bl["id"] {
		t.Fatalf("recorded %v", kinds)
	}

	before := len(f.writeLog())
	again := setUp(t, d)
	if w := f.writeLog(); len(w) != before {
		t.Fatalf("a second setup wrote %v", w[before:])
	}
	for _, c := range []string{"ipam/ip_space", "ipam/address_block", "dns/view", "dns/auth_zone", "ipam/subnet"} {
		if n := f.count(c); n != demoCount(c) {
			t.Fatalf("%d of %s after two setups, want %d", n, c, demoCount(c))
		}
	}
	if rs := demoDataRuns(t, d); len(rs) != 1 || idOf(again["space"]) != sp["id"] {
		t.Fatalf("second setup: runs %+v, space %v", rs, again["space"])
	}
}

// Check 4: two people on one account get separate data, and one person's
// removal never touches the other's.
func TestDemoData_TwoPeopleOnOneAccountStaySeparate(t *testing.T) {
	d, f := demoDataDeps(t)
	a := setUp(t, d)
	d.Auth.SetFallback("Token B")
	b := setUp(t, d)
	if a["name"] == b["name"] || idOf(a["space"]) == idOf(b["space"]) || idOf(a["view"]) == idOf(b["view"]) ||
		idOf(a["zone"]) == idOf(b["zone"]) || idOf(a["subnet"]) == idOf(b["subnet"]) {
		t.Fatalf("two people share demo data:\n%v\n%v", a, b)
	}
	if b["name"] != "bloxsmith-demo-mjones" {
		t.Fatalf("second person's name = %v", b["name"])
	}
	aIDs := []string{idOf(a["space"]), idOf(a["view"]), idOf(a["zone"]), idOf(a["subnet"])}

	code, body, prev := removeAll(t, d)
	if code != 200 || body["ok"] != true {
		t.Fatalf("remove = %d %v", code, body)
	}
	for _, x := range asList(prev["would_remove"]) {
		for _, id := range aIDs {
			if idOf(x) == id {
				t.Fatalf("mjones's removal preview lists jsmith's %s", id)
			}
		}
	}
	for _, id := range aIDs {
		if !f.has(id) {
			t.Fatalf("mjones's removal deleted jsmith's %s", id)
		}
	}
	for _, w := range f.writeLog() {
		for _, id := range aIDs {
			if w == "DELETE "+id {
				t.Fatalf("sent %s", w)
			}
		}
	}
	d.Auth.SetFallback("Token A")
	if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["ready"] != true || st["who"] != "jsmith" {
		t.Fatalf("jsmith's status after mjones removed theirs = %v", st)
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
	code, body := ddCall(t, d, "POST", "/api/demo-data", `{"dry":false}`)
	if code == 200 || body["ok"] != false {
		t.Fatalf("setup with an unknown person = %d %v", code, body)
	}
	if w := f.writeLog(); len(w) != 0 {
		t.Fatalf("setup with an unknown person wrote %v", w)
	}
	calls := f.userCalls
	f.mu.Lock()
	f.users["Token C"] = "cwu@example.com"
	f.mu.Unlock()
	if _, body := ddCall(t, d, "GET", "/api/demo-data", ""); body["who"] != "cwu" || f.userCalls != calls+1 {
		t.Fatalf("a failed lookup was cached: %v (calls %d -> %d)", body, calls, f.userCalls)
	}
}

// Check 6: logins Infoblox names cannot hold still get valid names, the same
// each time, and two that clean up alike never share. A space with this
// person's name that belongs to someone else is refused, not reused.
func TestDemoData_OddLoginsGetSafeSeparateNames(t *testing.T) {
	d, f := demoDataDeps(t)
	f.users["Token A"], f.users["Token B"] = "john.smith@example.com", "john_smith@example.com"
	a := setUp(t, d)
	d.Auth.SetFallback("Token B")
	b := setUp(t, d)
	valid := regexp.MustCompile(`^bloxsmith-demo-[a-z0-9][a-z0-9-]*[a-z0-9]$`)
	if !valid.MatchString(anyStr(a["name"])) || !valid.MatchString(anyStr(b["name"])) || a["name"] == b["name"] {
		t.Fatalf("names %v and %v", a["name"], b["name"])
	}
	if a["name"] != demo.PersonFor("john.smith@example.com").Name {
		t.Fatalf("name %v is not stable", a["name"])
	}
	if idOf(a["space"]) == idOf(b["space"]) {
		t.Fatal("two logins share a space")
	}

	d2, f2 := demoDataDeps(t)
	f2.add("ipam/ip_space", map[string]any{"name": "bloxsmith-demo-jsmith",
		"tags": map[string]any{"bloxsmith_demo_owner": "jsmith@other.example"}})
	code, body := ddCall(t, d2, "POST", "/api/demo-data", `{"dry":false}`)
	if code != 409 || body["ok"] != false {
		t.Fatalf("someone else's space was not refused: %d %v", code, body)
	}
	if w := f2.writeLog(); len(w) != 0 {
		t.Fatalf("wrote %v next to someone else's space", w)
	}
}

// Check 7: a read-only account, a setup already running, and an account that
// changed refuse setup and removal before anything is sent.
func TestDemoData_LocksAndAccountChecksRefuseFirst(t *testing.T) {
	t.Run("read-only account", func(t *testing.T) {
		h, _, hits := lockedTestServer(t)
		for _, tc := range []struct {
			path, body string
			refused    bool
		}{
			{"/api/demo-data", `{"dry":false}`, true},
			{"/api/demo-data/remove", `{"dry":false,"confirm":"x"}`, true},
			{"/api/demo-data", `{"dry":true}`, false},
			{"/api/demo-data/remove", `{"dry":true}`, false},
		} {
			before := *hits
			r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
			r.Header.Set("Content-Type", "application/json")
			r.RemoteAddr = "127.0.0.1:12345"
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, r)
			refused := rr.Code == 403 && strings.Contains(rr.Body.String(), "tenant-read-only")
			if refused != tc.refused {
				t.Fatalf("%s %s = %d %s, want refused=%v", tc.path, tc.body, rr.Code, rr.Body.String(), tc.refused)
			}
			if tc.refused && *hits != before {
				t.Fatalf("%s reached Infoblox before refusing", tc.path)
			}
		}
	})
	t.Run("setup already running", func(t *testing.T) {
		d, f := demoDataDeps(t)
		d.demoDataMu.Lock()
		code, _ := ddCall(t, d, "POST", "/api/demo-data", `{"dry":false}`)
		rcode, _ := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"x"}`)
		d.demoDataMu.Unlock()
		if code != 409 || rcode != 409 || len(f.writeLog()) != 0 {
			t.Fatalf("while held: setup %d, remove %d, writes %v", code, rcode, f.writeLog())
		}
	})
	t.Run("account unknown at the check", func(t *testing.T) {
		for _, tc := range []struct {
			name, path, body string
			h                func(d *Deps) http.HandlerFunc
		}{
			{"setup", "/api/demo-data", `{"dry":false}`, func(d *Deps) http.HandlerFunc { return d.body(d.demoDataSetup) }},
			{"remove", "/api/demo-data/remove", `{"dry":false,"confirm":"x"}`, func(d *Deps) http.HandlerFunc { return d.body(d.demoDataRemove) }},
		} {
			d, f := demoDataDeps(t)
			d.Auth.SetOverride("Bearer B")
			rr := pinThen(d, "POST", tc.path, tc.body, func() { d.Auth.SetOverride("") }, tc.h(d))
			if rr.Code != 409 || !strings.Contains(rr.Body.String(), "annot tell which") || len(f.writeLog()) != 0 {
				t.Fatalf("%s: %d %s, writes %v", tc.name, rr.Code, rr.Body.String(), f.writeLog())
			}
		}
	})
	t.Run("account changed after the preview", func(t *testing.T) {
		d, f := demoDataDeps(t)
		_, prev := ddCall(t, d, "POST", "/api/demo-data", `{"dry":true}`)
		f.users["Bearer X"] = "jsmith@example.com"
		d.Auth.SetOverrideAt("Bearer X", "acct-2", d.Auth.OverrideEpoch())
		code, body := ddCall(t, d, "POST", "/api/demo-data", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
		if code != 409 || len(f.writeLog()) != 0 {
			t.Fatalf("setup on another account after the preview = %d %v, writes %v", code, body, f.writeLog())
		}

		d2, f2 := demoDataDeps(t)
		setUp(t, d2)
		_, rprev := ddCall(t, d2, "POST", "/api/demo-data/remove", `{"dry":true}`)
		f2.users["Bearer X"] = "jsmith@example.com"
		d2.Auth.SetOverrideAt("Bearer X", "acct-2", d2.Auth.OverrideEpoch())
		before := len(f2.writeLog())
		code, body = ddCall(t, d2, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(rprev["confirm"])+`"}`)
		if code != 409 || len(f2.writeLog()) != before {
			t.Fatalf("remove on another account after the preview = %d %v, writes %v", code, body, f2.writeLog()[before:])
		}
	})
}

// Check 8: a setup that stops after any step says it is partial, keeps the
// IDs it made in Made, finishes on retry without duplicates, and what it made
// can be removed.
func TestDemoData_PartialSetupIsRecordedRetriedAndRemovable(t *testing.T) {
	steps := []string{"ipam/ip_space", "ipam/address_block", "dns/view", "dns/auth_zone", "ipam/subnet"}
	for i, failing := range steps[1:] {
		made := steps[:i+1]
		t.Run("fails at "+failing, func(t *testing.T) {
			d, f := demoDataDeps(t)
			f.failPost[failing] = 500
			code, body := setupLive(t, d)
			if code == 200 || body["ok"] != false {
				t.Fatalf("failed setup = %d %v", code, body)
			}
			_, st := ddCall(t, d, "GET", "/api/demo-data", "")
			if st["partial"] != true || st["ready"] != false || anyStr(st["reason"]) == "" {
				t.Fatalf("status after a stop at %s = %v", failing, st)
			}
			rs := demoDataRuns(t, d)
			want := len(made)
			for _, c := range made {
				if c == "dns/auth_zone" {
					want++ // the forward zone and the reverse zone
				}
			}
			if len(rs) != 1 || rs[0].Status != runs.Failed || len(rs[0].Objects) != want {
				t.Fatalf("runs = %+v, want one failed run holding %v", rs, made)
			}
			for _, o := range rs[0].Objects {
				if !f.has(o.ID) {
					t.Fatalf("recorded %s, which Infoblox does not have", o.ID)
				}
			}

			delete(f.failPost, failing)
			setUp(t, d)
			for _, c := range steps {
				if n := f.count(c); n != demoCount(c) {
					t.Fatalf("%d of %s after retry, want %d", n, c, demoCount(c))
				}
			}
			if rs := demoDataRuns(t, d); len(rs) != 1 || rs[0].Status != runs.Built || len(rs[0].Objects) != 6 {
				t.Fatalf("after retry runs = %+v", rs)
			}
		})
		t.Run("removed after a stop at "+failing, func(t *testing.T) {
			d, f := demoDataDeps(t)
			f.failPost[failing] = 500
			setupLive(t, d)
			code, body, _ := removeAll(t, d)
			if code != 200 || body["ok"] != true {
				t.Fatalf("remove = %d %v", code, body)
			}
			for _, c := range made {
				if n := f.count(c); n != 0 {
					t.Fatalf("%d of %s left after removing a partial setup", n, c)
				}
			}
		})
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
	body := setUp(t, d)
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
	body := setUp(t, d)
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

	// The Demo server page names its space after the same person.
	v := demoDeps(t)
	d.Vault = v.Vault
	r := httptest.NewRequest("GET", "/api/demo/preflight", nil)
	r = r.WithContext(r.Context())
	dm, _ := d.demoBuilderFor(r)
	if dm.SpaceName != "bloxsmith-demo-jsmith" || dm.SpaceName != demo.PersonFor("jsmith@example.com").Name {
		t.Fatalf("Demo server space = %q, want bloxsmith-demo-jsmith", dm.SpaceName)
	}
}

// Review 4: Set up without the preview's code is refused, so a preview on one
// account cannot be followed by a build on another.
func TestDemoData_SetupNeedsThePreviewsCode(t *testing.T) {
	d, f := demoDataDeps(t)
	code, body := ddCall(t, d, "POST", "/api/demo-data", `{"dry":false}`)
	if code != 409 || body["ok"] != false || len(f.writeLog()) != 0 {
		t.Fatalf("set up with no confirm code = %d %v, writes %v", code, body, f.writeLog())
	}
}

// Review 5: Infoblox made the network but its answer was lost, so its ID was
// never recorded. Remove still finds it by name and owner tag and deletes it.
func TestDemoData_RemoveFindsAnUnrecordedLeftover(t *testing.T) {
	d, f := demoDataDeps(t)
	f.loseReply["ipam/subnet"] = true
	if code, _ := setupLive(t, d); code == 200 {
		t.Fatal("a lost answer was reported as success")
	}
	if n := f.count("ipam/subnet"); n != 1 {
		t.Fatalf("%d networks made, want 1", n)
	}
	code, body, prev := removeAll(t, d)
	if code != 200 || body["ok"] != true {
		t.Fatalf("remove = %d %v", code, body)
	}
	for _, c := range []string{"ipam/ip_space", "ipam/address_block", "dns/view", "dns/auth_zone", "ipam/subnet"} {
		if n := f.count(c); n != 0 {
			t.Fatalf("%d of %s left after Remove reported success (preview %v)", n, c, prev["would_remove"])
		}
	}
}

// A run record that cannot be saved stops Set up before anything is made,
// and stops Remove before anything is deleted, with a plain reason.
func TestDemoData_RecordSaveFailureChangesNothing(t *testing.T) {
	readOnly := func(t *testing.T, d *Deps) {
		if err := os.Chmod(d.StateDir, 0o500); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.Chmod(d.StateDir, 0o700) })
	}
	d, f := demoDataDeps(t)
	readOnly(t, d)
	code, body := setupLive(t, d)
	if code == 200 || !strings.Contains(anyStr(body["error"]), "record") || len(f.writeLog()) != 0 {
		t.Fatalf("set up with an unsaveable record = %d %v, writes %v", code, body, f.writeLog())
	}

	d2, f2 := demoDataDeps(t)
	setUp(t, d2)
	readOnly(t, d2)
	before := len(f2.writeLog())
	code, body, _ = removeAll(t, d2)
	if code == 200 || !strings.Contains(anyStr(body["error"]), "record") || len(f2.writeLog()) != before {
		t.Fatalf("remove with an unsaveable record = %d %v, writes %v", code, body, f2.writeLog()[before:])
	}
}

// While a Demo server build or teardown is running, Set up and Remove are
// refused: the build may be making or using the same IP space.
func TestDemoData_RefusedWhileADemoServerRuns(t *testing.T) {
	for _, status := range []string{"building", "removing"} {
		d, f := demoDataDeps(t)
		setUp(t, d)
		if err := d.demoStore().Save(&demo.Run{Change: demoChange, Status: status, Tenant: "env/-"}); err != nil {
			t.Fatal(err)
		}
		// A real build holds the demo lock for as long as it runs.
		release, err := d.demoStore().Lock(time.Now)
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		before := len(f.writeLog())
		code, body := setupLive(t, d)
		rcode, rbody, _ := removeAll(t, d)
		if code != 409 || rcode != 409 || !strings.Contains(anyStr(body["error"]), "demo server") ||
			!strings.Contains(anyStr(rbody["error"]), "demo server") || len(f.writeLog()) != before {
			t.Fatalf("%s: set up %d %v, remove %d %v, writes %v", status, code, body, rcode, rbody, f.writeLog()[before:])
		}
	}
}

// Review 2: jsmith at two companies gets the same name. The second is told
// it is taken, and their Set up and Remove never touch the first one's data.
func TestDemoData_SameLoginAtAnotherCompanyNeverTouchesTheFirst(t *testing.T) {
	d, f := demoDataDeps(t)
	f.users["Token A"], f.users["Token B"] = "jsmith@infoblox.com", "jsmith@partner.com"
	a := setUp(t, d)
	aIDs := []string{idOf(a["space"]), idOf(a["block"]), idOf(a["view"]), idOf(a["zone"]), idOf(a["subnet"])}
	d.Auth.SetFallback("Token B")
	before := len(f.writeLog())

	if _, st := ddCall(t, d, "GET", "/api/demo-data", ""); st["conflict"] != true || st["ready"] != false {
		t.Fatalf("second jsmith's status = %v, want conflict", st)
	}
	if code, body := setupLive(t, d); code != 409 {
		t.Fatalf("second jsmith's set up = %d %v", code, body)
	}
	code, prev := ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":true}`)
	for _, x := range asList(prev["would_remove"]) {
		for _, id := range aIDs {
			if idOf(x) == id {
				t.Fatalf("second jsmith's remove preview (%d) lists the first one's %s", code, id)
			}
		}
	}
	ddCall(t, d, "POST", "/api/demo-data/remove", `{"dry":false,"confirm":"`+anyStr(prev["confirm"])+`"}`)
	if w := f.writeLog(); len(w) != before {
		t.Fatalf("second jsmith wrote %v", w[before:])
	}
	for _, id := range aIDs {
		if !f.has(id) {
			t.Fatalf("the first jsmith's %s is gone", id)
		}
	}
	d.Vault = demoDeps(t).Vault
	dm, _ := d.demoBuilderFor(httptest.NewRequest("GET", "/api/demo/preflight", nil))
	if dm.SpaceOwner != "jsmith@partner.com" {
		t.Fatalf("Demo server owner = %q, want the whole email", dm.SpaceOwner)
	}
}

// Review 4: a run left "building" or "removing" (its last save failed) does
// not block the next Set up or Remove; only one runs at a time anyway.
func TestDemoData_AStuckRunDoesNotBlock(t *testing.T) {
	d, f := demoDataDeps(t)
	setUp(t, d)
	stick := func(status string) {
		rs := demoDataRuns(t, d)
		if err := d.ledger().Change(rs[0].ID, func(x *runs.Run) error { x.Status = status; return nil }); err != nil {
			t.Fatal(err)
		}
	}
	stick(runs.Building)
	if code, body := setupLive(t, d); code != 200 {
		t.Fatalf("set up after a stuck build = %d %v", code, body)
	}
	stick(runs.Removing)
	code, body, _ := removeAll(t, d)
	if code != 200 || f.count("ipam/ip_space") != 0 {
		t.Fatalf("remove after a stuck removal = %d %v", code, body)
	}
}
