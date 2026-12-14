package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/vault"
)

func TestAssetManageRoutesRefuseLockedWrites(t *testing.T) {
	t.Parallel()
	h, _, hits := lockedTestServer(t)
	for _, path := range []string{"/api/csp/assets/apply", "/api/csp/assets/undo"} {
		r := lockReq(http.MethodPost, path)
		r.Body = http.NoBody
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 403 || !strings.Contains(w.Body.String(), "tenant-read-only") {
			t.Errorf("%s = %d %s; want read-only refusal", path, w.Code, w.Body.String())
		}
	}
	if *hits != 0 {
		t.Fatalf("refused writes reached upstream %d times", *hits)
	}
}

func TestAssetManageReviewBrowserLeavingPreservesUndoAndAudit(t *testing.T) {
	t.Parallel()
	_, d, _ := lockedTestServer(t)
	tenant, _ := d.writeIdentity()
	d.Vault.SetWritable(tenant, true)
	d.Vault.SetRequireRef(tenant, false)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	managed := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/cubejs/v1/query":
			_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": []map[string]any{{"cqid": "one", "managed": managed, "source_table": "devices", "composite_id": "one"}}}})
		case "/api/assets/v1/manage":
			managed = true
			cancel() // The browser leaves after Infoblox receives the write.
			_, _ = w.Write([]byte(`{}`))
		default:
			w.WriteHeader(403)
		}
	}))
	t.Cleanup(upstream.Close)
	d.Rest = rest.New(upstream.URL, d.Auth)
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: d.Cache, McpFor: func(auth string) *mcp.Client { return mcp.New(upstream.URL+"/mcp", func() string { return auth }) }}
	saved := &assetSavedPlan{tenant: tenant, expires: time.Now().Add(time.Minute), plan: &dashboard.AssetChangePlan{Action: "manage", Assets: []dashboard.ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}}}}
	d.assetPlans.Store("leaving", saved)
	r := refReq("POST", "/api/csp/assets/apply", `{"plan_id":"leaving"}`, "").WithContext(ctx)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	w := httptest.NewRecorder()
	New(d).ServeHTTP(w, r)
	out := bodyOf(t, w)
	if w.Code != 200 || out["outcome"] != "verified" || out["checks"] != float64(3) || out["undo_available"] != true || len(saved.changed) != 1 || saved.changed[0].Cqid != "one" {
		t.Fatalf("browser departure lost verification/Undo: %d %+v changed=%+v", w.Code, out, saved.changed)
	}
	entries := auditEvents(t, d, "asset-manage")
	if len(entries) != 1 || fmt.Sprint(entries[0]["count"]) != "1" || entries[0]["outcome"] != "verified" {
		t.Fatalf("browser departure lost audit count: %+v", entries)
	}
}

