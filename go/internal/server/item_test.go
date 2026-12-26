package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// A network is looked up by its address and size inside the IP space named,
// and the space's name comes back beside its id.
func TestItemNetworkByCIDRAndSpaceName(t *testing.T) {
	var subnetFilter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		f := r.URL.Query().Get("_filter")
		switch {
		case strings.HasSuffix(r.URL.Path, "/ipam/ip_space") && f == `name=="Corp"`:
			w.Write([]byte(`{"results":[{"id":"ipam/ip_space/s1"}]}`))
		case strings.HasSuffix(r.URL.Path, "/ipam/ip_space"):
			w.Write([]byte(`{"results":[{"id":"ipam/ip_space/s1","name":"Corp"}]}`))
		case strings.HasSuffix(r.URL.Path, "/ipam/subnet"):
			subnetFilter = f
			w.Write([]byte(`{"results":[{"id":"ipam/subnet/n1","address":"10.1.0.0","cidr":24,"name":"dub-wired","space":"ipam/ip_space/s1"}]}`))
		default:
			t.Errorf("unexpected upstream call %s", r.URL)
		}
	})
	defer closeSrv()

	rr := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/item/network?q=10.1.0.0/24&space=Corp", nil)
	req.SetPathValue("kind", "network")
	d.itemGet(rr, req)
	body := decodeBody(t, rr)
	rows, _ := body["rows"].([]any)
	if body["availability"] != "ok" || len(rows) != 1 {
		t.Fatalf("want one ok row, got %+v", body)
	}
	row := rows[0].(map[string]any)
	if row["name"] != "dub-wired" || row["space_name"] != "Corp" {
		t.Fatalf("row = %+v", row)
	}
	for _, want := range []string{`address=="10.1.0.0"`, `cidr==24`, `space=="ipam/ip_space/s1"`} {
		if !strings.Contains(subnetFilter, want) {
			t.Fatalf("subnet filter %q is missing %s", subnetFilter, want)
		}
	}
}

// With an id, that one object is read; nothing is searched by value.
func TestItemZoneByID(t *testing.T) {
	var filter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/dns/auth_zone") {
			filter = r.URL.Query().Get("_filter")
			w.Write([]byte(`{"results":[{"id":"dns/auth_zone/z1","fqdn":"acme.corp.","view":"dns/view/v1"}]}`))
			return
		}
		w.Write([]byte(`{"results":[{"id":"dns/view/v1","name":"default"}]}`))
	})
	defer closeSrv()

	rr := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/item/zone?q=acme.corp&id=dns/auth_zone/z1", nil)
	req.SetPathValue("kind", "zone")
	d.itemGet(rr, req)
	body := decodeBody(t, rr)
	if filter != `id=="dns/auth_zone/z1"` {
		t.Fatalf("filter = %q", filter)
	}
	rows, _ := body["rows"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["view_name"] != "default" {
		t.Fatalf("body = %+v", body)
	}
}

// A zone's own page says its cache times and what is wrong with them, as the
// DNS zone list does, so Overview's "Open zone" lands where a warning is explained.
func TestItemZoneCacheTimes(t *testing.T) {
	var fields string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/dns/auth_zone") {
			fields = r.URL.Query().Get("_fields")
			w.Write([]byte(`{"results":[{"id":"dns/auth_zone/z1","fqdn":"aws.private.","view":"dns/view/v1","zone_authority":{"default_ttl":28800,"negative_ttl":86400,"mname":"ns.example."}}]}`))
			return
		}
		w.Write([]byte(`{"results":[{"id":"dns/view/v1","name":"Internal"}]}`))
	})
	defer closeSrv()

	rr := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/item/zone?id=dns/auth_zone/z1", nil)
	req.SetPathValue("kind", "zone")
	d.itemGet(rr, req)
	if !strings.Contains(fields, "zone_authority") {
		t.Fatalf("_fields = %q, want zone_authority read", fields)
	}
	rows, _ := decodeBody(t, rr)["rows"].([]any)
	row := rows[0].(map[string]any)
	if row["ttl"] != float64(28800) || row["neg_ttl"] != float64(86400) {
		t.Fatalf("row = %+v", row)
	}
	if issues, _ := row["issues"].([]any); len(issues) != 1 || issues[0] != "High Neg-TTL" {
		t.Fatalf("issues = %+v", row["issues"])
	}
	if _, kept := row["zone_authority"]; kept {
		t.Fatalf("zone_authority is passed on whole: %+v", row)
	}
}

