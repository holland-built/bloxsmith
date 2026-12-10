package vault

import "testing"

// The "Show the Health Check report" setting: per identity, off by default,
// persisted in the vault, and an old vault (no health_report) loads as off.

func TestHealthReport_DefaultOff(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	if v.HealthReport("t1/-") {
		t.Error("a fresh vault must not show the Health Check report")
	}
	if v.HealthReport("") {
		t.Error("a blank identity must not read as on")
	}
}

func TestSetHealthReport_PersistsAndRevokes(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	res := v.SetHealthReport("t1/-", true)
	if okv, _ := res["ok"].(bool); !okv {
		t.Fatalf("set failed: %v", res)
	}
	if !v.HealthReport("t1/-") || v.HealthReport("t1/acct9") {
		t.Fatal("setting must apply to exactly the one identity")
	}
	path := v.Path()
	v.Lock()
	re := New(path)
	if err := re.Unlock("writelock-test-pass"); err != nil {
		t.Fatal(err)
	}
	if !re.HealthReport("t1/-") {
		t.Fatal("setting did not survive reopen")
	}
	re.SetHealthReport("t1/-", false)
	re.Lock()
	re2 := New(path)
	if err := re2.Unlock("writelock-test-pass"); err != nil {
		t.Fatal(err)
	}
	if re2.HealthReport("t1/-") {
		t.Fatal("turning it off did not persist")
	}
}

func TestSetHealthReport_BlankAndLockedRefused(t *testing.T) {
	v := newUnlockedVault(t)
	if okv, _ := v.SetHealthReport("  ", true)["ok"].(bool); okv {
		t.Error("blank id accepted")
	}
	v.Lock()
	if okv, _ := v.SetHealthReport("t1/-", true)["ok"].(bool); okv {
		t.Error("locked vault accepted")
	}
	if v.HealthReport("t1/-") {
		t.Error("locked vault answered on")
	}
}

func TestHealthReport_DroppedWithTenant(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	v.SetHealthReport("t1/-", true)
	v.mu.Lock()
	v.forgetTenantWrites("t1")
	v.mu.Unlock()
	if v.HealthReport("t1/-") {
		t.Error("setting outlived its tenant")
	}
}

func TestHealthReport_OldVaultLoadsOff(t *testing.T) {
	v := New(v1FixtureCopy(t))
	if err := v.Unlock(fixturePassphrase); err != nil {
		t.Fatal(err)
	}
	if len(v.healthReport) != 0 || v.HealthReport("aabbccddeeff/-") {
		t.Fatal("old vault enabled the report")
	}
}

func TestHealthReport_TenantRemovalAndRekey(t *testing.T) {
	for _, operation := range []string{"remove", "rekey"} {
		t.Run(operation, func(t *testing.T) {
			v := newUnlockedVault(t, Tenant{ID: "t1", Label: "One", Key: "Token one"}, Tenant{ID: "t10", Label: "Ten", Key: "Token ten"})
			for _, id := range []string{"t1/-", "t1/account", "t10/-"} {
				if r := v.SetHealthReport(id, true); r["ok"] != true {
					t.Fatal(r)
				}
			}
			var result map[string]any
			if operation == "remove" {
				result = v.RemoveTenant("t1")
			} else {
				result = v.UpdateTenant("t1", "Token replacement", strp("One"))
			}
			if result["ok"] != true {
				t.Fatal(result)
			}
			if v.HealthReport("t1/-") || v.HealthReport("t1/account") || !v.HealthReport("t10/-") {
				t.Fatal("tenant settings not cleared precisely")
			}
			path := v.Path()
			v.Lock()
			v = New(path)
			if err := v.Unlock("writelock-test-pass"); err != nil {
				t.Fatal(err)
			}
			if v.HealthReport("t1/-") || v.HealthReport("t1/account") || !v.HealthReport("t10/-") {
				t.Fatal("clearing did not persist")
			}
		})
	}
}

func TestHealthReport_SaveFailureRollsBack(t *testing.T) {
	v := newUnlockedVault(t, Tenant{ID: "t1", Label: "One", Key: "Token one"})
	// An existing directory in the file's place makes the atomic save fail.
	original := v.path
	v.path = t.TempDir()
	if res := v.SetHealthReport("t1/-", true); res["ok"] == true {
		t.Fatal("save unexpectedly succeeded")
	}
	v.path = original
	if v.HealthReport("t1/-") {
		t.Fatal("failed save left report enabled")
	}
}
