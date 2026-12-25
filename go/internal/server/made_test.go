package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/runs"
)

// madeFake is a small Infoblox: DDI objects by id, custom lists and one policy.
// It records every write so a test can say "nothing was deleted".
type madeFake struct {
	mu        sync.Mutex
	objs      map[string]map[string]any // "dns/record/r-1" -> object
	lists     map[string]map[string]any // "42" -> {name, policies}
	policy    map[string]any            // policy 7
	writes    []string
	failKids  map[string]bool  // list reads by path that answer 500
	auditPath string           // where the app audit log is written
	objStatus map[string]int   // object reads by id that answer this status
	ver       int              // the policy's ETag version
	race      bool             // someone saves the policy just before Bloxsmith's PUT lands
	noETag    bool             // the policy read comes back without an ETag
	keepItems bool             // a site removal answers yes but leaves the site in
	kids      map[string][]any // list answers by path ("ipam/subnet"): what is "inside" something
}

func newMadeFake() *madeFake {
	return &madeFake{objs: map[string]map[string]any{}, lists: map[string]map[string]any{},
		policy: map[string]any{"id": 7, "name": "main", "rules": []any{
			map[string]any{"type": "custom_list", "data": "keep-me", "action": "action_block"},
			map[string]any{"type": "custom_list", "data": "bloxsmith-test", "action": "action_log", "description": "Added by Bloxsmith"},
		}}}
}

func (f *madeFake) handler(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	p := r.URL.Path
	out := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	if r.Method != "GET" {
		f.writes = append(f.writes, r.Method+" "+p)
	}
	switch {
	case p == "/api/atcfw/v1/security_policies/7" && r.Method == "GET":
		if !f.noETag {
			w.Header().Set("ETag", "W/"+strconv.Itoa(f.ver))
		}
		out(map[string]any{"results": f.policy})
	case p == "/api/atcfw/v1/security_policies/7" && r.Method == "PUT":
		if f.race {
			f.ver++
			f.policy["rules"] = append(f.policy["rules"].([]any), map[string]any{"type": "custom_list", "data": "raced-in", "action": "action_allow"})
		}
		if m := r.Header.Get("If-Match"); m != "" && m != "W/"+strconv.Itoa(f.ver) {
			w.WriteHeader(412)
			return
		}
		f.ver++
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.policy["rules"] = body["rules"]
		out(map[string]any{"results": f.policy})
	case strings.HasPrefix(p, "/api/atcfw/v1/named_lists/") && strings.HasSuffix(p, "/items") && r.Method == "PATCH":
		id := strings.TrimSuffix(strings.TrimPrefix(p, "/api/atcfw/v1/named_lists/"), "/items")
		l, ok := f.lists[id]
		if !ok {
			w.WriteHeader(404)
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if !f.keepItems {
			drop := map[string]bool{}
			for _, x := range body["deleted_items_described"].([]any) {
				drop[x.(map[string]any)["item"].(string)] = true
			}
			keep := []any{}
			for _, it := range l["items"].([]any) {
				if !drop[it.(string)] {
					keep = append(keep, it)
				}
			}
			l["items"] = keep
		}
		out(map[string]any{})
	case strings.HasPrefix(p, "/api/atcfw/v1/named_lists/"):
		id := strings.TrimPrefix(p, "/api/atcfw/v1/named_lists/")
		l, ok := f.lists[id]
		switch {
		case !ok:
			w.WriteHeader(404)
		case r.Method == "DELETE":
			delete(f.lists, id)
			w.WriteHeader(204)
		default:
			out(map[string]any{"results": l})
		}
	case strings.HasPrefix(p, "/api/ddi/v1/"):
		id := strings.TrimPrefix(p, "/api/ddi/v1/")
		o, ok := f.objs[id]
		if code := f.objStatus[id]; code != 0 && r.Method == "GET" {
			w.WriteHeader(code)
			return
		}
		switch {
		case r.Method == "GET" && strings.Count(id, "/") == 2 && ok:
			out(map[string]any{"result": o})
		case r.Method == "GET" && strings.Count(id, "/") == 2:
			w.WriteHeader(404)
		case r.Method == "GET":
			// Infoblox refuses a field the kind does not have, so a wrong _fields
			// list fails here as it does live (verified against the real API).
			if bad := unknownField(id, r.URL.Query().Get("_fields")); bad != "" {
				w.WriteHeader(400)
				io.WriteString(w, `{"error":[{"message":"Unknown field: '`+bad+`'"}]}`)
				return
			}
			if f.failKids[id] {
				w.WriteHeader(500)
				return
			}
			kids := f.kids[id]
			if kids == nil {
				kids = []any{}
			}
			// Paged reads: _offset and _limit cut the list the way Infoblox does.
			off, _ := strconv.Atoi(r.URL.Query().Get("_offset"))
			lim, _ := strconv.Atoi(r.URL.Query().Get("_limit"))
			if off > len(kids) {
				off = len(kids)
			}
			kids = kids[off:]
			if lim > 0 && lim < len(kids) {
				kids = kids[:lim]
			}
			out(map[string]any{"results": kids}) // leftover checks: nothing inside unless a test put something there
		case r.Method == "DELETE" && ok:
			delete(f.objs, id)
			w.WriteHeader(204)
		default:
			w.WriteHeader(404)
		}
	default:
		w.WriteHeader(500)
		io.WriteString(w, `{"error":"unexpected `+r.Method+` `+p+`"}`)
	}
}

func (f *madeFake) wrote() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.writes...)
}

