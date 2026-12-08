package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/dashboard"
)

type obj = map[string]any

// comparisonWorld serves paged lists. fail holds "path@offset" reads that 500.
type comparisonWorld struct {
	t     *testing.T
	mu    sync.Mutex
	rows  map[string][]any
	fail  map[string]bool
	calls map[string]int
	query map[string]string
	// global, when set, is the whole dhcp/global reply.
	global any
}

func newComparisonWorld(t *testing.T) *comparisonWorld {
	return &comparisonWorld{t: t, rows: map[string][]any{}, fail: map[string]bool{}, calls: map[string]int{}, query: map[string]string{}}
}

func (c *comparisonWorld) serve(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if r.Method != "GET" {
		c.t.Error("comparison attempted a write")
		w.WriteHeader(405)
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("_offset"))
	key := fmt.Sprintf("%s@%d", r.URL.Path, offset)
	c.calls[key]++
	if f := r.URL.Query().Get("_filter"); f != "" {
		c.query[r.URL.Path] = f
	}
	if c.fail[key] {
		w.WriteHeader(500)
		return
	}
	if r.URL.Path == "/api/ddi/v1/dhcp/global" {
		if c.global != nil {
			_ = json.NewEncoder(w).Encode(c.global)
			return
		}
		var one any = obj{"dhcp_options": []any{}}
		if len(c.rows[r.URL.Path]) > 0 {
			one = c.rows[r.URL.Path][0]
		}
		_ = json.NewEncoder(w).Encode(obj{"result": one})
		return
	}
	all := c.rows[r.URL.Path]
	if offset > len(all) {
		offset = len(all)
	}
	end := min(offset+1000, len(all))
	_ = json.NewEncoder(w).Encode(obj{"results": append([]any{}, all[offset:end]...)})
}

// newTestDeps, not newListsDeps: that one answers inventory reads itself.
func (c *comparisonWorld) mux() *http.ServeMux {
	d, closeSrv := newTestDeps(c.t, http.HandlerFunc(c.serve))
	c.t.Cleanup(closeSrv)
	d.Dashboard = &dashboard.Service{Rest: d.Rest, Cache: cache.New()}
	d.StateDir = c.t.TempDir()
	mux := http.NewServeMux()
	d.registerProtectedRoutes(mux)
	return mux
}

func (c *comparisonWorld) get(url string) obj {
	mux := c.mux()
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest("GET", url, nil))
	if rr.Code != 200 {
		c.t.Fatalf("%s: got %d, want 200", url, rr.Code)
	}
	return decodeBody(c.t, rr)
}

func zoneRow(id, fqdn string) obj {
	return obj{"id": id, "fqdn": fqdn, "view": "dns/view/a", "primary_type": "cloud"}
}

func recordRow(id, zone, label, value string) obj {
	return obj{"id": id, "zone": zone, "name_in_zone": label, "type": "A", "dns_rdata": value}
}

func namesByName(t *testing.T, body obj) map[string]obj {
	t.Helper()
	list, ok := body["names"].([]any)
	if !ok {
		t.Fatalf("no names in %v", body["errors"])
	}
	out := map[string]obj{}
	for _, v := range list {
		m := v.(obj)
		out[strings.ToLower(m["name"].(string))] = m
	}
	if len(out) != len(list) {
		t.Fatal("a name is listed twice")
	}
	return out
}

func recordsOf(m obj) obj { return m["records"].(obj) }

const compareURL = "/api/protected-names/comparison"

func basicWorld(t *testing.T) *comparisonWorld {
	c := newComparisonWorld(t)
	c.rows["/api/ddi/v1/dns/view"] = []any{obj{"id": "dns/view/a", "name": "default-Grid-A"}}
	z := zoneRow("z1", "corp.example.")
	z["tags"] = obj{"nios/grid_name": "Grid-A", "nios/imported": "true"}
	c.rows["/api/ddi/v1/dns/auth_zone"] = []any{z}
	return c
}

