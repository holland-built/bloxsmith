package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/vault"
)

// PER-TENANT WRITE LOCK — the route side. The model, the identity scheme and the
// honest scope of what this protects are all documented in
// internal/vault/writelock.go; read that first.
//
// Short version: provisioning, teardown and every route that changes data in the
// customer's tenant refuse unless THIS tenant has been explicitly marked
// writable. Default read-only, no global override, fail closed.

// router is the slice of *http.ServeMux the register*Routes functions use. It
// exists so a test can enumerate every route this server declares: ServeMux
// offers no way to read back what was registered on it, so the only way to
// assert "every write route is classified below" is to hand the registration
// functions a recorder instead. See writelock_routes_test.go.
type router interface {
	HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request))
}

// tenantWritePaths are the routes that change data in the CUSTOMER'S TENANT.
// These are what the write lock gates.
//
// A path here is gated for STATE-CHANGING VERBS ONLY, with the five SSE streams
// as the stated exception — see requestChangesTenant. The list cannot be read as
// "gate every verb": /api/dns/records is registered three times, POST and PATCH
// in edit.go (writes) and GET in ipam.go (dnsRecordsGet, the record list the
// Self-Service tab shows), and gating that GET refused a plain read with
// "Nothing was changed" on every tenant nobody had marked writable.
//
// This is a deliberate list and not httpx.DefaultMutatingPaths, which is a
// different question (which routes need a CSRF check) and gets a different
// answer in both directions: it includes /api/alerts/snooze, which writes only
// this machine's local store, and it omits /api/block-domain,
// /api/unblock-domain and /api/actions/{id}/status, which all reach into the
// tenant. writelock_routes_test.go asserts every registered non-GET route lands
// in exactly one of this set or localWritePaths, so adding a route without
// classifying it fails the build rather than silently escaping the lock.
var tenantWritePaths = map[string]bool{
	"/api/csp/assets/apply":     true,
	"/api/csp/assets/undo":      true,
	"/api/dns/zone-copy/stream": true,
	"/api/dns/zone-copy/remove": true,
	// Provisioning and teardown. These are SSE streams driven by EventSource, so
	// they arrive as GETs — the reason IsMutating exists as a concept separate
	// from the HTTP verb, and the reason this map is keyed by path. They are the
	// ONLY entries here that a GET still reaches the lock for.
	"/api/provision/stream":           true,
	"/api/provision/site/stream":      true,
	"/api/provision/seed-demo/stream": true,
	"/api/teardown/site/stream":       true,
	"/api/teardown/seed-demo/stream":  true,
	"/api/provision/demo/stream":      true,
	"/api/teardown/demo/stream":       true,

	// Address-block provisioning / teardown / retag.
	"/api/provision/block": true,
	"/api/teardown/block":  true,
	"/api/retag/block":     true,

	// DNS + IPAM edits.
	"/api/selfservice/allocate": true,
	"/api/dns/records":          true,

	// Site lists: a custom list and a security-policy rule.
	"/api/lists/apply":          true,
	"/api/lists/proposal/apply": true,

	"/api/protected-names/apply": true,
	"/api/protected-names/undo":  true,

	// The job desk: Build and Remove (server/desk.go). Previews too, like the
	// Self-Service POSTs they wrap.
	"/api/desk/run":    true,
	"/api/desk/remove": true,

	// Made with Bloxsmith: deletes one object after its preview.
	"/api/made/delete":  true,
	"/api/made/restore": true,

	// Build a lab: writes to the Grid through the portal, and to the chosen cloud.
	"/api/lab/build":    true,
	"/api/lab/resume":   true,
	"/api/lab/teardown": true,

	// Set up and Remove a person's own demo data (server/demo_data.go).
	"/api/demo-data":        true,
	"/api/demo-data/remove": true,

	// Security policy: adds and removes entries on a live block list.
	"/api/block-domain":   true,
	"/api/unblock-domain": true,
}

// tenantWritePrefixes are the subtree write routes (Python's path.startswith
// checks). Kept separate from the exact-match set because "/api/edit/" with an
// empty id must be gated too, not fall through as a route miss.
var tenantWritePrefixes = []string{
	"/api/dns/records/",
	"/api/ipam/addresses/",
	"/api/edit/",
}