func newMadeDeps(t *testing.T) (*Deps, *madeFake) {
	t.Helper()
	f := newMadeFake()
	// Not newListsDeps: its emptyInventory wrapper answers every _order_by read
	// with nothing, and the address block check pages its zone search in order.
	d, closeSrv := newTestDeps(t, f.handler)
	t.Cleanup(closeSrv)
	d.Guard = &httpx.Guard{Port: "8080"}
	d.Edit = edit.New(d.Rest)
	f.auditPath = filepath.Join(t.TempDir(), "audit_log.jsonl")
	d.Audit = audit.New(f.auditPath, "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: cache.New()}
	d.StateDir = t.TempDir()
	return d, f
}

func madePost(t *testing.T, d *Deps, body map[string]any) (int, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(body)
	return deskPost(t, d, d.madeDelete, "/api/made/delete", string(raw))
}

// recordOne puts one object in the ledger as made by Bloxsmith.
// Yesterday, not a fixed date: the app drops restore copies of runs older than
// 30 days (runs.trimRestoreBodies), so a fixed date fails a month later.
var recordedAt = time.Now().Add(-24 * time.Hour).UTC().Format(time.RFC3339)

func recordOne(t *testing.T, d *Deps, o runs.Object) {
	t.Helper()
	tenant, _ := d.writeIdentity()
	o.State = runs.Created
	if err := d.ledger().Add(runs.Run{ID: runs.NewID(time.Now()), Source: "address", Tenant: tenant,
		Created: recordedAt, Status: runs.Built, Objects: []runs.Object{o}}); err != nil {
		t.Fatal(err)
	}
}

var recA = map[string]any{"id": "dns/record/r-1", "absolute_name_spec": "web.example.com.", "type": "A",
	"rdata": map[string]any{"address": "10.0.0.5"}}

func TestMadeDelete_MadeHereIsPreviewedThenDeletedAndRecorded(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA
	recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web", Look: lookOf("dns_record", recA)})

	code, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if code != 200 || pre["made"] != true || pre["changed"] != false || pre["made_on"] != recordedAt {
		t.Fatalf("preview = %d %v, want made by Bloxsmith with its date", code, pre)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("a preview wrote to Infoblox: %v", f.wrote())
	}

	code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	if w := f.wrote(); len(w) != 1 || w[0] != "DELETE /api/ddi/v1/dns/record/r-1" {
		t.Fatalf("writes = %v, want exactly the one DELETE", w)
	}
	rs, _ := d.ledger().List()
	if len(rs) != 2 || rs[0].Source != "delete" || rs[0].Note != "Made by Bloxsmith" || rs[0].Objects[0].State != runs.Deleted {
		t.Fatalf("ledger = %+v, want the delete recorded on top", rs)
	}
	if rs[1].Objects[0].State != runs.Deleted {
		t.Errorf("the made record still says %q", rs[1].Objects[0].State)
	}
}

func TestMadeDelete_NotMadeHereSaysSoAndStillNeedsTheConfirm(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA

	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if pre["made"] != false || pre["changed"] != false {
		t.Fatalf("preview = %v, want not made by Bloxsmith", pre)
	}
	for _, bad := range []any{nil, "", "0000000000000000"} {
		if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": bad}); code != 409 {
			t.Fatalf("confirm %v: code %d, want 409", bad, code)
		}
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("a delete without the preview's confirm reached Infoblox: %v", f.wrote())
	}
	code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	rs, _ := d.ledger().List()
	if len(rs) != 1 || rs[0].Note != "Not made by Bloxsmith" {
		t.Fatalf("ledger = %+v, want one recorded delete saying not made by Bloxsmith", rs)
	}
}