func TestProtectedComparisonGroupsNamesAndKeepsThreeStates(t *testing.T) {
	c := basicWorld(t)
	c.rows["/api/ddi/v1/dns/record"] = []any{recordRow("r1", "z1", "Vault", "192.0.2.66"), recordRow("r2", "z1", "mail", "192.0.2.25")}
	body := c.get(compareURL)
	if body["ok"] != true {
		t.Fatalf("clean read must be ok: %v", body["errors"])
	}
	names := namesByName(t, body)
	if len(names) != 211 || body["workbook_rows"] != float64(213) {
		t.Fatalf("want 211 names from 213 rows, got %d, %v", len(names), body["workbook_rows"])
	}
	vault := recordsOf(names["vault"])
	place := vault["places"].([]any)[0].(obj)
	if vault["status"] != "found" || place["grid"] != "Grid-A" || place["view"] != "default-Grid-A" || place["zone"] != "corp.example." || place["value"] != "192.0.2.66" {
		t.Fatalf("lost view, zone or value: %v", vault)
	}
	if got := len(names["mail"]["rows"].([]any)); got != 2 {
		t.Fatalf("mail keeps both workbook rows, got %d", got)
	}
	if recordsOf(names["wpad"])["status"] != "none" || recordsOf(names["_ldap._tcp.dc._msdcs"])["status"] != "none" {
		t.Fatal("a checked name without a record is not found")
	}
	for _, name := range []string{"caa records", "*.svc.cluster.local", "<your ad domain apex>", "_msdcs.<your ad domain>", "time.windows.com", "privatelink.*"} {
		if recordsOf(names[name])["status"] != "not_checked" {
			t.Errorf("%s: want not_checked, got %v", name, recordsOf(names[name])["status"])
		}
	}
	filter := c.query["/api/ddi/v1/dns/record"]
	if strings.Contains(filter, "@") || !strings.Contains(filter, "[*]") {
		t.Fatalf("record filter must drop @ and include wildcards: %s", filter)
	}
}

func TestProtectedComparisonLaterPageFailureIsNotClean(t *testing.T) {
	c := basicWorld(t)
	for i := range 1001 {
		c.rows["/api/ddi/v1/dns/record"] = append(c.rows["/api/ddi/v1/dns/record"], recordRow(fmt.Sprint("r", i), "z1", "vault", "192.0.2.1"))
	}
	c.fail["/api/ddi/v1/dns/record@1000"] = true
	body := c.get(compareURL)
	if body["ok"] != false || len(body["errors"].([]any)) == 0 {
		t.Fatalf("a failed second page must be reported: %v %v", body["ok"], body["errors"])
	}
	names := namesByName(t, body)
	if recordsOf(names["wpad"])["status"] != "unchecked" || recordsOf(names["vault"])["status"] != "unchecked" {
		t.Fatal("affected names must say could not check")
	}
}

func TestProtectedComparisonPagesZonesAndLeavesOutReverseZones(t *testing.T) {
	c := basicWorld(t)
	zones := []any{}
	for i := range 1500 {
		zones = append(zones, zoneRow(fmt.Sprint("z", i), fmt.Sprintf("z%d.example.", i)))
	}
	zones = append(zones, zoneRow("rev4", "2.0.192.IN-ADDR.ARPA."), zoneRow("rev6", "8.b.d.0.ip6.arpa."), zoneRow("like", "notin-addr.arpa."), zoneRow("like2", "ip6.arpa.example."))
	c.rows["/api/ddi/v1/dns/auth_zone"] = zones
	c.rows["/api/ddi/v1/dns/record"] = []any{recordRow("r1", "z1400", "wpad", "192.0.2.1"), recordRow("r2", "rev4", "wpad", "x"), recordRow("r3", "like", "wpad", "192.0.2.2")}
	body := c.get(compareURL)
	if body["zones_checked"] != float64(1502) || body["reverse_zones"] != float64(2) {
		t.Fatalf("want 1502 checked and 2 left out, got %v and %v", body["zones_checked"], body["reverse_zones"])
	}
	places := recordsOf(namesByName(t, body)["wpad"])["places"].([]any)
	if len(places) != 2 {
		t.Fatalf("want the record past 1,000 zones and the lookalike zone, got %v", places)
	}
	if c.calls["/api/ddi/v1/dns/auth_zone@0"] != 1 || c.calls["/api/ddi/v1/dns/auth_zone@1000"] != 1 {
		t.Fatalf("zones must be paged once: %v", c.calls)
	}
}

