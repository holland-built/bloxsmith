package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

func TestRestoreRunResponsesHideBodies(t *testing.T) {
	d, _, _ := restoreSetup(t)
	mux := http.NewServeMux()
	d.registerDeskRoutes(mux)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest("GET", "/api/desk/runs", nil))
	if rr.Code != 200 {
		t.Fatal(rr.Code, rr.Body.String())
	}
	if strings.Contains(rr.Body.String(), `"before"`) {
		t.Error("run list exposes before")
	}
	// The screen cannot see the saved copy, so the list must say a copy exists.
	if !strings.Contains(rr.Body.String(), `"has_copy":true`) {
		t.Error("run list does not tell the screen a saved copy exists (has_copy)")
	}
	_, pre := deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"deleted-run","dry":true}`)
	raw, _ := json.Marshal(pre)
	if strings.Contains(string(raw), `"before"`) {
		t.Error("desk preview exposes before")
	}
	_, out := deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"deleted-run","dry":false}`)
	raw, _ = json.Marshal(out)
	if strings.Contains(string(raw), `"before"`) {
		t.Error("desk result exposes before")
	}
	r, _, _ := d.ledger().Get("deleted-run")
	if len(r.Objects[0].Before) == 0 {
		t.Fatal("hiding response erased persisted copy")
	}
}

func TestRestoreDeleteStoresOnlyAllowedFields(t *testing.T) {
	for _, desk := range []bool{false, true} {
		t.Run(fmt.Sprint(desk), func(t *testing.T) {
			d, f := newMadeDeps(t)
			f.objs["dns/record/r-1"] = map[string]any{"id": "dns/record/r-1", "zone": "dns/auth_zone/z-1", "name_in_zone": "web", "absolute_name_spec": "web.example.com.", "type": "A", "rdata": map[string]any{"address": "10.0.0.5", "text": "secret-text"}, "tsig_key": "secret-key", "dhcp_options": []any{"secret-option"}}
			recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
			run := onlyRun(t, d)
			var code int
			if desk {
				code, _ = deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
			} else {
				_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
				code, _ = madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
			}
			if code != 200 {
				t.Fatal(code)
			}
			rs, _ := d.ledger().List()
			found := false
			for _, r := range rs {
				for _, o := range r.Objects {
					if len(o.Before) == 0 {
						continue
					}
					found = true
					if strings.Contains(string(o.Before), "secret-") {
						t.Errorf("saved secret: %s", o.Before)
					}
					var b map[string]any
					json.Unmarshal(o.Before, &b)
					if b["zone"] != "dns/auth_zone/z-1" || b["rdata"].(map[string]any)["address"] != "10.0.0.5" {
						t.Errorf("restore fields lost: %s", o.Before)
					}
				}
			}
			if !found {
				t.Fatal("saved copy missing")
			}
		})
	}
}

func TestRestoreDefiniteDeleteFailureDropsBody(t *testing.T) {
	for _, desk := range []bool{false, true} {
		t.Run(fmt.Sprint(desk), func(t *testing.T) {
			d, f := newMadeDeps(t)
			f.objs["dns/record/r-1"] = recA
			recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
			run := onlyRun(t, d)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "DELETE" {
					w.WriteHeader(400)
					return
				}
				f.handler(w, r)
			}))
			defer srv.Close()
			d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
			d.Edit = edit.New(d.Rest)
			if desk {
				deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
			} else {
				_, pre := madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": true})
				madePost(t, d, map[string]any{"kind": "dns_record", "id": "dns/record/r-1", "dry": false, "confirm": pre["confirm"]})
			}
			rs, _ := d.ledger().List()
			for _, r := range rs {
				for _, o := range r.Objects {
					if len(o.Before) > 0 {
						t.Errorf("refused delete retained body: %s", o.Before)
					}
				}
			}
		})
	}
}

func TestRestoreExpiredCopyHasPlainReason(t *testing.T) {
	d, _, h := restoreSetup(t)
	if err := d.ledger().Change("deleted-run", func(r *runs.Run) error {
		r.Created = time.Now().Add(-31 * 24 * time.Hour).UTC().Format(time.RFC3339)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	code, out := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || !strings.Contains(fmt.Sprint(out["error"]), "deleted before Bloxsmith kept a copy") {
		t.Fatalf("%d %v", code, out)
	}
}

func TestRestoreRefusedWriteCanRetry(t *testing.T) {
	d, f, h := restoreSetup(t)
	pre := restorePreview(t, h)
	writes := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			writes++
			if writes == 1 {
				w.WriteHeader(400)
				return
			}
		}
		f.serve(w, r)
	}))
	defer srv.Close()
	d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
	d.Edit = edit.New(d.Rest)
	code, _ := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 400 {
		t.Fatal(code)
	}
	run, _, _ := d.ledger().Get("deleted-run")
	if run.Objects[0].State != runs.Deleted {
		t.Errorf("definite refusal left claim: %+v", run.Objects[0])
	}
	pre = restorePreview(t, h)
	code, out := restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 200 || writes != 2 {
		t.Fatalf("retry %d %v writes=%d", code, out, writes)
	}
}

