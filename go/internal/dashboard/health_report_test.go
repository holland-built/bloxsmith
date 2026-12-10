package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"bloxsmith/internal/cache"
)

func TestHealthReportBestPracticesParity(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("offline", "offline", nios("grid", "10.0.0.1", "GM", "p1", map[string]any{"host/grid_pnode_count": "1"}))}, "1", nil, 200)
	want := s.BestPractices(context.Background())["checks"]
	report := s.HealthReport(context.Background())
	a, _ := json.Marshal(want)
	b, _ := json.Marshal(report.Checks)
	if string(a) != string(b) {
		t.Fatalf("report changed best practices:\n%s\n%s", a, b)
	}
	if len(report.Checks) != 9 {
		t.Fatalf("existing implementation currently has 9 checks, got %d", len(report.Checks))
	}
	for _, c := range report.Checks {
		if c.Status == "unknown" && !strings.Contains(strings.Join(report.Appendix, "\n"), c.Reason) {
			t.Fatalf("missing reason for %s", c.ID)
		}
	}
}

func TestHealthReportIncompleteHosts(t *testing.T) {
	for _, mode := range []string{"failed", "truncated", "no total", "inconsistent total"} {
		t.Run(mode, func(t *testing.T) {
			s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/infra/v1/detail_hosts" {
					if mode == "failed" {
						w.WriteHeader(503)
						return
					}
					rows := []map[string]any{bpHost("gm", "online", nios("grid", "1.2.3.4", "GM", "p1", nil))}
					if mode == "no total" {
						writeResults(w, rows)
						return
					}
					total := "1001"
					if mode == "inconsistent total" {
						total = "0"
					}
					writeResultsWithPage(w, rows, map[string]any{"total_size": total})
					return
				}
				w.WriteHeader(503)
			})
			got := s.HealthReport(context.Background())
			if got.Grids.Status != "unknown" || got.Members.Status != "unknown" {
				t.Fatalf("grid sections must say couldn't tell: %+v %+v", got.Grids, got.Members)
			}
			if got.Summary.Grids != nil || got.Summary.Members != nil || strings.Contains(strings.ToLower(got.Summary.Sentence), "healthy") {
				t.Fatalf("incomplete read claimed counts or health: %+v", got.Summary)
			}
			if !strings.Contains(strings.Join(got.Appendix, "\n"), "host list") {
				t.Fatalf("missing host limitation: %v", got.Appendix)
			}
			if mode == "truncated" && !strings.Contains(strings.Join(got.Appendix, "\n"), "1000") {
				t.Fatal("missing host cap")
			}
		})
	}
}

func TestHealthReportIndependentSections(t *testing.T) {
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/infra/v1/detail_hosts":
			writeResultsWithPage(w, []map[string]any{bpHost("gm", "online", nios("grid", "10.0.0.1", "GM", "p1", nil))}, map[string]any{"total_size": "1"})
		case "/licensing/v1/licenses":
			writeResults(w, []map[string]any{{"name": "Portal plan", "state": "active"}})
		default:
			w.WriteHeader(503)
		}
	})
	got := s.HealthReport(context.Background())
	if got.Grids.Status != "ok" || got.Services.Status != "error" || got.Services.Label != "Not read" || got.PortalLicences.Status != "ok" {
		t.Fatalf("failure blanked other sections: %+v", got)
	}
	md := got.Markdown()
	for _, text := range []string{"Health Check report", "Portal licences", "Not read", "What this report could not see", "grid settings", "capacity and database percent", "backup schedule", "grid licences", "feature use"} {
		if !strings.Contains(md, text) {
			t.Errorf("missing %q", text)
		}
	}
}

func TestHealthReportGridIdentity(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("a", "online", nios("same", "10.0.0.1", "GM", "a", nil)), bpHost("b", "offline", nios("same", "10.0.0.2", "GM", "b", nil))}, "2", nil, 200)
	got := s.HealthReport(context.Background())
	if got.Summary.Grids == nil || *got.Summary.Grids != 2 || got.Summary.Members == nil || *got.Summary.Members != 2 || got.Summary.MembersNotOnline == nil || *got.Summary.MembersNotOnline != 1 {
		t.Fatalf("merged grids or wrong counts: %+v", got.Summary)
	}
}

