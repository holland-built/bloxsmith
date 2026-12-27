package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/vault"
)

type restoreFake struct {
	mu            sync.Mutex
	objects       map[string]map[string]any
	writes        []map[string]any
	clash         bool
	parentVersion string
	listRows      map[string][]any
}

func (f *restoreFake) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	p := strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")
	switch r.Method {
	case "GET":
		if o, ok := f.objects[p]; ok {
			c := map[string]any{}
			for k, v := range o {
				c[k] = v
			}
			c["updated_at"] = f.parentVersion
			json.NewEncoder(w).Encode(map[string]any{"result": c})
			return
		}
		if strings.Count(p, "/") == 2 {
			w.WriteHeader(404)
			return
		}
		rows := f.listRows[p]
		if rows == nil {
			rows = []any{}
		}
		if f.clash && p == "dns/record" {
			rows = append(rows, map[string]any{"id": "dns/record/taken", "name_in_zone": "web", "zone": "dns/auth_zone/z-1"})
		}
		json.NewEncoder(w).Encode(map[string]any{"results": rows})
	case "POST":
		var b map[string]any
		json.NewDecoder(r.Body).Decode(&b)
		sent := map[string]any{}
		for k, v := range b {
			sent[k] = v
		}
		f.writes = append(f.writes, sent)
		b["id"] = p + "/new-1"
		if p == "dns/record" {
			b["absolute_name_spec"], b["view"] = "web.example.com.", "dns/view/v-1"
		}
		f.objects[p+"/new-1"] = b
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(map[string]any{"result": b})
	case "DELETE":
		delete(f.objects, p)
		w.WriteHeader(204)
	default:
		w.WriteHeader(400)
	}
}
func restoreSetup(t *testing.T) (*Deps, *restoreFake, http.Handler) {
	t.Helper()
	d, _ := newMadeDeps(t)
	f := &restoreFake{objects: map[string]map[string]any{"dns/auth_zone/z-1": {"id": "dns/auth_zone/z-1", "fqdn": "example.com.", "view": "dns/view/v-1"}, "dns/view/v-1": {"id": "dns/view/v-1", "name": "internal"}}, parentVersion: "v1"}
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(srv.Close)
	d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
	d.Edit = edit.New(d.Rest)
	d.Vault = vault.New(filepath.Join(t.TempDir(), "vault.json"))
	if err := d.Vault.Init("restore-test-pass"); err != nil {
		t.Fatal(err)
	}
	if res := d.Vault.AddTenant("restore", "test-key", nil); res["ok"] != true {
		t.Fatal(res)
	}
	tenant, _ := d.writeIdentity()
	if res := d.Vault.SetWritable(tenant, true); res["ok"] != true {
		t.Fatal(res)
	}
	seedRestore(t, d, tenant, true)
	mux := http.NewServeMux()
	d.registerMadeRoutes(mux)
	return d, f, d.withWriteLock(mux)
}
func seedRestore(t *testing.T, d *Deps, tenant string, before bool) {
	t.Helper()
	o := map[string]any{"id": "dns/record/r-1", "kind": "dns_record", "label": "web.example.com.", "state": "removed"}
	if before {
		o["before"] = map[string]any{"id": "dns/record/r-1", "zone": "dns/auth_zone/z-1", "view": "dns/view/v-1", "name_in_zone": "web", "absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.5"}, "ttl": 300, "comment": "keep this", "tags": map[string]any{"owner": "ops"}, "created_at": "computed"}
	}
	raw, _ := json.Marshal(map[string]any{"id": "deleted-run", "source": "delete", "tenant": tenant, "status": "built", "objects": []any{o}})
	var run runs.Run
	if err := json.Unmarshal(raw, &run); err != nil {
		t.Fatal(err)
	}
	rs, _ := d.ledger().List()
	if len(rs) == 0 {
		if err := d.ledger().Add(run); err != nil {
			t.Fatal(err)
		}
	} else {
		if err := d.ledger().Change(run.ID, func(x *runs.Run) error { *x = run; return nil }); err != nil {
			t.Fatal(err)
		}
	}
}
func restoreCall(t *testing.T, h http.Handler, dry bool, confirm any, extra map[string]any, ref string) (int, map[string]any) {
	t.Helper()
	b := map[string]any{"run": "deleted-run", "kind": "dns_record", "id": "dns/record/r-1", "dry": dry, "confirm": confirm}
	for k, v := range extra {
		b[k] = v
	}
	raw, _ := json.Marshal(b)
	r := httptest.NewRequest("POST", "/api/made/restore", strings.NewReader(string(raw)))
	r.RemoteAddr = "127.0.0.1:12345"
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Change-Ref", ref)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, r)
	var out map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &out); err != nil {
		t.Fatalf("restore response %d %s", rr.Code, rr.Body.String())
	}
	return rr.Code, out
}
func restorePreview(t *testing.T, h http.Handler) map[string]any {
	t.Helper()
	code, b := restoreCall(t, h, true, nil, nil, "")
	if code != 200 || b["ok"] != true || b["confirm"] == nil {
		t.Fatalf("preview: %d %v", code, b)
	}
	return b
}
func TestRestorePreviewWritesNothing(t *testing.T) {
	_, f, h := restoreSetup(t)
	restorePreview(t, h)
	if len(f.writes) != 0 {
		t.Fatal(f.writes)
	}
}
func TestRestoreNeedsConfirm(t *testing.T) {
	_, f, h := restoreSetup(t)
	code, b := restoreCall(t, h, false, nil, nil, "")
	if code != 409 || b["ok"] != false || len(f.writes) != 0 {
		t.Fatalf("%d %v writes=%v", code, b, f.writes)
	}
}
func TestRestoreReadOnlyPreview(t *testing.T) {
	d, f, h := restoreSetup(t)
	tenant, _ := d.writeIdentity()
	d.Vault.SetWritable(tenant, false)
	pre := restorePreview(t, h)
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 403 || b["reason"] != "tenant-read-only" || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreChangeReference(t *testing.T) {
	d, f, h := restoreSetup(t)
	tenant, _ := d.writeIdentity()
	d.Vault.SetRequireRef(tenant, true)
	pre := restorePreview(t, h)
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 428 || len(f.writes) != 0 {
		t.Fatalf("without ref %d %v", code, b)
	}
	code, b = restoreCall(t, h, false, pre["confirm"], nil, "CHG123")
	if code >= 300 || len(f.writes) != 1 {
		t.Fatalf("with ref %d %v", code, b)
	}
	if f.writes[0]["tags"].(map[string]any)["change_ref"] != "CHG123" {
		t.Fatal(f.writes)
	}
}
func TestRestoreUsesSavedValues(t *testing.T) {
	_, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	code, b := restoreCall(t, h, false, pre["confirm"], map[string]any{"value": "8.8.8.8", "before": map[string]any{"name_in_zone": "evil"}, "name_in_zone": "evil", "zone_id": "dns/auth_zone/evil"}, "")
	if code >= 300 || len(f.writes) != 1 {
		t.Fatalf("%d %v", code, b)
	}
	o := f.writes[0]
	if o["name_in_zone"] != "web" || o["rdata"].(map[string]any)["address"] != "10.0.0.5" || o["created_at"] != nil || o["id"] != nil || o["tags"].(map[string]any)["owner"] != "ops" {
		t.Fatal(o)
	}
}
func TestRestoreSecondApplyCreatesNothing(t *testing.T) {
	_, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	for i := 0; i < 2; i++ {
		code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
		if (i == 0 && code >= 300) || (i == 1 && code != 409) {
			t.Fatalf("apply %d: %d %v", i, code, b)
		}
	}
	if len(f.writes) != 1 {
		t.Fatal(f.writes)
	}
}
func TestRestoreParentMissing(t *testing.T) {
	_, f, h := restoreSetup(t)
	delete(f.objects, "dns/auth_zone/z-1")
	code, b := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || !strings.Contains(fmt.Sprint(b["error"]), "no longer exists") || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreNameTaken(t *testing.T) {
	_, f, h := restoreSetup(t)
	f.clash = true
	code, b := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || !strings.Contains(fmt.Sprint(b["error"]), "already") || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreMadeItemCanBeDeleted(t *testing.T) {
	d, _, h := restoreSetup(t)
	pre := restorePreview(t, h)
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code >= 300 {
		t.Fatalf("%d %v", code, b)
	}
	tenant, _ := d.writeIdentity()
	_, obj, found := findMade(d.ledger(), "dns_record", anyStr(b["new_id"]), tenant)
	if !found || obj.State != runs.Created {
		t.Fatalf("new item absent: %v", b)
	}
	_, del := madePost(t, d, map[string]any{"kind": "dns_record", "id": obj.ID, "dry": true})
	code, del = madePost(t, d, map[string]any{"kind": "dns_record", "id": obj.ID, "dry": false, "confirm": del["confirm"]})
	if code != 200 || del["ok"] != true {
		t.Fatalf("delete restored: %d %v", code, del)
	}
}
func TestRestoreOldDeleteHasNoCopy(t *testing.T) {
	d, f, h := restoreSetup(t)
	tenant, _ := d.writeIdentity()
	seedRestore(t, d, tenant, false)
	code, b := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || !strings.Contains(fmt.Sprint(b["error"]), "deleted before Bloxsmith kept a copy") || b["confirm"] != nil || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreRouteClassified(t *testing.T) {
	if !tenantWritePaths["/api/made/restore"] || !dryPreviewPosts["/api/made/restore"] || pathGroup("/api/made/restore") != grpAutomation {
		t.Fatal("restore route is not classified")
	}
	found := false
	for _, r := range allRoutes(t) {
		found = found || r == "POST /api/made/restore"
	}
	if !found {
		t.Fatal("restore route not registered")
	}
}
func TestRestoreResponseExplainsNewID(t *testing.T) {
	_, _, h := restoreSetup(t)
	pre := restorePreview(t, h)
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code >= 300 || b["new_id"] == nil || b["new_id"] == "dns/record/r-1" || !strings.Contains(fmt.Sprint(b["note"]), "new ID") {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreChangedParentInvalidatesConfirm(t *testing.T) {
	_, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	f.parentVersion = "v2"
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 409 || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestRestoreOtherTenantRefused(t *testing.T) {
	d, f, h := restoreSetup(t)
	seedRestore(t, d, "another-tenant", true)
	code, b := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || len(f.writes) != 0 {
		t.Fatalf("%d %v", code, b)
	}
}
func TestDeleteSavesFullBodyOnlyOnApply(t *testing.T) {
	for _, desk := range []bool{false, true} {
		t.Run(fmt.Sprint("desk=", desk), func(t *testing.T) {
			d, f := newMadeDeps(t)
			obj := map[string]any{"id": "dns/record/r-1", "absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.5"}, "extra": map[string]any{"keep": "all"}}
			f.objs["dns/record/r-1"] = obj
			recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
			run := onlyRun(t, d)
			var pre map[string]any
			if desk {
				_, pre = deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":true}`, run.ID))
			} else {
				_, pre = madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
			}
			rs, _ := d.ledger().List()
			raw, _ := json.Marshal(rs)
			if len(rs) != 1 || strings.Contains(string(raw), `"before"`) {
				t.Fatalf("preview saved a snapshot: %s", raw)
			}
			var code int
			var out map[string]any
			if desk {
				code, out = deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
			} else {
				code, out = madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
			}
			if code != 200 {
				t.Fatalf("delete %d %v", code, out)
			}
			rs, _ = d.ledger().List()
			for _, x := range rs {
				if x.Source == "delete" || desk {
					raw, _ = json.Marshal(x.Objects[0])
					var saved map[string]any
					json.Unmarshal(raw, &saved)
					before, _ := saved["before"].(map[string]any)
					if before != nil && before["rdata"] != nil && before["extra"] == nil && saved["state"] == "removed" {
						return
					}
				}
			}
			t.Fatal("delete did not save the allowlisted restore fields (and nothing else) on a delete run")
		})
	}
}

func TestRestoreEverySupportedKind(t *testing.T) {
	cases := []struct {
		kind      string
		saved     map[string]any
		wantField string
		want      any
	}{
		{"dns_zone", map[string]any{"fqdn": "example.com.", "view": "dns/view/v-1", "primary_type": "cloud"}, "fqdn", "example.com."},
		{"subnet", map[string]any{"address": "10.0.9.0", "cidr": 24, "space": "ipam/ip_space/sp-1", "parent": "ipam/address_block/b-1", "name": "original network"}, "address", "10.0.9.0"},
		{"address_block", map[string]any{"address": "10.2.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}, "address", "10.2.0.0"},
		{"dhcp_range", map[string]any{"start": "10.0.9.10", "end": "10.0.9.20", "space": "ipam/ip_space/sp-1", "parent": "ipam/subnet/s-1"}, "start", "10.0.9.10"},
		{"host", map[string]any{"name": "saved-host", "addresses": []any{map[string]any{"address": "10.0.9.8", "space": "ipam/ip_space/sp-1", "id": "computed"}}, "auto_generate_records": false}, "name", "saved-host"},
	}
	for _, tc := range cases {
		t.Run(tc.kind, func(t *testing.T) {
			d, f, h := restoreSetup(t)
			f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
			f.objects["ipam/address_block/b-1"] = map[string]any{"id": "ipam/address_block/b-1", "address": "10.0.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}
			f.objects["ipam/subnet/s-1"] = map[string]any{"id": "ipam/subnet/s-1", "address": "10.0.9.0", "cidr": 24, "space": "ipam/ip_space/sp-1"}
			old := madeKinds[tc.kind] + "/old-1"
			tc.saved["id"] = old
			tc.saved["created_at"] = "computed"
			raw, _ := json.Marshal(tc.saved)
			if err := d.ledger().Change("deleted-run", func(x *runs.Run) error {
				x.Objects = []runs.Object{{ID: old, Kind: tc.kind, Label: "saved", State: runs.Deleted, Before: raw}}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			extra := map[string]any{"kind": tc.kind, "id": old}
			code, pre := restoreCall(t, h, true, nil, extra, "")
			if code != 200 || len(f.writes) != 0 {
				t.Fatalf("preview %d %v writes=%v", code, pre, f.writes)
			}
			code, out := restoreCall(t, h, false, pre["confirm"], extra, "")
			if code != 200 || len(f.writes) != 1 || out["new_id"] == old {
				t.Fatalf("apply %d %v writes=%v", code, out, f.writes)
			}
			if f.writes[0][tc.wantField] != tc.want || f.writes[0]["created_at"] != nil {
				t.Fatal(f.writes)
			}
		})
	}
}

func TestRestoreConcurrentApplyClaimsBeforeWrite(t *testing.T) {
	d, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	entered, release := make(chan struct{}), make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			run, _, _ := d.ledger().Get("deleted-run")
			if run.Objects[0].State != "restored" {
				t.Error("restore was not claimed before the write")
			}
			close(entered)
			<-release
		}
		f.serve(w, r)
	}))
	defer srv.Close()
	d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
	d.Edit = edit.New(d.Rest)
	done := make(chan int, 1)
	go func() { code, _ := restoreCall(t, h, false, pre["confirm"], nil, ""); done <- code }()
	<-entered
	code, out := restoreCall(t, h, false, pre["confirm"], nil, "")
	close(release)
	first := <-done
	if first != 200 || code != 409 || len(f.writes) != 1 {
		t.Fatalf("first=%d second=%d %v writes=%v", first, code, out, f.writes)
	}
}

func TestRestoreDisabledItemsStayDisabled(t *testing.T) {
	for _, kind := range []string{"dns_zone", "subnet", "dhcp_range"} {
		t.Run(kind, func(t *testing.T) {
			d, f, h := restoreSetup(t)
			f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
			f.objects["ipam/address_block/b-1"] = map[string]any{"id": "ipam/address_block/b-1", "address": "10.0.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}
			saved := map[string]any{"disabled": true, "fqdn": "saved.example.", "view": "dns/view/v-1", "address": "10.0.9.0", "cidr": 24, "space": "ipam/ip_space/sp-1", "start": "10.0.9.8", "end": "10.0.9.9"}
			if kind == "subnet" {
				saved["parent"] = "ipam/address_block/b-1"
			}
			raw, _ := json.Marshal(saved)
			old := madeKinds[kind] + "/old-1"
			d.ledger().Change("deleted-run", func(x *runs.Run) error {
				x.Objects = []runs.Object{{ID: old, Kind: kind, State: runs.Deleted, Before: raw}}
				return nil
			})
			extra := map[string]any{"kind": kind, "id": old}
			code, pre := restoreCall(t, h, true, nil, extra, "")
			if code != 200 {
				t.Fatalf("%d %v", code, pre)
			}
			code, out := restoreCall(t, h, false, pre["confirm"], extra, "")
			if code != 200 || len(f.writes) != 1 || f.writes[0]["disabled"] != true {
				t.Fatalf("restored disabled item as enabled: %d %v %v", code, out, f.writes)
			}
		})
	}
}

func TestRestoreAddressTaken(t *testing.T) {
	d, f, h := restoreSetup(t)
	f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
	raw := json.RawMessage(`{"address":"10.0.0.0","cidr":24,"space":"ipam/ip_space/sp-1"}`)
	d.ledger().Change("deleted-run", func(x *runs.Run) error {
		x.Objects = []runs.Object{{ID: "ipam/address_block/old-1", Kind: "address_block", State: runs.Deleted, Before: raw}}
		return nil
	})
	f.listRows = map[string][]any{"ipam/address_block": {map[string]any{"id": "ipam/address_block/taken", "address": "10.0.0.0", "cidr": 24, "space": "ipam/ip_space/sp-1"}}}
	code, b := restoreCall(t, h, true, nil, map[string]any{"kind": "address_block", "id": "ipam/address_block/old-1"}, "")
	if code != 409 || !strings.Contains(fmt.Sprint(b["error"]), "already") || len(f.writes) != 0 {
		t.Fatalf("%d %v writes=%v", code, b, f.writes)
	}
}

func TestRestoreNewConflictAfterPreviewRefused(t *testing.T) {
	_, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	f.clash = true
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 409 || len(f.writes) != 0 {
		t.Fatalf("%d %v writes=%v", code, b, f.writes)
	}
}

func TestRestoreAuditAndNewIDPersist(t *testing.T) {
	d, _, h := restoreSetup(t)
	pre := restorePreview(t, h)
	code, out := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 200 {
		t.Fatalf("%d %v", code, out)
	}
	run, _, err := d.ledger().Get("deleted-run")
	if err != nil || run.Objects[0].State != "restored" || run.Objects[0].NewID != out["new_id"] {
		t.Fatalf("saved run=%+v err=%v", run, err)
	}
	rows := auditEvents(t, d, "made-restore")
	if len(rows) != 1 {
		t.Fatalf("audit: %v", rows)
	}
	raw, _ := json.Marshal(rows[0])
	for _, want := range []string{"old_id", "new_id", "dns/record/r-1", "dns/record/new-1", "label", "path"} {
		if !strings.Contains(string(raw), want) {
			t.Fatalf("audit missing %q: %s", want, raw)
		}
	}
}

func TestDeleteSnapshotIsSavedBeforeUpstreamDelete(t *testing.T) {
	for _, desk := range []bool{false, true} {
		t.Run(fmt.Sprint("desk=", desk), func(t *testing.T) {
			d, f := newMadeDeps(t)
			f.objs["dns/record/r-1"] = recA
			recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
			run := onlyRun(t, d)
			sawDelete := false
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "DELETE" {
					sawDelete = true
					rows, err := d.ledger().List()
					saved := false
					for _, x := range rows {
						for _, o := range x.Objects {
							saved = saved || (o.ID == "dns/record/r-1" && len(o.Before) > 0)
						}
					}
					if err != nil || !saved {
						t.Error("DELETE reached Infoblox before the saved copy reached disk")
					}
				}
				f.handler(w, r)
			}))
			defer srv.Close()
			d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
			d.Edit = edit.New(d.Rest)
			if desk {
				code, out := deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
				if code != 200 {
					t.Fatalf("%d %v", code, out)
				}
			} else {
				_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
				code, out := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
				if code != 200 {
					t.Fatalf("%d %v", code, out)
				}
			}
			if !sawDelete {
				t.Fatal("no DELETE was sent")
			}
		})
	}
}

func TestRestoreUncertainCreateCannotBeRepeated(t *testing.T) {
	d, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	writes := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			writes++
			w.WriteHeader(201)
			return
		}
		f.serve(w, r)
	}))
	defer srv.Close()
	d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
	d.Edit = edit.New(d.Rest)
	code, _ := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code < 400 {
		t.Fatal("an unreadable create was called successful")
	}
	code, b := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 409 || writes != 1 {
		t.Fatalf("%d %v writes=%d", code, b, writes)
	}
}

func TestRestoreBlockSharingParentsBaseAddress(t *testing.T) {
	d, f, h := restoreSetup(t)
	f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
	parent := map[string]any{"id": "ipam/address_block/parent", "address": "10.0.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}
	f.objects["ipam/address_block/parent"] = parent
	raw := json.RawMessage(`{"address":"10.0.0.0","cidr":24,"space":"ipam/ip_space/sp-1","parent":"ipam/address_block/parent"}`)
	d.ledger().Change("deleted-run", func(x *runs.Run) error {
		x.Objects = []runs.Object{{ID: "ipam/address_block/old-1", Kind: "address_block", State: runs.Deleted, Before: raw}}
		return nil
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/api/ddi/v1/ipam/address_block" && r.URL.Query().Get("_limit") == "1" && !strings.Contains(r.URL.Query().Get("_filter"), "cidr==24") {
			json.NewEncoder(w).Encode(map[string]any{"results": []any{parent}})
			return
		}
		f.serve(w, r)
	}))
	defer srv.Close()
	d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
	d.Edit = edit.New(d.Rest)
	extra := map[string]any{"kind": "address_block", "id": "ipam/address_block/old-1"}
	code, b := restoreCall(t, h, true, nil, extra, "")
	if code != 200 {
		t.Fatalf("parent incorrectly counted as the deleted block: %d %v", code, b)
	}
}

