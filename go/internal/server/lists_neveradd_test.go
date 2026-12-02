package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/rest"
)

func neverAddPost(t *testing.T, d *Deps, sites ...any) (int, map[string]any) {
	t.Helper()
	tenant, _ := d.writeIdentity()
	return neverAddPostAs(t, d, map[string]any{"sites": sites, "tenant": tenant})
}

func neverAddPostAs(t *testing.T, d *Deps, body map[string]any) (int, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest("POST", "/api/lists/never-add", strings.NewReader(string(raw)))
	r.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	d.body(d.listsNeverAddSet)(rr, r)
	return rr.Code, decodeBody(t, rr)
}

func listsPlan(t *testing.T, d *Deps, dry bool, fp any, domains ...any) (int, map[string]any) {
	t.Helper()
	rr := httptest.NewRecorder()
	d.body(d.listsApply)(rr, listsRequest(map[string]any{
		"domains": domains, "list": map[string]any{"name": "top-sites"},
		"policy_id": 7, "action": "action_block_nolog", "position": 0, "dry": dry, "fingerprint": fp}))
	return rr.Code, decodeBody(t, rr)
}

// The never-add list holds on the server whatever the page sends, and a change
// to it after the preview is a different plan, so Apply refuses.
func TestListsApply_NeverAddIsLeftOutAndAChangeAfterThePreviewIsRefused(t *testing.T) {
	d, _ := newListsDeps(t, listsUpstream(200))
	d.StateDir = t.TempDir()
	if code, res := neverAddPost(t, d, "Facebook.com."); code != 200 || len(res["sites"].([]any)) != 1 || res["sites"].([]any)[0] != "facebook.com" {
		t.Fatalf("save = %d %v", code, res)
	}
	code, pre := listsPlan(t, d, true, nil, "google.com", "zoom.us", "www.facebook.com")
	if code != 200 || pre["never_add_left_out"] != float64(1) {
		t.Fatalf("preview = %d %v", code, pre)
	}
	if s := pre["sample"].([]any); len(s) != 2 || s[0] != "google.com" || s[1] != "zoom.us" {
		t.Fatalf("sample = %v, want google.com and zoom.us", s)
	}

	// google.com joins the never-add list after the preview: the sites that
	// would go in are different now, so Apply refuses and writes nothing.
	neverAddPost(t, d, "facebook.com", "google.com")
	if code, res := listsPlan(t, d, false, pre["fingerprint"], "google.com", "zoom.us", "www.facebook.com"); code != 409 {
		t.Fatalf("apply after the never-add list changed = %d %v, want 409", code, res)
	}
	if code, res := listsPlan(t, d, true, nil, "google.com"); code != 400 || !strings.Contains(anyStr(res["error"]), "never-add") {
		t.Fatalf("all on the never-add list = %d %v", code, res)
	}
}

func TestListsNeverAdd_RefusesWhatIsNotADomain(t *testing.T) {
	d, _ := newListsDeps(t, listsUpstream(200))
	d.StateDir = t.TempDir()
	if code, _ := neverAddPost(t, d, "google.com", "not a site"); code != 400 {
		t.Fatalf("code %d, want 400", code)
	}
	if never, _ := d.neverAdd(httptest.NewRequest("GET", "/", nil)); len(never) != 0 {
		t.Fatalf("a refused save must not change the list: %v", never)
	}
}

// A save replaces the whole list, so the page sends back the account its list
// was read for. After a switch in another browser tab that is not the account
// in use, and nothing may be written to either account.
func TestListsNeverAdd_SaveIsRefusedWhenTheAccountIsNotTheOneInUse(t *testing.T) {
	d, _ := newListsDeps(t, listsUpstream(200))
	d.StateDir = t.TempDir()
	neverAddPost(t, d, "kept.example.com")

	rr := httptest.NewRecorder()
	d.listsNeverAddGet(rr, httptest.NewRequest("GET", "/api/lists/never-add", nil))
	want, _ := d.writeIdentity()
	if got := decodeBody(t, rr); want == "" || got["tenant"] != want {
		t.Errorf("GET tenant = %v, want %q", got["tenant"], want)
	}

	for name, body := range map[string]map[string]any{
		"another account": {"sites": []any{"other.example.com"}, "tenant": "someone/else"},
		"no account":      {"sites": []any{"other.example.com"}},
		"empty account":   {"sites": []any{"other.example.com"}, "tenant": ""},
		"not text":        {"sites": []any{"other.example.com"}, "tenant": 7},
	} {
		code, res := neverAddPostAs(t, d, body)
		if code != 409 || res["outcome"] != "not-sent" || !strings.Contains(anyStr(res["error"]), "Reload this page") {
			t.Errorf("%s: %d %v, want 409 not-sent", name, code, res)
		}
	}
	if never, _ := d.neverAdd(httptest.NewRequest("GET", "/", nil)); len(never) != 1 || never[0] != "kept.example.com" {
		t.Fatalf("a refused save changed the list: %v", never)
	}
	if other, _ := d.siteState().NeverAdd("someone/else"); len(other) != 0 {
		t.Fatalf("a refused save wrote another account's list: %v", other)
	}
}

// A portal account switch Bloxsmith cannot name: an empty identity must never
// match an empty one.
func TestListsNeverAdd_SaveIsRefusedWhenTheAccountInUseIsUnknown(t *testing.T) {
	d, _ := newListsDeps(t, listsUpstream(200))
	d.StateDir = t.TempDir()
	d.Auth = rest.NewAuth("", func() string { return "" })
	d.Auth.SetOverride("switched")
	if _, unknown := d.writeIdentity(); unknown == "" {
		t.Fatal("the test needs an unknown account")
	}
	if code, res := neverAddPostAs(t, d, map[string]any{"sites": []any{"a.example.com"}, "tenant": ""}); code != 409 || res["outcome"] != "not-sent" {
		t.Fatalf("%d %v, want 409 not-sent", code, res)
	}
	if never, _ := d.siteState().NeverAdd(""); len(never) != 0 {
		t.Fatalf("a refused save was written: %v", never)
	}
}
