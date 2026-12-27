package server

import (
	"net/http"
	"path/filepath"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
)

// newDeleteDeps wires a Deps with a real edit client, a loopback Guard and a
// real audit.Log on a scratch file, whose path it returns for on-disk asserts.
func newDeleteDeps(t *testing.T, upstream http.HandlerFunc) (*Deps, string) {
	t.Helper()
	d, closeSrv := newTestDeps(t, emptyInventory(upstream)) // the free-address check reads see an empty tenant
	t.Cleanup(closeSrv)
	d.Guard = &httpx.Guard{Port: "8080"} // loopback -> SameOrigin -> admin
	d.Edit = edit.New(d.Rest)
	logPath := filepath.Join(t.TempDir(), "audit_log.jsonl")
	d.Audit = audit.New(logPath, "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})
	return d, logPath
}