func TestMadeDelete_ChangedSinceMadeIsNotCalledSafe(t *testing.T) {
	d, f := newMadeDeps(t)
	recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Look: lookOf("dns_record", recA)})
	changed := map[string]any{"absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.99"}}
	f.objs["dns/record/r-1"] = changed

	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if pre["made"] != false || pre["changed"] != true {
		t.Fatalf("preview = %v, want made:false changed:true", pre)
	}
}

func TestMadeDelete_AConfirmForOneObjectDoesNotDeleteAnother(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA
	f.objs["dns/record/r-2"] = map[string]any{"absolute_name_spec": "db.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.6"}}
	_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-2", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("code %d, want 409", code)
	}
	// Someone changes r-1 after the preview: the old confirm no longer fits.
	f.objs["dns/record/r-1"] = map[string]any{"absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.7"}}
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("changed after preview: code %d, want 409", code)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("writes = %v, want none", f.wrote())
	}
}

func TestMadeDelete_AListInUseIsRefusedAnUnusedOneIsDeleted(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = map[string]any{"id": 42, "name": "bloxsmith-test", "policies": []any{"main"}}
	_, pre := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": true})
	if !strings.Contains(anyStr(pre["blocked"]), "main") {
		t.Fatalf("preview = %v, want blocked naming policy main", pre)
	}
	if code, _ := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("code %d, want 409 while the list is in use", code)
	}
	f.lists["42"]["policies"] = []any{}
	_, pre = madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": true})
	code, res := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	if w := f.wrote(); len(w) != 1 || w[0] != "DELETE /api/atcfw/v1/named_lists/42" {
		t.Fatalf("writes = %v", w)
	}
}

func TestMadeDelete_RuleRemovalKeepsEveryOtherRuleAndRefusesAChangedPolicy(t *testing.T) {
	d, f := newMadeDeps(t)
	id := ruleID(7, "bloxsmith-test", "action_log")
	_, pre := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": true})
	if pre["gone"] != false || pre["blocked"] != "" {
		t.Fatalf("preview = %v", pre)
	}
	// Someone adds a rule after the preview: refused, policy untouched.
	f.mu.Lock()
	f.policy["rules"] = append(f.policy["rules"].([]any), map[string]any{"type": "custom_list", "data": "theirs", "action": "action_allow"})
	f.mu.Unlock()
	if code, _ := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("code %d, want 409 for a policy changed since the preview", code)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("writes = %v, want none", f.wrote())
	}
	_, pre = madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": true})
	code, res := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	got := []string{}
	for _, r := range f.policy["rules"].([]any) {
		got = append(got, anyStr(r.(map[string]any)["data"]))
	}
	if strings.Join(got, ",") != "keep-me,theirs" {
		t.Fatalf("rules after = %v, want keep-me,theirs", got)
	}
}

