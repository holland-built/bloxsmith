package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// Fake rows shaped like the live detail_hosts and dhcp/ha_group reads
// (field and tag names checked against the live tenant on 2026-11-06).
func bpHost(name, status string, tags map[string]any) map[string]any {
	return map[string]any{"display_name": name, "composite_status": status, "tags": tags}
}

func nios(grid, gmIP, role, oid string, extra map[string]any) map[string]any {
	t := map[string]any{"host/grid_name": grid, "host/gridmaster_ip": gmIP, "host/nios_role": role, "host/physical_oid": oid, "host/ha_pair": "false"}
	for k, v := range extra {
		t[k] = v
	}
	return t
}

func bpService(t *testing.T, hosts []map[string]any, hostsTotal any, ha []map[string]any, haStatus int) *Service {
	t.Helper()
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/infra/v1/detail_hosts"):
			if hostsTotal == nil {
				writeResults(w, hosts)
				return
			}
			writeResultsWithPage(w, hosts, map[string]any{"total_size": hostsTotal})
		case strings.HasPrefix(r.URL.Path, "/api/ddi/v1/dhcp/ha_group"):
			if haStatus != 200 {
				w.WriteHeader(haStatus)
				return
			}
			writeResultsWithPage(w, ha, map[string]any{"total_size": strconv.Itoa(len(ha))})
		case r.URL.Path == "/api/ddi/v1/dns/global":
			_, _ = w.Write([]byte(`{"result":{"active_search_enable":true}}`))
		default:
			w.WriteHeader(404)
		}
	})
	return s
}

// findCheck reads the result the way the page does: as JSON.
func findCheck(t *testing.T, out map[string]any, id string) map[string]any {
	t.Helper()
	b, _ := json.Marshal(out)
	var got struct {
		Checks []map[string]any `json:"checks"`
	}
	_ = json.Unmarshal(b, &got)
	for _, c := range got.Checks {
		if c["id"] == id {
			return c
		}
	}
	t.Fatalf("no check %q in %v", id, out)
	return nil
}

func itemNames(c map[string]any) []string {
	var n []string
	for _, it := range c["items"].([]any) {
		n = append(n, it.(map[string]any)["name"].(string))
	}
	return n
}

func TestBestPractices_HostsOffline(t *testing.T) {
	s := bpService(t, []map[string]any{
		bpHost("a", "online", nil), bpHost("b", "error", nil), bpHost("c", "offline", nil), bpHost("d", "pending", nil),
	}, "4", nil, 200)
	c := findCheck(t, s.BestPractices(context.Background()), "hosts-down")
	if c["status"] != "problem" || strings.Join(itemNames(c), ",") != "b,c" {
		t.Fatalf("want problem with b,c; got %v", c)
	}
	if !strings.HasPrefix(c["title"].(string), "2 ") {
		t.Fatalf("title should lead with the count: %q", c["title"])
	}
}

func TestBestPractices_HostsAllOnlinePasses(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nil)}, "1", nil, 200)
	if c := findCheck(t, s.BestPractices(context.Background()), "hosts-down"); c["status"] != "passed" {
		t.Fatalf("want passed, got %v", c)
	}
}

// A truncated list must not pass: the offline host may be past the last row.
func TestBestPractices_HostsTruncatedCannotPass(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nil)}, "5000", nil, 200)
	c := findCheck(t, s.BestPractices(context.Background()), "hosts-down")
	if c["status"] != "unknown" || c["reason"] == "" {
		t.Fatalf("a truncated list must say couldn't check, got %v", c)
	}
}

