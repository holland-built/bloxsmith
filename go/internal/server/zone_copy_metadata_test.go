package server

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"bloxsmith/internal/vault"
)

func TestZoneCopy_ReadRequestsRecordTags(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.check(t, true)
	for _, fields := range f.recordFields {
		if !strings.Contains(","+fields+",", ",tags,") {
			t.Fatalf("record read omitted tags: _fields=%s", fields)
		}
	}
}

func TestZoneCopy_PreservesRecordMetadata(t *testing.T) {
	t.Parallel()
	for _, ref := range []string{"", "CHG-NEW"} {
		t.Run("ref="+ref, func(t *testing.T) {
			f := newZoneCopyFixture(t)
			if ref != "" {
				f.d.Vault.SetRequireRef(vault.WriteID(f.dstTenant, vault.NoSwitch), true)
			}
			sourceTags := map[string]any{"Owner": "ops", "Env": "production", "managed_by": "ansible", "made_by": "bloxsmith", "change_ref": "CHG-OLD", "bloxsmith_build": "old-build", "bloxsmith_demo_owner": "old-owner"}
			f.source[0]["tags"] = sourceTags
			f.source[0]["comment"] = "[CHG-OLD] Keep this record's original note."
			done := f.stream(t, f.plan(t, true), ref)
			wantTags := map[string]any{"Owner": "ops", "Env": "production", "managed_by": "ansible", "made_by": "bloxsmith"}
			if ref != "" {
				wantTags["change_ref"] = ref
			}
			if len(f.dest) != 1 {
				t.Fatalf("copied records = %v", f.dest)
			}
			if !reflect.DeepEqual(f.dest[0]["tags"], wantTags) {
				t.Errorf("copied tags = %v, want %v", f.dest[0]["tags"], wantTags)
			}
			if f.dest[0]["comment"] != f.source[0]["comment"] {
				t.Errorf("copied comment = %q, want %q", f.dest[0]["comment"], f.source[0]["comment"])
			}
			if done["verified"] != true {
				t.Errorf("preserved metadata did not verify: %v", done)
			}
			if sourceTags["change_ref"] != "CHG-OLD" || sourceTags["bloxsmith_build"] != "old-build" {
				t.Fatal("copy mutated source tags")
			}
		})
	}
}

func TestZoneCopy_AlreadyThereMetadataClashes(t *testing.T) {
	t.Parallel()
	for _, field := range []string{"comment", "tags"} {
		for _, change := range []string{"different", "missing", "extra"} {
			t.Run(field+"/"+change, func(t *testing.T) {
				f := newZoneCopyFixture(t)
				f.existingDest()
				f.dest = []map[string]any{zcRecord("existing", "web", "A", "192.0.2.1")}
				a, b := any("source note"), any("destination note")
				if field == "tags" {
					a, b = map[string]any{"Owner": "source"}, map[string]any{"Owner": "destination"}
				}
				if change != "extra" {
					f.source[0][field] = a
				}
				if change != "missing" {
					f.dest[0][field] = b
				}
				check := f.check(t, true)
				if zcCount(check, "clashes") != 1 {
					t.Errorf("%s difference not listed as a clash: %v", field, check)
				} else if why := check["clashes"].([]any)[0].(map[string]any)["why"]; !strings.Contains(anyStr(why), field) {
					t.Errorf("clash reason does not name %s: %v", field, why)
				}
				plan := anyStr(check["plan_id"])
				done := f.stream(t, plan, "")
				if done["verified"] == true || zcCount(done, "already") != 0 || f.recordPosts != 0 {
					t.Errorf("metadata clash counted as matching or overwritten: %v, posts=%d", done, f.recordPosts)
				}
				f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
				rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
				if rr.Code != 409 || len(f.deletes) != 0 {
					t.Errorf("metadata clash allowed Remove: %d, deletes=%v", rr.Code, f.deletes)
				}
			})
		}
	}
}

func TestZoneCopy_ReadBackMetadataLossBlocksRemove(t *testing.T) {
	t.Parallel()
	for _, field := range []string{"comment", "tags"} {
		t.Run(field, func(t *testing.T) {
			f := newZoneCopyFixture(t)
			f.source[0]["comment"] = "Keep this note"
			f.source[0]["tags"] = map[string]any{"Owner": "ops"}
			f.afterPost = func() {
				f.mu.Lock()
				defer f.mu.Unlock()
				delete(f.dest[0], field)
			}
			plan := f.plan(t, true)
			if done := f.stream(t, plan, ""); done["verified"] == true {
				t.Errorf("read-back accepted lost %s: %v", field, done)
			}
			f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
			rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
			if rr.Code != 409 || len(f.deletes) != 0 {
				t.Errorf("lost %s allowed Remove: %d, deletes=%v", field, rr.Code, f.deletes)
			}
		})
	}
}

