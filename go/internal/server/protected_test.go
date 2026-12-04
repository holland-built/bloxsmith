package server

import (
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func protectedCall(t *testing.T, d *Deps, path string, b map[string]any) (map[string]any, int) {
	t.Helper()
	raw, _ := json.Marshal(b)
	r := httptest.NewRequest("POST", path, strings.NewReader(string(raw)))
	r.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	mux := http.NewServeMux()
	d.registerProtectedRoutes(mux)
	mux.ServeHTTP(rr, r)
	return decodeBody(t, rr), rr.Code
}
func TestProtected24ViewerAndWriteMaps(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) { t.Error("viewer called upstream"); w.WriteHeader(500) })
	d.Guard = &httpx.Guard{Port: "8080", Token: "operator-secret"}
	for _, path := range []string{"/api/protected-names/apply", "/api/protected-names/undo"} {
		_, st := protectedCall(t, d, path, map[string]any{"dry": false})
		if st != 403 {
			t.Fatal(path, st)
		}
		if !tenantWritePaths[path] || !dryPreviewPosts[path] {
			t.Fatal("missing write map", path)
		}
	}
}
func TestProtected25LiveAuditNamesPolicyOutcome(t *testing.T) {
	d, logPath := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		t.Error("refused request called upstream")
		w.WriteHeader(500)
	})
	d.StateDir = t.TempDir()
	b := map[string]any{"names": []any{"wpad.corp.example"}, "policy_id": 7, "fingerprint": "", "dry": false}
	res, st := protectedCall(t, d, "/api/protected-names/apply", b)
	if st != 409 {
		t.Fatal(st, res)
	}
	rows := auditEntries(t, logPath, "protected-names-apply")
	if len(rows) != 1 {
		t.Fatal(rows)
	}
	detail := residualAuditDetail(t, rows[0])
	if !strings.Contains(fmt.Sprint(detail["names"]), "wpad.corp.example") || fmt.Sprint(detail["policy_id"]) != "7" || detail["outcome"] != "not-sent" {
		t.Fatal(detail)
	}
	protectedCall(t, d, "/api/protected-names/undo", map[string]any{"dry": false})
	if len(auditEntries(t, logPath, "protected-names-undo")) != 1 {
		t.Fatal("missing Undo audit")
	}
}
func TestProtectedDemoRoutesNeverContactTenant(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) { t.Fatalf("demo called Infoblox: %s", r.URL.Path) })
	d.StateDir = t.TempDir()
	res, st := protectedCall(t, d, "/api/protected-names/demo", map[string]any{"action": "plant"})
	if st != 200 || res["ok"] != true {
		t.Fatal(st, res)
	}
	r := httptest.NewRequest("GET", "/api/protected-names?demo=1", nil)
	rr := httptest.NewRecorder()
	d.protectedGet(rr, r)
	report := decodeBody(t, rr)
	var names []any
	for _, g := range report["groups"].([]any) {
		for _, v := range g.(map[string]any)["rows"].([]any) {
			row := v.(map[string]any)
			if row["state"] == "in_use" {
				names = append(names, row["name"])
			}
		}
	}
	if len(names) != 1 {
		t.Fatal(report)
	}
	b := map[string]any{"demo": true, "names": names, "policy_id": 7}
	pre, st := protectedCall(t, d, "/api/protected-names/preview", b)
	if st != 200 {
		t.Fatal(pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	res, st = protectedCall(t, d, "/api/protected-names/apply", b)
	if st != 200 || res["test_lookup"] != "blocked" {
		t.Fatal(st, res)
	}
	res, st = protectedCall(t, d, "/api/protected-names/demo", map[string]any{"action": "reset"})
	if st != 200 || res["ok"] != true {
		t.Fatal(res)
	}
}

func TestProtected02UnreadableLedgerReportShape(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		t.Error("unreadable ledger called upstream")
		w.WriteHeader(500)
	})
	d.StateDir = t.TempDir()
	if err := os.WriteFile(filepath.Join(d.StateDir, "desk_runs.json"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	rr := httptest.NewRecorder()
	d.protectedGet(rr, httptest.NewRequest("GET", "/api/protected-names", nil))
	res := decodeBody(t, rr)
	tiles, ok := res["tiles"].(map[string]any)
	if !ok || tiles["open"] != nil || len(res["groups"].([]any)) == 0 {
		t.Fatal(res)
	}
}
func TestProtected24DemoReadOnlyLock(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Error("demo called tenant")
		}
		w.WriteHeader(500)
	})
	mux := http.NewServeMux()
	d.registerProtectedRoutes(mux)
	for _, body := range []string{`{"demo":true,"names":["wpad"],"policy_id":7}`, `{"demo":false,"dry":false}`, `{"demo":false,"dry":true,"names":["wpad"],"policy_id":7}`} {
		r := httptest.NewRequest("POST", "/api/protected-names/apply", strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:12345"
		rr := httptest.NewRecorder()
		d.withWriteLock(mux).ServeHTTP(rr, r)
		if strings.Contains(body, `"demo":true`) && rr.Code == 403 {
			t.Fatal("sample was write locked", rr.Body.String())
		}
		if body == `{"demo":false,"dry":false}` && rr.Code != 403 {
			t.Fatal("live write bypassed lock", rr.Code)
		}
	}
}

