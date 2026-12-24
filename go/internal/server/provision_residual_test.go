package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
)

// --- rollback report survival, at the HTTP/SSE boundary ----------------------
//
// Provision now returns M{"rollback": {outcome, attempted, deleted, residual}}
// alongside its error. These tests pin that the report actually REACHES the two
// places an operator can read it — the SSE/HTTP error payload and the signed
// audit log — because until now it was built and then dropped on the floor, and
// the failure mode of dropping it again is completely silent.
//
// The audit assertions read the temp audit_log.jsonl from disk on purpose. A
// wrong detail type (a []map[string]any residual, say) makes canonicalJSON
// reject the entry, and auditAppend only LOGS that: the HTTP response still
// succeeds while nothing is recorded. Asserting on the call site alone would
// stay green through exactly that.

// newResidualDeps wires a Deps with the repo's real bundled templates, a
// tokenless Guard (loopback -> admin, satisfying the "operator" gate) and a real
// audit.Log on a scratch file, whose path it returns for on-disk assertions.
//
// The upstream sees none of freecheck's inventory reads: they are answered as
// an empty tenant (emptyInventory). newInventoryDeps passes them through.
func newResidualDeps(t *testing.T, upstream http.HandlerFunc) (*Deps, string) {
	t.Helper()
	return newInventoryDeps(t, emptyInventory(upstream))
}

// newInventoryDeps is newResidualDeps for an upstream that answers the
// inventory reads itself.
func newInventoryDeps(t *testing.T, upstream http.HandlerFunc) (*Deps, string) {
	t.Helper()
	d, closeSrv := newTestDeps(t, upstream)
	t.Cleanup(closeSrv)
	d.Guard = &httpx.Guard{Port: "8080"}
	d.Provision = provision.New(d.Rest, "../../templates")
	if state, _ := d.Provision.TemplatesDirState(); state != provision.DirPresent {
		t.Fatalf("templates not found at ../../templates — check the relative path from go/internal/server")
	}
	logPath := filepath.Join(t.TempDir(), "audit_log.jsonl")
	// Trust root in its own directory, as in production — the key must never sit
	// beside the log it signs.
	d.Audit = audit.New(logPath, "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})
	return d, logPath
}

// event name (or every entry when event == ""). A log file that was never
// created means zero entries, which is a legitimate assertion (T9).
func auditEntries(t *testing.T, path, event string) []map[string]any {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		t.Fatalf("read audit log %s: %v", path, err)
	}
	var out []map[string]any
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var e map[string]any
		if err := json.Unmarshal([]byte(line), &e); err != nil {
			t.Fatalf("audit log line %q is not JSON: %v", line, err)
		}
		if event == "" || e["event"] == event {
			out = append(out, e)
		}
	}
	return out
}

func residualAuditDetail(t *testing.T, entry map[string]any) map[string]any {
	t.Helper()
	det, ok := entry["detail"].(map[string]any)
	if !ok {
		t.Fatalf("audit entry has no detail object: %v", entry)
	}
	return det
}

// errorFrame returns the single error-bearing frame of a stream body.
func errorFrame(t *testing.T, frames []map[string]any) map[string]any {
	t.Helper()
	for _, f := range frames {
		if _, ok := f["error"]; ok {
			return f
		}
	}
	t.Fatalf("no error frame among %d frames", len(frames))
	return nil
}
