package server

// The three switches in Settings: Product, Health check and Demo. A group that
// is off leaves the menu (ui/src/lib/groups.js) and this file refuses its API.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/httpx"
)

type group uint8

const (
	grpProduct group = 1 << iota
	grpHealth
	grpDemo
	grpAlways group = 0 // sign-in, Settings and what the frame itself reads
)

type groupSwitches struct {
	Product bool `json:"product"`
	Health  bool `json:"health"`
	Demo    bool `json:"demo"`
	// Damaged: the saved file could not be read, so every group is off until an
	// admin saves the switches again. Never written to the file.
	Damaged bool `json:"damaged,omitempty"`
}

func (s groupSwitches) allows(g group) bool {
	if s.Damaged && g == grpProduct|grpHealth|grpDemo {
		return true // the pickers' lookups stay open while it is repaired
	}
	return g == grpAlways || (s.Product && g&grpProduct != 0) || (s.Health && g&grpHealth != 0) || (s.Demo && g&grpDemo != 0)
}

// routeGroups names who may use each registered route: any one group switched
// on is enough. Every route must be listed (TestEveryRouteHasAGroup).
var routeGroups = map[group][]string{
	grpAlways: {
		"/healthz", "/api/groups",
		"/api/vault/status", "/api/vault/init", "/api/vault/unlock", "/api/vault/tenant", "/api/vault/tenant-remove",
		"/api/vault/tenant-update", "/api/vault/tenant-writable", "/api/vault/tenant-require-ref", "/api/vault/tenant-health-report", "/api/vault/write-target", "/api/vault/active",
		"/api/vault/groq", "/api/vault/llm", "/api/vault/llm-test", "/api/vault/llm-models", "/api/vault/axur",
		"/api/vault/kentik", "/api/vault/test-key", "/api/vault/conn-test", "/api/vault/refresh-names",
		"/api/vault/lock", "/api/vault/reset",
		"/api/update/check", "/api/update/apply", "/api/update/status", "/api/update/auto",
		"/api/brand", "/api/logo", "/api/views", "/api/views/import", "/api/views/{name}", "/api/cache-bust",
		"/api/whoami", "/api/accounts", "/api/switch-account", "/api/mcp/test", "/api/mcp/write-status",
		// The connection dot and the header's search, on every page. Reads only.
		"/api/data", "/api/item/{kind}", "/api/search/ipam", "/api/search/dns", "/api/search/subnet",
		"/api/dossier", "/api/threat-lookup", "/api/kentik/traffic", "/api/csp/assets",
	},
	grpProduct: {
		"/api/csp/assets/preview", "/api/csp/assets/apply", "/api/csp/assets/undo",
		"/api/dns/zone-copy/targets", "/api/dns/zone-copy/check", "/api/dns/zone-copy/stream", "/api/dns/zone-copy/remove",
		"/api/csp/ip-history", "/api/csp/licence-use", "/api/csp/host-triage",
		"/api/csp-audit", "/api/csp-audit-count", "/api/audit/log", "/api/audit/export", "/api/alerts/snooze",
		"/api/hub/health", "/api/hub/domains", "/api/service-inventory", "/api/actions", "/api/actions/{id}",
		"/api/actions/{id}/status", "/api/incidents", "/api/incidents/{cat}", "/api/insights", "/api/dns-analytics",
		"/api/host-metrics", "/api/host-config", "/api/assets", "/api/lookalikes", "/api/axur", "/api/query",
		"/api/chart", "/api/chart/options", "/api/chart/values", "/api/chart/cubes", "/api/chart/fields", "/api/chart/any",
		"/api/ipam/addresses", "/api/ipam/addresses/", "/api/ipam/overlaps", "/api/ipam/cloud-plan",
		"/api/ipam/cloud-plan/spaces", "/api/ipam/subnets/unused", "/api/dns/zone-compare",
		"/api/dns/records", "/api/dns/records/", "/api/selfservice/allocate", "/api/edit/", "/api/edit/{type}/find",
		"/api/provision/block", "/api/teardown/block", "/api/retag/block", "/api/provision/stream",
		"/api/provision/site/stream", "/api/teardown/site/stream",
		"/api/lists/inforank", "/api/lists/busiest", "/api/lists/never-add", "/api/lists/targets", "/api/lists/items",
		"/api/lists/apply", "/api/lists/watches", "/api/lists/watch", "/api/lists/proposals", "/api/lists/proposal/apply",
		"/api/block-domain", "/api/unblock-domain", "/api/made/find", "/api/made/delete", "/api/made/restore",
	},
	grpHealth: {
		"/api/health-report", "/api/topology",
		"/api/best-practices", "/api/drift/check", "/api/protected-names/comparison", "/api/protected-names/comparison/dhcp",
	},
	grpDemo: {
		"/api/demo/status", "/api/demo/preflight", "/api/vault/demo", "/api/provision/demo/stream",
		"/api/teardown/demo/stream", "/api/provision/seed-demo/stream", "/api/teardown/seed-demo/stream", "/api/demo/regional-job",
		"/api/demo-data", "/api/demo-data/remove", "/api/protected-names/demo",
		"/api/lab/state", "/api/lab/grid", "/api/lab/preflight", "/api/lab/check",
		"/api/lab/preview", "/api/lab/build", "/api/lab/resume", "/api/lab/teardown",
	},
	grpProduct | grpHealth: {"/api/hub/security", "/api/visibility-counts"},
	grpProduct | grpDemo:   {"/api/desk/runs", "/api/desk/plan", "/api/desk/run", "/api/desk/remove"},
	// Sample data (Demo) and real data share these; groupFor reads the request
	// to tell which. Real data: the check is Health, apply and undo (which
	// change things) are Product, so Health check only reads.
	grpHealth | grpDemo: {"/api/protected-names", "/api/protected-names/preview", "/api/protected-names/apply", "/api/protected-names/undo"},
	// The pickers' lookups.
	grpProduct | grpHealth | grpDemo: {
		"/api/ipam/spaces", "/api/ipam/blocks", "/api/ipam/subnets", "/api/dns/zones", "/api/desk/spaces",
		"/api/templates", "/api/templates/validate",
	},
}

