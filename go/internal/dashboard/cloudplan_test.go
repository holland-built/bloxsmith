package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/via"
)

// planUpstream fakes the two reads: IP spaces (paged to empty) and subnets
// (paged by _offset against a reported total).
func planUpstream(spaces, subnets []map[string]any, total int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		off, _ := strconv.Atoi(r.URL.Query().Get("_offset"))
		lim, _ := strconv.Atoi(r.URL.Query().Get("_limit"))
		rows := subnets
		if strings.HasSuffix(r.URL.Path, "/ipam/ip_space") {
			rows = spaces
		}
		page := []map[string]any{}
		if off < len(rows) {
			page = rows[off:min(off+lim, len(rows))]
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"results": page, "page": map[string]any{"total_size": strconv.Itoa(total)}})
	}
}

var planSpaces = []map[string]any{
	{"id": "plan", "name": "NIOS Plan"},
	{"id": "v1", "name": "AWS_SA_AMS_vpc-1"},
	{"id": "v2", "name": "AWS_SA_AMS_vpc-2"},
	{"id": "other", "name": "Office"},
}

func awsRow(id, space, addr string, cidr int, extra map[string]any) map[string]any {
	tags := map[string]any{"external_provider/aws": "true", "discovery_aws/subnet_id": "subnet-" + id}
	for k, v := range extra {
		tags[k] = v
	}
	m := row(id, space, addr, cidr)
	m["tags"] = tags
	return m
}

func planFixture() []map[string]any {
	return []map[string]any{
		row("p1", "plan", "10.0.1.0", 24),
		row("p2", "plan", "10.0.2.0", 24),              // nothing built
		row("p3", "plan", "10.0.3.0", 24),              // only overlapping ranges are built
		row("p6", "plan", "2001:0DB8:0000:0001::", 64), // IPv6, written long
		row("o1", "other", "10.0.2.0", 24),             // ordinary subnet, same range
		awsRow("c1", "v1", "10.0.1.0", 24, map[string]any{"discovery_aws/Name": "web-a", "discovery_aws/Owner": "123456789012"}),
		awsRow("c2", "v2", "10.0.1.0", 24, nil), // same range, second VPC
		awsRow("c3", "v1", "10.0.3.0", 25, nil), // inside p3, not equal
		awsRow("c4", "v2", "10.0.0.0", 16, nil), // contains p3, not equal
		awsRow("c6", "v1", "2001:db8:0:1::", 64, map[string]any{"discovery_aws/Owner": "pat"}),
		row("p7", "plan", "2001:db8:0:2::", 64),
		awsRow("c7", "v2", "2001:db8:0:2::", 80, nil), // same IPv6 address, different prefix length
	}
}

func planRows(t *testing.T, res map[string]any) map[string]CloudPlanRow {
	t.Helper()
	if res["status"] != "ok" {
		t.Fatalf("status = %v (%v)", res["status"], res["error"])
	}
	out := map[string]CloudPlanRow{}
	for _, r := range res["rows"].([]CloudPlanRow) {
		out[r.ID] = r
	}
	return out
}

func TestCloudPlan_StatesMatchingAndNames(t *testing.T) {
	rows := planFixture()
	s, _ := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)))
	res := s.FetchCloudPlan("plan")
	got := planRows(t, res)
	want := map[string]string{"c1": "built", "c2": "built", "c6": "built", "c7": "not_planned", "p7": "not_built", "c3": "not_planned", "c4": "not_planned", "p2": "not_built", "p3": "not_built"}
	if len(got) != len(want) {
		t.Fatalf("rows = %+v", got)
	}
	for id, st := range want {
		if got[id].State != st {
			t.Errorf("%s state = %q, want %q", id, got[id].State, st)
		}
	}
	// Account and VPC are named; no account detail is "Unknown".
	if r := got["c1"]; r.Account != "123456789012" || r.Network != "AWS_SA_AMS_vpc-1" || r.CloudName != "web-a" || r.Cloud != "AWS" {
		t.Errorf("c1 = %+v", r)
	}
	if r := got["c6"]; r.Account != "Unknown" || r.Owner != "pat" || r.Prefix != "2001:db8:0:1::/64" {
		t.Errorf("c6 = %+v", r)
	}
	// Same range in two VPCs: two rows, both flagged.
	if got["c1"].Matches != 2 || got["c2"].Matches != 2 || got["c6"].Matches != 1 || got["c2"].Network != "AWS_SA_AMS_vpc-2" {
		t.Errorf("matches: c1 %+v c2 %+v c6 %+v", got["c1"], got["c2"], got["c6"])
	}
	if tot := res["totals"].(CloudPlanTotals); tot != (CloudPlanTotals{Built: 3, NotBuilt: 3, NotPlanned: 3, Ambiguous: 2}) {
		t.Errorf("totals = %+v", tot)
	}
	if res["planned"] != 5 || res["discovered"] != 6 {
		t.Errorf("planned %v discovered %v", res["planned"], res["discovered"])
	}
}