func TestZoneCopy_MetadataDriftAfterVerificationBlocksRemove(t *testing.T) {
	t.Parallel()
	for _, side := range []string{"source", "destination"} {
		for _, field := range []string{"comment", "tags"} {
			t.Run(side+"/"+field, func(t *testing.T) {
				f := newZoneCopyFixture(t)
				plan := f.plan(t, true)
				if done := f.stream(t, plan, ""); done["verified"] != true {
					t.Fatal(done)
				}
				rec := f.dest[0]
				if side == "source" {
					rec = f.source[0]
				}
				rec[field] = "new note"
				if field == "tags" {
					rec[field] = map[string]any{"Owner": "new owner"}
				}
				f.d.Vault.SetWritable(vault.WriteID(f.srcTenant, vault.NoSwitch), true)
				rr := f.request("POST", "/api/dns/zone-copy/remove", map[string]any{"plan_id": plan, "dry": false})
				if rr.Code != 409 || len(f.deletes) != 0 {
					t.Fatalf("changed %s %s allowed Remove: %d, deletes=%v", side, field, rr.Code, f.deletes)
				}
			})
		}
	}
}

func TestZoneCopy_BookkeepingTagsDoNotClash(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.existingDest()
	f.source[0]["tags"] = map[string]any{"Owner": "ops", "managed_by": "bloxsmith", "bloxsmith_build": "source-build", "bloxsmith_demo_owner": "source-owner", "made_by": "bloxsmith", "change_ref": "CHG-OLD"}
	f.dest = []map[string]any{zcRecord("existing", "web", "A", "192.0.2.1")}
	f.dest[0]["tags"] = map[string]any{"Owner": "ops", "made_by": "bloxsmith", "change_ref": "CHG-NEW"}
	check := f.check(t, true)
	done := f.stream(t, anyStr(check["plan_id"]), "")
	if zcCount(check, "clashes") != 0 || done["verified"] != true || zcCount(done, "already") != 1 || f.recordPosts != 0 {
		t.Fatalf("bookkeeping blocked matching ordinary tags: check=%v done=%v", check, done)
	}
}

func TestZoneCopy_ViewerCannotConsumePlan(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	id := f.plan(t, false)
	f.d.Guard.Token = "operator-secret"
	r := httptest.NewRequest("GET", "/api/dns/zone-copy/stream?plan="+id, nil)
	r.RemoteAddr = "127.0.0.1:12345"
	if role := f.d.Guard.ResolveRole(r); role != "viewer" {
		t.Fatalf("test caller role = %q", role)
	}
	rr := httptest.NewRecorder()
	f.d.zoneCopyRun(rr, r)
	if rr.Code != 403 || strings.Contains(rr.Header().Get("Content-Type"), "event-stream") || len(f.writes) != 0 {
		t.Errorf("viewer not refused before stream: %d %s", rr.Code, rr.Body.String())
	}
	raw, _ := f.d.zoneCopies.Load(id)
	if raw.(*zoneCopyPlan).started {
		t.Error("viewer consumed operator's plan")
	}
	r = httptest.NewRequest("GET", "/api/dns/zone-copy/stream?plan="+id+"&token=operator-secret", nil)
	r.RemoteAddr = "127.0.0.1:12345"
	if role := f.d.Guard.ResolveRole(r); role != "operator" {
		t.Fatalf("test caller role = %q", role)
	}
	rr = httptest.NewRecorder()
	f.d.zoneCopyRun(rr, r)
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"verified":true`) {
		t.Errorf("operator could not use its plan after viewer refusal: %d %s", rr.Code, rr.Body.String())
	}
}

func TestZoneCopy_TargetsRequireOperator(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.d.Guard.Token = "operator-secret"
	mux := http.NewServeMux()
	f.d.registerZoneCopyRoutes(mux)
	for _, tenant := range []string{f.srcTenant, f.dstTenant} {
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, httptest.NewRequest("GET", "/api/dns/zone-copy/targets?tenant="+tenant, nil))
		if rr.Code != 403 || strings.Contains(rr.Body.String(), "dns/view/dest") || f.viewReads != 0 {
			t.Errorf("viewer read saved tenant views: status=%d reads=%d body=%s", rr.Code, f.viewReads, rr.Body.String())
		}
	}
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest("GET", "/api/dns/zone-copy/targets?tenant="+f.dstTenant+"&token=operator-secret", nil))
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "dns/view/dest") {
		t.Errorf("operator cannot read destination views: %d %s", rr.Code, rr.Body.String())
	}
}

func TestZoneCompare_MetadataDoesNotChangeComparison(t *testing.T) {
	t.Parallel()
	f := newZoneCopyFixture(t)
	f.sameTenant = true
	f.existingDest()
	f.source[0]["comment"] = "source note"
	f.source[0]["tags"] = map[string]any{"Owner": "source"}
	f.dest = []map[string]any{zcRecord("existing", "web", "A", "192.0.2.1")}
	f.dest[0]["comment"] = "different note"
	f.dest[0]["tags"] = map[string]any{"Owner": "destination"}
	code, out, raw := runCompare(t, f.d, q("dns/auth_zone/src", "dns/auth_zone/dest"))
	if code != 200 || out.Status != "ok" || out.Same != 1 || len(out.Different) != 0 {
		t.Fatalf("Compare views changed its data/TTL comparison: %s", raw)
	}
}
