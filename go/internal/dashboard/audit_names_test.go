package dashboard

import "testing"

func TestAuditNames(t *testing.T) {
	for _, c := range []struct{ kind, path, want string }{
		{"auth_zone", "dns/auth_zone", "demo.example"},
		{"subnetservice", "ipam/subnet", "192.0.2.0/24 (Lab)"},
		{"addressblockservice", "ipam/address_block", "192.0.2.0/24 (Lab)"},
		{"fixedaddressservice", "dhcp/fixed_address", "192.0.2.0 (Lab)"},
		{"range", "ipam/range", "192.0.2.1 to 192.0.2.10"},
		{"option_code", "dhcp/option_code", "Lab (12)"},
		{"option_space", "dhcp/option_space", "Lab"},
	} {
		row := map[string]any{"fqdn": "demo.example.", "name": "Lab", "address": "192.0.2.0", "cidr": float64(24), "code": float64(12), "start": "192.0.2.1", "end": "192.0.2.10"}
		if got := auditName(c.kind, row); got != c.want || auditCollections[c.kind].path != c.path {
			t.Errorf("%s: %s, %q", c.kind, auditCollections[c.kind].path, got)
		}
	}
	// Infoblox refuses "name" on an address: it holds a list of names.
	if f := auditCollections["addressservice"].fields; f != "id,address,names,space" {
		t.Error(f)
	}
	named := map[string]any{"address": "192.0.2.1", "names": []any{map[string]any{"name": "printer.example.", "type": "user"}}}
	if got := auditName("addressservice", named); got != "192.0.2.1 (printer.example)" {
		t.Error(got)
	}
	if got := auditName("addressservice", map[string]any{"address": "192.0.2.1"}); got != "192.0.2.1" {
		t.Error(got)
	}
}
