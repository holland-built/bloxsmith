package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
)

// --- shared wiring for write tests that check the audit log ------------------
//
// The audit assertions read the temp audit_log.jsonl from disk on purpose. A
// wrong detail type (a []map[string]any, say) makes canonicalJSON reject the
// entry, and auditAppend only LOGS that: the HTTP response still succeeds while
// nothing is recorded. Asserting on the call site alone would stay green through
// exactly that.

// newResidualDeps wires a Deps with a tokenless Guard (loopback -> admin,
// satisfying the "operator" gate) and a real audit.Log on a scratch file, whose
// path it returns for on-disk assertions.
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
	d.Provision = provision.New(d.Rest)
	logPath := filepath.Join(t.TempDir(), "audit_log.jsonl")
	// Trust root in its own directory, as in production — the key must never sit
	// beside the log it signs.
	d.Audit = audit.New(logPath, "app-v-test", "test-instance", audit.Options{TrustDir: t.TempDir()})
	return d, logPath
}

// emptyInventory answers the free-address check's reads as a tenant holding
// only block 10.0.0.0/8 in ipam/ip_space/sp-1, so a fake built for one create
// path need not know every list: freecheck's full inventory reads (the only
// requests that send _order_by) see an empty tenant, and a create's read of
// its block (_fields address,cidr,space) gets that block. Everything else goes
// to h.
func emptyInventory(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch {
		case r.Method == http.MethodGet && q.Get("_order_by") != "":
			w.Header().Set("Content-Type", "application/json")
			io.WriteString(w, `{"results":[]}`)
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/ipam/address_block/") && q.Get("_fields") == "address,cidr,space":
			w.Header().Set("Content-Type", "application/json")
			io.WriteString(w, `{"result":{"address":"10.0.0.0","cidr":8,"space":"ipam/ip_space/sp-1"}}`)
		default:
			h(w, r)
		}
	}
}

// subnetRow is one subnet in the list: in sp-1 and a child of the block
// unless space says otherwise.
func subnetRow(id, address, space string) string {
	parent := uaBlockID
	if space == "" {
		space = "ipam/ip_space/sp-1"
	} else {
		parent = "ipam/address_block/elsewhere"
	}
	return fmt.Sprintf(`{"id":"ipam/subnet/%s","address":%q,"cidr":24,"space":%q,"parent":%q}`, id, address, space, parent)
}

// auditEntries returns the entries of the audit log at path that carry this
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