func TestProtectedComparisonListsWildcardsApart(t *testing.T) {
	c := basicWorld(t)
	c.rows["/api/ddi/v1/dns/record"] = []any{recordRow("r1", "z1", "*", "192.0.2.9")}
	body := c.get(compareURL)
	wild, _ := body["wildcards"].([]any)
	if len(wild) != 1 || wild[0].(obj)["name"] != "*.corp.example" {
		t.Fatalf("wildcard record missing: %v", body["wildcards"])
	}
	if recordsOf(namesByName(t, body)["wpad"])["status"] != "none" {
		t.Fatal("a wildcard is not a record for the name")
	}
}

func opt(code, value string) obj {
	return obj{"type": "option", "option_code": "code/" + code, "option_value": value}
}

func dhcpWorld(t *testing.T) *comparisonWorld {
	c := newComparisonWorld(t)
	c.rows["/api/ddi/v1/dhcp/option_space"] = []any{obj{"id": "v4", "protocol": "ip4"}, obj{"id": "v4b", "protocol": "ip4"}, obj{"id": "v6", "protocol": "ip6"}}
	for _, code := range [][2]string{{"252", "v4"}, {"15", "v4"}, {"66", "v4"}, {"67", "v4"}, {"42", "v4"}} {
		c.rows["/api/ddi/v1/dhcp/option_code"] = append(c.rows["/api/ddi/v1/dhcp/option_code"], obj{"id": "code/" + code[0], "code": json.Number(code[0]), "option_space": code[1], "type": "text"})
	}
	c.rows["/api/ddi/v1/dhcp/option_code"] = append(c.rows["/api/ddi/v1/dhcp/option_code"],
		obj{"id": "code/252b", "code": 252, "option_space": "v4b", "type": "hex"},
		obj{"id": "code/v6-15", "code": 15, "option_space": "v6", "type": "text"})
	return c
}

func TestProtectedDHCPReadsEveryLevel(t *testing.T) {
	c := dhcpWorld(t)
	wpad := []any{opt("252", "http://10.0.0.1/wpad.dat")}
	c.rows["/api/ddi/v1/dhcp/global"] = []any{obj{"dhcp_options": wpad}}
	levels := map[string]string{"dhcp/server": "server profile", "ipam/ip_space": "IP space", "ipam/address_block": "address block", "ipam/subnet": "subnet", "ipam/range": "range", "dhcp/fixed_address": "fixed address"}
	for path := range levels {
		c.rows["/api/ddi/v1/"+path] = []any{obj{"id": path + "/1", "name": "n", "dhcp_options": wpad}}
	}
	c.rows["/api/ddi/v1/dhcp/option_group"] = []any{obj{"id": "group/1", "name": "phones", "dhcp_options": []any{opt("252b", "68:74:74:70"), opt("66", "tftp.corp.example"), opt("67", "boot/x64/pxe.com"), opt("v6-15", "vault.example")}}}
	subnets := []any{}
	for i := range 1001 {
		subnets = append(subnets, obj{"id": fmt.Sprint("s", i), "address": "10.1.0.0", "cidr": 24, "dhcp_options": []any{}})
	}
	subnets[1000] = obj{"id": "s-last", "address": "10.9.0.0", "cidr": 24, "dhcp_options": []any{obj{"type": "group", "group": "group/1"}, opt("15", "corp.example")}}
	c.rows["/api/ddi/v1/ipam/subnet"] = append(subnets, obj{"id": "s-direct", "address": "10.8.0.0", "cidr": 24, "dhcp_options": wpad})
	body := c.get(compareURL + "/dhcp")
	if body["ok"] != true {
		t.Fatalf("clean DHCP read must be ok: %v", body["errors"])
	}
	names := body["names"].(obj)
	where := []string{}
	for _, v := range names["wpad"].([]any) {
		where = append(where, v.(obj)["where"].(string))
	}
	all := strings.Join(where, "|")
	for _, want := range []string{"Global", "server profile n", "IP space n", "address block", "subnet 10.8.0.0/24", "range", "fixed address", "option group phones"} {
		if !strings.Contains(all, want) {
			t.Errorf("missing %q in %s", want, all)
		}
	}
	// 7 levels plus both option spaces of 252, the group option reported once.
	if len(where) != 8 {
		t.Errorf("want 8 places, got %d: %s", len(where), all)
	}
	tftp := names["tftp"].([]any)[0].(obj)
	if tftp["code"] != float64(66) || !strings.Contains(fmt.Sprint(tftp["used_by"]), "10.9.0.0/24") {
		t.Errorf("option group use missing: %v", tftp)
	}
	if names["corp"] == nil {
		t.Error("option 15 first label not matched past 1,000 subnets")
	}
	for _, absent := range []string{"boot", "vault", "pxe"} {
		if names[absent] != nil {
			t.Errorf("%s must not match a boot file path or a DHCPv6 code", absent)
		}
	}
}

