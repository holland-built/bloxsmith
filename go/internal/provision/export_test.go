package provision

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/rest"
)

// EXPORT BEFORE DESTROY.
//
// Every test here is about one of two claims:
//
//  1. the record is on disk BEFORE the first delete leaves this machine, and
//  2. if it could not be written, NOTHING is deleted.
//
// The second is the one that is easy to write and not actually hold: a refusal
// returned after the DELETE has already gone out reads exactly like a refusal
// that held. So the fake upstream below counts deletes and the assertions check
// the count, not just the error — the same discipline v3.27.0's write-lock tests
// use ("each refusal also asserts the fake upstream was never reached").
//
// NO TEST HERE TOUCHES A REAL TENANT. Everything runs against httptest.

// fakeTenant is an Infoblox stand-in holding one site's worth of objects. It
// records every DELETE it receives, in order, and — crucially — what the export
// directory looked like at the moment each one arrived.
type fakeTenant struct {
	mu sync.Mutex

	// deletes is every path DELETEd, in order.
	deletes []string

	// exportsAtFirstDelete is the list of files in watchDir as it stood when the
	// FIRST delete arrived. This is the ordering proof: asserting the file exists
	// after Decommission returns would pass even if it were written last.
	exportsAtFirstDelete []string
	sawDelete            bool

	watchDir string
}

func (f *fakeTenant) handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			f.mu.Lock()
			f.deletes = append(f.deletes, r.URL.Path)
			if !f.sawDelete {
				f.sawDelete = true
				ents, _ := os.ReadDir(f.watchDir)
				for _, e := range ents {
					f.exportsAtFirstDelete = append(f.exportsAtFirstDelete, e.Name())
				}
			}
			f.mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(200)
			w.Write([]byte(`{}`))
			return
		}

		w.Header().Set("Content-Type", "application/json")
		p := r.URL.Path
		switch {
		case strings.HasSuffix(p, "/ipam/ip_space"):
			w.Write([]byte(`{"results":[{"id":"ipam/ip_space/space-1","name":"default","comment":"the space"}]}`))
		case strings.HasSuffix(p, "/dns/view"):
			w.Write([]byte(`{"results":[{"id":"dns/view/view-1","name":"default","comment":"the view"}]}`))
		case strings.HasSuffix(p, "/ipam/subnet"):
			// Two subnets, with the kind of body detail a rebuild needs and a
			// summary would drop.
			w.Write([]byte(`{"results":[
			  {"id":"ipam/subnet/sn-1","address":"10.20.0.0","cidr":24,"name":"ams-general",
			   "comment":"general purpose","tags":{"Site":"ams","Owner":"network-team"},
			   "dhcp_options":[{"option_code":"dhcp/option_code/3","option_value":"10.20.0.1"}]},
			  {"id":"ipam/subnet/sn-2","address":"10.20.1.0","cidr":24,"name":"ams-voice",
			   "comment":"voice vlan","tags":{"Site":"ams","Owner":"voice-team"}}
			],"page":{"total_size":"2"}}`))
		case strings.HasSuffix(p, "/dns/auth_zone"):
			w.Write([]byte(`{"results":[{"id":"dns/auth_zone/z-1","fqdn":"site-ams.example.com.",
			  "view":"dns/view/view-1","comment":"the site zone","primary_type":"cloud"}]}`))
		case strings.HasSuffix(p, "/ipam/range"):
			w.Write([]byte(`{"results":[{"id":"ipam/range/r-1","start":"10.20.0.100","end":"10.20.0.200",
			  "name":"ams-pool","tags":{"Site":"ams"}}]}`))
		case strings.HasSuffix(p, "/ipam/host"):
			w.Write([]byte(`{"results":[{"id":"ipam/host/h-1","name":"printer.site-ams.example.com",
			  "addresses":[{"address":"10.20.0.5"}]},{"id":"ipam/host/h-2","name":"other.example.com"}]}`))
		case strings.HasSuffix(p, "/ipam/address_block"):
			w.Write([]byte(`{"results":[
			  {"id":"ipam/address_block/b-1","address":"10.20.0.0","cidr":16,"tags":{"Status":"deployed"}},
			  {"id":"ipam/address_block/b-2","address":"10.20.0.0","cidr":20,"tags":{"Status":"deployed"}}
			]}`))
		default:
			w.Write([]byte(`{"results":[]}`))
		}
	}
}

func (f *fakeTenant) deleteCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.deletes)
}

// newExportHarness returns an engine wired to a fake tenant, plus the export dir.
// exportDir is created lazily by the writer, matching production.
func newExportHarness(t *testing.T, dir string) (*Engine, *fakeTenant, *httptest.Server) {
	t.Helper()
	ft := &fakeTenant{watchDir: dir}
	srv := httptest.NewServer(ft.handler())
	t.Cleanup(srv.Close)

	auth := rest.NewAuth("test-key", func() string { return "" })
	e := New(rest.New(srv.URL, auth), "")
	e = e.WithExport(&ExportWriter{
		Dir:         dir,
		Tenant:      "conn-abc/-",
		TenantLabel: "Fake Tenant",
		Version:     "3.31.0-test",
		Now:         func() time.Time { return time.Date(2026, 7, 30, 9, 15, 22, 0, time.UTC) },
	})
	return e, ft, srv
}