func TestBestPractices_GridMasterResilience(t *testing.T) {
	hosts := []map[string]any{
		// Grid lone: GM only, the grid says it has 1 node. Proven: no HA, no candidate.
		bpHost("lone-gm", "online", nios("lone", "10.0.0.1", "GM", "p1", map[string]any{"host/grid_pnode_count": "1"})),
		// Grid ok-gmc: has a candidate.
		bpHost("ok-gm", "online", nios("ok", "10.0.0.2", "GM", "p2", map[string]any{"host/grid_pnode_count": "2"})),
		bpHost("ok-gmc", "online", nios("ok", "10.0.0.2", "GMC", "p3", nil)),
		// Grid ha: its GM is an HA pair.
		bpHost("ha-gm", "online", nios("ha", "10.0.0.3", "GM", "p4", map[string]any{"host/ha_pair": "true", "host/grid_pnode_count": "3"})),
		// Grid partial: says 4 nodes, only 2 visible, no candidate seen. Can't tell.
		bpHost("part-gm", "online", nios("part", "10.0.0.4", "GM", "p5", map[string]any{"host/grid_pnode_count": "4"})),
		bpHost("part-m", "online", nios("part", "10.0.0.4", "member", "p6", nil)),
		// Same grid name as "lone" but a different Grid Master: a separate grid with a candidate.
		bpHost("lone2-gm", "online", nios("lone", "10.9.9.9", "GM", "p7", map[string]any{"host/grid_pnode_count": "2"})),
		bpHost("lone2-gmc", "online", nios("lone", "10.9.9.9", "GMC", "p8", nil)),
	}
	s := bpService(t, hosts, "8", nil, 200)
	c := findCheck(t, s.BestPractices(context.Background()), "gm-resilience")
	if c["status"] != "problem" || strings.Join(itemNames(c), ",") != "lone" {
		t.Fatalf("want only grid lone flagged, got %v", c)
	}
	if note, _ := c["note"].(string); !strings.Contains(note, "1 grid") {
		t.Fatalf("the grid that can't be told should be counted in the note, got %q", c["note"])
	}
}

func TestBestPractices_GridOnlyUnknownSaysSo(t *testing.T) {
	s := bpService(t, []map[string]any{
		bpHost("gm", "online", nios("g", "10.0.0.1", "GM", "p1", map[string]any{"host/grid_pnode_count": "3"})),
	}, "1", nil, 200)
	c := findCheck(t, s.BestPractices(context.Background()), "gm-resilience")
	if c["status"] != "unknown" {
		t.Fatalf("one grid with hidden members: want unknown, got %v", c)
	}
}

func TestBestPractices_AdvancedActivePassive(t *testing.T) {
	s := bpService(t, nil, "0", []map[string]any{
		{"name": "pair-a", "mode": "active-active"},
		{"name": "pair-b", "mode": "advanced-active-passive"},
	}, 200)
	c := findCheck(t, s.BestPractices(context.Background()), "dhcp-aap")
	if c["status"] != "problem" || strings.Join(itemNames(c), ",") != "pair-b" {
		t.Fatalf("want pair-b, got %v", c)
	}
}

// A failed read says so for its own check and leaves the others alone.
func TestBestPractices_FailedReadIsUnknownNotPassed(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nil)}, "1", nil, 500)
	out := s.BestPractices(context.Background())
	if c := findCheck(t, out, "dhcp-aap"); c["status"] != "unknown" {
		t.Fatalf("failed HA group read: want unknown, got %v", c)
	}
	if c := findCheck(t, out, "hosts-down"); c["status"] != "passed" {
		t.Fatalf("host check should still run, got %v", c)
	}
}

// A result with a failed read is not cached, so the page recovers on retry.
func TestBestPractices_FailureNotCached(t *testing.T) {
	fail := true
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/ddi/v1/dhcp/ha_group") && fail {
			w.WriteHeader(500)
			return
		}
		writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
	})
	if c := findCheck(t, s.BestPractices(context.Background()), "dhcp-aap"); c["status"] != "unknown" {
		t.Fatalf("first read failed: want unknown, got %v", c)
	}
	fail = false
	if c := findCheck(t, s.BestPractices(context.Background()), "dhcp-aap"); c["status"] != "passed" {
		t.Fatalf("after recovery: want passed, got %v", c)
	}
}