func TestProtectedDHCPFailedReadIsReported(t *testing.T) {
	for _, path := range []string{"dhcp/option_code@0", "dhcp/global@0", "ipam/range@0", "ipam/subnet@1000"} {
		c := dhcpWorld(t)
		for i := range 1000 {
			c.rows["/api/ddi/v1/ipam/subnet"] = append(c.rows["/api/ddi/v1/ipam/subnet"], obj{"id": fmt.Sprint("s", i), "dhcp_options": []any{}})
		}
		c.fail["/api/ddi/v1/"+path] = true
		body := c.get(compareURL + "/dhcp")
		if body["ok"] != false || len(body["errors"].([]any)) == 0 {
			t.Errorf("%s: a failed read must not look clean: %v", path, body)
		}
	}
}

func TestProtectedDHCPCachesUntilCheckedAgain(t *testing.T) {
	c := dhcpWorld(t)
	mux := c.mux()
	for _, url := range []string{"/dhcp", "/dhcp", "/dhcp?fresh=1"} {
		mux.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", compareURL+url, nil))
	}
	if got := c.calls["/api/ddi/v1/ipam/subnet@0"]; got != 2 {
		t.Fatalf("want one cached read and one fresh read, got %d reads", got)
	}
}

func TestProtectedDHCPBadShapeIsIncompleteAndNotCached(t *testing.T) {
	cases := map[string]func(c *comparisonWorld){
		"global without result":  func(c *comparisonWorld) { c.global = obj{"results": []any{}} },
		"global without options": func(c *comparisonWorld) { c.global = obj{"result": obj{}} },
		"global options as text": func(c *comparisonWorld) { c.global = obj{"result": obj{"dhcp_options": "x"}} },
		"subnet without options": func(c *comparisonWorld) { c.rows["/api/ddi/v1/ipam/subnet"] = []any{obj{"id": "s"}} },
		"subnet options as object": func(c *comparisonWorld) {
			c.rows["/api/ddi/v1/ipam/subnet"] = []any{obj{"id": "s", "dhcp_options": obj{}}}
		},
		"option that is not an object": func(c *comparisonWorld) {
			c.rows["/api/ddi/v1/ipam/subnet"] = []any{obj{"id": "s", "dhcp_options": []any{"x"}}}
		},
	}
	for name, break_ := range cases {
		c := dhcpWorld(t)
		break_(c)
		mux := c.mux()
		for range 2 {
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, httptest.NewRequest("GET", compareURL+"/dhcp", nil))
			if body := decodeBody(t, rr); body["ok"] != false {
				t.Errorf("%s: looked clean: %v", name, body)
			}
		}
		if got := c.calls["/api/ddi/v1/ipam/range@0"]; got != 2 {
			t.Errorf("%s: an incomplete answer was cached (%d reads)", name, got)
		}
	}
}

