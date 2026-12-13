package vault

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// A vault held open by one process while another re-seals the file. The open one
// still has the old key and salt, so saving it used to bring the old passphrase
// back without a word.

func TestSave_RefusesWhenTheFileWasResealedElsewhere(t *testing.T) {
	server := newUnlockedVault(t, Tenant{ID: "t1", Label: "Delta", Key: "Token k1"})
	if err := server.Save(); err != nil {
		t.Fatal(err)
	}

	other := New(server.path)
	if err := other.Unlock(lcInitPass); err != nil {
		t.Fatal(err)
	}
	const newPass = "rotated-elsewhere-1"
	if err := other.Rotate(newPass); err != nil {
		t.Fatal(err)
	}
	rotated, err := os.ReadFile(server.path)
	if err != nil {
		t.Fatal(err)
	}

	if err := server.Save(); !errors.Is(err, ErrChangedOnDisk) {
		t.Fatalf("save over a re-sealed vault: err = %v, want ErrChangedOnDisk", err)
	}
	// Every mutation must report the failure and forget the change it did not store.
	if res := server.SetAxur("axur-not-real"); res["ok"] != false || server.AxurKey() != "" {
		t.Errorf("SetAxur: %v, key kept in memory: %v", res, server.AxurKey() != "")
	}
	if res := server.AddTenant("New", "Token k2", nil); res["ok"] != false || server.TenantCount() != 1 {
		t.Errorf("AddTenant: %v, tenants in memory: %d, want 1", res, server.TenantCount())
	}
	// A rotate from the stale copy would undo the other one just as surely.
	if err := server.Rotate("rotated-by-the-stale-copy"); !errors.Is(err, ErrChangedOnDisk) {
		t.Errorf("Rotate from a stale copy: err = %v, want ErrChangedOnDisk", err)
	}
	if now, err := os.ReadFile(server.path); err != nil || !bytes.Equal(now, rotated) {
		t.Fatalf("a refused save changed the file (read error: %v)", err)
	}
	if _, err := os.Stat(server.path + ".tmp"); err == nil {
		t.Error("a refused save left its temporary file behind")
	}

	// What the error tells the operator to do has to work.
	if err := server.Unlock(newPass); err != nil {
		t.Fatalf("unlock again with the new passphrase: %v", err)
	}
	if res := server.SetAxur("axur-not-real"); res["ok"] != true {
		t.Errorf("SetAxur after unlocking again: %v", res)
	}
}

func TestSave_RefusesAFileItCannotRecognise(t *testing.T) {
	v := newUnlockedVault(t)
	junk := []byte(`{"v":2,"salt":"half a wri`)
	if err := os.WriteFile(v.path, junk, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := v.Save(); err == nil {
		t.Error("save replaced a file it could not read the salt of")
	}
	if now, _ := os.ReadFile(v.path); !bytes.Equal(now, junk) {
		t.Error("a refused save changed the file")
	}
}

// The guard must stay out of the way of one process using its own vault.
func TestSave_OrdinaryLifecycleIsNotRefused(t *testing.T) {
	lcSandboxHome(t)
	v := New(filepath.Join(t.TempDir(), "vault.json"))
	step := func(what string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}
	}
	step("init", v.Init("first-passphrase"))
	step("save", v.Save())
	step("save again", v.Save())
	step("rotate", v.Rotate("second-passphrase"))
	step("save after rotate", v.Save())
	step("rotate twice", v.Rotate("third-passphrase"))
	v.Lock()
	step("unlock", v.Unlock("third-passphrase"))
	step("save after unlock", v.Save())
	step("reset", v.Reset())
	step("init after reset", v.Init("fourth-passphrase"))
	step("save after re-init", v.Save())

	// Same salt, newer content: another process saved without rotating.
	other := New(v.path)
	step("second copy unlock", other.Unlock("fourth-passphrase"))
	step("second copy save", other.Save())
	step("save after a same-salt change", v.Save())

	// A legacy file is upgraded in place by Unlock, then saved and rotated.
	useRealKDF(t)
	old := New(v1FixtureCopy(t))
	step("unlock v1", old.Unlock(fixturePassphrase))
	if got := readEnvelope(t, old.path).V; got != currentVaultVersion {
		t.Fatalf("v1 file was not migrated: v=%d", got)
	}
	step("save after migration", old.Save())
	step("rotate after migration", old.Rotate("fifth-passphrase"))
	step("reopen", New(old.path).Unlock("fifth-passphrase"))
}