// No total from the API: fewer rows than the limit is not proof of the whole list.
func TestBestPractices_NoTotalCannotPass(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nil)}, nil, nil, 200)
	if c := findCheck(t, s.BestPractices(context.Background()), "hosts-down"); c["status"] != "unknown" {
		t.Fatalf("no total: want unknown, got %v", c)
	}
}

// A member with no physical node id could be a second record of a node already
// counted, so the grid can't be proven complete.
func TestBestPractices_MissingNodeIDIsUnknown(t *testing.T) {
	gm := nios("g", "10.0.0.1", "GM", "p1", map[string]any{"host/grid_pnode_count": "2"})
	twin := nios("g", "10.0.0.1", "member", "", nil)
	delete(twin, "host/physical_oid")
	s := bpService(t, []map[string]any{bpHost("gm", "online", gm), bpHost("gm-again", "online", twin)}, "2", nil, 200)
	if c := findCheck(t, s.BestPractices(context.Background()), "gm-resilience"); c["status"] != "unknown" {
		t.Fatalf("missing node id: want unknown, got %v", c)
	}
}

// A total smaller than the rows returned is an inconsistent answer, not proof.
func TestBestPractices_InconsistentTotalCannotPass(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nil)}, "0", nil, 200)
	if c := findCheck(t, s.BestPractices(context.Background()), "hosts-down"); c["status"] != "unknown" {
		t.Fatalf("total 0 with 1 row: want unknown, got %v", c)
	}
}

// A grid host with no role is still a grid: never "no grids connected".
func TestBestPractices_GridHostWithoutRoleIsUnknown(t *testing.T) {
	tags := nios("g", "10.0.0.1", "", "p1", nil)
	delete(tags, "host/nios_role")
	s := bpService(t, []map[string]any{bpHost("x", "online", tags)}, "1", nil, 200)
	if c := findCheck(t, s.BestPractices(context.Background()), "gm-resilience"); c["status"] != "unknown" {
		t.Fatalf("grid host with no role: want unknown, got %v", c)
	}
}

// dns/global answers with a single object, shaped like the live reply saved
// on 2026-11-10 (result.active_search_enable).
func activeSearchService(t *testing.T, status int, body string) *Service {
	t.Helper()
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ddi/v1/dns/global" {
			w.WriteHeader(status)
			_, _ = w.Write([]byte(body))
			return
		}
		writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
	})
	return s
}

func TestBestPractices_ActiveSearch(t *testing.T) {
	cases := []struct {
		name, body, want string
		status           int
	}{
		{"on", `{"result":{"active_search_enable":true,"dnssec_enabled":true}}`, "passed", 200},
		{"off", `{"result":{"active_search_enable":false}}`, "problem", 200},
		{"missing field", `{"result":{"dnssec_enabled":true}}`, "unknown", 200},
		{"not a yes or no", `{"result":{"active_search_enable":"true"}}`, "unknown", 200},
		{"failed request", `{"error":"boom"}`, "unknown", 500},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := findCheck(t, activeSearchService(t, tc.status, tc.body).BestPractices(context.Background()), "active-search")
			if c["status"] != tc.want {
				t.Fatalf("want %s, got %v", tc.want, c)
			}
			if tc.want == "unknown" && c["reason"] == "" {
				t.Fatalf("couldn't-tell needs a reason: %v", c)
			}
		})
	}
}

// A failed dns/global read is not cached, so the check recovers on retry.
func TestBestPractices_ActiveSearchFailureNotCached(t *testing.T) {
	fail := true
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ddi/v1/dns/global" {
			if fail {
				w.WriteHeader(503)
				return
			}
			_, _ = w.Write([]byte(`{"result":{"active_search_enable":true}}`))
			return
		}
		writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
	})
	if c := findCheck(t, s.BestPractices(context.Background()), "active-search"); c["status"] != "unknown" {
		t.Fatalf("first read failed: want unknown, got %v", c)
	}
	fail = false
	if c := findCheck(t, s.BestPractices(context.Background()), "active-search"); c["status"] != "passed" {
		t.Fatalf("after recovery: want passed, got %v", c)
	}
}

