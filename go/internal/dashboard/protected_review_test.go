package dashboard

import (
	"bloxsmith/internal/rest"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestReview1UnrelatedChangesDoNotStale(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(b, "acct", nil, nil)
	f.records = append(f.records, map[string]any{"id": "other", "zone": "dns/auth_zone/1", "name_in_zone": "printer", "source": []any{"STATIC"}})
	f.zones = append(f.zones, map[string]any{"id": "other-zone", "fqdn": "other.example", "primary_type": "cloud"})
	f.policies = append(f.policies, map[string]any{"id": 8, "name": "Other", "rules": []any{}})
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, st := s.ProtectedApply(b, "acct", nil, nil, protectedSaved(&rec))
	if st != 200 {
		t.Fatalf("unrelated change refused: %d %v", st, res)
	}
}
func TestReview2RuleDefaultsRoundTrip(t *testing.T) {
	f := protectedFixture()
	f.ruleDefaults = true
	original := asSlice(asMap(f.policies[0])["rules"])
	original = append(original, map[string]any{"type": "tag", "action": "action_allow", "tags": []any{"office"}, "tag_scope": "all", "vendor_field": "keep"})
	asMap(f.policies[0])["rules"] = original
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(b, "acct", nil, nil)
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, st := s.ProtectedApply(b, "acct", nil, nil, protectedSaved(&rec))
	if st != 200 {
		t.Fatalf("apply defaults: %d %v", st, res)
	}
	for i, r := range original {
		for k, v := range asMap(r) {
			if protectedHash(asMap(asSlice(asMap(f.policies[0])["rules"])[i+1])[k]) != protectedHash(v) {
				t.Fatalf("field lost: %s", k)
			}
		}
	}
	pre, st = s.ProtectedUndo(map[string]any{}, "acct", rec, protectedSaved(&rec))
	if st != 200 {
		t.Fatal(pre)
	}
	res, st = s.ProtectedUndo(map[string]any{"dry": false, "fingerprint": pre["fingerprint"]}, "acct", rec, protectedSaved(&rec))
	if st != 200 {
		t.Fatal(res)
	}
}
func TestReview3RecordQuery(t *testing.T) {
	f := protectedFixture()
	var query url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ddi/v1/dns/record" {
			query = r.URL.Query()
		}
		f.handler(w, r)
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
	s.ProtectedReport(t.Context(), nil)
	if !strings.Contains(query.Get("_filter"), "wpad|isatap") || !strings.Contains(query.Get("_filter"), "[*]") || query.Get("_fields") != "id,name_in_zone,zone,view,type,source,rdata,dns_rdata,absolute_name_spec" {
		t.Fatalf("unbounded query: %v", query)
	}
}
func TestReview3FilterIncludesNestedRecordsAndWildcards(t *testing.T) {
	f := protectedFixture()
	f.zones = append(f.zones, map[string]any{"id": "delegated", "fqdn": "wpad.delegated.example", "primary_type": "cloud"})
	f.records = []any{
		map[string]any{"id": "apex", "zone": "delegated", "name_in_zone": "@", "source": []any{"DYNAMIC"}},
		map[string]any{"id": "nested", "zone": "dns/auth_zone/1", "name_in_zone": "WpAd.branch", "source": []any{"DYNAMIC"}},
		map[string]any{"id": "wild", "zone": "dns/auth_zone/1", "name_in_zone": "*.warehouse", "source": []any{"STATIC"}},
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/ddi/v1/dns/record" {
			f.handler(w, r)
			return
		}
		filter := r.URL.Query().Get("_filter")
		match, err := regexp.Compile("(?i)" + strings.TrimSuffix(strings.TrimPrefix(filter, `name_in_zone~"`), `"`))
		if err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		filtered := *f
		filtered.records = []any{}
		for _, item := range f.records {
			if match.MatchString(protectedText(asMap(item)["name_in_zone"])) {
				filtered.records = append(filtered.records, item)
			}
		}
		filtered.handler(w, r)
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
	report := s.ProtectedReport(t.Context(), nil)
	found := false
	for _, row := range protectedRows(report) {
		if row["name"] == "wpad.branch.corp.example" && row["state"] == "in_use" {
			found = true
		}
	}
	if !found {
		t.Error("the report missed a nested protected record")
	}
	if row := protectedRow(t, report, "wpad.delegated.example"); row["state"] != "in_use" {
		t.Fatal(row)
	}
	preview, status := s.ProtectedPreview(protectedBody("ztp.warehouse.corp.example"), "acct", nil, nil)
	if status != 400 {
		t.Errorf("the nested wildcard must prevent blocking a name in use, got %d %v", status, preview)
	}
}