func TestMadeDelete_WhatItWillNotTouch(t *testing.T) {
	d, f := newMadeDeps(t)
	for _, b := range []map[string]any{
		{"kind": "policy", "id": "security/policy/x", "dry": true}, // a kind with no delete (was ip_space until 2026-12-09)
		{"kind": "dns_record", "id": "ipam/subnet/x", "dry": true}, // id of another kind
		{"kind": "policy_rule", "id": "not-a-rule", "dry": true},
	} {
		if code, res := madePost(t, d, b); code != 400 {
			t.Errorf("%v: code %d %v, want 400", b, code, res)
		}
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("writes = %v", f.wrote())
	}
}

func TestAllocateMade_RecordsTheReservationOnceAndTheRecord(t *testing.T) {
	res := map[string]any{"ok": true,
		"addresses":     []any{map[string]any{"id": "dhcp/fixed_address/f-1", "address": "10.99.0.2"}},
		"fixed_address": map[string]any{"ok": true, "id": "dhcp/fixed_address/f-1", "address": "10.99.0.2", "mac": "02:00:5e:10:00:01"},
		"record":        map[string]any{"ok": true, "id": "dns/record/r-7"}}
	objs, _, title := allocateMade(res, map[string]any{"dns": map[string]any{"name": "printer", "type": "A"}})
	if len(objs) != 2 || objs[0].Kind != "fixed_address" || objs[1].Kind != "dns_record" {
		t.Fatalf("objects = %+v, want the reservation then the record", objs)
	}
	if objs[0].Look != "10.99.0.2 02:00:5e:10:00:01" || title != "Reservation for 02:00:5e:10:00:01" {
		t.Errorf("look %q title %q", objs[0].Look, title)
	}
}

func TestListsMade_NewListAndPlacedRuleAreRecordedAnExistingListIsNot(t *testing.T) {
	res := map[string]any{"list": map[string]any{"name": "bloxsmith-test", "new": true, "id": 42},
		"steps": map[string]any{"policy": map[string]any{"ok": true, "position": 3}}}
	objs := listsMade(res, 7, "action_log")
	if len(objs) != 2 || objs[0].ID != "42" || objs[1].ID != "7/bloxsmith-test/action_log" {
		t.Fatalf("objects = %+v", objs)
	}
	res["list"].(map[string]any)["new"] = false
	if objs := listsMade(res, 7, "action_log"); len(objs) != 1 || objs[0].Kind != "policy_rule" {
		t.Fatalf("existing list: objects = %+v, want only the rule", objs)
	}
}

// Seen live 2026-11-13: a site added to a list the owner already had was not
// recorded, so its delete check said "not made by Bloxsmith", while the same
// site added by a daily proposal was recorded.
func TestListsMade_SitesAddedToAnExistingListAreRecorded(t *testing.T) {
	res := map[string]any{"list": map[string]any{"name": "mine", "new": false}, "to_add": []string{"a.com", "b.com"},
		"steps": map[string]any{"list": map[string]any{"ok": true, "id": 42}}}
	objs := listsMade(res, 7, "action_log")
	if len(objs) != 2 || objs[0].Kind != "list_item" || objs[0].ID != "42/a.com" || objs[1].ID != "42/b.com" {
		t.Fatalf("objects = %+v, want both sites as list items", objs)
	}
	res["steps"].(map[string]any)["list"].(map[string]any)["ok"] = false
	if objs := listsMade(res, 7, "action_log"); len(objs) != 0 {
		t.Fatalf("a list step that did not finish: objects = %+v, want none claimed", objs)
	}
}