func TestRestoreUnclearWriteStaysLocked(t *testing.T) {
	for _, status := range []int{201, 408, 500} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			d, f, h := restoreSetup(t)
			pre := restorePreview(t, h)
			writes := 0
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "POST" {
					writes++
					w.WriteHeader(status)
					return
				}
				f.serve(w, r)
			}))
			defer srv.Close()
			d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
			d.Edit = edit.New(d.Rest)
			restoreCall(t, h, false, pre["confirm"], nil, "")
			run, _, _ := d.ledger().Get("deleted-run")
			if run.Objects[0].State != "restored" || run.Objects[0].Outcome != "unknown" {
				t.Errorf("unclear claim not marked: %+v", run.Objects[0])
			}
			code, _ := restoreCall(t, h, false, pre["confirm"], nil, "")
			if code != 409 || writes != 1 {
				t.Fatalf("code=%d writes=%d", code, writes)
			}
		})
	}
}

func TestRestoreDNSAllowsDistinctRecords(t *testing.T) {
	for _, typ := range []string{"A", "TXT", "MX"} {
		t.Run(typ, func(t *testing.T) {
			_, f, h := restoreSetup(t)
			f.listRows = map[string][]any{"dns/record": {map[string]any{"id": "dns/record/other", "zone": "dns/auth_zone/z-1", "name_in_zone": "web", "type": typ, "rdata": map[string]any{"address": "10.0.0.6", "text": "hello", "preference": 10, "exchange": "mail.example.com."}}}}
			restorePreview(t, h)
		})
	}
}

func TestRestoreDNSRefusesSameRecord(t *testing.T) {
	_, f, h := restoreSetup(t)
	f.listRows = map[string][]any{"dns/record": {map[string]any{"id": "dns/record/other", "zone": "dns/auth_zone/z-1", "name_in_zone": "web", "type": "A", "rdata": map[string]any{"address": "10.0.0.5"}}}}
	code, out := restoreCall(t, h, true, nil, nil, "")
	if code != 409 || !strings.Contains(fmt.Sprint(out["error"]), "already") {
		t.Fatalf("%d %v", code, out)
	}
}

func TestRestoreDeskRemovePreservesMaker(t *testing.T) {
	d, f := newMadeDeps(t)
	f.objs["dns/record/r-1"] = recA
	recordOne(t, d, runs.Object{ID: "dns/record/r-1", Kind: "dns_record", Label: "web"})
	before := onlyRun(t, d)
	code, out := deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, before.ID))
	if code != 200 {
		t.Fatal(code, out)
	}
	after := onlyRun(t, d)
	if after.Source != before.Source || after.Title != before.Title || after.Job != before.Job {
		t.Errorf("maker labels changed: before=%+v after=%+v", before, after)
	}
	if _, _, found := d.ledger().Find("dns_record", "dns/record/r-1", before.Tenant); !found {
		t.Error("Ledger.Find lost maker")
	}
	if _, _, found := findMade(d.ledger(), "dns_record", "dns/record/r-1", before.Tenant); !found {
		t.Error("findMade lost maker")
	}
}

func TestRestoreDeskReadFailureSaysWhyWithoutDelete(t *testing.T) {
	d, f, _ := newDeskDeps(t)
	deskPost(t, d, d.deskRun, "/api/desk/run", `{"job":"ip","input":{"subnet_id":"ipam/subnet/s-1"},"dry":false}`)
	run := onlyRun(t, d)
	f.readStatus = 403
	_, pre := deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":true}`, run.ID))
	row := pre["would_remove"].([]any)[0].(map[string]any)
	if !strings.Contains(fmt.Sprint(row["blocked"]), "could not be read") {
		t.Errorf("preview has no plain reason: %v", row)
	}
	code, out := deskPost(t, d, d.deskRemove, "/api/desk/remove", fmt.Sprintf(`{"run":%q,"dry":false}`, run.ID))
	if code != 502 || len(f.deletes) != 0 || !strings.Contains(fmt.Sprint(out), "could not be read") {
		t.Fatalf("%d %v deletes=%v", code, out, f.deletes)
	}
}

