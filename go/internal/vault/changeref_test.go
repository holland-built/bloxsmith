package vault

import "testing"

// The "Require a change reference" setting: per identity, off by default,
// persisted in the vault, and an old vault (no require_ref) loads as off.

func TestRequireRef_DefaultOff(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	if v.RequireRef("t1/-") {
		t.Error("a fresh vault must not require a change reference")
	}
	if v.RequireRef("") {
		t.Error("a blank identity must not read as on")
	}
}

func TestSetRequireRef_PersistsAndRevokes(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	res := v.SetRequireRef("t1/-", true)
	if okv, _ := res["ok"].(bool); !okv {
		t.Fatalf("set failed: %v", res)
	}
	if !v.RequireRef("t1/-") || v.RequireRef("t1/acct9") {
		t.Fatal("setting must apply to exactly the one identity")
	}
	path := v.Path()
	v.Lock()
	re := New(path)
	if err := re.Unlock("writelock-test-pass"); err != nil {
		t.Fatal(err)
	}
	if !re.RequireRef("t1/-") {
		t.Fatal("setting did not survive reopen")
	}
	re.SetRequireRef("t1/-", false)
	re.Lock()
	re2 := New(path)
	if err := re2.Unlock("writelock-test-pass"); err != nil {
		t.Fatal(err)
	}
	if re2.RequireRef("t1/-") {
		t.Fatal("turning it off did not persist")
	}
}

func TestSetRequireRef_BlankAndLockedRefused(t *testing.T) {
	v := newUnlockedVault(t)
	if okv, _ := v.SetRequireRef("  ", true)["ok"].(bool); okv {
		t.Error("blank id accepted")
	}
	v.Lock()
	if okv, _ := v.SetRequireRef("t1/-", true)["ok"].(bool); okv {
		t.Error("locked vault accepted")
	}
	if v.RequireRef("t1/-") {
		t.Error("locked vault answered on")
	}
}

func TestRequireRef_DroppedWithTenant(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	v.SetRequireRef("t1/-", true)
	v.mu.Lock()
	v.forgetTenantWrites("t1")
	v.mu.Unlock()
	if v.RequireRef("t1/-") {
		t.Error("setting outlived its tenant")
	}
}
