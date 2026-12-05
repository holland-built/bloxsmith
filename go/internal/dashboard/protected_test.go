package dashboard

import (
	"bloxsmith/internal/rest"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

type protectedFake struct {
	ruleDefaults                              bool
	patchReject                               bool
	deleteRace                                bool
	zones, records, policies, lists, internal []any
	writes                                    []string
	fail, malformed                           string
	putCode                                   int
	lostCreate, dropRule, noETag              bool
}

func protectedFixture() *protectedFake {
	return &protectedFake{
		zones: []any{map[string]any{"id": "dns/auth_zone/1", "fqdn": "corp.example.", "view": "office", "primary_type": "cloud"}}, records: []any{}, lists: []any{}, internal: []any{},
		policies: []any{map[string]any{"id": 7, "name": "Office", "is_default": false, "rules": []any{map[string]any{"type": "custom_list", "data": "Allow office", "action": "action_allow", "description": "keep me", "redirect_name": "original"}, map[string]any{"type": "named_feed", "data": "Base", "action": "action_block"}}}},
	}
}

func TestProtectedRecordReadRequestsIdentity(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "dns/record/wpad", "zone": "dns/auth_zone/1", "name_in_zone": "wpad", "source": []any{"DYNAMIC"}}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ddi/v1/dns/record" && !strings.Contains(","+r.URL.Query().Get("_fields")+",", ",id,") {
			_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{map[string]any{"zone": "dns/auth_zone/1", "name_in_zone": "wpad"}}})
			return
		}
		f.handler(w, r)
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
	report := s.ProtectedReport(t.Context(), nil)
	if row := protectedRow(t, report, "wpad.corp.example"); row["state"] != "in_use" {
		t.Fatalf("record identity must be requested: state=%v errors=%v", row["state"], report["errors"])
	}
}
func (f *protectedFake) handler(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if r.Method != "GET" {
		f.writes = append(f.writes, r.Method+" "+p)
	}
	if p == f.fail {
		w.WriteHeader(403)
		return
	}
	if p == f.malformed {
		fmt.Fprint(w, `{"results":`)
		return
	}
	out := func(x any) { _ = json.NewEncoder(w).Encode(map[string]any{"results": x}) }
	if !f.noETag {
		w.Header().Set("ETag", `"v1"`)
	}
	if r.Method == "GET" {
		var rows []any
		switch p {
		case "/api/ddi/v1/dns/auth_zone":
			rows = f.zones
		case "/api/ddi/v1/dns/record":
			rows = f.records
		case atcfw + "/named_lists":
			rows = f.lists
		case atcfw + "/security_policies":
			rows = f.policies
		case atcfw + "/internal_domain_lists":
			rows = f.internal
		default:
			for _, x := range append(append([]any{}, f.lists...), f.policies...) {
				m := asMap(x)
				prefix := "/security_policies/"
				if m["type"] == "custom_list" {
					prefix = "/named_lists/"
				}
				if p == atcfw+prefix+fmt.Sprint(m["id"]) {
					out(m)
					return
				}
			}
			w.WriteHeader(404)
			return
		}
		offset, _ := strconv.Atoi(r.URL.Query().Get("_offset"))
		if offset >= len(rows) {
			out([]any{})
			return
		}
		end := offset + 1000
		if end > len(rows) {
			end = len(rows)
		}
		out(rows[offset:end])
		return
	}
	var b map[string]any
	_ = json.NewDecoder(r.Body).Decode(&b)
	if p == atcfw+"/named_lists" && r.Method == "POST" {
		l := map[string]any{"id": 901, "name": b["name"], "type": "custom_list", "description": b["description"], "items": itemsOf(b["items_described"]), "policies": []any{}}
		f.lists = append(f.lists, l)
		if f.lostCreate {
			w.WriteHeader(503)
			return
		}
		out(l)
		return
	}
	if strings.HasPrefix(p, atcfw+"/security_policies/") && r.Method == "PUT" {
		if r.Header.Get("If-Match") == "" {
			w.WriteHeader(428)
			return
		}
		if f.putCode != 0 {
			w.WriteHeader(f.putCode)
			return
		}
		if f.ruleDefaults {
			for _, r := range asSlice(b["rules"]) {
				m := asMap(r)
				m["default_extra"] = false
				if m["redirect_name"] == nil {
					m["redirect_name"] = ""
				}
				if m["description"] == nil {
					m["description"] = ""
				}
			}
		}
		if f.dropRule {
			b["rules"] = asSlice(b["rules"])[:1]
		}
		for i, x := range f.policies {
			if fmt.Sprint(asMap(x)["id"]) == strings.TrimPrefix(p, atcfw+"/security_policies/") {
				f.policies[i] = b
			}
		}
		out(b)
		return
	}
	for i, x := range f.lists {
		m := asMap(x)
		base := atcfw + "/named_lists/" + fmt.Sprint(m["id"])
		if p == base && r.Method == "DELETE" {
			if f.deleteRace {
				m["items"] = append(asSlice(m["items"]), "customer-added.example")
				if r.Header.Get("If-Match") != "" {
					w.WriteHeader(412)
					return
				}
			}
			f.lists = append(f.lists[:i], f.lists[i+1:]...)
			w.WriteHeader(204)
			return
		}
		if p == base+"/items" && r.Method == "PATCH" {
			if f.patchReject {
				w.WriteHeader(403)
				return
			}
			m["items"] = append(asSlice(m["items"]), itemsOf(b["inserted_items_described"])...)
			out(m)
			return
		}
	}
	w.WriteHeader(500)
}
func (f *protectedFake) service(t *testing.T) *Service {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(f.handler))
	t.Cleanup(srv.Close)
	return &Service{Rest: rest.New(srv.URL, rest.NewAuth("fake", nil))}
}
func protectedBody(names ...string) map[string]any {
	ns := []any{}
	for _, n := range names {
		ns = append(ns, n)
	}
	return map[string]any{"names": ns, "policy_id": 7}
}
func protectedRows(res map[string]any) []map[string]any {
	out := []map[string]any{}
	for _, g := range asSlice(res["groups"]) {
		for _, r := range asSlice(asMap(g)["rows"]) {
			out = append(out, asMap(r))
		}
	}
	return out
}
func protectedRow(t *testing.T, res map[string]any, name string) map[string]any {
	t.Helper()
	for _, r := range protectedRows(res) {
		if r["name"] == name {
			return r
		}
	}
	t.Fatalf("missing row %s: %v", name, res)
	return nil
}
func protectedSaved(dst **ProtectedRecord) func(*ProtectedRecord) error {
	return func(r *ProtectedRecord) error {
		raw, _ := json.Marshal(r)
		var cp ProtectedRecord
		_ = json.Unmarshal(raw, &cp)
		*dst = &cp
		return nil
	}
}
func protectedApplied(t *testing.T, f *protectedFake) (*Service, *ProtectedRecord) {
	t.Helper()
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, st := s.ProtectedPreview(b, "account-a", nil, nil)
	if st != 200 {
		t.Fatalf("preview %d %v", st, pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, st := s.ProtectedApply(b, "account-a", nil, nil, protectedSaved(&rec))
	if st != 200 || res["ok"] != true {
		t.Fatalf("apply %d %v", st, res)
	}
	return s, rec
}

func TestProtected01ReadOnly(t *testing.T) {
	f := protectedFixture()
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if res["ok"] != true || len(f.writes) != 0 {
		t.Fatalf("report %v writes %v", res, f.writes)
	}
}
func TestProtected02Unreadable(t *testing.T) {
	for _, path := range []string{"/api/ddi/v1/dns/auth_zone", "/api/ddi/v1/dns/record", atcfw + "/named_lists", atcfw + "/security_policies"} {
		for _, mode := range []string{"denied", "truncated"} {
			t.Run(path+mode, func(t *testing.T) {
				f := protectedFixture()
				if mode == "denied" {
					f.fail = path
				} else {
					f.malformed = path
				}
				res := f.service(t).ProtectedReport(t.Context(), nil)
				tiles := asMap(res["tiles"])
				if tiles["open"] != nil || tiles["in_use"] != nil {
					t.Fatalf("false healthy tiles: %v", res)
				}
				for _, r := range protectedRows(res) {
					if r["state"] != "unchecked" {
						t.Fatalf("unreadable row %v", r)
					}
				}
			})
		}
	}
}
func TestProtected03CaseAndDot(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "r1", "absolute_name_spec": "WpAd.Corp.Example.", "zone": "dns/auth_zone/1", "source": []any{"DYNAMIC"}, "rdata": map[string]any{"address": "192.0.2.9"}}}
	r := protectedRow(t, f.service(t).ProtectedReport(t.Context(), nil), "wpad.corp.example")
	if r["state"] != "in_use" || !strings.Contains(fmt.Sprint(r["holder"]), "192.0.2.9") {
		t.Fatal(r)
	}
}
func TestProtected04Leftmost(t *testing.T) {
	f := protectedFixture()
	for i, n := range []string{"wpad.sub.corp.example", "mywpad.corp.example", "wpad-old.corp.example"} {
		f.records = append(f.records, map[string]any{"id": fmt.Sprint(i), "absolute_name_spec": n, "zone": "dns/auth_zone/1", "source": []any{"DYNAMIC"}})
	}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if protectedRow(t, res, "wpad.sub.corp.example")["state"] != "in_use" {
		t.Fatal(res)
	}
	for _, r := range protectedRows(res) {
		if strings.HasPrefix(fmt.Sprint(r["name"]), "mywpad") || strings.HasPrefix(fmt.Sprint(r["name"]), "wpad-old") {
			t.Fatal(r)
		}
	}
}
func TestProtected05OwnZones(t *testing.T) {
	f := protectedFixture()
	for _, n := range []string{"2.0.192.in-addr.arpa", "8.b.d.0.1.0.0.2.ip6.arpa", "secondary.example", "forward.example"} {
		typ := "cloud"
		if strings.Contains(n, "secondary") {
			typ = "external"
		}
		z := map[string]any{"id": n, "fqdn": n, "primary_type": typ}
		if strings.Contains(n, "forward") {
			z["type"] = "forward"
		}
		f.zones = append(f.zones, z)
	}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if fmt.Sprint(res["own_domains"]) != "[corp.example]" {
		t.Fatal(res["own_domains"])
	}
}
func TestProtected06Wildcard(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "wild", "name_in_zone": "*", "zone": "dns/auth_zone/1", "source": []any{"STATIC"}, "dns_rdata": "192.0.2.8"}}
	r := protectedRow(t, f.service(t).ProtectedReport(t.Context(), nil), "wpad.corp.example")
	if r["state"] == "open" || !strings.Contains(fmt.Sprint(r["note"]), "Wildcard") {
		t.Fatal(r)
	}
}
func TestProtected07Views(t *testing.T) {
	f := protectedFixture()
	f.zones = append(f.zones, map[string]any{"id": "dns/auth_zone/2", "fqdn": "corp.example", "view": "lab", "primary_type": "cloud"})
	for i := 1; i <= 2; i++ {
		f.records = append(f.records, map[string]any{"id": fmt.Sprint(i), "name_in_zone": "wpad", "zone": fmt.Sprintf("dns/auth_zone/%d", i), "source": []any{"DYNAMIC"}, "dns_rdata": fmt.Sprintf("192.0.2.%d", i)})
	}
	n := 0
	holders := map[string]bool{}
	for _, r := range protectedRows(f.service(t).ProtectedReport(t.Context(), nil)) {
		if r["name"] == "wpad.corp.example" {
			n++
			holders[fmt.Sprint(r["holder"])] = true
			if r["view"] == "" {
				t.Fatal(r)
			}
		}
	}
	if n != 2 || len(holders) != 2 {
		t.Fatalf("rows %d holders %v", n, holders)
	}
}
func TestProtected08ListedIsNotBlocked(t *testing.T) {
	f := protectedFixture()
	s, rec := protectedApplied(t, f)
	res := s.ProtectedReport(t.Context(), rec)
	if asMap(res["tiles"])["blocked"] != nil || res["listed_not_tested"] != 1 || protectedRow(t, res, "wpad.corp.example")["state"] != "listed" {
		t.Fatal(res)
	}
}
func TestProtected09Tiles(t *testing.T) {
	f := protectedFixture()
	res := f.service(t).ProtectedReport(t.Context(), nil)
	tiles := asMap(res["tiles"])
	sum := 0
	for _, k := range []string{"in_use", "open", "blocked", "unchecked"} {
		v, _ := intOf(tiles[k])
		sum += v
	}
	if sum != len(protectedRows(res)) {
		t.Fatalf("tiles %v rows %d", tiles, len(protectedRows(res)))
	}
}
func TestProtected10NeverBlockRealServers(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	for _, n := range []string{"ldap", "sso", "kdc", "ntp", "mail", "wsus", "vpn", "db", "backup"} {
		res, st := s.ProtectedPreview(protectedBody(n+".corp.example"), "account-a", nil, nil)
		if st < 400 {
			t.Fatalf("allowed %s: %v", n, res)
		}
	}
}
func TestProtected11OutsideOwnDomains(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	for _, n := range []string{"proxy", "autodiscover", "ztp", "localhost"} {
		_, st := s.ProtectedPreview(protectedBody(n+".outside.example"), "account-a", nil, nil)
		if st < 400 {
			t.Fatal("allowed", n)
		}
	}
	for _, n := range []string{"wpad", "isatap", "CISCO-CAPWAP-CONTROLLER"} {
		_, st := s.ProtectedPreview(protectedBody(n), "account-a", nil, nil)
		if st != 200 {
			t.Fatal("refused", n, st)
		}
	}
}
func TestProtected12InUseGear(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "r", "name_in_zone": "ztp", "zone": "dns/auth_zone/1", "source": []any{"STATIC"}}}
	_, st := f.service(t).ProtectedPreview(protectedBody("ztp.corp.example"), "account-a", nil, nil)
	if st < 400 {
		t.Fatal("in-use gear allowed")
	}
}
func TestProtected13MissingOrAlteredFingerprint(t *testing.T) {
	for _, fp := range []string{"", "changed"} {
		f := protectedFixture()
		b := protectedBody("wpad.corp.example")
		b["fingerprint"] = fp
		res, st := f.service(t).ProtectedApply(b, "account-a", nil, nil, func(*ProtectedRecord) error { return nil })
		if st != 409 || len(f.writes) > 0 {
			t.Fatalf("%d %v writes %v", st, res, f.writes)
		}
	}
}
func TestProtected14PolicyChanged(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(b, "account-a", nil, nil)
	asMap(f.policies[0])["rules"] = []any{}
	b["fingerprint"] = pre["fingerprint"]
	_, st := s.ProtectedApply(b, "account-a", nil, nil, func(*ProtectedRecord) error { return nil })
	if st != 409 || len(f.writes) > 0 {
		t.Fatal(st, f.writes)
	}
}
func TestProtected15DNSChanged(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	b := protectedBody("ztp.corp.example")
	pre, _ := s.ProtectedPreview(b, "account-a", nil, nil)
	f.records = []any{map[string]any{"id": "new", "name_in_zone": "ztp", "zone": "dns/auth_zone/1", "source": []any{"DYNAMIC"}}}
	b["fingerprint"] = pre["fingerprint"]
	_, st := s.ProtectedApply(b, "account-a", nil, nil, func(*ProtectedRecord) error { return nil })
	if st != 409 || len(f.writes) > 0 {
		t.Fatal(st, f.writes)
	}
}
func TestProtected16AlteredRequest(t *testing.T) {
	for _, change := range []string{"names", "policy_id", "action", "position"} {
		t.Run(change, func(t *testing.T) {
			f := protectedFixture()
			s := f.service(t)
			b := protectedBody("wpad.corp.example")
			pre, _ := s.ProtectedPreview(b, "account-a", nil, nil)
			b["fingerprint"] = pre["fingerprint"]
			switch change {
			case "names":
				b["names"] = []any{"isatap.corp.example"}
			case "policy_id":
				b["policy_id"] = 8
			case "action":
				b["action"] = "action_allow"
			case "position":
				b["position"] = 1
			}
			_, st := s.ProtectedApply(b, "account-a", nil, nil, func(*ProtectedRecord) error { return nil })
			if st != 409 || len(f.writes) > 0 {
				t.Fatal(st, f.writes)
			}
		})
	}
}
func TestProtected17RuleOrderAndReadBack(t *testing.T) {
	f := protectedFixture()
	before := append([]any{}, asSlice(asMap(f.policies[0])["rules"])...)
	protectedApplied(t, f)
	after := asSlice(asMap(f.policies[0])["rules"])
	a, _ := json.Marshal(before)
	b, _ := json.Marshal(after[1:])
	if string(a) != string(b) {
		t.Fatal("rules changed", after)
	}
	f = protectedFixture()
	f.dropRule = true
	s := f.service(t)
	req := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(req, "account-a", nil, nil)
	req["fingerprint"] = pre["fingerprint"]
	res, _ := s.ProtectedApply(req, "account-a", nil, nil, func(*ProtectedRecord) error { return nil })
	if res["ok"] == true {
		t.Fatal("lost rule passed", res)
	}
}
func TestProtected18ForeignList(t *testing.T) {
	f := protectedFixture()
	f.lists = []any{map[string]any{"id": 10, "name": "Bloxsmith protected names", "type": "custom_list", "items": []any{}}}
	_, st := f.service(t).ProtectedPreview(protectedBody("wpad.corp.example"), "account-a", nil, nil)
	if st != 409 || len(f.writes) > 0 {
		t.Fatal(st, f.writes)
	}
}
func TestProtected19NeverAdd(t *testing.T) {
	f := protectedFixture()
	s := f.service(t)
	b := protectedBody("wpad.corp.example", "isatap.corp.example")
	pre, st := s.ProtectedPreview(b, "account-a", nil, []string{"wpad.corp.example"})
	if st != 200 || len(asSlice(pre["dropped"])) != 1 || !strings.Contains(fmt.Sprint(pre["dropped"]), "not blocked") {
		t.Fatal(st, pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, st := s.ProtectedApply(b, "account-a", nil, []string{"wpad.corp.example"}, protectedSaved(&rec))
	if st != 200 || res["ok"] != true || strings.Contains(fmt.Sprint(asMap(f.lists[0])["items"]), "wpad") {
		t.Fatal(st, res)
	}
}
func TestProtected20PreviewWarnings(t *testing.T) {
	f := protectedFixture()
	f.internal = []any{map[string]any{"id": 1, "name": "Internal bypass", "internal_domains": []any{"corp.example"}}}
	pre, st := f.service(t).ProtectedPreview(protectedBody("wpad.corp.example"), "account-a", nil, nil)
	pol := asMap(pre["policy"])
	warnings := fmt.Sprint(pre["warnings"])
	if st != 200 || len(asSlice(pol["before"])) != 2 || len(asSlice(pol["after"])) != 3 || !strings.Contains(warnings, "registering") || !strings.Contains(warnings, "Allow office") || !strings.Contains(warnings, "Internal bypass") || !strings.Contains(warnings, "beneath") {
		t.Fatal(pre)
	}
}
func TestProtected21ListLimit(t *testing.T) {
	f := protectedFixture()
	for i := 0; i < 100; i++ {
		f.lists = append(f.lists, map[string]any{"id": i + 1, "type": "custom_list", "name": fmt.Sprint(i)})
	}
	pre, st := f.service(t).ProtectedPreview(protectedBody("wpad.corp.example"), "account-a", nil, nil)
	if st != 409 || len(f.writes) > 0 || !strings.Contains(fmt.Sprint(pre["error"]), "100") {
		t.Fatal(st, pre)
	}
}
func TestProtected22LostCreate(t *testing.T) {
	f := protectedFixture()
	f.lostCreate = true
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(b, "account-a", nil, nil)
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, _ := s.ProtectedApply(b, "account-a", nil, nil, protectedSaved(&rec))
	if res["outcome"] != "unknown" || !strings.Contains(fmt.Sprint(res["error"]), "look for") {
		t.Fatal(res)
	}
	n := len(f.writes)
	s.ProtectedApply(b, "account-a", rec, nil, protectedSaved(&rec))
	if len(f.writes) != n || len(f.lists) != 1 {
		t.Fatal("retry created list", f.writes)
	}
}
func TestProtected23PartialRecorded(t *testing.T) {
	f := protectedFixture()
	f.putCode = 400
	s := f.service(t)
	b := protectedBody("wpad.corp.example")
	pre, _ := s.ProtectedPreview(b, "account-a", nil, nil)
	b["fingerprint"] = pre["fingerprint"]
	var rec *ProtectedRecord
	res, _ := s.ProtectedApply(b, "account-a", nil, nil, protectedSaved(&rec))
	if res["outcome"] != "partial" || rec == nil || rec.ListID != 901 || !rec.Made {
		t.Fatal(res, rec)
	}
}
func TestProtected26OwnedAccountOnly(t *testing.T) {
	for _, change := range []string{"account", "made"} {
		f := protectedFixture()
		s, rec := protectedApplied(t, f)
		if change == "account" {
			rec.Account = "other"
		} else {
			rec.Made = false
		}
		n := len(f.writes)
		_, st := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
		if st != 409 || len(f.writes) != n {
			t.Fatal(st, f.writes)
		}
	}
}
func TestProtected27UndoOrderAndOtherPolicy(t *testing.T) {
	for _, used := range []bool{false, true} {
		f := protectedFixture()
		s, rec := protectedApplied(t, f)
		if used {
			f.policies = append(f.policies, map[string]any{"id": 8, "name": "Other", "rules": []any{map[string]any{"type": "custom_list", "data": "Bloxsmith protected names", "action": "action_block"}}})
		}
		pre, st := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
		if st != 200 {
			t.Fatal(pre)
		}
		f.writes = nil
		res, st := s.ProtectedUndo(map[string]any{"dry": false, "fingerprint": pre["fingerprint"]}, "account-a", rec, protectedSaved(&rec))
		if st != 200 || len(f.writes) == 0 || !strings.HasPrefix(f.writes[0], "PUT ") {
			t.Fatal(st, res, f.writes)
		}
		if used {
			if len(f.lists) != 1 || !strings.Contains(fmt.Sprint(res), "still used") {
				t.Fatal(res)
			}
		} else if len(f.lists) != 0 || !strings.HasPrefix(f.writes[1], "DELETE ") {
			t.Fatal(res, f.writes)
		}
	}
}
func TestProtected28ChangedObjects(t *testing.T) {
	for _, change := range []string{"list", "rule"} {
		f := protectedFixture()
		s, rec := protectedApplied(t, f)
		if change == "list" {
			asMap(f.lists[0])["name"] = "Renamed"
		} else {
			asMap(asSlice(asMap(f.policies[0])["rules"])[0])["action"] = "action_allow"
		}
		n := len(f.writes)
		res, st := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
		if st != 409 || len(f.writes) != n || !strings.Contains(fmt.Sprint(res["error"]), "changed, check in Infoblox") {
			t.Fatal(st, res)
		}
	}
}
func TestProtected29UndoStale(t *testing.T) {
	for _, change := range []string{"list", "policy"} {
		f := protectedFixture()
		s, rec := protectedApplied(t, f)
		pre, _ := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
		if change == "list" {
			asMap(f.lists[0])["items"] = []any{"different.example"}
		} else {
			asMap(f.policies[0])["description"] = "changed"
		}
		n := len(f.writes)
		_, st := s.ProtectedUndo(map[string]any{"dry": false, "fingerprint": pre["fingerprint"]}, "account-a", rec, protectedSaved(&rec))
		if st != 409 || len(f.writes) != n {
			t.Fatal(st, f.writes)
		}
	}
}
func TestProtected30UndoKeepsRulesAndIsIdempotent(t *testing.T) {
	f := protectedFixture()
	raw, _ := json.Marshal(asMap(f.policies[0])["rules"])
	s, rec := protectedApplied(t, f)
	pre, _ := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
	res, st := s.ProtectedUndo(map[string]any{"dry": false, "fingerprint": pre["fingerprint"]}, "account-a", rec, protectedSaved(&rec))
	if st != 200 || res["ok"] != true {
		t.Fatal(st, res)
	}
	after, _ := json.Marshal(asMap(f.policies[0])["rules"])
	if string(raw) != string(after) {
		t.Fatal(string(after))
	}
	n := len(f.writes)
	res, st = s.ProtectedUndo(map[string]any{"dry": false}, "account-a", rec, protectedSaved(&rec))
	if st != 200 || res["outcome"] != "already gone" || len(f.writes) != n {
		t.Fatal(st, res)
	}
}

func TestProtected31DemoCleanupOwnIDs(t *testing.T) {
	d := NewProtectedDemo("account-a", "person-a")
	d.records = append(d.records, map[string]any{"id": "pre-existing", "name_in_zone": "wpad", "zone": "demo-zone", "source": []any{"STATIC"}, "dns_rdata": "192.0.2.1"})
	d.Action("plant")
	d.Action("reset")
	if len(d.records) != 1 || asMap(d.records[0])["id"] != "pre-existing" {
		t.Fatal(d.records)
	}
	other := NewProtectedDemo("account-b", "person-a")
	other.Action("plant")
	d.Action("reset")
	if len(other.records) != 1 {
		t.Fatal("reset crossed accounts")
	}
}
func TestProtected32DemoDocumentationAddress(t *testing.T) {
	a := NewProtectedDemo("account-a", "person-a")
	b := NewProtectedDemo("account-a", "person-b")
	a.Action("plant")
	if a.zone == b.zone || !strings.HasSuffix(a.zone, ".example") || len(a.records) != 1 || asMap(a.records[0])["dns_rdata"] != "192.0.2.66" {
		t.Fatal(a.zone, b.zone, a.records)
	}
}
func TestProtected33DemoNeverDefault(t *testing.T) {
	d := NewProtectedDemo("account-a", "person-a")
	b := protectedBody("wpad." + d.zone)
	b["policy_id"] = 1
	if res, st := d.Preview(b); st < 400 {
		t.Fatal(res)
	}
	b["policy_id"] = 7
	pre, st := d.Preview(b)
	if st != 200 {
		t.Fatal(pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	res, st := d.Apply(b)
	if st != 200 || res["test_lookup"] != "blocked" {
		t.Fatal(st, res)
	}
	if len(asSlice(asMap(d.policies[0])["rules"])) != 0 {
		t.Fatal("default policy changed")
	}
}

func TestProtected02MissingPolicyRules(t *testing.T) {
	f := protectedFixture()
	delete(asMap(f.policies[0]), "rules")
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if res["ok"] == true || asMap(res["tiles"])["open"] != nil {
		t.Fatal("missing rules reported as healthy", res["tiles"])
	}
}
func TestProtected02UnlistedListItems(t *testing.T) {
	f := protectedFixture()
	f.lists = []any{map[string]any{"id": 90, "name": "Already blocks", "type": "custom_list", "item_count": 1}}
	asMap(f.policies[0])["rules"] = []any{map[string]any{"type": "custom_list", "data": "Already blocks", "action": "action_block"}}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if res["ok"] == true || asMap(res["tiles"])["open"] != nil {
		t.Fatal("unreadable list items reported as open", res["tiles"])
	}
}
func TestProtected02PagesAndRepeatedIDs(t *testing.T) {
	f := protectedFixture()
	for i := 0; i < 1001; i++ {
		f.records = append(f.records, map[string]any{"id": fmt.Sprint(i), "name_in_zone": "ordinary", "zone": "dns/auth_zone/1", "source": []any{"STATIC"}})
	}
	f.records[1000] = map[string]any{"id": "last", "name_in_zone": "wpad", "zone": "dns/auth_zone/1", "source": []any{"DYNAMIC"}}
	s := f.service(t)
	if protectedRow(t, s.ProtectedReport(t.Context(), nil), "wpad.corp.example")["state"] != "in_use" {
		t.Fatal("last page missed")
	}
	f.records[1000] = f.records[0]
	res := s.ProtectedReport(t.Context(), nil)
	if res["ok"] == true {
		t.Fatal("repeated id accepted")
	}
}
func TestProtected17NoETagNoWrite(t *testing.T) {
	f := protectedFixture()
	f.noETag = true
	pre, st := f.service(t).ProtectedPreview(protectedBody("wpad.corp.example"), "account-a", nil, nil)
	if st < 400 || len(f.writes) > 0 {
		t.Fatal(st, pre)
	}
}
func TestProtected18OwnedListCanBeReused(t *testing.T) {
	f := protectedFixture()
	s, rec := protectedApplied(t, f)
	b := protectedBody("isatap.corp.example")
	pre, st := s.ProtectedPreview(b, "account-a", rec, nil)
	if st != 200 {
		t.Fatal(st, pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	res, st := s.ProtectedApply(b, "account-a", rec, nil, protectedSaved(&rec))
	if st != 200 || res["ok"] != true || len(f.lists) != 1 || len(asSlice(asMap(f.lists[0])["items"])) != 2 || len(asSlice(asMap(f.policies[0])["rules"])) != 3 {
		t.Fatal(st, res)
	}
}

func TestProtected06NestedWildcardAndHandBuiltName(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "wild", "name_in_zone": "*.sub", "zone": "dns/auth_zone/1", "source": []any{"STATIC"}, "dns_rdata": "192.0.2.8"}}
	s := f.service(t)
	r := protectedRow(t, s.ProtectedReport(t.Context(), nil), "wpad.sub.corp.example")
	if r["state"] != "owned" {
		t.Fatal(r)
	}
	_, st := s.ProtectedPreview(protectedBody("ztp.deeper.sub.corp.example"), "account-a", nil, nil)
	if st < 400 {
		t.Fatal("hand-built name under an occupied wildcard was allowed")
	}
}

func TestProtected23RejectedUpdateKeepsUndo(t *testing.T) {
	f := protectedFixture()
	s, rec := protectedApplied(t, f)
	b := protectedBody("isatap.corp.example")
	pre, st := s.ProtectedPreview(b, "account-a", rec, nil)
	if st != 200 {
		t.Fatal(pre)
	}
	b["fingerprint"] = pre["fingerprint"]
	f.patchReject = true
	res, _ := s.ProtectedApply(b, "account-a", rec, nil, protectedSaved(&rec))
	if res["ok"] == true {
		t.Fatal(res)
	}
	pre, st = s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
	if st != 200 {
		t.Fatalf("rejected update broke Undo: %d %v", st, pre)
	}
}
func TestProtected18MissingOwnedListRefusesNewCreation(t *testing.T) {
	for _, mode := range []string{"deleted", "renamed"} {
		f := protectedFixture()
		s, rec := protectedApplied(t, f)
		if mode == "deleted" {
			f.lists = []any{}
		} else {
			asMap(f.lists[0])["name"] = "Renamed"
		}
		asMap(f.policies[0])["rules"] = []any{}
		n := len(f.writes)
		res, st := s.ProtectedPreview(protectedBody("isatap.corp.example"), "account-a", rec, nil)
		if st != 409 || len(f.writes) != n {
			t.Fatal(mode, st, res)
		}
	}
}
func TestProtected16MovedRuleRefusesReuse(t *testing.T) {
	f := protectedFixture()
	s, rec := protectedApplied(t, f)
	pol := asMap(f.policies[0])
	rules := asSlice(pol["rules"])
	pol["rules"] = append(rules[1:], rules[0])
	res, st := s.ProtectedPreview(protectedBody("isatap.corp.example"), "account-a", rec, nil)
	if st != 409 {
		t.Fatal("rule no longer at top", st, res)
	}
}

func TestProtected29ListChangesDuringDelete(t *testing.T) {
	f := protectedFixture()
	s, rec := protectedApplied(t, f)
	pre, st := s.ProtectedUndo(map[string]any{"dry": true}, "account-a", rec, protectedSaved(&rec))
	if st != 200 {
		t.Fatal(pre)
	}
	f.deleteRace = true
	res, st := s.ProtectedUndo(map[string]any{"dry": false, "fingerprint": pre["fingerprint"]}, "account-a", rec, protectedSaved(&rec))
	if res["ok"] == true || len(f.lists) != 1 || !strings.Contains(fmt.Sprint(asMap(f.lists[0])["items"]), "customer-added") {
		t.Fatal("concurrent list edit was deleted", st, res)
	}
}

func TestProtected19AllDroppedNamesAreReturned(t *testing.T) {
	f := protectedFixture()
	res, _ := f.service(t).ProtectedPreview(protectedBody("wpad.corp.example"), "account-a", nil, []string{"wpad.corp.example"})
	if res["ok"] != false || len(asSlice(res["dropped"])) != 1 || !strings.Contains(fmt.Sprint(res["dropped"]), "not blocked") {
		t.Fatal(res)
	}
}
func TestProtected02TruncatedListItems(t *testing.T) {
	f := protectedFixture()
	f.lists = []any{map[string]any{"id": 90, "name": "Already blocks", "type": "custom_list", "item_count": 2, "items": []any{"isatap"}}}
	asMap(f.policies[0])["rules"] = []any{map[string]any{"type": "custom_list", "data": "Already blocks", "action": "action_block"}}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if res["ok"] == true || asMap(res["tiles"])["open"] != nil {
		t.Fatal("truncated list reported as open", res["tiles"])
	}
}

func TestProtected02RecordWithoutZone(t *testing.T) {
	f := protectedFixture()
	f.records = []any{map[string]any{"id": "r", "absolute_name_spec": "wpad.corp.example", "source": []any{"DYNAMIC"}}}
	res := f.service(t).ProtectedReport(t.Context(), nil)
	if res["ok"] == true || asMap(res["tiles"])["open"] != nil {
		t.Fatal("record without a zone was silently skipped", res["tiles"])
	}
}