// An id of another kind, or a network that is not a CIDR, is refused without
// asking Infoblox anything, and still answers 200.
func TestItemRefusesBadInputWithoutAsking(t *testing.T) {
	called := false
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) { called = true })
	defer closeSrv()
	for _, c := range []struct{ kind, query string }{
		{"network", "q=10.1.0.5"},
		{"network", "id=dns/auth_zone/z1"},
		{"zone", "id=../../x"},
		{"space", "q="},
	} {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/"+c.kind+"?"+c.query, nil)
		req.SetPathValue("kind", c.kind)
		d.itemGet(rr, req)
		if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"availability":"empty"`) {
			t.Fatalf("%s?%s: got %d %s", c.kind, c.query, rr.Code, rr.Body.String())
		}
	}
	if called {
		t.Fatal("upstream was asked about input that was refused")
	}
}

// A site is the site tag on subnets, asked with a tag filter.
func TestItemSiteUsesTagFilter(t *testing.T) {
	var tfilter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/ipam/subnet") {
			tfilter = r.URL.Query().Get("_tfilter")
		}
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()
	rr := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/item/site?q=dublin", nil)
	req.SetPathValue("kind", "site")
	d.itemGet(rr, req)
	if !strings.Contains(tfilter, `site=="dublin"`) || !strings.Contains(rr.Body.String(), `"availability":"ok"`) {
		t.Fatalf("tfilter %q body %s", tfilter, rr.Body.String())
	}
}

// The item route only reads, so the write lock must never refuse it.
func TestItemRouteIsAReadNotAWrite(t *testing.T) {
	rr := &recordingRouter{}
	(&Deps{}).registerItemRoutes(rr)
	if len(rr.patterns) != 1 || rr.patterns[0] != "GET /api/item/{kind}" {
		t.Fatalf("registered %v", rr.patterns)
	}
	if isTenantWrite("/api/item/network") {
		t.Fatal("isTenantWrite says /api/item changes the tenant")
	}
}

// A failed read of the IP space or DNS view name is "Infoblox did not
// answer", never a true "no such network" or "no such zone".
func TestItemScopeReadFailureIsAnErrorNotNotFound(t *testing.T) {
	for _, c := range []struct{ kind, query, scopePath string }{
		{"network", "q=10.1.0.0/24&space=Corp", "/ipam/ip_space"},
		{"zone", "q=acme.corp&view=default", "/dns/view"},
	} {
		for _, status := range []int{429, 503} {
			d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, c.scopePath) {
					w.WriteHeader(status)
					return
				}
				t.Errorf("%s: asked %s after the scope read failed", c.kind, r.URL)
			})
			rr := httptest.NewRecorder()
			req := httptest.NewRequest("GET", "/api/item/"+c.kind+"?"+c.query, nil)
			req.SetPathValue("kind", c.kind)
			d.itemGet(rr, req)
			closeSrv()
			body := decodeBody(t, rr)
			if body["availability"] != "error" {
				t.Fatalf("%s %d: want availability error, got %+v", c.kind, status, body)
			}
			if reason, _ := body["reason"].(string); !strings.Contains(reason, "Infoblox did not answer") {
				t.Fatalf("%s %d: reason %q is not in plain words", c.kind, status, reason)
			}
		}
	}
}

// A site with more networks than one page holds says how many there are, and
// the next page is asked for by offset.
func TestItemPagesByOffsetAndReportsTheTotal(t *testing.T) {
	var offset string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		offset = r.URL.Query().Get("_offset")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"results":[{"id":"ipam/subnet/n51","address":"10.0.51.0","cidr":24}],"total_size":73}`))
	})
	defer closeSrv()
	rr := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/item/site?q=dublin&offset=50", nil)
	req.SetPathValue("kind", "site")
	d.itemGet(rr, req)
	body := decodeBody(t, rr)
	if offset != "50" {
		t.Fatalf("upstream _offset = %q, want 50", offset)
	}
	if body["total"] != float64(73) || body["offset"] != float64(50) {
		t.Fatalf("want total 73 and offset 50, got %+v", body)
	}
	for _, bad := range []string{"-1", "x", "100001"} {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/site?q=dublin&offset="+bad, nil)
		req.SetPathValue("kind", "site")
		offset = "unset"
		d.itemGet(rr, req)
		if offset != "unset" || !strings.Contains(rr.Body.String(), `"availability":"empty"`) {
			t.Fatalf("offset=%s: asked upstream (%q) or answered %s", bad, offset, rr.Body.String())
		}
	}
}

