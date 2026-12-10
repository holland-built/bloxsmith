package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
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
	cases := []struct {
		name   string
		checks []bpCheck
		want   HealthReportSummary
	}{
		{"all passed", []bpCheck{{Status: "passed"}, {Status: "passed"}}, HealthReportSummary{Passed: 2, Sentence: "0 high, 0 medium, 0 low; 2 passed, 0 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
		{"mixed", []bpCheck{{Status: "problem", Severity: "high"}, {Status: "problem", Severity: "medium"}, {Status: "problem", Severity: "low"}, {Status: "passed"}, {Status: "unknown"}}, HealthReportSummary{High: 1, Medium: 1, Low: 1, Passed: 1, Unknown: 1, Sentence: "1 high, 1 medium, 1 low; 1 passed, 1 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
		{"all unknown", []bpCheck{{Status: "unknown"}, {Status: "unknown"}}, HealthReportSummary{Unknown: 2, Sentence: "0 high, 0 medium, 0 low; 0 passed, 2 could not tell. Grids: couldn't tell; members: couldn't tell; members not online: couldn't tell."}},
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