func TestReview35LargeReport(t *testing.T) {
	f := protectedFixture()
	f.zones = nil
	for i := 0; i < 500; i++ {
		f.zones = append(f.zones, map[string]any{"id": fmt.Sprint(i), "fqdn": fmt.Sprintf("z%d.example", i), "primary_type": "cloud"})
	}
	for i := 0; i < 20000; i++ {
		f.records = append(f.records, map[string]any{"id": fmt.Sprint(i), "zone": fmt.Sprint(i % 500), "name_in_zone": "printer", "source": []any{"STATIC"}})
	}
	start := time.Now()
	res := (protectedSnapshot{zones: f.zones, records: f.records, policies: f.policies}).report(nil)
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Errorf("report took %s (limit 2s)", elapsed)
	}
	rows := protectedRows(res)
	if len(rows) > 50 {
		t.Errorf("got %d rows, want at most 50", len(rows))
	}
	for _, r := range rows {
		if r["label"] == "wpad" && r["state"] == "open" {
			if r["state_text"] != "Open in 500 domains" {
				t.Errorf("aggregate: %v", r["state_text"])
			}
			return
		}
	}
	t.Error("missing open wpad row")
}
func TestReview5LargeSelection(t *testing.T) {
	f := protectedFixture()
	names := []string{}
	for i := 0; i < 500; i++ {
		f.zones = append(f.zones, map[string]any{"id": fmt.Sprint(i), "fqdn": fmt.Sprintf("z%d.example", i), "primary_type": "cloud"})
		for _, n := range []string{"wpad", "isatap", "localhost", "broadcasthost"} {
			names = append(names, fmt.Sprintf("%s.z%d.example", n, i))
		}
	}
	res, st := f.service(t).ProtectedPreview(protectedBody(names...), "acct", nil, nil)
	if st != 200 {
		t.Fatal(st, res)
	}
}
func TestReview6BareAndListedCounts(t *testing.T) {
	f := protectedFixture()
	f.lists = []any{map[string]any{"id": 1, "name": "Blocked", "type": "custom_list", "items": []any{"wpad.corp.example"}}}
	asMap(f.policies[0])["rules"] = []any{map[string]any{"type": "custom_list", "data": "Blocked", "action": "action_block"}}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	bare := 0
	opens := 0
	for _, r := range protectedRows(res) {
		if r["zone"] == "" {
			bare++
			if !protectedOutside(strings.ToLower(protectedText(r["label"]))) || r["preticked"] == true || r["state"] == "open" || !strings.Contains(protectedText(r["note"]), "not tested") {
				t.Errorf("invalid bare row: %v", r)
			}
		}
		if r["state"] == "open" {
			opens++
		}
	}
	if bare != 3 || asMap(res["tiles"])["open"] != opens {
		t.Errorf("bare=%d open tile=%v actual=%d", bare, asMap(res["tiles"])["open"], opens)
	}
}
func TestReview7RecoverCreate(t *testing.T) {
	for _, mode := range []string{"landed", "absent", "foreign", "generic description", "different"} {
		t.Run(mode, func(t *testing.T) {
			f := protectedFixture()
			f.lostCreate = true
			s := f.service(t)
			b := protectedBody("wpad.corp.example")
			pre, _ := s.ProtectedPreview(b, "acct", nil, nil)
			b["fingerprint"] = pre["fingerprint"]
			var rec *ProtectedRecord
			s.ProtectedApply(b, "acct", nil, nil, protectedSaved(&rec))
			switch mode {
			case "absent":
				f.lists = nil
			case "foreign":
				asMap(f.lists[0])["description"] = "Customer"
			case "generic description":
				asMap(f.lists[0])["description"] = "Made by Bloxsmith"
			case "different":
				asMap(f.lists[0])["items"] = []any{"other.example"}
			}
			pre, st := s.ProtectedPreview(b, "acct", rec, nil)
			if mode == "landed" || mode == "absent" {
				if st != 200 || rec.Pending {
					t.Fatalf("not recovered: %d %v", st, pre)
				}
			} else if st != 409 {
				t.Fatal("unsafe adoption", pre)
			}
		})
	}
}
func TestReview8ViewAndLease(t *testing.T) {
	f := protectedFixture()
	asMap(f.zones[0])["view"] = "dns/view/1"
	f.records = []any{map[string]any{"id": "a", "zone": "dns/auth_zone/1", "name_in_zone": "wpad", "type": "A", "source": []any{"DYNAMIC"}, "rdata": map[string]any{"address": "192.0.2.7"}}, map[string]any{"id": "txt", "zone": "dns/auth_zone/1", "name_in_zone": "wpad", "type": "TXT", "source": []any{"DYNAMIC"}, "dns_rdata": "secret-dhcid"}}
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/ddi/v1/dns/view":
			fmt.Fprint(w, `{"results":[{"id":"dns/view/1","name":"Office"}]}`)
		case "/api/ddi/v1/dhcp/lease":
			calls++
			if r.URL.Query().Get("_filter") != `address=="192.0.2.7"` {
				t.Error(r.URL.RawQuery)
			}
			fmt.Fprint(w, `{"results":[{"hostname":"LAPTOP-7","address":"192.0.2.7"}]}`)
		default:
			f.handler(w, r)
		}
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
	row := protectedRow(t, s.ProtectedReport(t.Context(), nil), "wpad.corp.example")
	if row["view"] != "Office" || !strings.Contains(protectedText(row["holder"]), "LAPTOP-7, 192.0.2.7") || strings.Contains(protectedText(row["holder"]), "secret-dhcid") || calls != 1 {
		t.Fatalf("row=%v lease calls=%d", row, calls)
	}
}
func TestReview9ZoneErrorOnce(t *testing.T) {
	f := protectedFixture()
	f.zones = []any{map[string]any{"id": "a"}, map[string]any{"id": "b"}}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if len(res["errors"].([]string)) != 1 {
		t.Fatal(res["errors"])
	}
}

