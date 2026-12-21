package via

import (
	"reflect"
	"testing"
)

// One reply can carry several lists (/api/data has a dozen), and a panel shows
// only some of them, so the summary says which way each list went: a panel of
// zones must not say "no MCP permission" because the licences were refused.
func TestSummarySaysWhichWayEachListWent(t *testing.T) {
	tr := New()
	tr.MCPAt("/api/ddi/v1/ipam/subnet")
	tr.MCPAt("/api/ddi/v1/ipam/subnet")
	tr.APIAt("/api/ddi/v1/dns/auth_zone", NotChecked)
	tr.APIAt("/api/atcfw/v1/named_lists/901", Quiet)
	tr.APIAt("/api/atcfw/v1/named_lists?_limit=200", Denied)
	tr.API(Write)

	got := tr.Summary()
	if got.MCP != 2 || got.API != 4 || got.Why != Denied {
		t.Fatalf("totals = %+v", got)
	}
	want := []Part{
		{Path: "/api/ddi/v1/ipam/subnet", What: "subnets", MCP: 2},
		{Path: "/api/ddi/v1/dns/auth_zone", What: "zones", API: 1, Why: NotChecked},
		{Path: "/api/atcfw/v1/named_lists", What: "custom lists", API: 2, Why: Denied},
	}
	if !reflect.DeepEqual(got.By, want) {
		t.Errorf("By =\n %+v\nwant\n %+v", got.By, want)
	}
}

func TestPlainNames(t *testing.T) {
	for path, want := range map[string]string{
		"/api/ddi/v1/ipam/subnet/abc123":             "subnets",
		"/api/ddi/v1/dns/acl":                        "access lists",
		"/api/cubejs-security/v1/meta":               "the list of security counts",
		"/api/attack-surface/v1/exposures/hostnames": "hostnames",
		"/api/infra/v1/detail_services":              "services",
		"/api/tdlad/v1/lookalike_domains":            "lookalike domains",
	} {
		if got := Plain(path); got != want {
			t.Errorf("Plain(%q) = %q, want %q", path, got, want)
		}
	}
}

// A part of one request (one panel's reads out of a page-wide run) keeps its
// own record on a Sub trace, and every call still counts on the request's.
func TestSubRecordsOnItselfAndItsParent(t *testing.T) {
	req := New()
	a, b := req.Sub(), req.Sub()
	a.MCPAt("/api/ddi/v1/ipam/subnet")
	b.APIAt("/api/cubejs/v1/query", Quiet)
	if s := a.Summary(); s.MCP != 1 || s.API != 0 {
		t.Fatalf("a = %+v", s)
	}
	if s := b.Summary(); s.MCP != 0 || s.API != 1 || s.Why != Quiet {
		t.Fatalf("b = %+v", s)
	}
	if s := req.Summary(); s.MCP != 1 || s.API != 1 {
		t.Fatalf("request = %+v", s)
	}
	// No request trace: the part still keeps its own record.
	var none *Trace
	c := none.Sub()
	c.MCP()
	if s := c.Summary(); s == nil || s.MCP != 1 {
		t.Fatalf("sub of nil = %+v", s)
	}
}