// --- Risky DNS records ---

// dnsRec is one row of NetworkInsightsDnsRecordsRolledByIndicatorIdV1, keyed
// and shaped like the live reply read on 2026-11-20 (prefixed field names,
// counts as strings, indicator_ids_str as a bracketed list with no spaces).
func dnsRec(label, zone, typ, rdata, lastQueried, flags string) map[string]any {
	p := "NetworkInsightsDnsRecordsRolledByIndicatorIdV1."
	return map[string]any{
		p + "record_asset_name": label, p + "record_asset_absolute_zone_name": zone,
		p + "record_asset_zone_id": "zone-" + zone, p + "record_asset_record_type": typ,
		p + "record_asset_dns_rdata": rdata, p + "record_asset_last_queried_str": lastQueried,
		p + "indicator_ids_str": flags, p + "uniqueRecordCount": "1",
	}
}

// dnsRecService answers the cube with the rows whose indicator_ids_str
// contains the filter value, the way Cube.js applies "contains". reply, when
// set, replaces the whole answer (status and body) for every cube read.
func dnsRecService(t *testing.T, rows []map[string]any, reply func() (int, string)) *Service {
	t.Helper()
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
			return
		}
		if reply != nil {
			if st, body := reply(); st != 0 {
				w.WriteHeader(st)
				_, _ = w.Write([]byte(body))
				return
			}
		}
		var q struct {
			Filters []struct {
				Member, Operator string
				Values           []string
			}
		}
		if err := json.Unmarshal([]byte(r.URL.Query().Get("query")), &q); err != nil || len(q.Filters) != 1 ||
			q.Filters[0].Operator != "contains" || !strings.HasSuffix(q.Filters[0].Member, ".indicator_ids_str") {
			t.Errorf("unexpected cube query %s", r.URL.Query().Get("query"))
			w.WriteHeader(400)
			return
		}
		out := []map[string]any{}
		for _, row := range rows {
			if strings.Contains(row["NetworkInsightsDnsRecordsRolledByIndicatorIdV1.indicator_ids_str"].(string), q.Filters[0].Values[0]) {
				out = append(out, row)
			}
		}
		b, _ := json.Marshal(map[string]any{"result": map[string]any{"data": out}})
		_, _ = w.Write(b)
	})
	return s
}

var dnsRecIDs = []string{"dns-dangling", "dns-abandoned", "dns-untrusted", "dns-stale"}

func TestBestPractices_DNSRecordsEachFlagCounted(t *testing.T) {
	s := dnsRecService(t, []map[string]any{
		dnsRec("info", "cloud.example.", "CNAME", "gone.s3-website.amazonaws.com.", "", "['Dangling']"),
		dnsRec("app2", "cloud.example.", "A", "192.0.2.11", "", "['Abandoned']"),
		dnsRec("www", "acme.com.", "A", "10.10.0.10", "", "['Untrusted']"),
		dnsRec("old", "corp.example.", "A", "10.0.0.49", "2025-06-06T18:40:10.000", "['Stale']"),
		dnsRec("", "corp.example.", "MX", "5 mail.corp.example.", "", "['Stale']"),
	}, nil)
	out := s.BestPractices(context.Background())
	want := map[string]string{"dns-dangling": "info.cloud.example", "dns-abandoned": "app2.cloud.example", "dns-untrusted": "www.acme.com", "dns-stale": "corp.example,old.corp.example"}
	sev := map[string]string{"dns-dangling": "high", "dns-abandoned": "high", "dns-untrusted": "medium", "dns-stale": "low"}
	for _, id := range dnsRecIDs {
		c := findCheck(t, out, id)
		names := itemNames(c)
		sort.Strings(names)
		if c["status"] != "problem" || strings.Join(names, ",") != want[id] || c["severity"] != sev[id] {
			t.Errorf("%s: want problem %s (%s), got %v", id, want[id], sev[id], c)
		}
		if c["why"] == "" {
			t.Errorf("%s: no why line", id)
		}
	}
	stale := findCheck(t, out, "dns-stale")
	if !strings.HasPrefix(stale["title"].(string), "2 ") {
		t.Fatalf("title should lead with the count: %q", stale["title"])
	}
	details := map[string]string{}
	for _, it := range stale["items"].([]any) {
		m := it.(map[string]any)
		details[m["name"].(string)] = m["detail"].(string)
	}
	if got := details["old.corp.example"]; got != "A record in corp.example, points to 10.0.0.49, last looked up 2025-06-06" {
		t.Fatalf("detail line: %q", got)
	}
	if got := details["corp.example"]; !strings.Contains(got, "no lookup on record") {
		t.Fatalf("a blank last-queried must say so, got %q", got)
	}
}

