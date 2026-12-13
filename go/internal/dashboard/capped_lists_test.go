package dashboard

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

// The regression this file covers: DHCP leases, DNSSEC zones, RPZ zones and
// load-balanced names each came back as whatever fitted under the row limit,
// with status "ok" and a count that read as the whole tenant. 12,000 leases
// upstream were reported as 5,000.

// cappedFake serves `have` rows at every path and honours _limit, as CSP does.
func cappedFake(have int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		limit, _ := strconv.Atoi(r.URL.Query().Get("_limit"))
		if limit <= 0 || limit > have {
			limit = have
		}
		rows := make([]map[string]any, 0, limit)
		for i := 0; i < limit; i++ {
			rows = append(rows, map[string]any{
				"id": strconv.Itoa(i), "address": fmt.Sprintf("10.0.%d.%d", i/250, i%250), "state": "used",
				"fqdn": fmt.Sprintf("zone%d.com.", i), "dnssec_status": "UNSIGNED", "name": fmt.Sprintf("name%d", i),
			})
		}
		writeResults(w, rows)
	}
}

func TestCappedListsSayWhenTheyWereCutShort(t *testing.T) {
	feeds := []struct {
		name  string
		limit int
		read  func(*Service) map[string]any
	}{
		{"leases", 5000, (*Service).CSPDHCPLeases},
		{"dnssec", 5000, (*Service).CSPDnssec},
		{"rpz", 500, (*Service).CSPRpz},
		{"lbdn", 500, (*Service).CSPDtcLbdn},
	}
	for _, f := range feeds {
		for _, tc := range []struct {
			have int
			cut  bool
		}{
			{0, false}, {f.limit - 1, false}, {f.limit, false}, {f.limit + 1, true}, {12000, true},
		} {
			t.Run(fmt.Sprintf("%s/%d", f.name, tc.have), func(t *testing.T) {
				got := f.read(newDashboardTestService(t, cappedFake(tc.have)))
				want := min(tc.have, f.limit)
				if got["count"] != want || len(got["rows"].([]map[string]any)) != want {
					t.Fatalf("count = %v with %d rows, want %d", got["count"], len(got["rows"].([]map[string]any)), want)
				}
				if !tc.cut {
					for _, k := range []string{"truncated", "limit"} {
						if v, said := got[k]; said {
							t.Errorf("%s = %v on a complete list, want the key absent", k, v)
						}
					}
					return
				}
				if got["truncated"] != true || got["limit"] != f.limit {
					t.Errorf("truncated = %v, limit = %v, want true and %d", got["truncated"], got["limit"], f.limit)
				}
				if got["status"] != "ok" {
					t.Errorf("status = %v: the rows are real and must still be drawn", got["status"])
				}
			})
		}
	}
}

// The per-status summary must count the rows that are returned, not the extra
// row read to find out whether there are more.
func TestDnssecSummaryCountsOnlyTheRowsReturned(t *testing.T) {
	got := newDashboardTestService(t, cappedFake(12000)).CSPDnssec()
	if s := fmt.Sprint(got["summary"]); !strings.Contains(s, "5000") || strings.Contains(s, "5001") {
		t.Errorf("summary = %v, want 5000 unsigned", s)
	}
}

// The assistant's lease and zone tools read the same two lists, and used to
// state the row limit as "5000 DHCP leases exist in total".
func TestAIToolsDoNotCallACutListTheTotal(t *testing.T) {
	ask := func(have int, tool string, args map[string]any) string {
		return newDashboardTestService(t, cappedFake(have)).RunAITool(context.Background(), tool, args)
	}
	for _, tc := range []struct {
		tool, noun string
		args       map[string]any
	}{
		{"get_dhcp_leases", "DHCP leases", nil},
		{"get_dhcp_leases", "DHCP leases under 10.0.1.", map[string]any{"subnet": "10.0.1."}},
		{"get_dns", "DNS zones", nil},
	} {
		out := ask(12000, tc.tool, tc.args)
		want := "among the first 5000 read; more exist"
		if tc.args != nil {
			// Only more leases are known to exist, not more under this subnet.
			want = "among the first 5000 read; other rows were not read, and whether any of them match is not known"
		}
		if !strings.Contains(out, want) {
			t.Errorf("%s: a cut list is not declared: %.400s", tc.noun, out)
		}
		if strings.Contains(out, tc.noun+" exist in total") {
			t.Errorf("%s: the row limit is still stated as the total", tc.noun)
		}
		if out := ask(4999, tc.tool, tc.args); !strings.Contains(out, tc.noun+" exist in total") {
			t.Errorf("%s: a complete list lost its total: %.400s", tc.noun, out)
		}
	}
	// No match in the part that was read is not "no lease data".
	if out := ask(12000, "get_dhcp_leases", map[string]any{"subnet": "192.168."}); !strings.Contains(out, "0 DHCP leases under 192.168. among the first 5000 read; other rows were not read") {
		t.Errorf("a miss in a cut list reads as absence: %.400s", out)
	}
}