var groupByPath = func() map[string]group {
	m := map[string]group{}
	for g, paths := range routeGroups {
		for _, p := range paths {
			m[p] = g
		}
	}
	return m
}()

// pathGroup is a request path's group, including paths that carry an id.
func pathGroup(path string) group {
	if g, ok := groupByPath[path]; ok {
		return g
	}
	under := func(prefixes ...string) bool {
		for _, p := range prefixes {
			if strings.HasPrefix(path, p) {
				return true
			}
		}
		return false
	}
	switch {
	case under("/api/lab/") || path == "/api/lab":
		return grpDemo // anything added there later
	// Every other /api/csp/ read feeds a Product page.
	case under("/api/csp/", "/api/actions/", "/api/incidents/", "/api/dns/records/", "/api/ipam/addresses/", "/api/edit/"):
		return grpProduct
	}
	return grpAlways
}

// peekBody reads a request's JSON without using it up.
func peekBody(r *http.Request) map[string]any {
	var b map[string]any
	if r.Body == nil {
		return b
	}
	limit := int64(requestBodyLimit(r.URL.Path))
	raw, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
	if err == nil {
		_ = json.Unmarshal(raw, &b)
	}
	return b
}

// groupFor is the group one request needs. Shared routes are narrowed by what
// is asked of them, so an enabled page never carries a disabled one in.
func (d *Deps) groupFor(r *http.Request) group {
	path := r.URL.Path
	g := pathGroup(path)
	switch {
	case g == grpHealth|grpDemo:
		demo := r.URL.Query().Get("demo") == "1"
		if r.Method == http.MethodPost { // the handlers go by the body
			demo = protectedDemoFlag(peekBody(r))
		}
		if demo {
			return grpDemo
		}
		if path == "/api/protected-names/apply" || path == "/api/protected-names/undo" {
			return grpProduct
		}
		return grpHealth
	case path == "/api/made/delete":
		// One recorded demo item may be removed with only Demo on; everything
		// else, including items Bloxsmith did not make, stays Product.
		if d.isDemoItem(r) {
			return grpProduct | grpDemo
		}
		return grpProduct
	case path == "/api/desk/run":
		if anyStr(peekBody(r)["job"]) == "demo" {
			return grpDemo
		}
		return grpProduct
	case path == "/api/desk/remove":
		b := peekBody(r)
		if anyStr(b["demo_change"]) != "" {
			return grpDemo
		}
		if l := d.ledger(); l != nil {
			if run, found, _ := l.Get(anyStr(b["run"])); found && (run.Job == "demo" || run.Job == demoDataJob) {
				return grpDemo
			}
		}
		return grpProduct
	}
	return g
}

// isDemoItem reports whether a delete names something a demo made, matched the
// way madeDelete itself matches it.
func (d *Deps) isDemoItem(r *http.Request) bool {
	b := peekBody(r)
	kind := anyStr(b["kind"])
	if _, ok := madeKinds[kind]; !ok {
		return false
	}
	id, valid := canonicalID(kind, anyStr(b["id"]))
	l := d.ledger()
	if !valid || l == nil {
		return false
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" {
		return false
	}
	run, _, found := findMade(l, kind, id, tenant)
	return found && (run.Job == "demo" || run.Job == demoDataJob)
}

var groupsMu sync.Mutex