func TestHealthReportSummary(t *testing.T) {
	count := func(n int) *int { return &n }
	cases := []struct {
		name   string
		checks []bpCheck
		want   HealthReportSummary
	}{
		{"all passed", []bpCheck{{Status: "passed"}, {Status: "passed"}}, HealthReportSummary{High: count(0), Medium: count(0), Low: count(0), Passed: count(2), Unknown: count(0), Sentence: "0 high, 0 medium, 0 low; 2 passed, 0 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
		{"mixed", []bpCheck{{Status: "problem", Severity: "high"}, {Status: "problem", Severity: "medium"}, {Status: "problem", Severity: "low"}, {Status: "passed"}, {Status: "unknown"}}, HealthReportSummary{High: count(1), Medium: count(1), Low: count(1), Passed: count(1), Unknown: count(1), Sentence: "1 high, 1 medium, 1 low; 1 passed, 1 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
		{"all unknown", []bpCheck{{Status: "unknown"}, {Status: "unknown"}}, HealthReportSummary{High: count(0), Medium: count(0), Low: count(0), Passed: count(0), Unknown: count(2), Sentence: "0 high, 0 medium, 0 low; 0 passed, 2 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			got := reportSummary(tt.checks, nil, nil, nil)
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got %+v want %+v", got, tt.want)
			}
		})
	}
	a, b, c := 2, 3, 1
	got := reportSummary(nil, &a, &b, &c)
	if !strings.HasSuffix(got.Sentence, "Grids: 2; members: 3; members not online: 1.") {
		t.Fatal(got.Sentence)
	}
}

func TestHealthReportFullestSubnetsAndMarkdown(t *testing.T) {
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/ddi/v1/ipam/subnet":
			if r.URL.Query().Get("_order_by") != "utilization.utilization desc" {
				w.WriteHeader(400)
				return
			}
			if r.URL.Query().Get("_filter") != "" {
				t.Error("fullest subnets must include those below70% too")
			}
			writeResultsWithPage(w, []map[string]any{
				{"name": "low & < name", "address": "10.0.0.0", "cidr": 24, "utilization": map[string]any{"total": 100, "used": 60}},
				{"name": "high", "address": "10.1.0.0", "cidr": 24, "utilization": map[string]any{"total": 100, "used": 90}},
			}, map[string]any{"total_size": "300"})
		default:
			w.WriteHeader(503)
		}
	})
	got := s.HealthReport(context.Background())
	rows, ok := got.FullestSubnets.Data.([]map[string]any)
	if !ok || len(rows) != 2 || rows[0]["name"] != "high" {
		t.Fatalf("fullest first: %+v", got.FullestSubnets)
	}
	if got.FullestSubnets.Status != "partial" || !strings.Contains(strings.Join(got.Appendix, "\n"), "300") {
		t.Fatalf("missing truncation: %+v", got)
	}
	md := got.Markdown()
	if !strings.Contains(md, "low &amp; &lt; name") {
		t.Fatalf("missing escaped subnet name: %s", md)
	}
	var b strings.Builder
	markdownTable(&b, map[string]any{"service_types": []string{"dns", "dhcp"}})
	if !strings.Contains(b.String(), "dns") || !strings.Contains(b.String(), "dhcp") {
		t.Fatalf("lost service inventory: %s", b.String())
	}
}

func TestHealthReportMissingStatusDoesNotInventOfflineCount(t *testing.T) {
	s := bpService(t, []map[string]any{bpHost("known", "offline", nios("grid", "10.0.0.1", "member", "a", nil)), bpHost("unknown", "", nios("grid", "10.0.0.1", "member", "b", nil))}, "2", nil, 200)
	got := s.HealthReport(context.Background())
	if got.Summary.MembersNotOnline != nil {
		t.Fatalf("unknown status counted as offline: %+v", got.Summary)
	}
	grids := got.Grids.Data.([]map[string]any)
	if grids[0]["members_not_online"] != nil {
		t.Fatalf("grid's unknown status counted as offline: %+v", grids)
	}
	if !strings.Contains(strings.Join(got.Appendix, "\n"), "status") {
		t.Fatal("missing status uncertainty")
	}
}

