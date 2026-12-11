package vault

import "testing"

// prodKDF is the production scrypt table, captured at package init so the
// switch below can always put it back.
var prodKDF = kdfByVersion

// testCheapKDF has the same shape as the production table at a tiny cost. The
// two rows keep different costs so a file sealed under one version still cannot
// be opened with the other's key.
var testCheapKDF = map[int]kdfParams{
	1: {N: 1 << 4, R: 8, P: 1, KeyLen: 32},
	2: {N: 1 << 5, R: 8, P: 1, KeyLen: 32},
}

// UseCheapKDFForTests lets ANOTHER package's tests (internal/server builds a
// fresh vault for almost every test) skip the N=2^17 scrypt derive, which takes
// over a second each under -race and pushed that package past CI's 10-minute
// limit. cheap=false puts the production table back.
//
// It panics unless the running binary is a `go test` binary, so no build of
// bloxsmith and no environment variable can make a real vault use the cheap
// table. Call it from TestMain, or from a test that does not call t.Parallel:
// the table is a plain package variable, and only non-parallel tests are
// guaranteed to run while no other test is deriving.
func UseCheapKDFForTests(cheap bool) {
	if !testing.Testing() {
		panic("vault.UseCheapKDFForTests called outside a test binary")
	}
	if cheap {
		kdfByVersion = testCheapKDF
	} else {
		kdfByVersion = prodKDF
	}
}