func TestMadeFind_NameContainsAndExactAddress(t *testing.T) {
	var got []string
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.URL.Path+"?"+r.URL.Query().Get("_filter"))
		io.WriteString(w, `{"results":[]}`)
	})
	for _, q := range []string{"/api/made/find?kind=dns_record&q=web", "/api/made/find?kind=fixed_address&q=10.99.0.2", "/api/made/find?kind=address&q=10.99.0.2", "/api/made/find?kind=address_block&q=10.251.0.0", "/api/made/find?kind=ip_space&q=demo", "/api/made/find?kind=dns_view&q=demo"} {
		rr := httptest.NewRecorder()
		d.madeFind(rr, httptest.NewRequest("GET", q, nil))
		if rr.Code != 200 {
			t.Fatalf("%s: %d %s", q, rr.Code, rr.Body.String())
		}
	}
	want := []string{`/api/ddi/v1/dns/record?absolute_name_spec~"web"`, `/api/ddi/v1/dhcp/fixed_address?address=="10.99.0.2"`, `/api/ddi/v1/ipam/address?address=="10.99.0.2"`, `/api/ddi/v1/ipam/address_block?address=="10.251.0.0"`, `/api/ddi/v1/ipam/ip_space?name~"demo"`, `/api/ddi/v1/dns/view?name~"demo"`}
	if strings.Join(got, " | ") != strings.Join(want, " | ") {
		t.Fatalf("searches =\n%v\nwant\n%v", got, want)
	}
	rr := httptest.NewRecorder()
	d.madeFind(rr, httptest.NewRequest("GET", "/api/made/find?kind=address&q=web", nil))
	if rr.Code != 502 || !strings.Contains(rr.Body.String(), "full IP address") {
		t.Fatalf("an address search by name: %d %s", rr.Code, rr.Body.String())
	}
}

func TestMadeDelete_ARuleSavedOverSomeoneElsesChangeIsRefused(t *testing.T) {
	d, f := newMadeDeps(t)
	id := ruleID(7, "bloxsmith-test", "action_log")
	_, pre := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": true})
	f.race = true
	code, res := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": false, "confirm": pre["confirm"]})
	if code != 409 || !strings.Contains(anyStr(res["error"]), "changed while") {
		t.Fatalf("delete = %d %v, want 409 changed while saving", code, res)
	}
	got := []string{}
	for _, r := range f.policy["rules"].([]any) {
		got = append(got, anyStr(r.(map[string]any)["data"]))
	}
	if strings.Join(got, ",") != "keep-me,bloxsmith-test,raced-in" {
		t.Fatalf("rules = %v, want the other person's rule kept and nothing removed", got)
	}
	rs, _ := d.ledger().List()
	if len(rs) != 0 {
		t.Fatalf("a refused delete was recorded as done: %+v", rs)
	}
}

// A confirm is for the item as the preview saw it. Edited in Infoblox between
// the preview and the click, it is refused, even when the name is the same.
func TestMadeDelete_AnItemEditedAfterThePreviewIsNotDeleted(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = map[string]any{"name": "bloxsmith-test", "items": []any{"a.com"}, "policies": []any{}}
	_, pre := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": true})
	f.lists["42"]["items"] = []any{"a.com", "b.com"}
	if code, _ := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("list: code %d, want 409 after its items changed", code)
	}
	f.objs["dns/record/r-1"] = map[string]any{"id": "dns/record/r-1", "absolute_name_spec": "web.example.com.", "type": "A",
		"rdata": map[string]any{"address": "10.0.0.5"}, "updated_at": "2026-11-13T10:00:00Z"}
	_, pre = madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	f.objs["dns/record/r-1"]["updated_at"] = "2026-11-13T10:05:00Z"
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("record: code %d, want 409 after it was edited", code)
	}
	if w := f.wrote(); len(w) != 0 {
		t.Fatalf("writes = %v, want none", w)
	}
}

// Without an ETag the save could land over someone else's change unseen, so
// the rule is not removed.
func TestMadeDelete_NoPolicyETagMeansNoSave(t *testing.T) {
	d, f := newMadeDeps(t)
	f.noETag = true
	id := ruleID(7, "bloxsmith-test", "action_log")
	_, pre := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": true})
	if code, _ := madePost(t, d, map[string]any{"kind": "policy_rule", "id": id, "dry": false, "confirm": pre["confirm"]}); code == 200 {
		t.Fatal("rule removed without an ETag")
	}
	if w := f.wrote(); len(w) != 0 {
		t.Fatalf("writes = %v, want none", w)
	}
}

func listWithSites() map[string]any {
	return map[string]any{"id": 42, "name": "bloxsmith-test", "type": "custom_list",
		"items": []any{"a.com", "b.com"}, "policies": []any{"main"}}
}