func TestHealthReportIncompleteHostsWithholdsRowsInExports(t *testing.T) {
	for _, mode := range []string{"failed", "truncated", "no total", "inconsistent total"} {
		t.Run(mode, func(t *testing.T) {
			s := newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/infra/v1/detail_hosts" || mode == "failed" {
					w.WriteHeader(503)
					return
				}
				rows := []map[string]any{topologyHost("partial-host", "Partial member", "Office", "Partial grid", "10.0.0.1", "GM", "10.0.0.1")}
				if mode == "no total" {
					writeResults(w, rows)
					return
				}
				total := "1001"
				if mode == "inconsistent total" {
					total = "0"
				}
				writeResultsWithPage(w, rows, map[string]any{"total_size": total})
			})
			r := s.HealthReport(context.Background())
			raw, err := json.Marshal(r)
			if err != nil {
				t.Fatal(err)
			}
			var exported map[string]any
			if err := json.Unmarshal(raw, &exported); err != nil {
				t.Fatal(err)
			}
			for _, key := range []string{"grids", "members"} {
				section := exported[key].(map[string]any)
				rows, _ := section["data"].([]any)
				if len(rows) != 0 {
					t.Errorf("JSON %s exposes %d partial rows", key, len(rows))
				}
				if section["status"] != "unknown" || section["reason"] == "" {
					t.Errorf("missing %s uncertainty: %v", key, section)
				}
			}
			md := r.Markdown()
			for _, name := range []string{"Grid summary", "Members"} {
				part := strings.SplitN(strings.SplitN(md, "## "+name+"\n", 2)[1], "\n## ", 2)[0]
				if strings.Contains(part, "Partial ") {
					t.Errorf("Markdown %s exposes partial rows", name)
				}
				if !strings.Contains(part, "Couldn't tell") || !strings.Contains(part, r.Grids.Reason) {
					t.Errorf("Markdown %s hides the reason", name)
				}
			}
			if !strings.Contains(strings.Join(r.Appendix, "\n"), r.Grids.Reason) {
				t.Error("appendix lost host reason")
			}
			m := s.Topology(context.Background())
			doc, _ := readTopologyXML(t, m)
			found := false
			for _, cell := range doc.Diagrams[0].Cells {
				if cell.Kind == "limitations" && strings.Contains(cell.Value, "hosts: ") && strings.Contains(cell.Value, m.Feeds["hosts"].Reason) {
					found = true
					if strings.Contains(cell.Value, "Partial member") || strings.Contains(cell.Value, "Partial grid") {
						t.Error("drawio notes expose partial rows")
					}
				}
			}
			if !found {
				t.Error("drawio Overview notes lost the host-list reason")
			}
		})
	}
}

func TestHealthReportUnreadChecksHaveNoCounts(t *testing.T) {
	for _, mode := range []string{"empty", "missing"} {
		t.Run(mode, func(t *testing.T) {
			s := bpService(t, nil, "0", nil, 200)
			result := map[string]any{}
			if mode == "empty" {
				result["checks"] = []bpCheck{}
			}
			s.Cache.Set(cache.Key("best-practices", s.Rest.TenantTag(), nil, false), result)
			r := s.HealthReport(context.Background())
			if len(r.Checks) != 0 || r.ChecksStatus != "error" {
				t.Errorf("unread checks must be marked error: %q, %d checks", r.ChecksStatus, len(r.Checks))
			}
			if !strings.HasPrefix(r.Summary.Sentence, "Checks could not be read.") {
				t.Errorf("unread summary: %s", r.Summary.Sentence)
			}
			raw, err := json.Marshal(r.Summary)
			if err != nil {
				t.Fatal(err)
			}
			var counts map[string]any
			if err := json.Unmarshal(raw, &counts); err != nil {
				t.Fatal(err)
			}
			for _, key := range []string{"high", "medium", "low", "passed", "unknown"} {
				if counts[key] != nil {
					t.Errorf("unread %s count = %v, want null", key, counts[key])
				}
			}
			md := r.Markdown()
			if !strings.Contains(md, "Checks could not be read.") || strings.Contains(md, "0 high, 0 medium, 0 low; 0 passed, 0 could not tell") {
				t.Error("Markdown claims zero checks")
			}
			if !strings.Contains(strings.Join(r.Appendix, "\n"), "Best practices: Not read.") {
				t.Error("appendix hides unread checks")
			}
		})
	}
}