// A record with two flags is listed under both checks.
func TestBestPractices_DNSRecordTwoFlagsInBoth(t *testing.T) {
	s := dnsRecService(t, []map[string]any{
		dnsRec("cdn", "acme.com.", "CNAME", "x.azureedge.net.", "", "['Abandoned','Untrusted']"),
	}, nil)
	out := s.BestPractices(context.Background())
	for _, id := range []string{"dns-abandoned", "dns-untrusted"} {
		if c := findCheck(t, out, id); c["status"] != "problem" || strings.Join(itemNames(c), ",") != "cdn.acme.com" {
			t.Errorf("%s: want cdn.acme.com, got %v", id, c)
		}
	}
	for _, id := range []string{"dns-dangling", "dns-stale"} {
		if c := findCheck(t, out, id); c["status"] != "passed" {
			t.Errorf("%s: want passed, got %v", id, c)
		}
	}
}

func TestBestPractices_DNSRecordsEmptyPasses(t *testing.T) {
	out := dnsRecService(t, nil, nil).BestPractices(context.Background())
	for _, id := range dnsRecIDs {
		if c := findCheck(t, out, id); c["status"] != "passed" || len(c["items"].([]any)) != 0 {
			t.Errorf("%s: want passed with no items, got %v", id, c)
		}
	}
}

// A failed read, and a 200 with no result.data (Cube.js "Continue wait"),
// both say couldn't tell, never passed.
func TestBestPractices_DNSRecordsBadReadIsUnknown(t *testing.T) {
	cases := map[string]func() (int, string){
		"failed request":   func() (int, string) { return 500, `{"error":"boom"}` },
		"no result.data":   func() (int, string) { return 200, `{"error":"Continue wait"}` },
		"data not a list":  func() (int, string) { return 200, `{"result":{"data":null}}` },
		"row not a record": func() (int, string) { return 200, `{"result":{"data":[null]}}` },
	}
	for name, reply := range cases {
		t.Run(name, func(t *testing.T) {
			out := dnsRecService(t, nil, reply).BestPractices(context.Background())
			for _, id := range dnsRecIDs {
				if c := findCheck(t, out, id); c["status"] != "unknown" || c["reason"] == "" {
					t.Errorf("%s: want unknown with a reason, got %v", id, c)
				}
			}
		})
	}
}

