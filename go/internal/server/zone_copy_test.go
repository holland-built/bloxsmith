package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/audit"
	cachepkg "bloxsmith/internal/cache"
	"bloxsmith/internal/config"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/vault"
)

// Each credential reaches a different server. Both servers also check the
// credential and resource path, so a request cannot pass by hitting the wrong
// account with an otherwise plausible response.
type zoneCopyFixture struct {
	t                                   *testing.T
	h                                   http.Handler
	d                                   *Deps
	srcTenant, dstTenant                string
	mu                                  sync.Mutex
	sourceZone, destZone                map[string]any
	source, dest                        []map[string]any
	posts                               []map[string]any
	writes, deletes                     []string
	badRoutes                           []string
	sourceReads, destReads, recordPosts int
	viewReads                           int
	recordFields                        []string
	unclearPost                         int
	rejectPost, rejectStatus            int
	failVerify                          bool
	sameTenant                          bool
	afterPost                           func()
	afterDestRead                       func()
}

func zcRecord(id, name, typ, value string) map[string]any {
	rd := map[string]any{"address": value}
	if typ == "NS" {
		rd = map[string]any{"dname": value}
	}
	if typ == "TXT" {
		rd = map[string]any{"text": value}
	}
	return map[string]any{"id": "dns/record/" + id, "zone": "dns/auth_zone/src", "name_in_zone": name, "absolute_name_spec": name + ".source.example.", "type": typ, "rdata": rd, "dns_rdata": value, "ttl": float64(300)}
}

func newZoneCopyFixture(t *testing.T) *zoneCopyFixture {
	t.Helper()
	f := &zoneCopyFixture{t: t, sourceZone: map[string]any{"id": "dns/auth_zone/src", "fqdn": "source.example.", "view": "dns/view/source", "primary_type": "cloud"}, source: []map[string]any{zcRecord("src-a", "web", "A", "192.0.2.1")}}
	backends := map[string]*httputil.ReverseProxy{}
	for _, side := range []string{"source", "dest"} {
		side := side
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { f.serve(side, w, r) }))
		t.Cleanup(srv.Close)
		u, _ := url.Parse(srv.URL)
		backends["Token "+side+"-key-123456"] = httputil.NewSingleHostReverseProxy(u)
	}
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p := backends[r.Header.Get("Authorization")]; p != nil {
			p.ServeHTTP(w, r)
			return
		}
		f.mu.Lock()
		f.badRoutes = append(f.badRoutes, "unrecognized authorization for "+r.Method+" "+r.URL.Path)
		f.mu.Unlock()
		http.Error(w, "wrong account", 403)
	}))
	t.Cleanup(front.Close)
	dir := t.TempDir()
	v := vault.New(filepath.Join(dir, "vault.json"))
	if err := v.Init("pass-phrase-for-test"); err != nil {
		t.Fatal(err)
	}
	f.srcTenant = anyStr(v.AddTenant("Source", "source-key-123456", nil)["id"])
	f.dstTenant = anyStr(v.AddTenant("Destination", "dest-key-123456", nil)["id"])
	if f.srcTenant == "" || f.dstTenant == "" {
		t.Fatal("vault tenants not created")
	}
	v.SetActive(f.srcTenant)
	if res := v.SetWritable(vault.WriteID(f.dstTenant, vault.NoSwitch), true); res["ok"] != true {
		t.Fatal(res)
	}
	auth := rest.NewAuth("", v.ActiveKey)
	v.SetAuthReset(auth.InvalidateOverride)
	f.d = &Deps{Cfg: &config.Config{Port: "8080"}, Vault: v, Auth: auth, Rest: rest.New(front.URL, auth), Guard: &httpx.Guard{Port: "8080", MutatingPaths: httpx.DefaultMutatingPaths()}, Cache: cachepkg.New(), Audit: audit.New(filepath.Join(dir, "audit.jsonl"), "test", "test", audit.Options{TrustDir: t.TempDir()}), StateDir: dir, Runs: runs.Open(dir), Static: http.NotFoundHandler()}
	f.h = New(f.d)
	t.Cleanup(func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		if len(f.badRoutes) > 0 {
			t.Errorf("wrong credential/path routing: %v", f.badRoutes)
		}
	})
	return f
}