func TestRestorePreviewNamesOmissionsPerKind(t *testing.T) {
	cases := []struct {
		kind  string
		saved map[string]any
		want  string
	}{
		{"dns_record", map[string]any{"zone": "dns/auth_zone/z-1", "name_in_zone": "web", "type": "A", "rdata": map[string]any{"address": "10.0.0.5"}}, "reverse"},
		{"dns_zone", map[string]any{"fqdn": "example.com.", "view": "dns/view/v-1"}, "records inside"},
		{"subnet", map[string]any{"address": "10.0.9.0", "cidr": 24, "space": "ipam/ip_space/sp-1", "parent": "ipam/address_block/b-1"}, "DHCP options and inheritance"},
		{"address_block", map[string]any{"address": "10.2.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}, "DHCP options and inheritance"},
		{"dhcp_range", map[string]any{"start": "10.0.9.10", "end": "10.0.9.20", "space": "ipam/ip_space/sp-1", "parent": "ipam/subnet/s-1"}, "DHCP options and inheritance"},
		{"host", map[string]any{"name": "saved-host", "addresses": []any{map[string]any{"address": "10.0.9.8", "space": "ipam/ip_space/sp-1"}}, "auto_generate_records": false}, "DHCP"},
	}
	for _, tc := range cases {
		t.Run(tc.kind, func(t *testing.T) {
			d, f, h := restoreSetup(t)
			f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
			f.objects["ipam/address_block/b-1"] = map[string]any{"id": "ipam/address_block/b-1", "address": "10.0.0.0", "cidr": 16, "space": "ipam/ip_space/sp-1"}
			f.objects["ipam/subnet/s-1"] = map[string]any{"id": "ipam/subnet/s-1", "address": "10.0.9.0", "cidr": 24, "space": "ipam/ip_space/sp-1"}
			raw, _ := json.Marshal(tc.saved)
			id := madeKinds[tc.kind] + "/old-1"
			if err := d.ledger().Change("deleted-run", func(r *runs.Run) error {
				r.Objects = []runs.Object{{ID: id, Kind: tc.kind, State: runs.Deleted, Before: raw}}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			code, out := restoreCall(t, h, true, nil, map[string]any{"kind": tc.kind, "id": id}, "")
			omissions, ok := out["not_restored"].([]any)
			if code != 200 || !ok || !strings.Contains(fmt.Sprint(omissions), tc.want) {
				t.Fatalf("%d %v missing %q", code, out, tc.want)
			}
		})
	}
}

func TestRestoreRunRedactionPreservesEmptyCollections(t *testing.T) {
	d, _ := newMadeDeps(t)
	rr := httptest.NewRecorder()
	d.json(rr, httptest.NewRequest("GET", "/api/desk/runs", nil), 200, map[string]any{
		"run": runs.Run{Objects: []runs.Object{}}, "unset": []any(nil),
	})
	var out map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if objects, ok := out["run"].(map[string]any)["objects"].([]any); !ok || len(objects) != 0 {
		t.Fatalf("empty objects changed to null: %s", rr.Body.String())
	}
	if out["unset"] != nil {
		t.Fatalf("null changed to empty list: %s", rr.Body.String())
	}
}

func TestRestoreDeskMakerCanRestore(t *testing.T) {
	d, f, h := restoreSetup(t)
	run, _, _ := d.ledger().Get("deleted-run")
	var saved map[string]any
	json.Unmarshal(run.Objects[0].Before, &saved)
	f.objects["dns/record/r-1"] = saved
	if err := d.ledger().Change(run.ID, func(r *runs.Run) error {
		r.Source = "address"
		r.Objects[0].State = runs.Created
		r.Objects[0].Before = nil
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	code, out := deskPost(t, d, d.deskRemove, "/api/desk/remove", `{"run":"deleted-run","dry":false}`)
	if code != 200 {
		t.Fatal(code, out)
	}
	pre := restorePreview(t, h)
	code, out = restoreCall(t, h, false, pre["confirm"], nil, "")
	if code != 200 || len(f.writes) != 1 {
		t.Fatalf("%d %v writes=%v", code, out, f.writes)
	}
}

func TestRestoreHostAndRangeChecksFailClosed(t *testing.T) {
	for _, kind := range []string{"host", "dhcp_range"} {
		for _, unread := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/unread=%t", kind, unread), func(t *testing.T) {
				d, f, h := restoreSetup(t)
				f.objects["ipam/ip_space/sp-1"] = map[string]any{"id": "ipam/ip_space/sp-1"}
				saved := map[string]any{"name": "server", "addresses": []any{map[string]any{"address": "10.0.9.8", "space": "ipam/ip_space/sp-1"}}, "start": "10.0.9.10", "end": "10.0.9.20", "space": "ipam/ip_space/sp-1"}
				raw, _ := json.Marshal(saved)
				id := madeKinds[kind] + "/old-1"
				if err := d.ledger().Change("deleted-run", func(r *runs.Run) error {
					r.Objects = []runs.Object{{ID: id, Kind: kind, State: runs.Deleted, Before: raw}}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
				f.listRows = map[string][]any{madeKinds[kind]: {map[string]any{"id": madeKinds[kind] + "/taken"}}}
				if unread {
					srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						if r.URL.Path == "/api/ddi/v1/"+madeKinds[kind] && r.Method == "GET" {
							w.WriteHeader(503)
							return
						}
						f.serve(w, r)
					}))
					defer srv.Close()
					d.Rest = rest.New(srv.URL, rest.NewAuth("test-key", nil))
					d.Edit = edit.New(d.Rest)
				}
				code, out := restoreCall(t, h, true, nil, map[string]any{"kind": kind, "id": id}, "")
				if code != 409 || out["confirm"] != nil || len(f.writes) != 0 {
					t.Fatalf("%d %v writes=%v", code, out, f.writes)
				}
			})
		}
	}
}