func TestCloudPlan_AllPagesRead(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < overlapPage+3; i++ {
		rows = append(rows, row("p"+strconv.Itoa(i), "plan", "10."+strconv.Itoa(i/256)+"."+strconv.Itoa(i%256)+".0", 24))
	}
	s, _ := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)))
	if n := len(planRows(t, s.FetchCloudPlan("plan"))); n != overlapPage+3 {
		t.Fatalf("rows = %d", n)
	}
}

func TestCloudPlan_ShortOrFailedReadIsIncomplete(t *testing.T) {
	rows := planFixture()
	short, _ := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)+1))
	dead, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(500) })
	bad := append(planFixture(), awsRow("c9", "v1", "not-an-address", 24, nil))
	unreadable, _ := newAIToolsTestService(t, planUpstream(planSpaces, bad, len(bad)))
	for name, s := range map[string]*Service{"short": short, "dead": dead, "unreadable": unreadable} {
		res := s.FetchCloudPlan("plan")
		if res["status"] != "incomplete" || res["rows"] != nil || res["totals"] != nil || getStr(res["error"]) == "" {
			t.Errorf("%s: %+v", name, res)
		}
	}
}

// A space this account doesn't have must not read as an empty plan.
func TestCloudPlan_UnknownSpaceIsNotAnEmptyPlan(t *testing.T) {
	rows := planFixture()
	s, _ := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)))
	if res := s.FetchCloudPlan("gone"); res["status"] != "error" || res["rows"] != nil {
		t.Fatalf("%+v", res)
	}
}

type planRouter struct {
	mu    sync.Mutex
	paths map[string]bool
}

func (p *planRouter) Read(_ context.Context, _, path string, _ map[string]string, _ string) (any, bool, string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.paths[path] = true
	return nil, false, "the MCP didn't answer"
}

// Every read is offered to the MCP first, a fallback is recorded for the note,
// and nothing but GET reaches Infoblox. A second report reads again.
func TestCloudPlan_ReadsThroughMCPFirstAndOnlyReads(t *testing.T) {
	rows := planFixture()
	up := planUpstream(planSpaces, rows, len(rows))
	var gets int
	var mu sync.Mutex
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		mu.Lock()
		gets++
		mu.Unlock()
		up(w, r)
	})
	router, trace := &planRouter{paths: map[string]bool{}}, &via.Trace{}
	s = s.With(s.Rest.WithRouter(router).WithTrace(trace))
	planRows(t, s.FetchCloudPlan("plan"))
	if !router.paths["/api/ddi/v1/ipam/subnet"] || !router.paths["/api/ddi/v1/ipam/ip_space"] {
		t.Errorf("offered to MCP: %v", router.paths)
	}
	if sum := trace.Summary(); sum == nil || sum.API == 0 || sum.Why == "" {
		t.Errorf("fallback not recorded: %+v", sum)
	}
	first := gets
	s.FetchCloudPlan("plan")
	if gets != 2*first {
		t.Errorf("a second report did not read again: %d then %d", first, gets)
	}
}

// AWS puts the account number in discovery_attrs, not in the tags (live
// 2026-12-07). It wins over the Owner tag, and the field has to be asked for.
func TestCloudPlan_AccountFromDiscoveryAttrs(t *testing.T) {
	c := awsRow("c1", "v1", "10.0.1.0", 24, map[string]any{"discovery_aws/Owner": "123456789012"})
	c["discovery_attrs"] = map[string]any{"account_id": "180055168084", "region": "us-east-1"}
	rows := []map[string]any{c}
	s, paths := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)))
	if got := planRows(t, s.FetchCloudPlan("plan"))["c1"].Account; got != "180055168084" {
		t.Errorf("account = %q", got)
	}
	if !strings.Contains(strings.Join(*paths, " "), "discovery_attrs") {
		t.Errorf("discovery_attrs not requested: %v", *paths)
	}
}

func TestCloudPlan_BuiltThenNotBuiltThenNotPlanned(t *testing.T) {
	rows := planFixture()
	s, _ := newAIToolsTestService(t, planUpstream(planSpaces, rows, len(rows)))
	var got []string
	for _, r := range s.FetchCloudPlan("plan")["rows"].([]CloudPlanRow) {
		if len(got) == 0 || got[len(got)-1] != r.State {
			got = append(got, r.State)
		}
	}
	if strings.Join(got, ",") != "built,not_built,not_planned" {
		t.Errorf("order = %v", got)
	}
}

// A total of 0 with no results list is not an empty answer: an empty list is
// sent as "results": [].
func TestCloudPlan_NoResultsListIsIncomplete(t *testing.T) {
	up := planUpstream(planSpaces, nil, 0)
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/ipam/subnet") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"page":{"total_size":"0"}}`))
			return
		}
		up(w, r)
	})
	if res := s.FetchCloudPlan("plan"); res["status"] != "incomplete" || res["rows"] != nil {
		t.Errorf("%+v", res)
	}
	empty, _ := newAIToolsTestService(t, up)
	if res := empty.FetchCloudPlan("plan"); res["status"] != "ok" {
		t.Errorf("a real empty list: %+v", res)
	}
}