// groupsMidSave runs between a save's read and its write; a test widens it.
var groupsMidSave = func() {}

// groups reads the saved switches.
func (d *Deps) groups() groupSwitches {
	groupsMu.Lock()
	defer groupsMu.Unlock()
	return d.groupsLocked()
}

// groupsLocked: only a MISSING file means there are none yet. They are then
// decided and saved: Demo starts on only where this install already made
// something with a demo tool, so an update never takes away its tear down. A
// file that cannot be read or understood turns nothing back on.
func (d *Deps) groupsLocked() groupSwitches {
	if d.StateDir == "" {
		return groupSwitches{Product: true, Health: true}
	}
	raw, err := os.ReadFile(filepath.Join(d.StateDir, "groups.json"))
	if os.IsNotExist(err) {
		s := groupSwitches{Product: true, Health: true, Demo: d.usedDemoTools()}
		if err := d.saveGroups(s); err != nil {
			d.logExc("groups", err)
		}
		return s
	}
	var f struct{ Product, Health, Demo *bool }
	if err != nil || json.Unmarshal(raw, &f) != nil || f.Product == nil || f.Health == nil || f.Demo == nil {
		return groupSwitches{Damaged: true}
	}
	return groupSwitches{Product: *f.Product, Health: *f.Health, Demo: *f.Demo}
}

// A page ignores an answer whose rev is lower than one it has had, so a status
// poll that started before a save cannot undo it. rev rises only when the
// answer changes, and starts from the clock so a restart never goes back.
var (
	groupsSeen groupSwitches
	groupsRev  int64
)

type groupsAnswer struct {
	groupSwitches
	Rev int64 `json:"rev"`
}

func answerLocked(s groupSwitches) groupsAnswer {
	if s != groupsSeen || groupsRev == 0 {
		groupsSeen, groupsRev = s, max(groupsRev+1, time.Now().UnixMilli())
	}
	return groupsAnswer{s, groupsRev}
}

func (d *Deps) groupsAnswer() groupsAnswer {
	groupsMu.Lock()
	defer groupsMu.Unlock()
	return answerLocked(d.groupsLocked())
}

func (d *Deps) saveGroups(s groupSwitches) error {
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	path := filepath.Join(d.StateDir, "groups.json")
	if err := os.WriteFile(path+".tmp", raw, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

// usedDemoTools looks only at plain files, so it works while the vault is locked.
func (d *Deps) usedDemoTools() bool {
	if ents, _ := os.ReadDir(filepath.Join(d.StateDir, "demo", "runs")); len(ents) > 0 {
		return true
	}
	if l := d.ledger(); l != nil {
		rs, _ := l.List()
		for _, run := range rs {
			if run.Job == "demo" || run.Job == demoDataJob {
				return true
			}
		}
	}
	log, _ := os.ReadFile(filepath.Join(d.StateDir, "audit_log.jsonl"))
	for _, event := range []string{"demo-settings", "demo-build", "provision-seed-demo", "demo-data-setup"} {
		if bytes.Contains(log, []byte(`"`+event+`"`)) {
			return true
		}
	}
	return false
}

func (d *Deps) withGroups(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") && !d.groups().allows(d.groupFor(r)) {
			d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "group_off": true,
				"error": "This is switched off. Turn its group on in Settings."})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// registerGroupRoutes: reading is part of GET /api/vault/status; saving is a
// setting for the whole server, so it needs admin, like overnight updates.
func (d *Deps) registerGroupRoutes(mux router) {
	mux.HandleFunc("POST /api/groups", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.roleGate(r, "admin") {
			d.json(w, r, 403, map[string]any{"ok": false, "error": "admin required"})
			return
		}
		if d.StateDir == "" {
			d.json(w, r, 500, map[string]any{"ok": false, "error": "This install has no state folder to save the switches in."})
			return
		}
		// One lock across read, apply and save, so two saves keep each other.
		groupsMu.Lock()
		s := d.groupsLocked()
		groupsMidSave()
		for name, field := range map[string]*bool{"product": &s.Product, "health": &s.Health, "demo": &s.Demo} {
			if v, ok := b[name].(bool); ok {
				*field = v
			}
		}
		s.Damaged = false
		err := d.saveGroups(s)
		var saved groupsAnswer
		if err == nil {
			saved = answerLocked(s)
		}
		groupsMu.Unlock()
		if err != nil {
			d.json(w, r, 500, map[string]any{"ok": false, "error": "The switches could not be saved: " + err.Error()})
			return
		}
		d.auditAppend("groups-changed", httpx.Actor(r), map[string]any{"product": s.Product, "health": s.Health, "demo": s.Demo})
		d.json(w, r, 200, map[string]any{"ok": true, "groups": saved})
	}))
}
