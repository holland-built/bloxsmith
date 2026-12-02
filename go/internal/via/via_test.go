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
		"/api/attack-surface/v1/exposures/hostnames": "hostnames",
		"/api/infra/v1/detail_services":              "services",
		"/api/tdlad/v1/lookalike_domains":            "lookalike domains",
	} {
		if got := Plain(path); got != want {
			t.Errorf("Plain(%q) = %q, want %q", path, got, want)
		}
	}
}