func (f *zoneCopyFixture) serve(side string, w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	var after func()
	defer func() {
		f.mu.Unlock()
		if after != nil {
			after()
		}
	}()
	w.Header().Set("Content-Type", "application/json")
	reply := func(v any) {
		if err := json.NewEncoder(w).Encode(v); err != nil {
			f.t.Error(err)
		}
	}
	if r.Header.Get("Authorization") != "Token "+side+"-key-123456" {
		f.badRoutes = append(f.badRoutes, side+" received wrong credential")
		http.Error(w, "wrong key", 403)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")
	filter := r.URL.Query().Get("_filter")
	wrong := side == "source" && !f.sameTenant && (strings.Contains(path, "/dest") || strings.Contains(filter, "dns/auth_zone/dest")) || side == "dest" && (f.sameTenant || strings.Contains(path, "/src") || strings.Contains(filter, "dns/auth_zone/src"))
	if wrong {
		f.badRoutes = append(f.badRoutes, side+" "+r.Method+" "+r.URL.String())
		http.Error(w, "wrong resource account", 403)
		return
	}
	if r.Method != "GET" {
		f.writes = append(f.writes, side+" "+r.Method+" "+path)
		if r.Method == "DELETE" {
			f.deletes = append(f.deletes, side+" "+path)
			reply(map[string]any{})
			return
		}
		if side != "dest" && !f.sameTenant {
			f.badRoutes = append(f.badRoutes, "copy wrote to source")
			http.Error(w, "source is read-only", 403)
			return
		}
		var b map[string]any
		if json.NewDecoder(r.Body).Decode(&b) != nil {
			http.Error(w, "bad JSON", 400)
			return
		}
		f.posts = append(f.posts, b)
		if path == "dns/auth_zone" {
			b["id"] = "dns/auth_zone/dest"
			f.destZone = b
			reply(map[string]any{"result": b})
			return
		}
		if path == "dns/record" {
			f.recordPosts++
			if f.rejectPost == f.recordPosts {
				w.WriteHeader(f.rejectStatus)
				reply(map[string]any{"error": "record refused"})
				return
			}
			if f.unclearPost == f.recordPosts {
				reply(map[string]any{"result": map[string]any{}})
				return
			}
			b["id"] = fmt.Sprintf("dns/record/made-%d", f.recordPosts)
			b["zone"] = "dns/auth_zone/dest"
			if b["name_in_zone"] == nil {
				b["name_in_zone"] = strings.TrimSuffix(anyStr(b["absolute_name_spec"]), ".copy.example.")
			}
			if b["absolute_name_spec"] == nil {
				b["absolute_name_spec"] = anyStr(b["name_in_zone"]) + ".copy.example."
			}
			if rd, ok := b["rdata"].(map[string]any); ok {
				for _, key := range []string{"address", "dname", "text"} {
					if s, ok := rd[key].(string); ok {
						b["dns_rdata"] = s
					}
				}
			}
			f.dest = append(f.dest, b)
			after = f.afterPost
			f.afterPost = nil
			reply(map[string]any{"result": b})
			return
		}
		http.Error(w, "unexpected write path", 404)
		return
	}
	switch path {
	case "dns/auth_zone/src":
		reply(map[string]any{"result": f.sourceZone})
	case "dns/auth_zone/dest":
		if f.destZone == nil {
			http.Error(w, "missing zone", 404)
		} else {
			reply(map[string]any{"result": f.destZone})
		}
	case "dns/auth_zone":
		rows := []map[string]any{}
		if side == "source" && !(f.sameTenant && strings.Contains(filter, "dns/view/dest")) {
			rows = append(rows, f.sourceZone)
		} else if f.destZone != nil {
			rows = append(rows, f.destZone)
		}
		reply(map[string]any{"results": rows})
	case "dns/view/dest":
		reply(map[string]any{"result": map[string]any{"id": "dns/view/dest", "name": "Destination"}})
	case "dns/view":
		f.viewReads++
		reply(map[string]any{"results": []map[string]any{{"id": "dns/view/dest", "name": "Destination"}}})
	case "dns/record":
		f.recordFields = append(f.recordFields, r.URL.Query().Get("_fields"))
		rows := f.source
		if side == "source" && !(f.sameTenant && strings.Contains(filter, "dns/auth_zone/dest")) {
			f.sourceReads++
		} else {
			f.destReads++
			rows = f.dest
			if f.failVerify && f.recordPosts > 0 {
				http.Error(w, "verification unavailable", 503)
				return
			}
		}
		off, _ := strconv.Atoi(r.URL.Query().Get("_offset"))
		limit, _ := strconv.Atoi(r.URL.Query().Get("_limit"))
		if limit <= 0 {
			limit = len(rows)
		}
		if off > len(rows) {
			off = len(rows)
		}
		end := off + limit
		if end > len(rows) {
			end = len(rows)
		}
		// Honor field selection so tests cannot pass with data the reader never requested.
		selected := make([]map[string]any, 0, end-off)
		for _, row := range rows[off:end] {
			fields := map[string]any{}
			for _, field := range strings.Split(r.URL.Query().Get("_fields"), ",") {
				if value, ok := row[field]; ok {
					fields[field] = value
				}
			}
			selected = append(selected, fields)
		}
		reply(map[string]any{"results": selected})
		if side == "dest" || f.sameTenant && strings.Contains(filter, "dns/auth_zone/dest") {
			after = f.afterDestRead
			f.afterDestRead = nil
		}
	default:
		if strings.HasPrefix(path, "dns/record/") {
			for _, row := range f.dest {
				if row["id"] == path {
					reply(map[string]any{"result": row})
					return
				}
			}
		}
		f.badRoutes = append(f.badRoutes, side+" unexpected GET "+r.URL.String())
		http.Error(w, "unexpected path", 404)
	}
}

func (f *zoneCopyFixture) request(method, path string, b any) *httptest.ResponseRecorder {
	return f.requestRef(method, path, b, "")
}
func (f *zoneCopyFixture) requestRef(method, path string, b any, ref string) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(b)
	r := httptest.NewRequest(method, path, strings.NewReader(string(raw)))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if ref != "" {
		r.Header.Set("X-Change-Ref", ref)
	}
	r.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	f.h.ServeHTTP(rr, r)
	return rr
}
func (f *zoneCopyFixture) check(t *testing.T, move bool) map[string]any {
	t.Helper()
	rr := f.request("POST", "/api/dns/zone-copy/check", map[string]any{"zone_id": "dns/auth_zone/src", "dest_tenant": f.dstTenant, "dest_view": "dns/view/dest", "dest_fqdn": "copy.example.", "move": move})
	if rr.Code != 200 {
		t.Fatalf("check status %d: %s", rr.Code, rr.Body.String())
	}
	return bodyOf(t, rr)
}
func (f *zoneCopyFixture) plan(t *testing.T, move bool) string {
	t.Helper()
	b := f.check(t, move)
	id, _ := b["plan_id"].(string)
	if b["ok"] != true || id == "" {
		t.Fatalf("check did not produce a plan: %v", b)
	}
	return id
}
func (f *zoneCopyFixture) stream(t *testing.T, id, ref string) map[string]any {
	t.Helper()
	rr := f.request("GET", "/api/dns/zone-copy/stream?plan="+url.QueryEscape(id)+"&change_ref="+url.QueryEscape(ref), nil)
	if rr.Code != 200 {
		t.Fatalf("stream status %d: %s", rr.Code, rr.Body.String())
	}
	for _, line := range strings.Split(rr.Body.String(), "\n") {
		if strings.HasPrefix(line, "data:") {
			var b map[string]any
			if json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &b) == nil {
				if _, ok := b["verified"]; ok {
					return b
				}
			}
		}
	}
	t.Fatalf("stream has no final verified result: %s", rr.Body.String())
	return nil
}
func (f *zoneCopyFixture) existingDest() {
	f.destZone = map[string]any{"id": "dns/auth_zone/dest", "fqdn": "copy.example.", "view": "dns/view/dest", "primary_type": "cloud"}
}
func zcCount(b map[string]any, key string) int {
	switch v := b[key].(type) {
	case float64:
		return int(v)
	case []any:
		return len(v)
	}
	return -1
}