func TestDeskSnapshotReadFailureKeepsUnknownDeleteOutcome(t *testing.T) {
	d, f := newMadeDeps(t)
	recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
	run := onlyRun(t, d)
	d.ledger().Change(run.ID, func(x *runs.Run) error {
		x.Objects[0].State = runs.Error
		x.Objects[0].Outcome = outcomeUnknown
		return nil
	})
	f.objStatus = map[string]int{"dns/record/r-1": 500}
	deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
	got := onlyRun(t, d)
	if got.Objects[0].Outcome != outcomeUnknown || len(f.wrote()) != 0 {
		t.Fatalf("an uncertain earlier delete was forgotten: %+v writes=%v", got, f.wrote())
	}
}

func TestRestoreHostChecksRecordedDNSParent(t *testing.T) {
	d, f, h := restoreSetup(t)
	f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
	raw := json.RawMessage(`{"name":"old-host","addresses":[{"address":"10.0.0.5","space":"ipam/ip_space/sp-1"}],"host_names":[{"name":"old.example.","zone":"dns/auth_zone/missing"}]}`)
	d.ledger().Change("deleted-run", func(x *runs.Run) error {
		x.Objects = []runs.Object{{ID: "ipam/host/old-1", Kind: "host", State: runs.Deleted, Before: raw}}
		return nil
	})
	code, b := restoreCall(t, h, true, nil, map[string]any{"kind": "host", "id": "ipam/host/old-1"}, "")
	if code != 409 || !strings.Contains(fmt.Sprint(b["error"]), "no longer exists") {
		t.Fatalf("host with missing DNS parent: %d %v", code, b)
	}
}