func TestServerAndRecordItems(t *testing.T) {
	for _, c := range []struct{ kind, path, id string }{
		{"server", "/api/infra/v1/detail_hosts", "infra/host/1"},
		{"record", "/api/ddi/v1/dns/record", "dns/record/2"},
	} {
		d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.URL.Path != c.path || r.URL.Query().Get("_filter") != `id=="`+c.id+`"` {
				t.Errorf("unexpected request %s %s", r.Method, r.URL)
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"results":[{"id":"` + c.id + `"}]}`))
		})
		defer closeSrv()
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/"+c.kind+"?id="+c.id, nil)
		req.SetPathValue("kind", c.kind)
		d.itemGet(rr, req)
		if body := decodeBody(t, rr); body["availability"] != "ok" {
			t.Errorf("%s: %v", c.kind, body)
		}
	}
}

// UX round 1, item 3: a server link that carried an id the page cannot read
// opened "that is not the id of a server". With a name given, an unusable id
// is set aside and the server is found by its name.
func TestItemServerBadIDFallsBackToName(t *testing.T) {
	var filter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		filter = r.URL.Query().Get("_filter")
		w.Write([]byte(`{"results":[{"id":"infra/host/7","display_name":"ns2.example.com"}]}`))
	})
	defer closeSrv()
	for _, id := range []string{"Demo-Grid_ns2.example.com_11A447", "infra/host/a:b"} {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/server?q=ns2.example.com&id="+url.QueryEscape(id), nil)
		req.SetPathValue("kind", "server")
		d.itemGet(rr, req)
		body := decodeBody(t, rr)
		rows, _ := body["rows"].([]any)
		if len(rows) != 1 || filter != `(display_name=="ns2.example.com")` {
			t.Fatalf("id %q: filter %q, body %+v", id, filter, body)
		}
	}
}

// Codex review of UX round 1: two servers with one name are told apart by
// address, so a picked one opens instead of the chooser again.
func TestItemServerNameAndAddress(t *testing.T) {
	var filter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		filter = r.URL.Query().Get("_filter")
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()
	get := func(query string) string {
		filter = ""
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/server?"+query, nil)
		req.SetPathValue("kind", "server")
		d.itemGet(rr, req)
		return filter
	}
	if f := get("q=twin&ip=10.0.0.2"); f != `(display_name=="twin") and ip_address=="10.0.0.2"` {
		t.Fatalf("filter = %q", f)
	}
	if f := get("q=twin&ip=not-an-ip"); f != `(display_name=="twin")` {
		t.Fatalf("a bad address was used: %q", f)
	}
}

// Codex review of UX round 1: only a server falls back to its name. A bad
// network, zone or record id is refused, so it never opens another object of
// the same name with its own Edit and Delete.
func TestItemBadIDOfOtherKindsIsRefused(t *testing.T) {
	called := false
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) { called = true })
	defer closeSrv()
	for _, c := range []struct{ kind, query string }{
		{"network", "q=10.0.0.0/24&id=7"},
		{"zone", "q=acme.corp&id=dns/view/v1"},
		{"record", "q=www.acme.corp&id=x"},
		{"space", "q=default&id=x"},
	} {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/item/"+c.kind+"?"+c.query, nil)
		req.SetPathValue("kind", c.kind)
		d.itemGet(rr, req)
		if !strings.Contains(rr.Body.String(), "that is not the id of a") {
			t.Fatalf("%s?%s: got %s", c.kind, c.query, rr.Body.String())
		}
	}
	if called {
		t.Fatal("upstream was asked about an id that was refused")
	}
}

func TestZoneKeys(t *testing.T) {
	for _, tc := range []struct {
		id, reply, want string
		code            int
	}{
		{"dns/auth_zone/a", `{"aggregate_key_statuses":[{"key_id":17,"type":"KSK","status":"INACTIVE","public_key":"omit"}],"host_key_statuses":["omit"]}`, "INACTIVE", 200},
		{"dns/auth_zone/a", `{"aggregate_key_statuses":[]}`, "ok", 200},
		{"dns/auth_zone/a", `{}`, "error", 200},
		{"dns/auth_zone/a", `{}`, "permission", 403},
		{"dns/auth_zone/a", `{}`, "permission", 401},
		{"dns/auth_zone/../a", "", "empty", 0},
		{"dns/view/a", "", "empty", 0},
	} {
		d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
			if tc.code == 0 || r.Method != "GET" || r.URL.Path != "/api/ddi/v1/dns/auth_zone/a/dnssec_key_status" {
				t.Errorf("unexpected request %s %s", r.Method, r.URL)
				return
			}
			w.WriteHeader(tc.code)
			w.Write([]byte(tc.reply))
		})
		r := httptest.NewRequest("GET", "/api/item/zone-keys?id="+tc.id, nil)
		r.SetPathValue("kind", "zone-keys")
		w := httptest.NewRecorder()
		d.itemGet(w, r)
		closeSrv()
		if tc.want == "permission" {
			body := decodeBody(t, w)
			if body["availability"] != "error" || body["status"] != float64(tc.code) || body["reason"] != "You don't have permission to see this. Check the key in Settings." {
				t.Errorf("missing permission details: %v", body)
			}
			continue
		}
		if body := w.Body.String(); !strings.Contains(body, tc.want) || strings.Contains(body, "omit") {
			t.Errorf("want %s without key material, got %s", tc.want, body)
		}
	}
}
