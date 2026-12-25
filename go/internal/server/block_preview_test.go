package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"bloxsmith/internal/httpx"
)

// Block this website (new look, step 10a): its check, and the refusal of a
// block confirmed for another account or another list than the one checked.

const blockList = `{"results":{"id":77,"name":"Blocked websites","type":"custom_list","item_count":1,"items":["Old.example.com"],"policies":["All offices","Guests"]}}`

func blockRun(t *testing.T, list string, status int) *previewedRun {
	t.Helper()
	p := newPreviewedRun(t, previewedWrite{upstream: func() http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			io.WriteString(w, list)
		}
	}})
	p.d.Cfg.BlockListID = "77"
	p.d.Guard = &httpx.Guard{Port: "8080", Token: securityTestToken}
	return p
}

func (p *previewedRun) check(t *testing.T, site string) (int, map[string]any) {
	t.Helper()
	rr := httptest.NewRecorder()
	p.d.listsItems(rr, httptest.NewRequest("GET", "/api/lists/items?id=blocked&site="+site, nil))
	return rr.Code, decodeBody(t, rr)
}

func TestBlockCheck_NamesTheListItsPoliciesAndTheAccount(t *testing.T) {
	p := blockRun(t, blockList, 200)
	code, res := p.check(t, "bad.example.com")
	if code != 200 || res["list"] != "77" || res["name"] != "Blocked websites" || res["listed"] != false || res["account"] != accountNow(t, p.d) ||
		!reflect.DeepEqual(res["policies"], []any{"All offices", "Guests"}) || res["never_add"] != false {
		t.Fatalf("check = %d %v", code, res)
	}
	sent := p.calls()
	if len(sent) != 1 || !strings.HasPrefix(sent[0], "GET /api/atcfw/v1/named_lists/77 ") {
		t.Fatalf("Infoblox was asked %v, want one read of the list", sent)
	}
	if _, res = p.check(t, "OLD.example.com"); res["listed"] != true {
		t.Fatalf("a website on the list said listed=%v", res["listed"])
	}
	// A previous version could save both exclusions and daily watches.
	saved, err := json.Marshal(map[string]any{accountNow(t, p.d): map[string]any{
		"never_add": []string{"keep.example.com"}, "watches": map[string]any{"77": map[string]any{"list_id": 77}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(p.d.StateDir, "site_lists.json"), saved, 0600); err != nil {
		t.Fatal(err)
	}
	if _, res = p.check(t, "www.keep.example.com"); res["never_add"] != true {
		t.Fatalf("a website on the never-add list said never_add=%v", res["never_add"])
	}
	for _, typed := range []string{"Keep.example.com", "WWW.KEEP.EXAMPLE.COM", "www.Keep.example.com."} {
		if _, res = p.check(t, typed); res["never_add"] != true {
			t.Errorf("%s said never_add=%v, want true however it is typed", typed, res["never_add"])
		}
	}
}

// An entry covers every name under it, so a name above the website that is on
// the list is named, from the same one read. The closest one counts.
func TestBlockCheck_NamesTheEntryThatCoversIt(t *testing.T) {
	list := strings.Replace(blockList, `"Old.example.com"`, `"example.com","Old.example.com","ld.example.com"`, 1)
	for site, want := range map[string]any{
		"www.old.EXAMPLE.com": "old.example.com", "old.example.com": "example.com",
		"bad.example.com": "example.com", "example.com": nil, "badexample.com": nil,
	} {
		p := blockRun(t, list, 200)
		if code, res := p.check(t, site); code != 200 || res["covered_by"] != want || len(p.calls()) != 1 {
			t.Errorf("%s = %d covered_by=%v after %d reads, want %v after one", site, code, res["covered_by"], len(p.calls()), want)
		}
	}
}

// What Infoblox does not say is null, never "none" or "no".
func TestBlockCheck_UnknownIsNotNone(t *testing.T) {
	for name, tc := range map[string]struct {
		list             string
		policies, listed any
	}{
		"no policies field": {`{"results":{"id":77,"name":"Blocked websites","items":[]}}`, nil, false},
		"no policies":       {`{"results":{"id":77,"name":"Blocked websites","items":[],"policies":[]}}`, []any{}, false},
		"items cut short":   {`{"results":{"id":77,"name":"Blocked websites","item_count":9,"items":["a.example.com"],"policies":[]}}`, []any{}, nil},
		"no items":          {`{"results":{"id":77,"name":"Blocked websites","item_count":9,"policies":[]}}`, []any{}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			_, res := blockRun(t, tc.list, 200).check(t, "bad.example.com")
			if !reflect.DeepEqual(res["policies"], tc.policies) || res["listed"] != tc.listed {
				t.Fatalf("policies=%v listed=%v, want %v and %v", res["policies"], res["listed"], tc.policies, tc.listed)
			}
		})
	}
	if code, res := blockRun(t, `{}`, 403).check(t, "bad.example.com"); code < 400 || res["ok"] != false {
		t.Fatalf("a refused read = %d %v, want a failure", code, res)
	}
	p := blockRun(t, blockList, 200)
	p.d.Cfg.BlockListID = ""
	if code, res := p.check(t, "bad.example.com"); code != 200 || res["configured"] != false || len(p.calls()) != 0 {
		t.Fatalf("with no list set up = %d %v", code, res)
	}
}

func TestBlock_RefusesAnotherAccountOrList(t *testing.T) {
	send := func(p *previewedRun, path string, more map[string]any) (int, map[string]any, []string) {
		b := map[string]any{"domain": "bad.example.com"}
		for k, v := range more {
			b[k] = v
		}
		raw, _ := json.Marshal(b)
		r := httptest.NewRequest("POST", path, bytes.NewReader(raw))
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("X-Auth-Token", securityTestToken)
		rr := httptest.NewRecorder()
		h := p.d.blockDomain
		if strings.Contains(path, "unblock") {
			h = p.d.unblockDomain
		}
		p.d.body(h)(rr, r)
		return rr.Code, decodeBody(t, rr), p.calls()
	}
	for _, path := range []string{"/api/block-domain", "/api/unblock-domain"} {
		list := blockList
		if path == "/api/block-domain" {
			list = strings.Replace(blockList, "Old.example.com", "bad.example.com", 1)
		}
		for name, more := range map[string]map[string]any{
			"another account":         {"account": "other/-", "list": "77"},
			"account was not told":    {"account": "", "list": "77"},
			"another list":            {"list": "78"},
			"list is not even a word": {"list": map[string]any{"a": 1}},
		} {
			code, res, sent := send(blockRun(t, list, 200), path, more)
			if code != 409 || res["outcome"] != "not-sent" || !strings.Contains(anyStr(res["error"]), "Press Preview again") || len(sent) != 0 {
				t.Errorf("%s, %s = %d %v, sent %v; want 409 and nothing sent", path, name, code, res, sent)
			}
		}
		// The allowed change sends Infoblox what it sent before either field existed.
		p := blockRun(t, list, 200)
		_, _, before := send(blockRun(t, list, 200), path, nil)
		code, res, after := send(p, path, map[string]any{"account": accountNow(t, p.d), "list": "77"})
		if code != 200 || res["outcome"] != "verified" || !reflect.DeepEqual(before, after) {
			t.Errorf("%s = %d %v\nbefore %v\nafter %v", path, code, res, before, after)
		}
		wrote := 0
		for _, c := range after {
			if strings.HasPrefix(c, "PATCH /api/atcfw/v1/named_lists/77/items ") {
				wrote++
			}
		}
		if wrote != 1 {
			t.Errorf("%s sent %d writes: %v", path, wrote, after)
		}
	}
}

func TestNeverAddEditsStayLocalAndAccountBound(t *testing.T) {
	_, d, hits := lockedTestServer(t)
	d.StateDir = t.TempDir()
	tenant, _ := d.writeIdentity()
	d.Vault.SetWritable(tenant, false)
	h := New(d)
	request := func(method, account, action, site string, want int, sites ...string) {
		t.Helper()
		data, _ := json.Marshal(map[string]string{"tenant": account, "action": action, "site": site})
		r := refReq(method, "/api/lists/never-add", string(data), "")
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		if rr.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, action, rr.Code, want, rr.Body.String())
		}
		if want == 200 {
			var got struct{ Sites []string }
			if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil || got.Sites == nil || strings.Join(got.Sites, ",") != strings.Join(sites, ",") {
				t.Fatalf("want %v, got %s", sites, rr.Body.String())
			}
		}
	}
	legacy, _ := json.Marshal(map[string]any{tenant: map[string]any{"never_add": []string{"Old.Example."}}})
	if err := os.WriteFile(filepath.Join(d.StateDir, "site_lists.json"), legacy, 0600); err != nil {
		t.Fatal(err)
	}
	request("GET", "", "", "", 200, "Old.Example.")
	request("POST", tenant, "remove", "Old.Example.", 200)
	request("POST", tenant, "add", "KEEP.example.com.", 200, "keep.example.com")
	request("POST", tenant, "add", "keep.example.com", 200, "keep.example.com")
	request("POST", "another", "remove", "keep.example.com", 409)
	request("POST", tenant, "add", "not a name", 400)
	request("GET", "", "", "", 200, "keep.example.com")
	request("POST", tenant, "remove", "keep.example.com", 200)
	request("GET", "", "", "", 200)
	if *hits != 0 {
		t.Fatalf("sent %d upstream requests", *hits)
	}
}