func TestProtectedDHCPDecodesHexSearchList(t *testing.T) {
	world := func(value string) obj {
		c := dhcpWorld(t)
		c.rows["/api/ddi/v1/dhcp/option_code"] = append(c.rows["/api/ddi/v1/dhcp/option_code"], obj{"id": "code/119", "code": 119, "option_space": "v4", "type": "hex"})
		c.rows["/api/ddi/v1/ipam/subnet"] = []any{obj{"id": "s", "dhcp_options": []any{opt("119", value)}}}
		return c.get(compareURL + "/dhcp")
	}
	body := world("04:77:70:61:64:07:65:78:61:6d:70:6c:65:00")
	hits, _ := body["names"].(obj)["wpad"].([]any)
	if body["ok"] != true || len(hits) != 1 || hits[0].(obj)["value"] != "wpad.example" {
		t.Fatalf("hex search list missed: %v", body)
	}
	// wpad.corp, then proxy + a pointer back to "corp".
	body = world("0477706164 04636f727000 0570726f7879 c005")
	names := body["names"].(obj)
	if body["ok"] != true || names["wpad"] == nil || names["proxy"] == nil || names["proxy"].([]any)[0].(obj)["value"] != "wpad.corp, proxy.corp" {
		t.Fatalf("compression pointer not followed: %v", body)
	}
	for _, bad := range []string{"04:77:70", "c0:00", "04:77:70:61:64:c0:ff"} {
		if body := world(bad); body["ok"] != false || !strings.Contains(fmt.Sprint(body["errors"]), "119") {
			t.Errorf("%s: unreadable value looked clean: %v", bad, body)
		}
	}
}

func TestProtectedDHCPSaysWhichSystemAHitIsIn(t *testing.T) {
	c := dhcpWorld(t)
	wpad := []any{opt("252", "http://x/wpad.dat")}
	grid := obj{"nios/grid_name": "Grid-A", "nios/imported": "true"}
	c.global = obj{"result": obj{"dhcp_options": wpad}}
	c.rows["/api/ddi/v1/ipam/ip_space"] = []any{obj{"id": "space/g", "tags": grid, "dhcp_options": []any{}}}
	c.rows["/api/ddi/v1/ipam/subnet"] = []any{
		obj{"id": "s1", "name": "own", "tags": grid, "dhcp_options": wpad},
		obj{"id": "s2", "name": "from-space", "space": "space/g", "dhcp_options": wpad},
		obj{"id": "s3", "name": "cloud", "space": "space/c", "dhcp_options": wpad},
	}
	c.rows["/api/ddi/v1/dhcp/fixed_address"] = []any{obj{"id": "f", "name": "fixed", "ip_space": "space/g", "dhcp_options": wpad}}
	c.rows["/api/ddi/v1/dhcp/server"] = []any{obj{"id": "p", "name": "profile", "dhcp_options": wpad}}
	got := map[string]string{}
	for _, v := range c.get(compareURL + "/dhcp")["names"].(obj)["wpad"].([]any) {
		hit := v.(obj)
		got[hit["where"].(string)] = fmt.Sprint(hit["platform"], "/", hit["grid"])
	}
	want := map[string]string{"Global DHCP settings": "/", "DHCP server profile profile": "/", "DHCP subnet own": "nios/Grid-A",
		"DHCP subnet from-space": "nios/Grid-A", "DHCP subnet cloud": "uddi/", "DHCP fixed address fixed": "nios/Grid-A"}
	for where, system := range want {
		if got[where] != system {
			t.Errorf("%s: want %s, got %q", where, system, got[where])
		}
	}
}

func TestProtectedDHCPCacheIsPerAccount(t *testing.T) {
	c := dhcpWorld(t)
	d, closeSrv := newTestDeps(t, c.serve)
	t.Cleanup(closeSrv)
	// One client and one cache, so only the account tells the entries apart.
	service := &dashboard.Service{Rest: d.Rest, Cache: cache.New()}
	c.global = obj{"result": obj{"dhcp_options": []any{opt("252", "http://a/wpad.dat")}}}
	first := service.ProtectedDHCP(context.Background(), "account-a", false)
	c.global = obj{"result": obj{"dhcp_options": []any{}}}
	second := service.ProtectedDHCP(context.Background(), "account-b", false)
	again := service.ProtectedDHCP(context.Background(), "account-a", false)
	if fmt.Sprint(first["names"]) == "map[]" || fmt.Sprint(second["names"]) != "map[]" || fmt.Sprint(again["names"]) != fmt.Sprint(first["names"]) {
		t.Fatalf("accounts share a DHCP answer: a=%v b=%v a=%v", first["names"], second["names"], again["names"])
	}
}