// nonTenantWritePaths are the state-changing-verb routes that do NOT change data
// in the customer's tenant, each with the reason it is out of scope. Gating these
// would mean an operator could not save a view, snooze an alert, validate a
// template or ask a question about a tenant they are only reading — none of which
// is the risk this control exists for.
//
// Every entry here is a claim that had to be checked, not assumed:
//
//	/api/views, /api/views/import, /api/views/{name}
//	                     store.Store — a JSON file on this machine
//	/api/alerts/snooze   store.Store — snooze state on this machine
//	/api/brand           brand.json + logo.png on this machine
//	/api/vault/*         the local credential store, including the write-lock
//	                     opt-in itself (locking that would make the permission
//	                     ungrantable — the lock would lock its own key away)
//	/api/update/apply    replaces THIS binary; touches no tenant
//	/api/update/auto     overnight update settings, a file on this machine
//	/api/cache-bust      drops this process's cache
//	/api/switch-account  changes which tenant is active locally. Deliberately NOT
//	                     gated: switching is how you get TO a writable tenant, and
//	                     the identity is re-resolved per request anyway, so a
//	                     switch cannot carry permission with it
//	/api/templates/validate
//	                     read-only. Verified: loads a template off disk and runs
//	                     provision.ValidateTemplate. No rest.Write anywhere
//	/api/drift/check     read-only. Verified: LoadTemplate +
//	                     TemplateToSiteConfig + QuerySiteLive, all reads. It
//	                     reports what differs; applying the difference is
//	                     /api/provision/*, which IS gated
//	/api/query           the AI assistant. All 11 of its tools are read-only, so
//	                     it cannot write here. Its real exposure is tenant text
//	                     reaching a model and tenant data leaving the machine,
//	                     which is a different control and not this one
//	/api/desk/plan       turns a sentence into Automate job answers with one
//	                     AI call and no tools. It never calls Infoblox; the
//	                     person still presses Build, which is gated.
//	/api/lists/never-add saves Site lists' never-add sites in Bloxsmith's own
//	                     site_lists.json. It never calls Infoblox.
//	/api/lists/watch     turns a list's daily proposal on or off, in the same
//	                     file. It never calls Infoblox; approving is gated.
var nonTenantWritePaths = map[string]bool{
	"/api/csp/assets/preview":      true, // Resolves and saves a preview; no tenant write.
	"/api/dns/zone-copy/check":     true, // Reads only; saves a short-lived plan in memory.
	"/api/protected-names/preview": true, // Reads only.
	"/api/lab/preview":             true, // Reads only; remembers the form on this machine.
	"/api/protected-names/demo":    true, // In-memory sample objects only.

	"/api/views":              true,
	"/api/views/import":       true,
	"/api/alerts/snooze":      true,
	"/api/brand":              true,
	"/api/update/apply":       true,
	"/api/update/auto":        true,
	"/api/cache-bust":         true,
	"/api/switch-account":     true,
	"/api/templates/validate": true,
	"/api/drift/check":        true,
	"/api/query":              true,
	"/api/desk/plan":          true,
	"/api/lists/never-add":    true,
	"/api/lists/watch":        true,
	"/api/groups":             true, // Which pages this server offers.
}

var nonTenantWritePrefixes = []string{
	"/api/views/",
	"/api/vault/",
}

// isTenantWrite reports whether this PATH is one where the tenant can be
// changed. It is half the question and deliberately only half: a path can carry
// both verbs. /api/dns/records is POST + PATCH in edit.go and GET in ipam.go, so
// a path-only answer says "tenant write" about a read as well.
//
// Anything gating a live request must ask requestChangesTenant, which adds the
// verb. What isTenantWrite answers is "is this path on the list at all", which
// is the question the route-coverage guards (writelock_routes_test.go,
// tenant_write_audit_test.go) ask — they enumerate registered routes and pair
// the path with the verb themselves.
func isTenantWrite(path string) bool {
	if tenantWritePaths[path] {
		return true
	}
	for _, p := range tenantWritePrefixes {
		if strings.HasPrefix(path, p) {
			return true
		}
	}
	// POST /api/actions/{id}/status resolves or reopens an IQ Action upstream.
	// Matched by shape because the id is in the path.
	if strings.HasPrefix(path, "/api/actions/") && strings.HasSuffix(path, "/status") {
		return true
	}
	return false
}

// tenantWriteOnGet reports whether a GET at this path changes the tenant anyway.
// The provision and teardown SSE streams do: EventSource cannot issue anything
// but a GET, and they are the most destructive routes in the program.
//
// It is a shape test rather than a second copy of the five stream paths on
// purpose — this is character for character the rule writelock_routes_test.go
// applies when it decides which registered routes must be classified, and
// tenant_write_audit_test.go's twaStateChanging repeats. A sixth stream added
// under /api/provision/ or /api/teardown/ is therefore gated by the same commit
// that makes those guards start demanding it be classified, instead of one
// commit later.
func tenantWriteOnGet(path string) bool {
	return path == zoneCopyStreamPath || strings.Contains(path, "/provision/") || strings.Contains(path, "/teardown/")
}