func readExport(t *testing.T, path string) map[string]any {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read export %s: %v", path, err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("export is not valid JSON: %v", err)
	}
	return m
}
func TestBlockTeardownWritesExportBeforeFirstDeleteAndRefusesWithout(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "teardown-exports")
	e, ft, _ := newExportHarness(t, dir)

	result, err := e.NewBlockDecommissioner("regional-pool", "default", false, func(M) {}).Decommission()
	if err != nil {
		t.Fatalf("block Decommission: %v", err)
	}
	if ft.deleteCount() == 0 {
		t.Fatal("no block deletes happened — this proves nothing")
	}
	if len(ft.exportsAtFirstDelete) != 1 {
		t.Fatalf("at the first block delete the export dir held %v — want the record already written",
			ft.exportsAtFirstDelete)
	}

	doc := readExport(t, result["export_path"].(string))
	if doc["kind"] != exportKindBlock {
		t.Fatalf("kind = %v, want %q", doc["kind"], exportKindBlock)
	}
	plan, _ := doc["plan"].(map[string]any)
	blocks, _ := plan["address_blocks"].([]any)
	if len(blocks) != 2 {
		t.Fatalf("plan holds %d address blocks, want 2", len(blocks))
	}
	// Deletion is deepest-child-first; a rebuild has to go the other way. Saying
	// so in the file is the difference between a record and a usable one.
	if s, _ := plan["restore_caution"].(string); !strings.Contains(s, "parent-first") {
		t.Fatalf("block export does not warn about re-create order: %q", s)
	}

	// And the refusal, with the delete count proving it held.
	ft2 := &fakeTenant{watchDir: t.TempDir()}
	srv2 := httptest.NewServer(ft2.handler())
	defer srv2.Close()
	auth := rest.NewAuth("test-key", func() string { return "" })
	e2 := New(rest.New(srv2.URL, auth), "").WithExport(&ExportWriter{Dir: "", Version: "t"})
	if _, err := e2.NewBlockDecommissioner("regional-pool", "default", false, func(M) {}).Decommission(); err == nil {
		t.Fatal("block teardown proceeded with no record of what it was deleting")
	}
	if n := ft2.deleteCount(); n != 0 {
		t.Fatalf("the block refusal sent %d DELETE(s) upstream", n)
	}
}

// A site name comes from a YAML template, so it reaches the filename. It must not
// be able to steer the file out of the export directory.
func TestExportFilenameCannotEscapeTheDirectory(t *testing.T) {
	w := &ExportWriter{
		Dir: "/state/teardown-exports",
		Now: func() time.Time { return time.Date(2026, 7, 30, 9, 15, 22, 0, time.UTC) },
	}
	for _, target := range []string{
		"../../etc/passwd",
		"a/b/c",
		"..",
		"",
		strings.Repeat("x", 300),
		"AMS-Prod",
	} {
		got := w.PlannedPath(exportKindSite, target)
		if filepath.Dir(got) != "/state/teardown-exports" {
			t.Fatalf("target %q escaped the export dir: %s", target, got)
		}
		if strings.Contains(filepath.Base(got), "/") || strings.Contains(filepath.Base(got), "..") {
			t.Fatalf("target %q produced an unsafe filename: %s", target, filepath.Base(got))
		}
	}

	// Case is folded and the timestamp leads, so files sort chronologically.
	if got := filepath.Base(w.PlannedPath(exportKindSite, "AMS-Prod")); got != "20260730T091522Z-teardown-site-ams-prod.json" {
		t.Fatalf("filename = %q", got)
	}
}

// Two runs against the same target in the same second must not silently become
// one file, with the second overwriting the first run's record.
func TestExportRefusesToOverwriteAnExistingRecord(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "teardown-exports")
	at := func() time.Time { return time.Date(2026, 7, 30, 9, 15, 22, 0, time.UTC) }
	w := &ExportWriter{Dir: dir, Version: "t", Now: at}

	first, err := w.Write(exportKindSite, "ams", M{"n": 1})
	if err != nil {
		t.Fatalf("first write: %v", err)
	}

	// Same clock, same target: the second write lands on the same name.
	if _, err := w.Write(exportKindSite, "ams", M{"n": 2}); err == nil {
		t.Fatal("the second run overwrote the first run's record without complaint")
	}

	// And the first record is untouched.
	doc := readExport(t, first)
	plan, _ := doc["plan"].(map[string]any)
	if plan["n"] != float64(1) {
		t.Fatalf("the first record was modified: %v", plan)
	}
}