func TestReviewReportKeepsDeviceWhenListed(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "holder", "zone": "dns/auth_zone/1", "name_in_zone": "wpad", "type": "A", "source": []any{"DYNAMIC"}, "rdata": map[string]any{"address": "192.0.2.7"}}}
	f.lists = []any{map[string]any{"id": 901, "type": "custom_list", "name": ProtectedListName, "items": []any{"wpad.corp.example"}}}
	asMap(f.policies[0])["rules"] = []any{protectedRule()}
	report := f.service(t).ProtectedReport(t.Context(), nil)
	row := protectedRow(t, report, "wpad.corp.example")
	if row["state"] != "in_use" || row["holder"] != "192.0.2.7" || row["preticked"] != false || !strings.Contains(protectedText(row["note"]), "not tested") {
		t.Fatal(row)
	}
	if asMap(report["tiles"])["in_use"] != 1 || report["listed_not_tested"] != 1 {
		t.Fatal(report["tiles"], report["listed_not_tested"])
	}
}

func TestReviewDemoDoesNotRestoreUndoneNames(t *testing.T) {
	d := NewProtectedDemo("account", "owner")
	apply := func(label string) {
		t.Helper()
		body := protectedBody(label + "." + d.zone)
		preview, status := d.Preview(body)
		if status != 200 {
			t.Fatal(status, preview)
		}
		body["fingerprint"] = preview["fingerprint"]
		if result, status := d.Apply(body); status != 200 {
			t.Fatal(status, result)
		}
	}
	apply("wpad")
	undo, _ := d.Undo(map[string]any{"dry": true})
	if result, status := d.Undo(map[string]any{"dry": false, "fingerprint": undo["fingerprint"]}); status != 200 {
		t.Fatal(status, result)
	}
	apply("isatap")
	if d.lookup("wpad."+d.zone) != "answered" {
		t.Fatal("applying isatap restored the previously removed wpad block")
	}
}

func TestReviewSlowLeaseKeepsDeviceAddress(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "device", "zone": "dns/auth_zone/1", "name_in_zone": "wpad", "type": "A", "source": []any{"DYNAMIC"}, "rdata": map[string]any{"address": "192.0.2.7"}}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/ddi/v1/dhcp/lease" {
			f.handler(w, r)
			return
		}
		select {
		case <-r.Context().Done():
		case <-time.After(4 * time.Second):
			fmt.Fprint(w, `{"results":[]}`)
		}
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
	start := time.Now()
	report := s.ProtectedReport(t.Context(), nil)
	if elapsed := time.Since(start); elapsed > 3*time.Second {
		t.Errorf("the report waited %s for an optional device name", elapsed)
	}
	if row := protectedRow(t, report, "wpad.corp.example"); row["state"] != "in_use" || row["holder"] != "192.0.2.7" {
		t.Fatal(row)
	}
}

func TestReviewDemoReportsBlockedBareName(t *testing.T) {
	d := NewProtectedDemo("account", "owner")
	body := protectedBody("wpad")
	preview, status := d.Preview(body)
	if status != 200 {
		t.Fatal(status, preview)
	}
	body["fingerprint"] = preview["fingerprint"]
	if result, status := d.Apply(body); status != 200 || result["test_lookup"] != "blocked" {
		t.Fatal(status, result)
	}
	report := d.Report()
	if row := protectedRow(t, report, "wpad"); row["state"] != "blocked" {
		t.Fatal(row)
	}
}