// dryPreviewStreams are the streams whose dry run is known to change nothing:
// each one returns, or skips every POST/PATCH/DELETE, export write and
// rollback, when provision.TruthyDry says dry (traced handler by handler on
// 2026-09-25). A stream is listed here by name, never by the /provision/ or
// /teardown/ shape tenantWriteOnGet uses, so a sixth stream stays fully locked
// until someone has checked its dry path and added it.
var dryPreviewStreams = map[string]bool{
	"/api/provision/stream":           true,
	"/api/provision/site/stream":      true,
	"/api/provision/seed-demo/stream": true,
	"/api/teardown/site/stream":       true,
	"/api/teardown/seed-demo/stream":  true,
}

// isDryPreview reports whether this request is a Preview: a GET or HEAD to one
// of dryPreviewStreams whose dry flag is on, or a form request
// (isDryPreviewForm) whose body says "dry": true. The lock lets these through on a
// read-only tenant, because a preview only reads the tenant to show the plan.
//
// The flag is parsed EXACTLY as the handlers parse it, queryM (first value
// wins) then provision.TruthyDry (missing or anything but 0/false/no is dry).
// Any other parse would open a gap: a request this function called dry that
// the handler then ran live.
func isDryPreview(r *http.Request, path string) bool {
	if r.Method == http.MethodPost && (path == "/api/protected-names/apply" || path == "/api/protected-names/undo") {
		return protectedReadOnlyRequest(r)
	}
	if isDryPreviewForm(r.Method, path) {
		return bodyDryTrue(r)
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	return dryPreviewStreams[path] && provision.TruthyDry(queryM(r)["dry"])
}

// dryPreviewPosts are the form POSTs whose Preview (a JSON body with "dry":
// true) is known to only read the tenant. Traced handler by handler on
// 2026-11-13: SelfserviceAllocate and reserveForDevice return before any
// Rest.Write; DNSRecordCreate returns before its POST; ApplyList returns after
// plan(), which only reads; desk/run calls the same builders with dry true
// (allocate, DNS record, SubnetCreate, the site provisioner the preview streams
// already use) and records nothing; desk/remove only GETs each object;
// made/delete only reads the object (server/made.go inspect). demo-data and
// demo-data/remove (server/demo_data.go) return their preview after
// demoLookup and demoRemovePlan, which only read (checked 2026-12-02). Like
// dryPreviewStreams, a route is added here by name once someone has checked
// its dry path.
var dryPreviewPosts = map[string]bool{
	"/api/dns/zone-copy/remove": true,
	"/api/demo-data":            true,
	"/api/demo-data/remove":     true,
	"/api/selfservice/allocate": true,
	"/api/dns/records":          true,
	"/api/lists/apply":          true,
	"/api/lists/proposal/apply": true,

	"/api/protected-names/apply": true,
	"/api/protected-names/undo":  true,

	"/api/desk/run":     true,
	"/api/desk/remove":  true,
	"/api/made/delete":  true,
	"/api/made/restore": true,

	// Lists what teardown would remove (lab.Engine.Plan only reads).
	"/api/lab/teardown": true,
}

// isDryPreviewForm reports whether a request at this method and path is one
// whose "dry": true body is a Preview. Besides dryPreviewPosts, the Editor's
// create (POST /api/edit/<type>) and update (PATCH /api/edit/<type>/<id>,
// PATCH /api/dns/records): every Create and Update in edit.Resources, and
// DNSRecordUpdate, return their preview before any Rest.Write (traced the same
// day). DELETE never passes: no delete route has a preview.
func isDryPreviewForm(method, path string) bool {
	switch method {
	case http.MethodPost:
		return dryPreviewPosts[path] || strings.HasPrefix(path, "/api/edit/")
	case http.MethodPatch:
		return path == "/api/dns/records" || strings.HasPrefix(path, "/api/edit/")
	}
	return false
}

// bodyDryTrue reports whether the JSON body says "dry": true, as a JSON
// boolean. Every handler isDryPreviewForm names treats exactly that as a preview,
// whatever else it accepts, so nothing this calls dry can run live. It decodes
// the same bytes with the same decoder the handler uses (Deps.body), so a
// repeated "dry" key resolves the same way in both. The body is put back for
// the handler. A body over maxBody is never called dry; the handler refuses it.
func bodyDryTrue(r *http.Request) bool {
	if r.Body == nil {
		return false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
	if err != nil || len(raw) > maxBody {
		return false
	}
	b := map[string]any{}
	if json.Unmarshal(raw, &b) != nil {
		return false
	}
	return b["dry"] == true
}

// requestChangesTenant reports whether THIS request — verb and path together —
// would change data in the customer's tenant. This is what the lock gates on.
//
// The verb half is not decoration. isTenantWrite is keyed by path so the SSE
// streams cannot escape, and the cost of that is that a path carrying both a
// write and a read reads as a write for both: GET /api/dns/records is the record
// list the Self-Service tab renders, and gating it refused an ordinary read on
// every tenant nobody had opted in, with a message asserting "Nothing was
// changed" about a request that never tried to change anything.
//
// So: a state-changing verb at a tenant-write path is gated, and a GET or HEAD
// is gated only at the streams. Nothing that can change anything is let through
// by this — the five streams are the whole of the GET exception, and every other
// tenant-write route is registered for POST, PATCH or DELETE only.
func requestChangesTenant(method, path string) bool {
	if !isTenantWrite(path) {
		return false
	}
	if method == http.MethodGet || method == http.MethodHead {
		return tenantWriteOnGet(path)
	}
	return true
}

// writeIdentity resolves WHERE a write from this request would land, as the
// opaque identity vault.WriteID builds. The second return is non-empty when the
// answer is genuinely unknown, which is a refusal reason and never an empty
// identity treated as "fine".
//
// This is the account in use NOW. A request asks requestIdentity instead, which
// is the account its pinned credential belongs to (tenant.go).
func (d *Deps) writeIdentity() (id string, unknown string) {
	tenant := ""
	if d.Vault != nil {
		tenant = d.Vault.ActiveTenantID()
	}
	if tenant == "" {
		// No vault tenant active: the process is running from an env API_KEY.
		// That is a real, nameable identity that can be marked writable — not a
		// hole to fall through.
		tenant = vault.EnvTenant
	}

	account := vault.NoSwitch
	if d.Auth != nil && d.Auth.OverrideActive() {
		// A portal account switch is in force, so the write lands in a DIFFERENT
		// CSP account than the stored key's own. If we cannot say which, we
		// cannot say whether it was opted in.
		if d.Account == nil {
			return "", "a portal account switch is in force but this server has no account manager to say which account it switched to"
		}
		account = d.Account.Active()
		if strings.TrimSpace(account) == "" {
			return "", "a portal account switch is in force but which CSP account it switched to could not be determined"
		}
	}
	return vault.WriteID(tenant, account), ""
}

// writeLockRefusal is the body for a refused write. It names the identity so an
// operator can mark exactly that one writable, and it never implies the write
// partially happened.
func (d *Deps) writeLockRefusal(id, unknown, path string) map[string]any {
	if unknown != "" {
		return map[string]any{
			"ok":       false,
			"error":    "refused: cannot determine which account this would change — " + unknown,
			"writable": false,
			"reason":   "tenant-unknown",
		}
	}
	label := ""
	if d.Vault != nil {
		label = d.Vault.LabelForTenantID(strings.SplitN(id, "/", 2)[0])
	}
	who := id
	if label != "" {
		who = label + " (" + id + ")"
	}
	return map[string]any{
		"ok": false,
		"error": "refused: " + who + " is look only. Nothing was changed. " +
			"Turn on Allow changes for this account in Settings to allow " + path + ".",
		"writable": false,
		"reason":   "tenant-read-only",
		"tenant":   id,
	}
}

// withWriteLock refuses a tenant-changing request unless that exact tenant has
// been marked writable. 403, nothing attempted, and the refusal is audited.
//
// "Tenant-changing" is a question about the verb AND the path — see
// requestChangesTenant. A read that merely shares a path with a write (GET
// /api/dns/records) is not one, and must not be refused: telling an operator
// "Nothing was changed" about a list they asked for is both a broken tab and a
// lie about what the server did.
//
// ORDERING NOTE, because the audit trail shows both. The chassis write-guard
// (httpx.WriteGuard) runs first and records "write-authorized" for a mutating
// path once the CSRF/token check passes. A request refused here therefore leaves
// TWO entries: the caller was authorized, and the tenant was not writable. Both
// are true and they answer different questions; collapsing them would lose the
// fact that a real, authorized operator asked.
func (d *Deps) withWriteLock(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.SplitN(r.URL.Path, "?", 2)[0]
		if !requestChangesTenant(r.Method, path) || isDryPreview(r, path) {
			next.ServeHTTP(w, r)
			return
		}
		id, unknown := d.writeTarget(r, path)
		if unknown == "" && d.Vault != nil && d.Vault.WriteAllowed(id) {
			// The short-lived tile reads (dashboard.CachedRead) would show the
			// pre-write state for up to their TTL. Drop them once the write has
			// finished, which also stops a read that was in flight during the
			// write from being cached. Deferred so a write that panics still
			// clears them.
			defer d.dropTileReads()
			r2, ok := d.refGate(w, r, id, path)
			if !ok {
				return
			}
			next.ServeHTTP(w, r2)
			return
		}
		detail := map[string]any{"path": path, "method": r.Method, "tenant": id}
		if unknown != "" {
			detail["reason"] = "tenant-unknown"
			detail["detail"] = unknown
		} else {
			detail["reason"] = "tenant-read-only"
		}
		if d.Audit != nil {
			d.auditAppend("write-refused-read-only", httpx.Actor(r), detail)
		} else {
			// A Deps wired without an audit log (a handler-level test) must not
			// swallow the refusal silently.
			log.Printf("[writelock] refused %s %s for tenant %q (%s)", r.Method, path, id, detail["reason"])
		}
		d.json(w, r, http.StatusForbidden, d.writeLockRefusal(id, unknown, path))
	})
}

