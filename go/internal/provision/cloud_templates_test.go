package provision

import (
	"fmt"
	"strings"
	"testing"
)

func TestValidateSite_HostOffset(t *testing.T) {
	base := func(offset any) M {
		return M{
			"site": M{"name": "x", "region": "AWS", "environment": "production"},
			"network": M{"ip_space": "default", "subnets": []any{
				M{"name": "lan", "purpose": "p", "cidr": 28, "dhcp": true, "dhcp_start": 8, "dhcp_end": 12},
			}},
			"hosts": []any{M{"hostname": "h", "subnet": "lan", "offset": offset}},
		}
	}
	cases := []struct {
		offset any
		want   string
	}{
		{4, ""},
		{13, ""},
		{"four", "Must be an integer"},
		{0, "outside 1-14"},
		{15, "outside 1-14"},
		{10, "inside the network's DHCP range"},
	}
	for _, c := range cases {
		res := ValidateTemplate(base(c.offset), "t")
		errs := fmt.Sprint(res["errors"])
		if c.want == "" && res["valid"] != true {
			t.Fatalf("offset %v: errors = %s, want valid", c.offset, errs)
		}
		if c.want != "" && !strings.Contains(errs, c.want) {
			t.Fatalf("offset %v: errors = %s, want %q", c.offset, errs, c.want)
		}
	}
}

// Every cloud site template keeps its hosts and DHCP ranges off the addresses
// the cloud keeps for itself: AWS and Azure the network address, +1 to +3 and
// the last; Google Cloud the network address, +1, the second-to-last and the
// last. AWS networks are /28 or larger, the smallest AWS accepts.
