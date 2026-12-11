package server

import (
	"os"
	"testing"

	"bloxsmith/internal/vault"
)

// TestMain gives this package's tests the vault's cheap test KDF. Nearly every
// test here builds a fresh vault with Init, and at the production N=2^17 each
// derive took about 1.3s under -race on a laptop and more on CI's runners,
// which pushed `go test -race` for this package past CI's 10-minute limit.
// None of these tests is about the KDF itself: internal/vault's own tests pin
// the real parameters. The one test whose meaning depends on a derive being
// expensive (the unlock throttle's timing check) switches back to the real
// table for itself; see useRealVaultKDF.
func TestMain(m *testing.M) {
	vault.UseCheapKDFForTests(true)
	os.Exit(m.Run())
}

// useRealVaultKDF puts the production scrypt table back for one test. The
// caller must not call t.Parallel: Go runs a non-parallel top-level test while
// no parallel test is running, so the swap cannot race another test's derive.
func useRealVaultKDF(t *testing.T) {
	t.Helper()
	vault.UseCheapKDFForTests(false)
	t.Cleanup(func() { vault.UseCheapKDFForTests(true) })
}