// dropTileReads clears every cached tile read after a tenant write. Only the
// tile prefix: the generation, the /api/data aggregate and the 403
// entitlement memory are left as they were.
func (d *Deps) dropTileReads() {
	if d.Dashboard != nil && d.Dashboard.Cache != nil {
		d.Dashboard.Cache.InvalidatePrefix(dashboard.TileCachePrefix)
	}
}

// --- POST /api/vault/tenant-writable ----------------------------------------

// registerWriteLockRoutes wires the opt-in control. It is admin-gated and
// audited in both directions: granting write access to a live customer tenant
// and taking it away are both things an operator needs to be able to prove
// afterwards.
//
// It sits under /api/vault/ deliberately — the permission lives in the encrypted
// vault payload, and that prefix is already exempt from the vault-mode gate and
// covered by the CSRF check for non-GET verbs.
func (d *Deps) registerWriteLockRoutes(mux router) {
	mux.HandleFunc("POST /api/vault/tenant-writable", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.roleGate(r, "admin") {
			d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "admin required"})
			return
		}
		id := strings.TrimSpace(str(b, "id"))
		if id == "" {
			// Default to the tenant this request would write to, so the UI can
			// offer "make the current tenant writable" without having to build
			// the identity itself.
			resolved, unknown := d.writeIdentity()
			if unknown != "" {
				d.json(w, r, http.StatusConflict, map[string]any{"ok": false, "error": "cannot determine the current account — " + unknown})
				return
			}
			id = resolved
		}
		on, ok := b["writable"].(bool)
		if !ok {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "writable must be true or false"})
			return
		}
		res := d.Vault.SetWritable(id, on)
		if okv, _ := res["ok"].(bool); okv {
			event := "tenant-write-revoked"
			if on {
				event = "tenant-write-granted"
			}
			d.auditAppend(event, httpx.Actor(r), map[string]any{"tenant": id})
		}
		d.json(w, r, code(res, http.StatusBadRequest), res)
	}))

	// The current identity, so the UI can show which tenant a write would land
	// in and whether it is writable, instead of guessing from the tenant list.
	mux.HandleFunc("GET /api/vault/write-target", func(w http.ResponseWriter, r *http.Request) {
		id, unknown := d.writeIdentity()
		if unknown != "" {
			// A failed read and a successful read that found nothing must not
			// render the same way: this says "unknown", never writable:false
			// with a blank tenant.
			d.json(w, r, http.StatusOK, map[string]any{
				"known":  false,
				"reason": unknown,
			})
			return
		}
		label := ""
		if d.Vault != nil {
			label = d.Vault.LabelForTenantID(strings.SplitN(id, "/", 2)[0])
		}
		d.json(w, r, http.StatusOK, map[string]any{
			"known":    true,
			"tenant":   id,
			"label":    label,
			"writable": d.Vault != nil && d.Vault.WriteAllowed(id),
			// Whether live changes need a change reference (changeref.go).
			"require_ref":   d.Vault != nil && d.Vault.RequireRef(id),
			"health_report": d.Vault != nil && d.Vault.HealthReport(id),
		})
	})
	d.registerChangeRefRoutes(mux)
	d.registerHealthReportRoutes(mux)
}
