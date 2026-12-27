package server

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
)

// newEditTestDeps wires a Deps for editUpdate route tests: an
// httptest upstream standing in for CSP, a tokenless Guard (loopback ->
// admin, satisfying the "operator" gate), a real audit.Log on a scratch
// file, and an edit.Client bound to the same Rest client as the upstream.
func newEditTestDeps(t *testing.T, upstream http.HandlerFunc) *Deps {
	t.Helper()
	d, closeSrv := newTestDeps(t, emptyInventory(upstream)) // the free-address check reads see an empty tenant
	t.Cleanup(closeSrv)
	d.Guard = &httpx.Guard{Port: "8080"}
	d.Audit = audit.New(filepath.Join(t.TempDir(), "audit_log.jsonl"), "app-v-test", "test-instance",
		// Trust root in its own directory, as it is in production — the key
		// must never sit beside the log it signs.
		audit.Options{TrustDir: t.TempDir()})
	d.Edit = edit.New(d.Rest)
	return d
}

// editRequest builds a request whose URL.Path is set directly to the
// already-decoded form the real ServeMux would hand the handler — Go's
// net/http decodes %2f in a request path before a handler ever sees
// r.URL.Path, so a client sending
// "PATCH /api/edit/dns_zone/..%2f..%2f..%2fatlas%2fv1%2f<id>" arrives here
// with literal ".." segments already in place.
func editRequest(method, path string) *http.Request {
	r := httptest.NewRequest(method, "/api/edit/", nil)
	r.URL.Path = path
	r.RemoteAddr = "127.0.0.1:12345" // loopback -> SameOrigin -> admin role
	return r
}

// --- editUpdate: the same id-validation gap, reached via PATCH --------------

// TestEditUpdate_PathTraversalID_Rejected: editUpdate copies the path id into
// body["id"] and hands it to the resource's Update builder. Those builders
// (edit.ZoneUpdate/SubnetUpdate/RangeUpdate/HostUpdate) used to build
// "/api/ddi/v1/"+id directly too — the same traversal gap, reachable via
// PATCH instead of DELETE. Must 400 and never reach the upstream.
func TestEditUpdate_PathTraversalID_Rejected(t *testing.T) {
	calls := 0
	d := newEditTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(200)
	})

	r := editRequest("PATCH", "/api/edit/dns_zone/../../../atlas/v1/some-id")
	rr := httptest.NewRecorder()
	d.editUpdate(rr, r, map[string]any{"comment": "x"})

	if rr.Code != 400 {
		t.Fatalf("status = %d, want 400: body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if body["error"] != "invalid object id" {
		t.Fatalf("error = %v, want %q", body["error"], "invalid object id")
	}
	if calls != 0 {
		t.Fatalf("upstream calls = %d, want 0 (no PATCH/PUT issued for a rejected id)", calls)
	}
}

// auditRows reads the whole chain back off disk. Nothing else in these tests
// touches the log, so every row present was written by the handler under test.
func auditRows(t *testing.T, d *Deps) []map[string]any {
	t.Helper()
	rows, skipped, err := d.Audit.Read()
	if err != nil {
		t.Fatalf("read audit log: %v", err)
	}
	if skipped > 0 {
		t.Fatalf("audit log dropped %d unreadable line(s) — the rows below are not the whole chain", skipped)
	}
	return rows
}

// auditDetail returns the detail map of the one row with the given event, or
// fails. "Zero rows" and "a row whose detail is wrong" are reported apart.
func auditDetail(t *testing.T, rows []map[string]any, event string) map[string]any {
	t.Helper()
	var found []map[string]any
	for _, row := range rows {
		if row["event"] == event {
			detail, _ := row["detail"].(map[string]any)
			found = append(found, detail)
		}
	}
	if len(found) != 1 {
		t.Fatalf("%d audit rows for %q, want exactly 1: %+v", len(found), event, rows)
	}
	return found[0]
}

func TestEditCreate_UpstreamCreateFailure_WritesNoAuditRow(t *testing.T) {
	d := newEditTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(503)
	})

	rr := httptest.NewRecorder()
	d.editCreate(rr, editRequest("POST", "/api/edit/dns_zone"), map[string]any{
		"fqdn": "lab.example.", "view": "dns/view/v1", "dry": false,
	})

	if rr.Code != 503 {
		t.Fatalf("status = %d, want 503: body=%s", rr.Code, rr.Body.String())
	}
	if rows := auditRows(t, d); len(rows) != 0 {
		t.Fatalf("%d audit rows, want 0 — nothing was created, so there is nothing to record: %+v", len(rows), rows)
	}
}

// TestEditUpdate_LegitimateFullFormID_UnchangedBehavior pins the working
// PATCH case through the same builder.
func TestEditUpdate_LegitimateFullFormID_UnchangedBehavior(t *testing.T) {
	var gotPath string
	d := newEditTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"result":{"id":"dns/auth_zone/abc123"}}`))
	})

	r := editRequest("PATCH", "/api/edit/dns_zone/dns/auth_zone/abc123")
	rr := httptest.NewRecorder()
	d.editUpdate(rr, r, map[string]any{"comment": "updated", "dry": false})

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200: body=%s", rr.Code, rr.Body.String())
	}
	want := "/api/ddi/v1/dns/auth_zone/abc123"
	if gotPath != want {
		t.Fatalf("upstream path = %q, want %q", gotPath, want)
	}
}