// A site in a list Bloxsmith made: the check says so, and only that site goes.
func TestMadeDelete_ASiteInAListBloxsmithMadeGoesAlone(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = listWithSites()
	tenant, _ := d.writeIdentity()
	_ = d.ledger().Add(runs.Run{ID: "r-1", Source: "lists", Tenant: tenant, Created: "2026-11-13T10:00:00Z",
		Objects: []runs.Object{{ID: "42", Kind: "custom_list", Label: "bloxsmith-test", State: runs.Created}}})

	_, pre := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	if pre["made"] != true || pre["made_why"] != "list" || pre["gone"] != false || !strings.Contains(anyStr(pre["label"]), "used by main") {
		t.Fatalf("preview = %v", pre)
	}
	code, res := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	if items := f.lists["42"]["items"].([]any); len(items) != 1 || items[0] != "b.com" {
		t.Fatalf("items = %v, want only b.com", items)
	}
	if w := f.wrote(); len(w) != 1 || w[0] != "PATCH /api/atcfw/v1/named_lists/42/items" {
		t.Fatalf("writes = %v", w)
	}
	// The site is gone now, and the next check says so.
	_, again := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	if again["gone"] != true {
		t.Fatalf("second preview = %v", again)
	}
}

// A site in someone else's list is "not made", and a list edited after the
// preview stops the delete.
func TestMadeDelete_ASiteInAnotherListAsksAndAnEditStopsIt(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = listWithSites()
	_, pre := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	if pre["made"] != false || pre["made_why"] != nil {
		t.Fatalf("preview = %v", pre)
	}
	f.lists["42"]["items"] = []any{"a.com", "b.com", "c.com"}
	if code, _ := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": false, "confirm": pre["confirm"]}); code != 409 {
		t.Fatalf("code %d, want 409 after the list changed", code)
	}
	if w := f.wrote(); len(w) != 0 {
		t.Fatalf("writes = %v", w)
	}
}

// Infoblox saying yes is not enough: the list is read back.
func TestMadeDelete_ASiteStillThereAfterTheRemoveIsAnError(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = listWithSites()
	f.keepItems = true
	_, pre := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	code, res := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": false, "confirm": pre["confirm"]})
	if code == 200 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), "still in the list") {
		t.Fatalf("delete = %d %v", code, res)
	}
}

func TestParseItemID(t *testing.T) {
	for id, ok := range map[string]bool{"42/a.com": true, "42/": false, "/a.com": false, "x/a.com": false, "42/not a site": false, "0/a.com": false} {
		if _, _, got := parseItemID(id); got != ok {
			t.Errorf("parseItemID(%q) = %v, want %v", id, got, ok)
		}
	}
}

// A list delete that got no clear answer may have worked, whichever delete
// path it took, so the reply and the audit row must not call it a refusal.
func TestMadeDelete_NoClearAnswerSaysTheOutcomeIsUnknown(t *testing.T) {
	const want = "Bloxsmith did not get an answer, so this may or may not have happened. Refresh and check before trying again."
	f := newMadeFake()
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "DELETE" {
			w.WriteHeader(504)
			return
		}
		f.handler(w, r)
	})
	d.StateDir = t.TempDir()
	f.lists["42"] = map[string]any{"id": 42, "name": "bloxsmith-test", "policies": []any{}}
	_, pre := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": true})
	code, res := madePost(t, d, map[string]any{"kind": "custom_list", "id": "42", "dry": false, "confirm": pre["confirm"]})
	if code != 502 || res["error"] != want {
		t.Fatalf("delete = %d %v, want 502 with %q", code, res["error"], want)
	}
}