func TestProtected25SuccessfulApplyUndoAuditAndReload(t *testing.T) {
	testProtected25RoundTrip(t, "")
}
func TestProtected25LostPatchUndoAudit(t *testing.T)       { testProtected25RoundTrip(t, "patch") }
func TestReview7RecoveredListSurvivesPreview(t *testing.T) { testProtected25RoundTrip(t, "create") }
func testProtected25RoundTrip(t *testing.T, lostReply string) {
	lostPatch := lostReply == "patch"
	creates := 0
	rules := []any{map[string]any{"type": "named_feed", "data": "Original", "action": "action_block"}}
	var list map[string]any
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"v1"`)
		out := func(v any) { _ = json.NewEncoder(w).Encode(map[string]any{"results": v}) }
		var b map[string]any
		if r.Method != "GET" {
			_ = json.NewDecoder(r.Body).Decode(&b)
		}
		policy := func() map[string]any {
			return map[string]any{"id": 7, "name": "Office", "is_default": false, "rules": rules}
		}
		switch r.URL.Path {
		case "/api/ddi/v1/dns/auth_zone":
			out([]any{map[string]any{"id": "dns/auth_zone/1", "fqdn": "corp.example", "view": "office", "primary_type": "cloud"}})
		case "/api/ddi/v1/dns/record", "/api/atcfw/v1/internal_domain_lists":
			out([]any{})
		case "/api/atcfw/v1/security_policies":
			out([]any{policy()})
		case "/api/atcfw/v1/security_policies/7":
			if r.Method == "PUT" {
				if r.Header.Get("If-Match") == "" {
					t.Error("unguarded policy write")
				}
				rules = b["rules"].([]any)
			}
			out(policy())
		case "/api/atcfw/v1/named_lists":
			if r.Method == "POST" {
				items := []any{}
				for _, v := range b["items_described"].([]any) {
					items = append(items, v.(map[string]any)["item"])
				}
				list = map[string]any{"id": 901, "name": b["name"], "type": "custom_list", "items": items, "description": b["description"]}
				creates++
				if lostReply == "create" && creates == 1 {
					w.WriteHeader(503)
					return
				}
				out(list)
			} else {
				rows := []any{}
				if list != nil {
					rows = append(rows, list)
				}
				out(rows)
			}
		case "/api/atcfw/v1/named_lists/901/items":
			for _, v := range b["inserted_items_described"].([]any) {
				list["items"] = append(list["items"].([]any), v.(map[string]any)["item"])
			}
			w.WriteHeader(503) // Accepted the write, but lost its reply.
		case "/api/atcfw/v1/named_lists/901":
			if r.Method == "DELETE" {
				if r.Header.Get("If-Match") == "" {
					t.Error("unguarded list delete")
				}
				list = nil
				w.WriteHeader(204)
			} else if list == nil {
				w.WriteHeader(404)
			} else {
				out(list)
			}
		default:
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			w.WriteHeader(500)
		}
	}))
	defer upstream.Close()
	d, logPath := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) { t.Error("wrong upstream") })
	d.Rest = rest.New(upstream.URL, rest.NewAuth("fake", nil))
	d.Dashboard.Rest = d.Rest
	d.StateDir = t.TempDir()
	b := map[string]any{"names": []any{"wpad.corp.example"}, "policy_id": 7}
	pre, st := protectedCall(t, d, "/api/protected-names/preview", b)
	if st != 200 {
		t.Fatal(st, pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	res, st := protectedCall(t, d, "/api/protected-names/apply", b)
	if lostReply == "create" {
		if st != 502 || res["outcome"] != "unknown" {
			t.Fatal(st, res)
		}
		pre, st = protectedCall(t, d, "/api/protected-names/preview", b)
		if st != 200 {
			t.Fatal(st, pre)
		}
		b["fingerprint"] = pre["fingerprint"]
		res, st = protectedCall(t, d, "/api/protected-names/apply", b)
		if creates != 1 {
			t.Fatalf("created %d lists", creates)
		}
	}
	if st != 200 || res["ok"] != true {
		t.Fatal(st, res)
	}
	if lostPatch {
		next := map[string]any{"names": []any{"isatap.corp.example"}, "policy_id": 7}
		preview, status := protectedCall(t, d, "/api/protected-names/preview", next)
		if status != 200 {
			t.Fatal(status, preview)
		}
		next["fingerprint"] = preview["fingerprint"]
		result, _ := protectedCall(t, d, "/api/protected-names/apply", next)
		if result["outcome"] != "partial" {
			t.Fatal(result)
		}
	}
	// Reload from disk using a new Deps, as after an app restart.
	fresh := &Deps{StateDir: d.StateDir, Guard: d.Guard, Dashboard: d.Dashboard, Rest: d.Rest, Audit: d.Audit, Cfg: d.Cfg}
	account, _ := fresh.requestIdentity(httptest.NewRequest("GET", "/", nil))
	rec, err := fresh.protectedLoad(account)
	if err != nil || rec == nil || rec.ListID != 901 {
		t.Fatal(rec, err)
	}
	foreign, err := fresh.protectedLoad("another-account")
	if err != nil || foreign != nil {
		t.Fatal("cross-account ownership", foreign, err)
	}
	pre, st = protectedCall(t, fresh, "/api/protected-names/undo", map[string]any{"dry": true})
	if st != 200 {
		t.Fatal(st, pre)
	}
	res, st = protectedCall(t, fresh, "/api/protected-names/undo", map[string]any{"dry": false, "fingerprint": pre["fingerprint"]})
	if st != 200 || res["outcome"] != "undone" || list != nil || len(rules) != 1 {
		t.Fatal(st, res)
	}
	for _, event := range []string{"protected-names-apply", "protected-names-undo"} {
		rows := auditEntries(t, logPath, event)
		wantRows := 1
		if lostReply != "" && event == "protected-names-apply" {
			wantRows = 2
		}
		if len(rows) != wantRows {
			t.Fatal(event, rows)
		}
		detail := residualAuditDetail(t, rows[0])
		if lostPatch && event == "protected-names-undo" && !strings.Contains(fmt.Sprint(detail["names"]), "isatap.corp.example") {
			t.Fatal("Undo audit omitted the pending name", detail)
		}
		if !strings.Contains(fmt.Sprint(detail["names"]), "wpad.corp.example") || fmt.Sprint(detail["policy_id"]) != "7" || detail["outcome"] == nil {
			t.Fatal(event, detail)
		}
	}
}

func TestReview4ReportsAndPreviewsDoNotHoldGlobalLock(t *testing.T) {
	for _, preview := range []bool{false, true} {
		t.Run(fmt.Sprint(preview), func(t *testing.T) {
			entered := make(chan struct{}, 20)
			release := make(chan struct{})
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/ddi/v1/dns/auth_zone" {
					entered <- struct{}{}
					<-release
				}
				fmt.Fprint(w, `{"results":[]}`)
			}))
			defer srv.Close()
			d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) { t.Error("wrong upstream") })
			d.Rest = rest.New(srv.URL, rest.NewAuth("fake", nil))
			d.Dashboard.Rest = d.Rest
			d.StateDir = t.TempDir()
			done := make(chan struct{}, 2)
			call := func() {
				defer func() { done <- struct{}{} }()
				rr := httptest.NewRecorder()
				r := httptest.NewRequest("GET", "/api/protected-names", nil)
				if preview {
					d.protectedPreview(rr, r, map[string]any{"names": []any{"wpad"}, "policy_id": 7})
				} else {
					d.protectedGet(rr, r)
				}
			}
			go call()
			select {
			case <-entered:
			case <-time.After(time.Second):
				close(release)
				t.Fatal("first read did not start")
			}
			go call()
			select {
			case <-entered:
			case <-time.After(300 * time.Millisecond):
				t.Error("second read blocked behind the first")
			}
			close(release)
			<-done
			<-done
		})
	}
}

func TestReview5LargeProtectedBody(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, `{"results":[]}`) })
	names := []any{}
	for i := 0; i < 2000; i++ {
		names = append(names, fmt.Sprintf("wpad.department-%05d.example.company", i))
	}
	_, st := protectedCall(t, d, "/api/protected-names/preview", map[string]any{"demo": true, "names": names, "policy_id": 7})
	if st == 413 {
		t.Fatal("500-zone default selection exceeds request limit")
	}
}

func TestReview7PendingPreviewWaitsForSameAccountWrite(t *testing.T) {
	entered := make(chan struct{}, 1)
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case entered <- struct{}{}:
		default:
		}
		fmt.Fprint(w, `{"results":[]}`)
	})
	d.StateDir = t.TempDir()
	r := httptest.NewRequest("POST", "/api/protected-names/preview", nil)
	account, _ := d.requestIdentity(r)
	if err := d.protectedSave(&dashboard.ProtectedRecord{Account: account, At: "pending-test", Pending: true}); err != nil {
		t.Fatal(err)
	}
	unlock := d.lockProtectedAccount(account)
	done := make(chan struct{})
	go func() {
		defer close(done)
		d.protectedPreview(httptest.NewRecorder(), r, map[string]any{"names": []any{"wpad"}, "policy_id": 7})
	}()
	select {
	case <-entered:
		t.Error("recovery read the upstream before the pending create finished")
	case <-time.After(200 * time.Millisecond):
	}
	unlock()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the pending preview did not resume")
	}
}
