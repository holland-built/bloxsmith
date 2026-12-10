package server

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/vault"
)

// "Require a change reference": the gate in withWriteLock. Each case drives the
// real lock with a capturing handler behind it, so what the handler receives is
// what a write route would receive.

type seen struct {
	called bool
	body   string
	query  string
	method string
}

func refGate(t *testing.T, requireRef bool) (*Deps, http.Handler, *seen) {
	t.Helper()
	_, d, _ := lockedTestServer(t)
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	if res := d.Vault.SetWritable(id, true); !res["ok"].(bool) {
		t.Fatalf("SetWritable: %v", res)
	}
	if requireRef {
		if res := d.Vault.SetRequireRef(id, true); !res["ok"].(bool) {
			t.Fatalf("SetRequireRef: %v", res)
		}
	}
	s := &seen{}
	h := d.withWriteLock(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		s.called, s.body, s.query, s.method = true, string(raw), r.URL.RawQuery, r.Method
		w.WriteHeader(200)
	}))
	return d, h, s
}

func refReq(method, target, body, ref string) *http.Request {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.RemoteAddr = "127.0.0.1:12345"
	if ref != "" {
		r.Header.Set("X-Change-Ref", ref)
	}
	return r
}

func auditEvents(t *testing.T, d *Deps, event string) []map[string]any {
	t.Helper()
	entries, _, err := d.Audit.Read()
	if err != nil {
		t.Fatal(err)
	}
	var out []map[string]any
	for _, e := range entries {
		if e["event"] == event {
			out = append(out, e["detail"].(map[string]any))
		}
	}
	return out
}

func TestChangeRef_RefusedWithoutOne(t *testing.T) {
	for _, ref := range []string{"", "   ", "CHG 1", "a;b", strings.Repeat("a", 65)} {
		d, h, s := refGate(t, true)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", `{"dry":false}`, ref))
		if rr.Code != 428 {
			t.Fatalf("ref %q: status %d, want 428", ref, rr.Code)
		}
		if s.called {
			t.Fatalf("ref %q: the handler ran after a refusal", ref)
		}
		if msg, _ := bodyOf(t, rr)["error"].(string); !strings.Contains(msg, "needs a change reference. Nothing was changed.") {
			t.Fatalf("ref %q: wrong sentence %q", ref, msg)
		}
		if len(auditEvents(t, d, "write-refused-no-change-ref")) != 1 {
			t.Fatalf("ref %q: refusal not audited", ref)
		}
	}
}

func TestChangeRef_ValidRefPassesAndIsStamped(t *testing.T) {
	d, h, s := refGate(t, true)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", `{"dry":false,"name":"x","change_ref":"EVIL"}`, " CHG0012345 "))
	if rr.Code != 200 || !s.called {
		t.Fatalf("status %d called=%v", rr.Code, s.called)
	}
	if !strings.Contains(s.body, `"change_ref":"CHG0012345"`) || strings.Contains(s.body, "EVIL") || !strings.Contains(s.body, `"name":"x"`) {
		t.Fatalf("body not stamped from the header only: %s", s.body)
	}
	ev := auditEvents(t, d, "write-change-ref")
	if len(ev) != 1 || ev[0]["change_ref"] != "CHG0012345" || ev[0]["path"] != "/api/selfservice/allocate" {
		t.Fatalf("audit entry: %v", ev)
	}
}

// Deletes have no body and nothing to tag: the ref is required and audited.
func TestChangeRef_DeleteNeedsRefAndIsAudited(t *testing.T) {
	d, h, s := refGate(t, true)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("DELETE", "/api/edit/zone/dns%2Fauth_zone%2Fz1", "", ""))
	if rr.Code != 428 || s.called {
		t.Fatalf("delete without ref: %d called=%v", rr.Code, s.called)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("DELETE", "/api/edit/zone/dns%2Fauth_zone%2Fz1", "", "CHG7"))
	if rr.Code != 200 || !s.called || s.body != "" {
		t.Fatalf("delete with ref: %d called=%v body=%q", rr.Code, s.called, s.body)
	}
	if ev := auditEvents(t, d, "write-change-ref"); len(ev) != 1 || ev[0]["change_ref"] != "CHG7" || ev[0]["method"] != "DELETE" {
		t.Fatalf("audit entry: %v", ev)
	}
}