func TestHealthReportFullModelSummaryMatchesChecks(t *testing.T) {
	fixtures := []struct {
		name   string
		checks []bpCheck
	}{
		{"all passed", []bpCheck{{ID: "a", Status: "passed"}, {ID: "b", Status: "passed"}}},
		{"mixed", []bpCheck{{ID: "a", Status: "problem", Severity: "high"}, {ID: "b", Status: "problem", Severity: "medium"}, {ID: "c", Status: "problem", Severity: "low"}, {ID: "d", Status: "passed"}, {ID: "e", Status: "unknown", Reason: "Not read"}}},
		{"all unknown", []bpCheck{{ID: "a", Status: "unknown", Reason: "Not read"}, {ID: "b", Status: "unknown", Reason: "Not read"}}},
	}
	for _, fixture := range fixtures {
		t.Run(fixture.name, func(t *testing.T) {
			s := bpService(t, []map[string]any{bpHost("gm", "online", nios("grid", "10.0.0.1", "GM", "a", nil)), bpHost("member", "offline", nios("grid", "10.0.0.1", "member", "b", nil))}, "2", nil, 200)
			// The cached BestPractices response supplies all three check states;
			// DDNS deliberately never passes when computed from Portal settings.
			s.Cache.Set(cache.Key("best-practices", s.Rest.TenantTag(), nil, false), map[string]any{"checks": fixture.checks})
			r := s.HealthReport(context.Background())
			if r.ChecksStatus != "ok" || !reflect.DeepEqual(r.Checks, fixture.checks) {
				t.Fatalf("fixture checks lost: %+v", r.Checks)
			}
			want := map[string]int{"high": 0, "medium": 0, "low": 0, "passed": 0, "unknown": 0}
			for _, check := range r.Checks {
				if check.Status == "problem" {
					want[check.Severity]++
				} else {
					want[check.Status]++
				}
			}
			raw, err := json.Marshal(r.Summary)
			if err != nil {
				t.Fatal(err)
			}
			var summary map[string]any
			if err := json.Unmarshal(raw, &summary); err != nil {
				t.Fatal(err)
			}
			for key, count := range want {
				if summary[key] != float64(count) {
					t.Errorf("%s tile = %v, checks require %d", key, summary[key], count)
				}
			}
			if r.Summary.Grids == nil || *r.Summary.Grids != 1 || r.Summary.Members == nil || *r.Summary.Members != 2 || r.Summary.MembersNotOnline == nil || *r.Summary.MembersNotOnline != 1 {
				t.Fatalf("host counts = %+v", r.Summary)
			}
			wantSentence := fmt.Sprintf("%d high, %d medium, %d low; %d passed, %d could not tell. Grids: %d; members: %d; members not online: %d.", want["high"], want["medium"], want["low"], want["passed"], want["unknown"], *r.Summary.Grids, *r.Summary.Members, *r.Summary.MembersNotOnline)
			if r.Summary.Sentence != wantSentence {
				t.Errorf("summary = %q, want %q", r.Summary.Sentence, wantSentence)
			}
		})
	}
}

func TestHealthReportMembersNotInNamedGrid(t *testing.T) {
	for _, mode := range []string{"named", "unnamed", "mixed", "truncated"} {
		t.Run(mode, func(t *testing.T) {
			hosts := []map[string]any{}
			want := 0
			if mode != "unnamed" {
				hosts = append(hosts, bpHost("named", "online", nios("grid", "10.0.0.1", "GM", "a", nil)))
			}
			if mode != "named" {
				hosts = append(hosts, bpHost("missing tags", "online", nil), bpHost("empty name", "online", nios("", "10.0.0.2", "member", "b", nil)))
				want = 2
			}
			total := len(hosts)
			if mode == "truncated" {
				total = 1001
			}
			r := bpService(t, hosts, fmt.Sprint(total), nil, 200).HealthReport(context.Background())
			raw, err := json.Marshal(r.Grids)
			if err != nil {
				t.Fatal(err)
			}
			var grid map[string]any
			if err := json.Unmarshal(raw, &grid); err != nil {
				t.Fatal(err)
			}
			if mode == "truncated" {
				if grid["members_not_in_named_grid"] != nil {
					t.Error("incomplete hosts claimed an unnamed-grid count")
				}
				return
			}
			if grid["members_not_in_named_grid"] != float64(want) {
				t.Errorf("unnamed-grid count = %v, want %d", grid["members_not_in_named_grid"], want)
			}
			if r.Summary.Members == nil || *r.Summary.Members != len(hosts) {
				t.Error("lost members")
			}
			part := strings.SplitN(strings.SplitN(r.Markdown(), "## Grid summary\n", 2)[1], "\n## ", 2)[0]
			if !strings.Contains(part, fmt.Sprintf("Members not in a named grid: %d.", want)) {
				t.Errorf("Grid summary hides unnamed-grid count: %s", part)
			}
		})
	}
}

func TestHealthReportAppendixOmitsUnrequestedDDNSClaim(t *testing.T) {
	r := bpService(t, nil, "0", nil, 200).HealthReport(context.Background())
	for _, line := range r.Appendix {
		if strings.HasPrefix(line, "DDNS settings: each source requests") {
			t.Errorf("unrequested fixed claim: %s", line)
		}
	}
	if !strings.Contains(strings.Join(r.Appendix, "\n"), "Bloxsmith does not read grid settings") {
		t.Error("fixed visibility limits were lost")
	}
}
