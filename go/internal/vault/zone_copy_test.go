package vault

import "testing"

func TestKeyForTenantDoesNotSwitchAndRefusesLocked(t *testing.T) {
	id := "source"
	v := &Vault{unlocked: true, active: &id, tenants: []Tenant{{ID: "source", Key: "Token one", Label: "Source"}, {ID: "dest", Key: "Token two", Label: "Destination"}}}
	key, label, ok := v.KeyForTenant("dest")
	if !ok || key != "Token two" || label != "Destination" || v.ActiveTenantID() != "source" {
		t.Fatalf("wrong lookup: %q %q %v", key, label, ok)
	}
	if _, _, ok := v.KeyForTenant("missing"); ok {
		t.Fatal("unknown account accepted")
	}
	v.unlocked = false
	if key, _, ok := v.KeyForTenant("dest"); ok || key != "" {
		t.Fatal("locked key exposed")
	}
}
