package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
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

// reportOf pulls the rollback report out of a frame / body / audit detail,
// failing loudly when the key is missing — the whole point of the change.
func reportOf(t *testing.T, m map[string]any, where string) map[string]any {
	t.Helper()
	rb, ok := m["rollback"]
	if !ok {
		t.Fatalf("%s carries no \"rollback\" key: %v", where, m)
	}
	rep, ok := rb.(map[string]any)
	if !ok {
		t.Fatalf("%s rollback is %T, want an object: %v", where, rb, rb)
	}
	return rep
}

func residualOf(t *testing.T, report map[string]any, where string) []any {
	t.Helper()
	res, ok := report["residual"].([]any)
	if !ok {
		t.Fatalf("%s report has no residual list: %v", where, report)
	}
	return res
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

// siteUpstream answers every read and write the REAL (non-dry) site path makes:
// subnets, DHCP ranges and the forward/reverse zones are all created cleanly,
// then the host create is refused with a 500 — the diagnosis' own repro. When
// refuseSubnetDeletes is set, the compensating DELETEs for the networks are
// refused too, so rollback finishes incomplete with one residual entry per
// subnet; otherwise every DELETE succeeds and rollback completes.
func blockUpstream() http.HandlerFunc {
	var mu sync.Mutex
	created := 0
	return func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == "DELETE":
			w.WriteHeader(500)
			io.WriteString(w, `{"error":"delete refused"}`)
		case strings.HasSuffix(path, "/ipam/ip_space"):
			io.WriteString(w, `{"results":[{"id":"ipam/ip_space/sp-1"}]}`)
		case r.Method == "GET" && strings.HasSuffix(path, "/ipam/address_block"):
			io.WriteString(w, `{"results":[]}`) // exists(): nothing there yet
		case r.Method == "POST" && strings.HasSuffix(path, "/ipam/address_block"):
			mu.Lock()
			created++
			i := created
			mu.Unlock()
			if i == 1 {
				io.WriteString(w, `{"result":{"id":"ipam/address_block/b-1"}}`)
				return
			}
			w.WriteHeader(500)
			io.WriteString(w, `{"error":"create refused"}`)
		default:
			w.WriteHeader(500)
			fmt.Fprintf(w, `{"error":"unexpected upstream call %s %s"}`, r.Method, path)
		}
	}
}

// T11 — the block route's 400 body AND its new provision-block-error entry both
// name the block rollback could not delete.
func TestProvisionBlock_ErrorBodyAndAuditCarryResidual(t *testing.T) {
	const blocksTemplate = "blocks/regional_address_blocks.yaml"
	d, logPath := newResidualDeps(t, blockUpstream())

	r := httptest.NewRequest("POST", "/api/provision/block", nil)
	r.RemoteAddr = "127.0.0.1:12345" // loopback -> SameOrigin -> admin role
	rr := httptest.NewRecorder()
	d.provisionBlock(rr, r, map[string]any{"template": blocksTemplate, "dry": "0"})

	if rr.Code != 400 {
		t.Fatalf("status = %d, want 400 (a ProvisionError is still a 400, exactly as provErr does); body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, ok := body["error"]; !ok {
		t.Fatalf("400 body lost its error message: %v", body)
	}
	report := reportOf(t, body, "/api/provision/block 400 body")
	if report["outcome"] != "incomplete" {
		t.Fatalf("outcome = %v, want \"incomplete\" (the compensating DELETE was refused); report=%v", report["outcome"], report)
	}
	res := residualOf(t, report, "/api/provision/block 400 body")
	if len(res) != 1 {
		t.Fatalf("residual has %d entries, want 1 (the one created block); report=%v", len(res), report)
	}
	entry, _ := res[0].(map[string]any)
	if entry["kind"] != "address_block" || entry["id"] != "ipam/address_block/b-1" || entry["status"] != float64(500) {
		t.Fatalf("residual entry = %v, want the live block ipam/address_block/b-1 with status 500", entry)
	}

	entries := auditEntries(t, logPath, "provision-block-error")
	if len(entries) != 1 {
		t.Fatalf("provision-block-error entries on disk = %d, want 1", len(entries))
	}
	detail := residualAuditDetail(t, entries[0])
	if detail["template"] != blocksTemplate {
		t.Fatalf("audit detail template = %v, want %q", detail["template"], blocksTemplate)
	}
	auditReport := reportOf(t, detail, "provision-block-error audit detail")
	if auditReport["outcome"] != "incomplete" {
		t.Fatalf("audit outcome = %v, want \"incomplete\"; report=%v", auditReport["outcome"], auditReport)
	}
	if r2 := residualOf(t, auditReport, "provision-block-error audit detail"); len(r2) != 1 {
		t.Fatalf("audit residual has %d entries, want 1 (same report as the body); report=%v", len(r2), auditReport)
	}
}