func TestZoneCopy_CheckReadsOnlyAndUsesBothCredentials(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	b := f.check(t, false)
	if b["ok"] != true || b["plan_id"] == nil {
		t.Fatalf("check: %v", b)
	}
	if len(f.writes) != 0 {
		t.Fatalf("check wrote upstream: %v", f.writes)
	}
	if f.sourceReads == 0 {
		t.Fatal("check never read source records")
	}
	rr := f.request("GET", "/api/dns/zone-copy/targets?tenant="+url.QueryEscape(f.dstTenant), nil)
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "dns/view/dest") {
		t.Fatalf("targets: %d %s", rr.Code, rr.Body.String())
	}
}
func TestZoneCopy_OnlyCloudPrimarySource(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	for _, primary := range []string{"external", ""} {
		f.sourceZone["primary_type"] = primary
		rr := f.request("POST", "/api/dns/zone-copy/check", map[string]any{"zone_id": "dns/auth_zone/src", "dest_tenant": f.dstTenant, "dest_view": "dns/view/dest", "dest_fqdn": "copy.example."})
		if rr.Code == 404 || rr.Code >= 500 {
			t.Fatalf("expected an explicit source-type refusal, got %d: %s", rr.Code, rr.Body.String())
		}
		if bodyOf(t, rr)["ok"] == true {
			t.Errorf("accepted primary_type %q", primary)
		}
	}
	if len(f.writes) > 0 {
		t.Fatal(f.writes)
	}
}
func TestZoneCopy_RejectsMoreThan5000Records(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.source = nil
	for i := 0; i < 5001; i++ {
		f.source = append(f.source, zcRecord(fmt.Sprint(i), fmt.Sprint(i), "A", "192.0.2.1"))
	}
	rr := f.request("POST", "/api/dns/zone-copy/check", map[string]any{"zone_id": "dns/auth_zone/src", "dest_tenant": f.dstTenant, "dest_view": "dns/view/dest", "dest_fqdn": "copy.example."})
	if rr.Code == 404 || rr.Code >= 500 {
		t.Fatalf("expected an explicit record-limit refusal, got %d: %s", rr.Code, rr.Body.String())
	}
	if bodyOf(t, rr)["ok"] == true {
		t.Fatal("accepted a 5001-record source")
	}
	if len(f.writes) > 0 {
		t.Fatal(f.writes)
	}
}
func TestZoneCopy_CreatesZoneSkipsSOAAndApexNSCopiesDelegatedNS(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.source = append(f.source, zcRecord("soa", "@", "SOA", "ns.source.example. hostmaster.source.example. 1 2 3 4 5"), zcRecord("ns", "@", "NS", "ns.source.example."), zcRecord("delegated", "child", "NS", "ns.child.example."))
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] != true {
		t.Fatalf("copy not verified: %v", done)
	}
	if f.destZone == nil || f.destZone["primary_type"] != "cloud" {
		t.Fatalf("zone not created correctly: %v", f.destZone)
	}
	if f.recordPosts != 2 {
		t.Fatalf("posted %d records, want A and delegated NS; bodies=%v", f.recordPosts, f.posts)
	}
	for _, b := range f.posts {
		if b["type"] == "SOA" || b["type"] == "NS" && (b["name_in_zone"] == "@" || b["name_in_zone"] == "") {
			t.Errorf("posted managed apex record: %v", b)
		}
	}
	if len(f.deletes) > 0 {
		t.Fatal("copy deleted source", f.deletes)
	}
}
func TestZoneCopy_ExistingDataClashesStayUnchangedAndOtherRecordsContinue(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.existingDest()
	same := zcRecord("already", "web", "A", "192.0.2.1")
	same["zone"] = "dns/auth_zone/dest"
	same["absolute_name_spec"] = "web.copy.example."
	clash := zcRecord("clash", "conflict", "A", "192.0.2.9")
	clash["zone"] = "dns/auth_zone/dest"
	clash["absolute_name_spec"] = "conflict.copy.example."
	f.dest = []map[string]any{same, clash}
	f.source = append(f.source, zcRecord("conflict", "conflict", "A", "192.0.2.2"), zcRecord("new", "new", "A", "192.0.2.3"))
	b := f.check(t, false)
	if zcCount(b, "clashes") != 1 {
		t.Fatalf("clash not shown: %v", b)
	}
	done := f.stream(t, anyStr(b["plan_id"]), "")
	if zcCount(done, "already") != 1 || f.recordPosts != 1 {
		t.Fatalf("existing/new accounting: %v posts=%v", done, f.posts)
	}
	if f.dest[1]["dns_rdata"] != "192.0.2.9" {
		t.Fatal("changed clashing record")
	}
	if done["verified"] == true {
		t.Fatal("clashing data reported verified")
	}
}
func TestZoneCopy_UnknownRecordTypePreventsVerified(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.source = append(f.source, zcRecord("unknown", "newtype", "TYPE65400", "opaque"))
	b := f.check(t, false)
	if zcCount(b, "not_copied") < 1 {
		t.Fatalf("unknown type not disclosed: %v", b)
	}
	if b["ok"] == true {
		done := f.stream(t, anyStr(b["plan_id"]), "")
		if done["verified"] == true {
			t.Fatal("unknown type reported verified")
		}
	}
}
func TestZoneCopy_ReadOnlySourceWritableDestinationPasses(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] != true || f.recordPosts != 1 {
		t.Fatalf("read-only source blocked safe copy: %v", done)
	}
}
func TestZoneCopy_DestinationWriteGateAndChangeReference(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	plan := f.plan(t, false)
	f.d.Vault.SetWritable(vault.WriteID(f.dstTenant, vault.NoSwitch), false)
	rr := f.request("GET", "/api/dns/zone-copy/stream?plan="+plan, nil)
	if rr.Code != 403 {
		t.Fatalf("read-only destination: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.writes) > 0 {
		t.Fatal(f.writes)
	}
	f.d.Vault.SetWritable(vault.WriteID(f.dstTenant, vault.NoSwitch), true)
	f.d.Vault.SetRequireRef(vault.WriteID(f.dstTenant, vault.NoSwitch), true)
	plan = f.plan(t, false)
	rr = f.request("GET", "/api/dns/zone-copy/stream?plan="+plan, nil)
	if rr.Code != 428 {
		t.Fatalf("missing destination change reference: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.writes) > 0 {
		t.Fatal(f.writes)
	}
	done := f.stream(t, f.plan(t, false), "CHG123")
	if done["verified"] != true {
		t.Fatalf("valid destination reference refused: %v", done)
	}
}
func TestZoneCopy_RemoveRequiresVerifiedCopy(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": f.plan(t, true), "dry": false})
	if rr.Code < 400 {
		t.Fatalf("unverified remove accepted: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.deletes) > 0 {
		t.Fatal(f.deletes)
	}
}
func TestZoneCopy_RemoveUsesSourceWriteIdentity(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	plan := f.plan(t, true)
	if done := f.stream(t, plan, ""); done["verified"] != true {
		t.Fatal(done)
	}
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
	if rr.Code != 403 {
		t.Fatalf("read-only source remove: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.deletes) > 0 {
		t.Fatal(f.deletes)
	}
}
func TestZoneCopy_UsedPlanCannotBeReplayed(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	plan := f.plan(t, false)
	f.stream(t, plan, "")
	writes := len(f.writes)
	rr := f.request("GET", "/api/dns/zone-copy/stream?plan="+plan, nil)
	if rr.Code < 400 {
		t.Fatalf("replayed plan accepted: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.writes) != writes {
		t.Fatal("replay sent another write")
	}
}
func TestZoneCopy_UnclearWriteStopsAndLedgerContainsOnlyConfirmedObjects(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.existingDest()
	f.source = append(f.source, zcRecord("two", "two", "A", "192.0.2.2"), zcRecord("three", "three", "A", "192.0.2.3"))
	f.unclearPost = 2
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] == true || f.recordPosts != 2 {
		t.Fatalf("continued after unclear write: %v posts=%d", done, f.recordPosts)
	}
	list, err := f.d.Runs.List()
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, run := range list {
		if run.Tenant != vault.WriteID(f.dstTenant, vault.NoSwitch) {
			t.Errorf("ledger attributed to wrong tenant: %s", run.Tenant)
		}
		for _, obj := range run.Objects {
			ids = append(ids, obj.ID)
		}
	}
	if len(ids) != 1 || ids[0] != "dns/record/made-1" {
		t.Fatalf("ledger must contain exactly confirmed object: %v", ids)
	}
}
func TestZoneCopy_IncompleteVerificationNeverAllowsRemove(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.failVerify = true
	plan := f.plan(t, true)
	done := f.stream(t, plan, "")
	if done["verified"] == true {
		t.Fatalf("incomplete verification accepted: %v", done)
	}
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
	if rr.Code < 400 || len(f.deletes) > 0 {
		t.Fatalf("incompletely verified source removed: %d %v", rr.Code, f.deletes)
	}
}
func TestZoneCopy_SourceChangeDuringCopyPreventsVerified(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.afterPost = func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.source = append(f.source, zcRecord("late", "late", "A", "192.0.2.8"))
	}
	done := f.stream(t, f.plan(t, true), "")
	if done["verified"] == true {
		t.Fatalf("changed source accepted: %v", done)
	}
}
func TestZoneCopy_AccountSwitchDuringStreamKeepsBothClientsPinned(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.source = append(f.source, zcRecord("two", "two", "A", "192.0.2.2"))
	f.afterPost = func() { f.d.Auth.SetOverrideAt("Bearer other-account", "other-account", f.d.Auth.OverrideEpoch()) }
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] != true || f.recordPosts != 2 {
		t.Fatalf("account switch changed in-flight copy: %v posts=%d", done, f.recordPosts)
	}
}

func TestZoneCopy_ExpiredPlanCannotWrite(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	id := f.plan(t, false)
	raw, ok := f.d.zoneCopies.Load(id)
	if !ok {
		t.Fatal("check did not retain its plan")
	}
	p := raw.(*zoneCopyPlan)
	p.mu.Lock()
	p.at = time.Now().Add(-11 * time.Minute)
	p.mu.Unlock()
	rr := f.request("GET", "/api/dns/zone-copy/stream?plan="+url.QueryEscape(id), nil)
	if rr.Code < 400 || !strings.Contains(rr.Body.String(), "out of date") {
		t.Fatalf("expired plan accepted or wrong refusal: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.writes) != 0 {
		t.Fatalf("expired plan wrote upstream: %v", f.writes)
	}
}

func TestZoneCopy_SourceChangedAfterVerificationCannotBeRemoved(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	id := f.plan(t, true)
	if done := f.stream(t, id, ""); done["verified"] != true {
		t.Fatal(done)
	}
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	f.source = append(f.source, zcRecord("after-copy", "late", "A", "192.0.2.88"))
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": id, "dry": false})
	if rr.Code < 400 || !strings.Contains(rr.Body.String(), "changed after verification") {
		t.Fatalf("changed source remove: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.deletes) > 0 {
		t.Fatalf("changed source was deleted: %v", f.deletes)
	}
}

func TestZoneCopy_LiveRemoveUsesSourceCredentialAndRequiresSourceReference(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	sourceID := vault.WriteID(f.srcTenant, vault.NoSwitch)
	f.d.Vault.SetWritable(sourceID, true)
	f.d.Vault.SetRequireRef(sourceID, true)
	id := f.plan(t, true)
	if done := f.stream(t, id, ""); done["verified"] != true {
		t.Fatal(done)
	}
	rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": id, "dry": true})
	if rr.Code != 200 || bodyOf(t, rr)["dry_run"] != true || len(f.deletes) != 0 {
		t.Fatalf("removal preview: %d %s deletes=%v", rr.Code, rr.Body.String(), f.deletes)
	}
	rr = f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": id, "dry": false})
	if rr.Code != 428 || len(f.deletes) != 0 {
		t.Fatalf("missing source change reference: %d %s deletes=%v", rr.Code, rr.Body.String(), f.deletes)
	}
	rr = f.requestRef("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": id, "dry": false}, "CHG-SOURCE-1")
	if rr.Code != 200 || bodyOf(t, rr)["removed"] != true {
		t.Fatalf("live removal: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.deletes) != 1 || f.deletes[0] != "source dns/auth_zone/src" {
		t.Fatalf("wrong removal account/object: %v", f.deletes)
	}
	ledger, err := f.d.Runs.List()
	if err != nil {
		t.Fatal(err)
	}
	removed := false
	for _, run := range ledger {
		if run.Job == "zone-copy-remove" {
			removed = true
			if run.Tenant != sourceID || run.Status != runs.Removed || len(run.Objects) != 1 || run.Objects[0].ID != "dns/auth_zone/src" || run.Objects[0].State != runs.Deleted {
				t.Fatalf("incorrect removal ledger: %+v", run)
			}
		}
	}
	if !removed {
		t.Fatal("source removal missing from ledger")
	}
}

func TestZoneCopy_SameTenantDifferentViewUsesSourceKeyForBothSides(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.sameTenant = true
	f.dstTenant = f.srcTenant
	f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] != true || f.recordPosts != 1 {
		t.Fatalf("same-tenant copy: %v posts=%d", done, f.recordPosts)
	}
	if f.sourceReads == 0 || f.destReads == 0 {
		t.Fatalf("did not independently read both zones: source=%d dest=%d", f.sourceReads, f.destReads)
	}
	for _, write := range f.writes {
		if !strings.HasPrefix(write, "source POST ") {
			t.Fatalf("same-tenant copy used another credential: %v", f.writes)
		}
	}
	ledger, err := f.d.Runs.List()
	if err != nil {
		t.Fatal(err)
	}
	for _, run := range ledger {
		if run.Tenant != vault.WriteID(f.srcTenant, vault.NoSwitch) {
			t.Fatalf("same-tenant ledger: %+v", run)
		}
	}
}

func TestZoneCopy_RecordRefusalContinuesButServerFailureStops(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name                string
		status, posts, made int
	}{{"explicit refusal", 400, 3, 2}, {"server failure", 500, 2, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			f := newZoneCopyFixture(t)
			f.existingDest()
			f.source = append(f.source, zcRecord("two", "two", "A", "192.0.2.2"), zcRecord("three", "three", "A", "192.0.2.3"))
			f.rejectPost = 2
			f.rejectStatus = tc.status
			done := f.stream(t, f.plan(t, false), "")
			if done["verified"] == true || done["ok"] == true || zcCount(done, "failed") != 1 || f.recordPosts != tc.posts || zcCount(done, "made") != tc.made {
				t.Fatalf("status %d: result=%v posts=%d", tc.status, done, f.recordPosts)
			}
			if len(f.dest) != tc.made {
				t.Fatalf("wrong confirmed destination records: %v", f.dest)
			}
			if tc.status == 400 && f.dest[1]["name_in_zone"] != "three" {
				t.Fatalf("later record was not copied: %v", f.dest)
			}
		})
	}
}

func TestZoneCopy_MultipleValuesAtSameNameAreCopiedAndMatchedOnce(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.source = append(f.source, zcRecord("web-second", "web", "A", "192.0.2.2"))
	done := f.stream(t, f.plan(t, false), "")
	if done["verified"] != true || f.recordPosts != 2 {
		t.Fatalf("RRset values were collapsed: %v records=%v", done, f.dest)
	}
	// A second check must match both values despite reversed API order.
	f.dest[0], f.dest[1] = f.dest[1], f.dest[0]
	before := f.recordPosts
	done = f.stream(t, f.plan(t, false), "")
	if done["verified"] != true || zcCount(done, "already") != 2 || f.recordPosts != before {
		t.Fatalf("existing RRset was not matched one-for-one: %v posts=%d", done, f.recordPosts)
	}
}

func TestZoneCopy_TTLMismatchIsClashAndLeavesDestinationAlone(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.existingDest()
	there := zcRecord("existing", "web", "A", "192.0.2.1")
	there["zone"] = "dns/auth_zone/dest"
	there["absolute_name_spec"] = "web.copy.example."
	there["ttl"] = float64(600)
	f.dest = []map[string]any{there}
	b := f.check(t, false)
	if zcCount(b, "clashes") != 1 {
		t.Fatalf("TTL mismatch not shown as a clash: %v", b)
	}
	done := f.stream(t, anyStr(b["plan_id"]), "")
	if done["verified"] == true || zcCount(done, "already") != 0 || f.recordPosts != 0 || f.dest[0]["ttl"] != float64(600) {
		t.Fatalf("TTL mismatch was overwritten or verified: %v dest=%v", done, f.dest)
	}
}

func TestZoneCopy_PortalSwitchCannotCopyToAnotherStoredTenant(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	if !f.d.Auth.SetOverrideAt("Bearer portal-account", "portal-account", f.d.Auth.OverrideEpoch()) {
		t.Fatal("could not establish account override")
	}
	rr := f.request("POST", "/api/dns/zone-copy/check", map[string]any{"zone_id": "dns/auth_zone/src", "dest_tenant": f.dstTenant, "dest_view": "dns/view/dest", "dest_fqdn": "copy.example."})
	if rr.Code < 400 || !strings.Contains(rr.Body.String(), "portal account switch") {
		t.Fatalf("cross-tenant portal switch was not refused: %d %s", rr.Code, rr.Body.String())
	}
	if len(f.writes) != 0 || f.sourceReads != 0 || f.destReads != 0 {
		t.Fatalf("refused portal copy reached a backend: writes=%v source=%d dest=%d", f.writes, f.sourceReads, f.destReads)
	}
}