// The delete check on an item Bloxsmith made follows the same rule as Remove:
// on another account it is not there, and a 404 must not mark it gone.
func TestMadeDelete_OnlyOnTheAccountItWasMadeOn(t *testing.T) {
	for _, tc := range []struct{ name, tenant, want string }{
		{"another account", "other/-", "another Infoblox account"},
	} {
		for _, dry := range []bool{true, false} {
			t.Run(fmt.Sprintf("%s dry=%v", tc.name, dry), func(t *testing.T) {
				d, f := newMadeDeps(t)
				calls := countUpstream(t, d, f.handler)
				before := runs.Run{ID: "r-1", Source: "address", Tenant: tc.tenant, Created: "2026-11-20T00:00:00Z", Status: runs.Built,
					Objects: []runs.Object{{ID: "dns/record/r-1", Kind: "dns_record", Label: "web", State: runs.Created}}}
				if err := d.ledger().Add(before); err != nil {
					t.Fatal(err)
				}
				code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": dry})
				if code != 409 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), tc.want) {
					t.Errorf("delete = %d %v, want 409 saying %q", code, res, tc.want)
				}
				if n := calls.Load(); n != 0 {
					t.Errorf("%d calls reached Infoblox, want 0", n)
				}
				if got := onlyRun(t, d); !reflect.DeepEqual(got, before) {
					t.Errorf("run = %+v, want it unchanged", got)
				}
			})
		}
	}
}

// A site's id starts with a list number, and list numbers repeat across
// accounts. So the same id made on another account says nothing about the site
// here: that account's record stays as it was, and this account's is used.
func TestMadeDelete_ASiteMadeOnAnotherAccountIsNotThisOne(t *testing.T) {
	d, f := newMadeDeps(t)
	f.lists["42"] = listWithSites()
	theirs := runs.Run{ID: "r-theirs", Source: "lists", Tenant: "other/-", Created: "2026-11-20T00:00:00Z", Status: runs.Built,
		Objects: []runs.Object{{ID: "42/a.com", Kind: "list_item", Label: "a.com", State: runs.Created}}}
	if err := d.ledger().Add(theirs); err != nil {
		t.Fatal(err)
	}
	_, pre := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	if pre["made"] != false {
		t.Errorf("preview = %v, want not made by Bloxsmith here", pre)
	}
	if err := d.ledger().Add(runs.Run{ID: "r-ours", Source: "lists", Tenant: accountNow(t, d), Created: "2026-11-19T00:00:00Z", Status: runs.Built,
		Objects: theirs.Objects}); err != nil {
		t.Fatal(err)
	}
	_, pre = madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": true})
	code, _ := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || pre["made"] != true {
		t.Fatalf("delete = %d, preview %v", code, pre)
	}
	if got, _, _ := d.ledger().Get("r-theirs"); !reflect.DeepEqual(got, theirs) {
		t.Errorf("the other account's record changed: %+v", got)
	}
	if got, _, _ := d.ledger().Get("r-ours"); got.Objects[0].State != runs.Deleted {
		t.Errorf("this account's record = %+v, want removed", got)
	}
}

// An item made before the account was recorded: a DNS or IP item that can be
// read here is here, and takes the usual check and delete.
func TestMadeDelete_UnrecordedAccountItemFoundHereCanBeDeleted(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA
	unrecordedRun(t, d, "dns_record", "dns/record/r-1")
	code, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
	if code != 200 || pre["made"] != true || pre["gone"] != false {
		t.Fatalf("preview = %d %v, want made by Bloxsmith", code, pre)
	}
	if code, _ := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false}); code != 409 {
		t.Fatalf("delete without the confirm = %d, want 409", code)
	}
	code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
	if code != 200 || res["ok"] != true {
		t.Fatalf("delete = %d %v", code, res)
	}
	if got, _, _ := d.ledger().Get("r-1"); got.Objects[0].State != runs.Deleted {
		t.Errorf("run = %+v, want removed", got)
	}
}

// Not here may mean it is on another account, so it is not called gone.
func TestMadeDelete_UnrecordedAccountItemNotHereIsRefusedNotGone(t *testing.T) {
	for _, dry := range []bool{true, false} {
		d, f := newMadeDeps(t)
		before := unrecordedRun(t, d, "dns_record", "dns/record/r-1")
		code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": dry})
		if code != 409 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), "did not record") {
			t.Errorf("dry %v: %d %v, want 409", dry, code, res)
		}
		if got := onlyRun(t, d); !reflect.DeepEqual(got, before) || len(f.wrote()) != 0 {
			t.Errorf("dry %v: run = %+v writes %v, want nothing changed", dry, got, f.wrote())
		}
	}
}