// Streams carry the ref in the query, because EventSource cannot set headers.
func TestChangeRef_StreamUsesQuery(t *testing.T) {
	_, h, s := refGate(t, true)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("GET", "/api/teardown/site/stream?template=a&dry=0", "", ""))
	if rr.Code != 428 || s.called {
		t.Fatalf("stream without ref: %d called=%v", rr.Code, s.called)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("GET", "/api/teardown/site/stream?template=a&dry=0&change_ref=CHG9", "", ""))
	if rr.Code != 200 || !strings.Contains(s.query, "change_ref=CHG9") {
		t.Fatalf("stream with ref: %d query=%q", rr.Code, s.query)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("GET", "/api/teardown/site/stream?template=a&dry=0&change_ref=bad%20ref", "", ""))
	if rr.Code != 428 {
		t.Fatalf("malformed stream ref: %d", rr.Code)
	}
}

// A preview changes nothing, so it never asks and is passed on exactly as sent.
func TestChangeRef_PreviewNeverAsks(t *testing.T) {
	_, h, s := refGate(t, true)
	body := `{"dry":true,"name":"x"}`
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", body, ""))
	if rr.Code != 200 || s.body != body {
		t.Fatalf("form preview: %d body=%q", rr.Code, s.body)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("GET", "/api/provision/site/stream?template=a&dry=1", "", ""))
	if rr.Code != 200 || s.query != "template=a&dry=1" {
		t.Fatalf("stream preview: %d query=%q", rr.Code, s.query)
	}
}

// Setting off: same requests, same bodies, no audit entry, nothing stamped.
func TestChangeRef_OffChangesNothing(t *testing.T) {
	d, h, s := refGate(t, false)
	body := `{"dry":false,"name":"x"}`
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", body, "CHG1"))
	if rr.Code != 200 || s.body != body {
		t.Fatalf("with header, off: %d body=%q (want it unchanged)", rr.Code, s.body)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", body, ""))
	if rr.Code != 200 || s.body != body {
		t.Fatalf("without header, off: %d body=%q", rr.Code, s.body)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("GET", "/api/teardown/site/stream?template=a&dry=0", "", ""))
	if rr.Code != 200 || s.query != "template=a&dry=0" {
		t.Fatalf("stream, off: %d query=%q", rr.Code, s.query)
	}
	if len(auditEvents(t, d, "write-change-ref")) != 0 {
		t.Fatal("an audit entry was written with the setting off")
	}
}

// With the setting off a reference smuggled into the body or query is dropped,
// so nothing is stamped that the setting never asked for.
func TestChangeRef_OffDropsASmuggledRef(t *testing.T) {
	_, h, s := refGate(t, false)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, refReq("POST", "/api/selfservice/allocate", `{"dry":false,"change_ref":"X"}`, ""))
	if strings.Contains(s.body, "change_ref") {
		t.Fatalf("body kept it: %s", s.body)
	}
	h.ServeHTTP(httptest.NewRecorder(), refReq("GET", "/api/teardown/site/stream?template=a&dry=0&change_ref=X", "", ""))
	if strings.Contains(s.query, "change_ref") {
		t.Fatalf("query kept it: %s", s.query)
	}
}

func TestChangeRef_RouteSetsAndReadsBack(t *testing.T) {
	h, d, _ := lockedTestServer(t)
	rr := httptest.NewRecorder()
	r := httptest.NewRequest("POST", "/api/vault/tenant-require-ref", bytes.NewReader([]byte(`{"require_ref":true}`)))
	r.Header.Set("Content-Type", "application/json")
	r.RemoteAddr = "127.0.0.1:12345"
	h.ServeHTTP(rr, r)
	if rr.Code != 200 {
		t.Fatalf("set: %d %s", rr.Code, rr.Body.String())
	}
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	if !d.Vault.RequireRef(id) {
		t.Fatal("not stored")
	}
	if len(auditEvents(t, d, "change-ref-required")) != 1 {
		t.Fatal("not audited")
	}
	rr = httptest.NewRecorder()
	r = httptest.NewRequest("GET", "/api/vault/write-target", nil)
	r.RemoteAddr = "127.0.0.1:12345"
	h.ServeHTTP(rr, r)
	if bodyOf(t, rr)["require_ref"] != true {
		t.Fatalf("write-target: %s", rr.Body.String())
	}
	rr = httptest.NewRecorder()
	r = httptest.NewRequest("POST", "/api/vault/tenant-require-ref", strings.NewReader(`{"require_ref":"yes"}`))
	r.Header.Set("Content-Type", "application/json")
	r.RemoteAddr = "127.0.0.1:12345"
	h.ServeHTTP(rr, r)
	if rr.Code != 400 {
		t.Fatalf("non-bool accepted: %d", rr.Code)
	}
}