// A list that fills the row limit may be cut short: the count still comes
// from the cube's own count, and the note says the list is partial.
func TestBestPractices_DNSRecordsCutShortKeepsCount(t *testing.T) {
	old := dnsRecLimit
	dnsRecLimit = 2
	t.Cleanup(func() { dnsRecLimit = old })
	s := dnsRecService(t, []map[string]any{
		dnsRec("a", "z.", "A", "10.0.0.1", "", "['Stale']"),
		dnsRec("b", "z.", "A", "10.0.0.2", "", "['Stale']"),
		dnsRec("c", "z.", "CNAME", "gone.", "", "['Dangling']"),
	}, nil)
	out := s.BestPractices(context.Background())
	if c := findCheck(t, out, "dns-stale"); c["status"] != "problem" || !strings.HasPrefix(c["title"].(string), "2 ") ||
		!strings.Contains(c["note"].(string), "cut short") {
		t.Fatalf("a full list keeps the count and says it is cut short, got %v", c)
	}
	// One long list doesn't spoil the others: each flag is its own read.
	if c := findCheck(t, out, "dns-dangling"); c["status"] != "problem" {
		t.Fatalf("dangling read was whole: want problem, got %v", c)
	}
}

// A failed read is not cached, so the checks recover on the next load.
func TestBestPractices_DNSRecordsFailureNotCached(t *testing.T) {
	fail := true
	s := dnsRecService(t, []map[string]any{dnsRec("c", "z.", "CNAME", "gone.", "", "['Dangling']")},
		func() (int, string) {
			if fail {
				return 503, ""
			}
			return 0, ""
		})
	if c := findCheck(t, s.BestPractices(context.Background()), "dns-dangling"); c["status"] != "unknown" {
		t.Fatalf("first read failed: want unknown, got %v", c)
	}
	fail = false
	if c := findCheck(t, s.BestPractices(context.Background()), "dns-dangling"); c["status"] != "problem" {
		t.Fatalf("after recovery: want problem, got %v", c)
	}
}

// GUI audit round 2, R2-A1: every title the owner reads is in plain words. The
// Infoblox terms stay in each check's "why" text.
func TestBestPractices_TitlesInPlainWords(t *testing.T) {
	jargon := []string{"on-prem", "Grid Master", " HA", "NIOS", "deprecated"}
	host := func(name, st string) any { return map[string]any{"display_name": name, "composite_status": st} }
	var titles []string
	for _, c := range []bpCheck{
		hostsDownCheck(nil, false, true),
		hostsDownCheck([]any{host("a", "offline")}, true, true),
		hostsDownCheck([]any{host("a", "offline"), host("b", "error")}, true, true),
		hostsDownCheck([]any{host("a", "online")}, true, false),
		hostsDownCheck([]any{host("a", "online")}, true, true),
		gmResilienceCheck(nil, false, true),
		gmResilienceCheck(nil, true, true),
		dhcpAAPCheck(nil, false, true),
		dhcpAAPCheck([]any{map[string]any{"name": "x", "mode": "advanced-active-passive"}}, true, true),
		dhcpAAPCheck(nil, true, true),
	} {
		titles = append(titles, c.Title)
	}
	for _, title := range titles {
		if title == "" || title[0] < 'A' && (title[0] < '0' || title[0] > '9') || title[0] >= 'a' && title[0] <= 'z' {
			t.Errorf("title %q must start with a capital or a number", title)
		}
		for _, j := range jargon {
			if strings.Contains(title, j) {
				t.Errorf("title %q uses %q", title, j)
			}
		}
	}
}

// The title's count is the cube's own count of records, not the number of
// sample rows: one record that points two places comes back as two rows.
func TestBestPractices_DNSCountFromAggregateNotRows(t *testing.T) {
	p := "NetworkInsightsDnsRecordsRolledByIndicatorIdV1."
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
			return
		}
		var q struct{ Dimensions []string }
		_ = json.Unmarshal([]byte(r.URL.Query().Get("query")), &q)
		dangling := strings.Contains(r.URL.Query().Get("query"), "'Dangling'")
		var data []map[string]any
		switch {
		case !dangling && len(q.Dimensions) == 0:
			data = []map[string]any{{p + "uniqueRecordCount": "0"}}
		case !dangling:
			data = []map[string]any{}
		case len(q.Dimensions) == 0:
			data = []map[string]any{{p + "uniqueRecordCount": "1"}}
		default:
			data = []map[string]any{
				dnsRec("www", "example.test.", "A", "10.0.0.1", "", "['Dangling']"),
				dnsRec("www", "example.test.", "A", "10.0.0.2", "", "['Dangling']"),
			}
		}
		b, _ := json.Marshal(map[string]any{"result": map[string]any{"data": data}})
		_, _ = w.Write(b)
	})
	c := findCheck(t, s.BestPractices(context.Background()), "dns-dangling")
	if c["status"] != "problem" || !strings.HasPrefix(c["title"].(string), "1 DNS record ") {
		t.Fatalf("want a title counting 1 record, got %v", c)
	}
}