func TestAssetManageSavedPlanGuardsAndExactUndo(t *testing.T) {
	t.Parallel()
	_, d, _ := lockedTestServer(t)
	tenant, _ := d.writeIdentity()
	d.Vault.SetWritable(tenant, true)
	d.Vault.SetRequireRef(tenant, true)
	var mu sync.Mutex
	states := map[string]bool{"one": false, "two": false, "already": true}
	posts := []string{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case "/api/cubejs/v1/query":
			var wire struct{ Query string }
			_ = json.NewDecoder(r.Body).Decode(&wire)
			var q struct{ Filters []struct{ Values []string } }
			_ = json.Unmarshal([]byte(wire.Query), &q)
			rows := []map[string]any{}
			for _, id := range q.Filters[0].Values {
				if managed, ok := states[id]; ok {
					rows = append(rows, map[string]any{"cqid": id, "name": id, "managed": managed, "source_table": "devices", "composite_id": id})
				}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": rows}})
		case "/api/assets/v1/manage", "/api/assets/v1/unmanage":
			var wire struct{ Documents []struct{ ID string } }
			_ = json.NewDecoder(r.Body).Decode(&wire)
			if len(wire.Documents) != 1 || wire.Documents[0].ID != "cloud_discovery/devices/one" {
				t.Errorf("write exceeded exact change scope: %+v", wire)
			}
			posts = append(posts, r.URL.Path)
			states["one"] = strings.HasSuffix(r.URL.Path, "/manage")
			_, _ = w.Write([]byte(`{}`))
		default:
			w.WriteHeader(403)
		}
	}))
	t.Cleanup(upstream.Close)
	d.Rest = rest.New(upstream.URL, d.Auth)
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: d.Cache, McpFor: func(auth string) *mcp.Client { return mcp.New(upstream.URL+"/mcp", func() string { return auth }) }}
	h := New(d)
	request := func(path, body, ref string) (int, map[string]any) {
		r := refReq("POST", path, body, ref)
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code, bodyOf(t, w)
	}
	status, preview := request("/api/csp/assets/preview", `{"action":"manage","cqids":["one","two","already","gone"]}`, "")
	if status != 200 || preview["change_count"] != float64(2) || preview["left_out_count"] != float64(2) || strings.Contains(fmt.Sprint(preview), "cloud_discovery") {
		t.Fatalf("preview=%d %+v", status, preview)
	}
	id := preview["plan_id"].(string)
	body := `{"plan_id":"` + id + `"}`
	// An external change after preview must be excluded from our write and undo.
	mu.Lock()
	states["two"] = true
	mu.Unlock()
	if status, _ = request("/api/csp/assets/apply", body, ""); status != 428 {
		t.Fatalf("missing reference=%d", status)
	}
	if status, _ = request("/api/csp/assets/apply", `{"plan_id":"`+id+`","documents":[{"id":"forged"}]}`, "CHG-1"); status != 400 {
		t.Fatalf("browser document accepted: %d", status)
	}
	// A plan from another pinned tenant cannot be consumed, even by an operator.
	r := refReq("POST", "/api/csp/assets/apply", body, "CHG-1")
	r = r.WithContext(context.WithValue(r.Context(), pinnedIDKey, pinnedID{"other-tenant", ""}))
	w := httptest.NewRecorder()
	d.assetManageApply(w, r, map[string]any{"plan_id": id})
	if w.Code != 409 {
		t.Fatalf("cross-tenant plan=%d %s", w.Code, w.Body.String())
	}
	status, out := request("/api/csp/assets/apply", body, "CHG-1")
	if status != 200 || out["outcome"] != "verified" || out["changed_count"] != float64(1) || out["checks"] != float64(3) || out["undo_available"] != true || fmt.Sprint(out["changed"]) != "[map[cqid:one managed:false name:one]]" {
		t.Fatalf("apply=%d %+v", status, out)
	}
	if status, _ = request("/api/csp/assets/apply", body, "CHG-1"); status != 409 {
		t.Fatalf("replayed plan=%d", status)
	}
	// Optional references are still included in this feature's own audit.
	d.Vault.SetRequireRef(tenant, false)
	status, out = request("/api/csp/assets/undo", body, "CHG-2")
	if status != 200 || out["outcome"] != "verified" || out["changed_count"] != float64(1) || out["undo_available"] != false {
		t.Fatalf("undo=%d %+v", status, out)
	}
	if status, _ = request("/api/csp/assets/undo", body, "CHG-2"); status != 409 {
		t.Fatalf("replayed undo=%d", status)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(posts) != 2 || states["one"] || !states["two"] || !states["already"] {
		t.Fatalf("posts=%v states=%v", posts, states)
	}
	for event, ref := range map[string]string{"asset-manage": "CHG-1", "asset-undo": "CHG-2"} {
		entries := auditEvents(t, d, event)
		if len(entries) != 1 || fmt.Sprint(entries[0]["count"]) != "1" || entries[0]["change_ref"] != ref || entries[0]["tenant"] != tenant {
			t.Fatalf("audit %s=%v", event, entries)
		}
	}
}

func TestAssetManageViewerAndExpiredPlan(t *testing.T) {
	t.Parallel()
	_, d, _ := lockedTestServer(t)
	d.Guard.Token = "secret"
	r := httptest.NewRequest("POST", "/api/csp/assets/preview", nil)
	r.RemoteAddr = "198.51.100.10:1234"
	w := httptest.NewRecorder()
	d.assetManagePreview(w, r, map[string]any{"action": "manage", "cqids": []string{"one"}})
	if w.Code != 403 || !strings.Contains(w.Body.String(), "operator required") {
		t.Fatalf("viewer=%d %s", w.Code, w.Body.String())
	}
	if len(auditEvents(t, d, "rbac_denied")) != 1 {
		t.Fatal("viewer denial not audited")
	}
	d.Guard.Token = ""
	d.Dashboard = &dashboard.Service{}
	tenant := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	d.assetPlans.Store("old", &assetSavedPlan{tenant: tenant, expires: time.Now().Add(-time.Minute), plan: &dashboard.AssetChangePlan{Action: "manage"}})
	w = httptest.NewRecorder()
	d.assetManageApply(w, refReq("POST", "/api/csp/assets/apply", "{}", ""), map[string]any{"plan_id": "old"})
	if w.Code != 409 {
		t.Fatalf("expired=%d %s", w.Code, w.Body.String())
	}
}

// The page shows this sentence as it is, so it says "account" like the page does.
func TestAssetManageUnknownAccountIsSaidInThePagesWords(t *testing.T) {
	t.Parallel()
	_, d, _ := lockedTestServer(t)
	r := refReq("POST", "/api/csp/assets/preview", `{}`, "")
	r = r.WithContext(context.WithValue(r.Context(), pinnedIDKey, pinnedID{"", "not known"}))
	w := httptest.NewRecorder()
	d.assetManagePreview(w, r, map[string]any{})
	if w.Code != 409 || !strings.Contains(w.Body.String(), "The active account could not be identified") {
		t.Fatalf("unknown account = %d %s", w.Code, w.Body.String())
	}
}
