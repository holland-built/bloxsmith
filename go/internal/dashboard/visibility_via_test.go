package dashboard

import (
	"context"
	"strings"
	"testing"

	"bloxsmith/internal/via"
)

// visRouter plays the MCP router: it answers nothing, and says the subnet
// list went to the API because the MCP didn't answer, everything else because
// this account has no MCP permission.
type visRouter struct{}

func (visRouter) Read(_ context.Context, _, path string, _ map[string]string, _ string) (any, bool, string) {
	if strings.HasPrefix(path, "/api/ddi/v1/ipam/subnet") {
		return nil, false, via.Quiet
	}
	return nil, false, via.Denied
}

// Each finding group on the Visibility page says which way its own reads
// went, so a panel fed from the subnet list never shows the Cube.js reason.
// Every call still counts on the request's trace.
func TestVisibilityCounts_SaysWhichWayEachGroupWent(t *testing.T) {
	base := visTenantFull().service(t)
	req := via.New()
	s := base.With(base.Rest.WithRouter(visRouter{}).WithTrace(req))
	f := s.VisibilityCounts(via.With(context.Background(), req))
	for _, g := range []string{"zombie", "cmdb", "dnsRisk", "noncompliant", "subnets", "dnsMissing"} {
		v := f.ReadVia[g]
		if v == nil || v.API == 0 {
			t.Fatalf("%s: no record of its reads: %+v", g, v)
		}
		want := via.Denied
		if g == "subnets" {
			want = via.Quiet
		}
		if v.Why != want || v.MCP != 0 {
			t.Errorf("%s: %+v, want every read on the API because %q", g, v, want)
		}
	}
	total := 0
	for _, v := range f.ReadVia {
		total += v.API
	}
	if r := req.Summary(); r == nil || r.API < total {
		t.Errorf("request trace %+v holds fewer calls than the groups (%d)", r, total)
	}
}
