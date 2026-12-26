package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSuggestionsOnlyPreviewedTopSites(t *testing.T) {
	f := &syncTenant{top: []string{"news.example.com", "skip.example.com"}}
	d, logPath := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cubejs/v1/query" {
			io.WriteString(w, `{"result":{"data":[]}}`)
			return
		}
		f.handler()(w, r)
	})
	d.StateDir = t.TempDir()
	tenant, _ := d.writeIdentity()
	if _, err := d.siteState().ChangeNeverAdd(tenant, "skip.example.com", true); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/api/lists/suggestions", nil)
	rr := httptest.NewRecorder()
	d.listsSuggestions(rr, r)
	res := decodeBody(t, rr)
	if sites := strs(res["inforank"]); len(sites) != 1 || sites[0] != "news.example.com" || res["unchecked"] == nil {
		t.Fatalf("suggestions: %v", res)
	}
	b := map[string]any{"list": map[string]any{"id": 901}, "dry": true}
	post := func(want int) map[string]any {
		t.Helper()
		code, out := syncPost(t, d, d.listsApply, "/api/lists/apply", b)
		if code != want {
			t.Fatalf("got %d want %d: %v", code, want, out)
		}
		return out
	}
	for _, site := range []string{"skip.example.com", "other.example.com"} {
		b["domains"] = []string{site}
		post(409)
	}
	b["domains"] = []string{"news.example.com"}
	plan := post(200)
	if len(strs(plan["other_policies"])) != 1 {
		t.Fatal(plan)
	}
	b["dry"] = false
	post(409)
	if f.patches != 0 || len(auditEntries(t, logPath, "site-list-apply")) != 0 {
		t.Fatal("write without preview")
	}
	b["fingerprint"] = plan["fingerprint"]
	post(200)
	if f.patches != 1 || len(auditEntries(t, logPath, "site-list-apply")) != 1 {
		t.Fatal("expected one write")
	}
}

// A network whose DNS names are all internal still gets InfoRank, and says so.
func TestSuggestionsOneTopListDoesNotHideTheOther(t *testing.T) {
	f := &syncTenant{top: []string{"news.example.com", "not a name"}}
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cubejs/v1/query" {
			w.WriteHeader(500)
			return
		}
		f.handler()(w, r)
	})
	d.StateDir = t.TempDir()
	rr := httptest.NewRecorder()
	d.listsSuggestions(rr, httptest.NewRequest("GET", "/api/lists/suggestions", nil))
	res := decodeBody(t, rr)
	if sites := strs(res["inforank"]); rr.Code != 200 || len(sites) != 1 || sites[0] != "news.example.com" || res["missing"] == "" {
		t.Fatalf("suggestions: %d %v", rr.Code, res)
	}
}