// When the cube's own count fails, the check can't tell: the number of sample
// rows is never used as the count (one record pointing two places is two rows).
func TestBestPractices_DNSCountFailureIsUnknown(t *testing.T) {
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
			return
		}
		var q struct{ Dimensions []string }
		_ = json.Unmarshal([]byte(r.URL.Query().Get("query")), &q)
		if len(q.Dimensions) == 0 {
			w.WriteHeader(500)
			return
		}
		data := []map[string]any{}
		if strings.Contains(r.URL.Query().Get("query"), "'Dangling'") {
			data = []map[string]any{
				dnsRec("www", "example.test.", "A", "10.0.0.1", "", "['Dangling']"),
				dnsRec("www", "example.test.", "A", "10.0.0.2", "", "['Dangling']"),
			}
		}
		b, _ := json.Marshal(map[string]any{"result": map[string]any{"data": data}})
		_, _ = w.Write(b)
	})
	c := findCheck(t, s.BestPractices(context.Background()), "dns-dangling")
	if c["status"] != "unknown" || c["reason"] == "" || strings.HasPrefix(c["title"].(string), "2 ") {
		t.Fatalf("want unknown with a reason and no sample-sized count, got %v", c)
	}
}

// When the list of records fails but the count worked, the count stands and
// the missing list is said separately.
func TestBestPractices_DNSCountKeptWhenListFails(t *testing.T) {
	p := "NetworkInsightsDnsRecordsRolledByIndicatorIdV1."
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			writeResultsWithPage(w, nil, map[string]any{"total_size": "0"})
			return
		}
		var q struct{ Dimensions []string }
		_ = json.Unmarshal([]byte(r.URL.Query().Get("query")), &q)
		if len(q.Dimensions) > 0 {
			w.WriteHeader(500)
			return
		}
		n := "0"
		if strings.Contains(r.URL.Query().Get("query"), "'Dangling'") {
			n = "3"
		}
		b, _ := json.Marshal(map[string]any{"result": map[string]any{"data": []map[string]any{{p + "uniqueRecordCount": n}}}})
		_, _ = w.Write(b)
	})
	out := s.BestPractices(context.Background())
	c := findCheck(t, out, "dns-dangling")
	if c["status"] != "problem" || !strings.HasPrefix(c["title"].(string), "3 DNS records ") || c["note"] == nil || c["note"] == "" {
		t.Fatalf("want problem counting 3 with a note about the list, got %v", c)
	}
	if c := findCheck(t, out, "dns-stale"); c["status"] != "passed" {
		t.Fatalf("a count of 0 passes even without the list, got %v", c)
	}
}

// A count of 0 passes even when the list failed, but that result is marked
// partial, so Best practices doesn't cache it and the next load asks again.
func TestBestPractices_ZeroWithFailedListNotCached(t *testing.T) {
	c := dnsRecordCheck(dnsRecFlags[0], dnsFlagRead{Count: metricOK(0), SampleOK: false})
	if c.Status != "passed" || !c.partial {
		t.Fatalf("want passed and partial, got %+v", c)
	}
	if c := dnsRecordCheck(dnsRecFlags[0], dnsFlagRead{Count: metricOK(0), SampleOK: true, Sample: []map[string]any{}}); c.partial {
		t.Fatalf("a whole read is not partial: %+v", c)
	}
}