// A site's id repeats across accounts, so being found here proves nothing.
func TestMadeDelete_UnrecordedAccountSiteIsRefused(t *testing.T) {
	for _, dry := range []bool{true, false} {
		d, f := newMadeDeps(t)
		calls := countUpstream(t, d, f.handler)
		f.lists["42"] = listWithSites()
		before := unrecordedRun(t, d, "list_item", "42/a.com")
		code, res := madePost(t, d, map[string]any{"kind": "list_item", "id": "42/a.com", "dry": dry})
		if code != 409 || res["ok"] != false || !strings.Contains(anyStr(res["error"]), "did not record") || calls.Load() != 0 {
			t.Errorf("dry %v: %d %v after %d calls, want 409 and none", dry, code, res, calls.Load())
		}
		if got := onlyRun(t, d); !reflect.DeepEqual(got, before) {
			t.Errorf("dry %v: run = %+v, want it unchanged", dry, got)
		}
	}
}

// One id in an unrecorded run and in another account's: that account is known.
func TestMadeDelete_ARecordedOtherAccountBeatsAnUnrecordedOne(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA
	calls := countUpstream(t, d, f.handler)
	run := unrecordedRun(t, d, "dns_record", "dns/record/r-1")
	run.ID, run.Tenant, run.Created = "r-2", "other/-", "2026-11-01T00:00:00Z"
	if err := d.ledger().Add(run); err != nil {
		t.Fatal(err)
	}
	if code, res := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true}); code != 409 || calls.Load() != 0 {
		t.Errorf("preview = %d %v after %d calls, want 409 and none", code, res, calls.Load())
	}
}

// unrecordedRun records one made object with no account.
func unrecordedRun(t *testing.T, d *Deps, kind, id string) runs.Run {
	t.Helper()
	run := runs.Run{ID: "r-1", Source: "address", Created: "2026-11-12T10:00:00Z", Status: runs.Built,
		Objects: []runs.Object{{ID: id, Kind: kind, Label: id, State: runs.Created}}}
	if err := d.ledger().Add(run); err != nil {
		t.Fatal(err)
	}
	return run
}

// knownFields is what each list endpoint accepts in _fields (read-only probes
// of the real API, 2026-12-09).
var knownFields = map[string]string{
	"ipam/address_block": "id name address cidr", "ipam/subnet": "id name address cidr",
	"ipam/range": "id name start end", "ipam/address": "id address",
	"dns/auth_zone": "id fqdn", "dns/forward_zone": "id fqdn",
}

// unknownField is the first field in the comma list the endpoint does not have, or "".
func unknownField(path, fields string) string {
	ok, known := knownFields[path]
	if !known || fields == "" {
		return ""
	}
	for _, f := range strings.Split(fields, ",") {
		if !strings.Contains(" "+ok+" ", " "+f+" ") {
			return f
		}
	}
	return ""
}

func TestMadeFindDossierOnlyReturnsTheRequestedItem(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || !strings.HasPrefix(r.URL.Path, "/api/ddi/v1/dns/record/") {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		io.WriteString(w, `{"result":{"id":"dns/record/123","absolute_name_spec":"example.org.","type":"A"}}`)
	})
	rr := httptest.NewRecorder()
	d.madeFind(rr, httptest.NewRequest("GET", "/api/made/find?kind=list_item&q=test&id=x", nil))
	if rr.Code != 400 {
		t.Fatalf("unexpected list item lookup: %d", rr.Code)
	}
	for id, want := range map[string]int{"dns/record/123": 200, "dns/record/124": 502} {
		rr := httptest.NewRecorder()
		d.madeFind(rr, httptest.NewRequest("GET", "/api/made/find?kind=dns_record&q=example.org&id="+id, nil))
		if rr.Code != want || (want == 200 && !strings.Contains(rr.Body.String(), id)) {
			t.Fatalf("%s: %d %s", id, rr.Code, rr.Body.String())
		}
	}
}
