package server

// Disabling a part refuses its API. Dashboard only reads: what its pages can change is
// Automation, so ticking Automation off leaves nothing there that writes.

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
	grpDashboard group = 1 << iota
	grpAutomation
	grpReports
	grpLookup           // a picker's lookup, which also stays open while a damaged file is repaired
	grpAlways group = 0 // sign-in, Settings and what the frame itself reads
)

type groupSwitches struct {
	Dashboard  bool `json:"dashboard"`
	Automation bool `json:"automation"`
	Reports    bool `json:"reports"`
	// Damaged: the saved file could not be read, so every part is off until an
	// admin saves the ticks again. Never written to the file.
	Damaged bool `json:"damaged,omitempty"`
}

func (s groupSwitches) allows(g group) bool {
	if s.Damaged {
		return g == grpAlways || g&grpLookup != 0
	}
	return g == grpAlways || (s.Dashboard && g&grpDashboard != 0) || (s.Automation && g&grpAutomation != 0) ||
		(s.Reports && g&grpReports != 0)
}

// routeGroups names who may use each registered route: any one part switched on
// is enough. Every route must be listed (TestEveryRouteHasAGroup).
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
		// The connection dot and Search, on every page. Reads only.
		"/api/data", "/api/item/{kind}", "/api/search/ipam", "/api/search/dns", "/api/search/subnet",
		"/api/dossier", "/api/threat-lookup", "/api/kentik/traffic", "/api/csp/assets", "/api/csp/ip-history", "/api/csp/asset-detail",
	},
	grpDashboard: {
		"/api/csp/licence-use", "/api/csp/host-triage", "/api/csp-audit-count", "/api/alerts/snooze",
		"/api/hub/health", "/api/hub/domains", "/api/hub/security", "/api/service-inventory", "/api/actions", "/api/actions/{id}",
		"/api/incidents", "/api/incidents/{cat}", "/api/insights", "/api/dns-analytics",
		"/api/host-metrics", "/api/host-config", "/api/assets", "/api/lookalikes", "/api/axur", "/api/query",
		"/api/ipam/overlaps", "/api/ipam/cloud-plan", "/api/ipam/cloud-plan/spaces", "/api/ipam/subnets/unused", "/api/dns/zone-compare",
	},
	grpAutomation: {
		"/api/demo-data", "/api/demo-data/remove", "/api/lab/state", "/api/lab/teardown", "/api/desk/plan", "/api/desk/run", "/api/desk/remove",
		"/api/csp-audit", "/api/audit/export", "/api/actions/{id}/status",
		"/api/csp/assets/preview", "/api/csp/assets/apply", "/api/csp/assets/undo",
		"/api/dns/zone-copy/targets", "/api/dns/zone-copy/check", "/api/dns/zone-copy/stream", "/api/dns/zone-copy/remove",
		"/api/ipam/addresses", "/api/ipam/addresses/", "/api/dns/records", "/api/dns/records/",
		"/api/selfservice/allocate", "/api/edit/", "/api/edit/{type}/find",
		"/api/provision/block", "/api/teardown/block", "/api/retag/block", "/api/provision/stream",
		"/api/lists/inforank", "/api/lists/busiest", "/api/lists/never-add", "/api/lists/targets",
		"/api/lists/apply", "/api/lists/watches", "/api/lists/watch", "/api/lists/proposal/apply",
		"/api/block-domain", "/api/unblock-domain", "/api/made/find", "/api/made/delete", "/api/made/restore",
	},
	grpReports: {
		"/api/protected-names", "/api/protected-names/preview", "/api/protected-names/apply", "/api/protected-names/undo", "/api/protected-names/demo",
		"/api/csp/value-security", "/api/csp/value-platform", "/api/csp/value-daily",
		"/api/chart/values", "/api/chart/cubes", "/api/chart/fields", "/api/chart/any",
		"/api/health-report", "/api/topology",
		"/api/best-practices", "/api/drift/check", "/api/protected-names/comparison", "/api/protected-names/comparison/dhcp",
	},
	grpDashboard | grpAutomation: {"/api/lists/proposals", "/api/lists/items"},
	grpDashboard | grpReports:    {"/api/visibility-counts"},
	// A saved chart can sit on a page of any of these.
	grpDashboard | grpAutomation | grpReports: {"/api/chart", "/api/chart/options"},
	grpAutomation | grpReports:                {"/api/audit/log", "/api/desk/runs"},
	// The pickers' lookups, which Settings' checklist also reads.
	grpDashboard | grpAutomation | grpReports | grpLookup: {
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
	// Every other /api/csp/ read feeds a Dashboard page.
	case under("/api/csp/", "/api/incidents/"):
		return grpDashboard
	case strings.HasPrefix(path, "/api/actions/"):
		if strings.HasSuffix(path, "/status") {
			return grpAutomation
		}
		return grpDashboard
	case under("/api/dns/records/", "/api/ipam/addresses/", "/api/edit/"):
		return grpAutomation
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
	if (path == "/api/protected-names/apply" || path == "/api/protected-names/undo") && !protectedDemoFlag(peekBody(r)) {
		return grpAutomation
	}
	return g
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

// groupsFile is groups.json. Version 2 holds the four ticks. The three old
// switches are written beside them for an older Bloxsmith put back in its place:
// it had one switch for Dashboard and Automation, so that one is on only when
// both are, and going back never turns a change on that was off.
type groupsFile struct {
	Version    int   `json:"version,omitempty"`
	Dashboard  *bool `json:"dashboard,omitempty"`
	Automation *bool `json:"automation,omitempty"`
	Reports    *bool `json:"reports,omitempty"`
	Demos      *bool `json:"demos,omitempty"`
	Product    *bool `json:"product"`
	Health     *bool `json:"health"`
	Demo       *bool `json:"demo"`
}

// switches reads a file of either version. One that names a version, or any of
// the four ticks, even with nothing in them, is never read as an old one: what is
// missing from it is damage.
func (f groupsFile) switches(has map[string]json.RawMessage) (groupSwitches, bool) {
	newer := false
	for k := range has { // names match in any case, as they do when read into f
		switch strings.ToLower(k) {
		case "version", "dashboard", "automation", "reports", "demos":
			newer = true
		}
	}
	if newer {
		if f.Version != 2 || f.Dashboard == nil || f.Automation == nil || f.Reports == nil || f.Demos == nil {
			return groupSwitches{}, false
		}
		return groupSwitches{Dashboard: *f.Dashboard, Automation: *f.Automation, Reports: *f.Reports}, true
	}
	if f.Product == nil || f.Health == nil || f.Demo == nil {
		return groupSwitches{}, false
	}
	return groupSwitches{Dashboard: *f.Product, Automation: *f.Product, Reports: *f.Health}, true
}

func (d *Deps) groupsLocked() groupSwitches {
	if d.StateDir == "" {
		return groupSwitches{Dashboard: true, Automation: true, Reports: true}
	}
	raw, err := os.ReadFile(filepath.Join(d.StateDir, "groups.json"))
	if os.IsNotExist(err) {
		s := groupSwitches{Dashboard: true, Automation: true, Reports: true}
		if err := d.saveGroups(s); err != nil {
			d.logExc("groups", err)
		}
		return s
	}
	var f groupsFile
	var has map[string]json.RawMessage
	if err != nil || json.Unmarshal(raw, &f) != nil || json.Unmarshal(raw, &has) != nil {
		return groupSwitches{Damaged: true}
	}
	s, ok := f.switches(has)
	if !ok {
		return groupSwitches{Damaged: true}
	}
	return s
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
	both := s.Dashboard && s.Automation
	legacyDemo := false
	raw, err := json.Marshal(groupsFile{Version: 2, Dashboard: &s.Dashboard, Automation: &s.Automation, Reports: &s.Reports, Demos: &legacyDemo,
		Product: &both, Health: &s.Reports, Demo: &legacyDemo})
	if err != nil {
		return err
	}
	path := filepath.Join(d.StateDir, "groups.json")
	if err := os.WriteFile(path+".tmp", raw, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func (d *Deps) withGroups(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") && !d.groups().allows(d.groupFor(r)) {
			d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "group_off": true,
				"error": "This is switched off. Tick its part under Parts and settings."})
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
		for name, field := range map[string]*bool{"dashboard": &s.Dashboard, "automation": &s.Automation, "reports": &s.Reports} {
			if v, ok := b[name].(bool); ok {
				*field = v
			}
		}
		s.Damaged = false
		if s == (groupSwitches{}) {
			groupsMu.Unlock()
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "Keep at least one part on."})
			return
		}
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
		d.auditAppend("groups-changed", httpx.Actor(r), map[string]any{"dashboard": s.Dashboard, "automation": s.Automation, "reports": s.Reports})
		d.json(w, r, 200, map[string]any{"ok": true, "groups": saved})
	}))
}
