// Package server is the HTTP route chassis (server.py do_GET 5006 / do_POST
// 6004 / do_OPTIONS 5002). It mirrors how the Python handler matches paths and
// validates POST bodies, but on a Go http.ServeMux with a single write-guard +
// OPTIONS wrapper. Phase 1b wires host-health, vault status, update check, and
// the 14 /api/vault/* routes; later sub-phases register more routes on the same
// mux.
package server

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"sync"

	"bloxsmith/internal/account"
	"bloxsmith/internal/ai"
	"bloxsmith/internal/audit"
	"bloxsmith/internal/cache"
	"bloxsmith/internal/config"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/demo"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/sitelists"
	"bloxsmith/internal/store"
	"bloxsmith/internal/vault"
)

// maxBody is server.py's MAX_BODY (6002): 64 KB.
const maxBody = 64 * 1024

// Deps are everything the router wires. main.go builds these once.
type Deps struct {
	Cfg       *config.Config
	Vault     *vault.Vault
	Rest      *rest.Client
	Auth      *rest.Auth
	Guard     *httpx.Guard
	Audit     *audit.Log         // hash-chained action log (Phase 1c)
	Store     *store.Store       // views + snooze + first-seen (Phase 1c)
	Cache     *cache.Cache       // shared TTL cache (Phase 1d)
	Dashboard *dashboard.Service // /api/data + hub fetchers (Phase 1d)
	Edit      *edit.Client       // DNS + resource-editor write builders (Phase 1f)
	Provision *provision.Engine  // provisioning engines + templates (Phase 1g)
	AI        *ai.Service        // /api/query NL assistant + LLM loop (Phase 1h)
	Account   *account.Manager   // multi-account switching (Phase 1i)
	// Runs is the job desk's record of what each Build made (internal/runs).
	// Opened from StateDir on first use when nil; see Deps.ledger.
	Runs     *runs.Ledger
	runsOnce sync.Once
	// SiteLists is what Site lists remembers per tenant (internal/sitelists).
	// Opened from StateDir on first use when nil; see Deps.siteState.
	SiteLists     *sitelists.State
	siteListsOnce sync.Once
	syncMu        sync.Mutex
	// UnlockThrottle rate limits POST /api/vault/unlock — the one route that
	// spends a 128 MiB scrypt derive for an unauthenticated caller. main.go
	// builds it; New() supplies one when this is nil, so the route can never
	// end up with no limiter. See internal/httpx/unlock_throttle.go.
	UnlockThrottle *httpx.UnlockThrottle
	Version        string
	StateDir       string // dir of vault.json — holds brand.json / logo.png (server.py:2415)
	Static         http.Handler
	UpdateCheck    http.HandlerFunc // real /api/update/check (network); from main
	UpdateStatus   func() any       // lightweight update obj embedded in vault status
	UpdateApply    http.HandlerFunc // POST /api/update/apply download+verify+swap (Phase 3)
	UpdateProgress http.HandlerFunc // GET /api/update/status pollable {phase,pct} (Phase 3)
	UpdateAuto     http.HandlerFunc // GET+POST /api/update/auto, overnight updates; admin only
	// Work counts running changes so an overnight update never swaps the binary
	// under one (workgate.go). New supplies one when nil.
	Work     *WorkGate
	workOnce sync.Once
	// logins caches who each API key belongs to (demo_data.go signedInEmail),
	// keyed by the pinned credential's TenantTag so one key never gets
	// another's answer.
	logins sync.Map
	// demoDataMu lets one Set up or Remove demo data run at a time, so two
	// presses cannot make the same space twice.
	demoDataMu sync.Mutex
	// One regional-sites job at a time, making or deleting: it goes on after its
	// page is closed, so a second must not start beside it.
	regionalMu sync.Mutex
	regional   regionalJobs // what the last one did (regional_job.go)

	protectedWrites sync.Map // account ID → *sync.Mutex
	assetPlans      sync.Map // plan ID → *assetSavedPlan; IDs and tenant remain on the server
	assetWrites     sync.Mutex
	protectedDemoMu sync.Mutex
	protectedDemos  map[string]*dashboard.ProtectedDemo

	// Build a lab (lab.go). The last three are set only by tests.
	labPreviews sync.Map // preview id → labPreviewed
	zoneCopies  sync.Map // check id → *zoneCopyPlan
	labRun      demo.Runner
	labBin      func(string) string
	labWAPI     string
}

// New builds the routed handler: OPTIONS preflight + write-guard wrap the mux,
// exactly as Python runs do_OPTIONS / _write_guard at the top of each verb.
func New(d *Deps) http.Handler {
	mux := http.NewServeMux()

	// A default rather than a required field: the throttle is the only limit
	// on how many scrypt derives an anonymous caller can queue up, and a
	// control that is off whenever someone forgets to wire it is not a
	// control. main.go passes one explicitly so the limit is visible where the
	// app is assembled; this is the backstop for every other caller, including
	// tests, which would otherwise nil-deref on the route instead.
	if d.UnlockThrottle == nil {
		d.UnlockThrottle = httpx.NewUnlockThrottle()
	}

	d.registerAll(mux)
	mux.Handle("/", d.Static)

	// VAULT_MODE lock (server.py 5065/6071): a chassis-level gate that 503s every
	// tenant-data /api/ path until a key is active. No-op when VaultMode=false.
	gated := d.Guard.VaultGate(d.Cfg.VaultMode, func() bool { return d.Auth.Value() != "" })(d.withGroups(mux))

	// Per-tenant write lock: provisioning, teardown and every tenant edit refuse
	// unless THIS tenant was explicitly marked writable. Tenants are read-only
	// by default. See writelock.go, and internal/vault/writelock.go for why the
	// tenant identity is the (stored connection, CSP account) pair.
	//
	// Inside the pin, outside everything else: it must decide before any handler
	// gets the chance to make an outbound call, and it must not run for OPTIONS.
	locked := d.withWorkGate(d.withWriteLock(gated))

	// Resolve the outbound tenant credential ONCE per request, before routing,
	// so every outbound call a request makes goes to the same tenant even if an
	// account switch lands halfway through. See tenant.go for the full reason.
	pinned := d.withPinnedTenant(locked)

	// Diagnostic request log (reqlog.go). No-op unless BLOXSMITH_REQLOG names a
	// file; when set it appends start/end records for every /api/ request to
	// that file so they survive a server restart. Outermost so it sees the
	// request even when the write guard or vault gate short-circuits it.
	rl := newReqLog()

	return rl.wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			d.Guard.CORSPreflight(w, r)
			return
		}
		if d.Guard.WriteGuard(w, r) {
			return
		}
		pinned.ServeHTTP(w, r)
	}))
}

// registerAll declares every named route this server serves.
//
// It exists as its own function, taking the `router` interface rather than
// *http.ServeMux, so that the route-coverage guard can hand it a recorder and
// enumerate what production ACTUALLY registers. These registrations used to sit
// inline in New, where nothing could read them back: writelock_routes_test.go
// enumerates routes by calling the register*Routes functions, so the five routes
// New declared itself — including the state-changing POST /api/update/apply —
// were invisible to the test whose stated job is to fail the build when a write
// route goes unclassified. A route added inline there escaped the per-tenant
// write lock silently, and the guard stayed green.
//
// So: nothing may register a route in New. TestNewRegistersOnlyThroughRegisterAll
// enforces that over server.go's syntax tree, because a convention nobody checks
// is how this hole opened in the first place.
func (d *Deps) registerAll(mux router) {
	mux.HandleFunc("GET /api/vault/status", d.vaultStatus)
	if d.UpdateCheck != nil {
		mux.HandleFunc("GET /api/update/check", d.UpdateCheck)
	}
	// Phase 3 self-update: apply is admin-gated + audited here; status is a
	// read-only progress poll. Only wired for the binary (main passes non-nil).
	if d.UpdateApply != nil {
		mux.HandleFunc("POST /api/update/apply", d.updateApply)
		mux.HandleFunc("GET /api/update/status", d.UpdateProgress)
	}
	if d.UpdateAuto != nil {
		mux.HandleFunc("GET /api/update/auto", d.updateAuto)
		mux.HandleFunc("POST /api/update/auto", d.updateAuto)
	}
	d.registerVaultRoutes(mux)
	d.registerWriteLockRoutes(mux)
	d.registerStateRoutes(mux)
	d.registerDataRoutes(mux)
	d.registerCSPRoutes(mux)
	d.registerAssetManageRoutes(mux)
	d.registerEditRoutes(mux)
	d.registerDeskRoutes(mux)
	d.registerMadeRoutes(mux)
	d.registerProvisionRoutes(mux)
	d.registerAIRoutes(mux)
	d.registerAccountRoutes(mux)
	d.registerThreatIntelRoutes(mux)
	d.registerIPAMReadRoutes(mux)
	d.registerSearchRoutes(mux)
	d.registerItemRoutes(mux)
	d.registerNOCRoutes(mux)
	d.registerBrandRoutes(mux)
	d.registerSecurityWriteRoutes(mux)
	d.registerListRoutes(mux)
	d.registerProtectedRoutes(mux)
	d.registerSyncRoutes(mux)
	d.registerDemoRoutes(mux)
	d.registerLabRoutes(mux)
	d.registerZoneCopyRoutes(mux)
	d.registerDemoDataRoutes(mux)
	d.registerGroupRoutes(mux)
	// The container's own health probe. Registered last of the named routes and
	// deliberately NOT under /api/, so no gate in this file — the vault lock, the
	// write guard, the write lock — has any opinion about it. See healthz.
	//
	// "Last" is about reading order, not about precedence: ServeMux matches by
	// pattern specificity, so /healthz wins over the "/" catch-all New registers
	// after this returns whichever order they were declared in.
	mux.HandleFunc("GET /healthz", d.healthz)
}

func (d *Deps) json(w http.ResponseWriter, r *http.Request, status int, data any) {
	httpx.WriteJSON(w, r, status, d.Cfg.Port, withVia(w, r, withoutRestoreBodies(data)))
}

// logExc is _log_exc (server.py:4878): log a handler failure with its route
// label without leaking the detail to the client.
func (d *Deps) logExc(label string, rec any) {
	log.Printf("[error] %s: %v", label, rec)
}

// auditAppend wraps d.Audit.Append for every call site in this package. Every
// handler previously discarded the (entry, error) return with `_, _ = ...` —
// which meant a corrupt chain (audit.Append refuses to extend one, by design)
// failed completely silently from the request-handling side: the write still
// succeeded, only the audit trail for it was lost, with nothing in the server
// logs to say so. audit.Append itself now also logs on refusal (so the
// failure is never silent even if some future caller reintroduces the bare
// discard), but this wrapper additionally ties the failure to the specific
// route/event that lost its audit entry, which is the context an operator
// actually needs to investigate.
func (d *Deps) auditAppend(event, actor string, detail map[string]any) {
	if _, err := d.Audit.Append(event, actor, detail); err != nil {
		log.Printf("[audit] failed to record %q by %q: %v", event, actor, err)
	}
}

// --- vault status ------------------------------------------------------------

func (d *Deps) vaultStatus(w http.ResponseWriter, r *http.Request) {
	var upd any
	if d.UpdateStatus != nil {
		upd = d.UpdateStatus()
	}
	st := d.Vault.Status(d.Version, d.Cfg.VaultMode, upd)
	// The setup checklist says the demo server needs the desktop app when this
	// runs in a container, and the Ollama preset reaches the host from there.
	st["groups"] = d.groupsAnswer()
	st["inContainer"] = inContainer("/.dockerenv", "/run/.containerenv")
	st["llmSendsTo"] = llmSendsTo(st, d.Cfg.LLMBaseURL)
	st["llmHasKey"] = llmHasKey(st, d.Cfg.LLMAPIKey)
	d.json(w, r, http.StatusOK, st)
}

// llmHasKey is whether Ask AI has a key, from the vault or LLM_API_KEY, so
// the page can say plainly that typed asks need one. Never the key itself.
func llmHasKey(st map[string]any, envKey string) bool {
	if envKey != "" {
		return true
	}
	llm, _ := st["llm"].(map[string]any)
	has, _ := llm["hasKey"].(bool)
	return has
}

// llmSendsTo is the host AI questions go to, for the AI page's privacy notice.
// The vault's base URL wins over LLM_BASE_URL, as in main.go's llmCreds, and
// with neither set the AI client uses api.groq.com (ai.chatURL).
func llmSendsTo(st map[string]any, envBase string) string {
	base := envBase
	if llm, ok := st["llm"].(map[string]any); ok {
		if b, _ := llm["base_url"].(string); b != "" {
			base = b
		}
	}
	if base == "" {
		return "api.groq.com"
	}
	if u, err := url.Parse(base); err == nil && u.Host != "" {
		return u.Host
	}
	return base
}

// inContainer reports whether any of the marker files Docker (/.dockerenv) and
// Podman (/run/.containerenv) put in a container exists.
func inContainer(markers ...string) bool {
	for _, m := range markers {
		if _, err := os.Stat(m); err == nil {
			return true
		}
	}
	return false
}

// InContainer reports whether this process runs in a container: the image's
// own flag, a Kubernetes pod, or a Docker or Podman marker file.
func InContainer() bool {
	return os.Getenv("BLOXSMITH_IN_CONTAINER") != "" ||
		os.Getenv("KUBERNETES_SERVICE_HOST") != "" ||
		inContainer("/.dockerenv", "/run/.containerenv")
}

// --- GET /healthz ------------------------------------------------------------

// healthz answers "is this process still able to do its job", for a supervisor
// that has no other way to ask.
//
// THE DEFECT. Until this route existed, the only liveness signal this server
// emitted was that its PID had not exited. Docker's `restart: unless-stopped`,
// systemd, and launchd all key off exactly that, so a process that was running
// but wedged — a deadlocked mutex, a full or unmounted vault volume, a
// goroutine leak that ate the machine — looked identical to a healthy one and
// was left in place indefinitely. The dashboard would hang in a browser and
// nothing anywhere would say why.
//
// WHAT IT CHECKS. os.Stat on the state directory. That is a small check on
// purpose, but it is not a decorative one: stateDir is the mounted volume
// (/vault in the image), it is where vault.json, the audit chain and the saved
// views live, and every write path in this server ends up there. A container
// whose volume vanished — an unmounted bind, a deleted named volume, a full or
// read-only filesystem — keeps serving the static UI perfectly while silently
// being unable to persist anything. That is precisely the "running but useless"
// state this route exists to name. It also exercises the goroutine scheduler and
// a real syscall, so a fully wedged process cannot answer it at all.
//
// A LOCKED VAULT IS HEALTHY. This is the one real judgement call here, and it
// goes the other way from the obvious reading. A locked vault is not a fault —
// it is the resting state of every fresh install, and of every restart of an
// install that deliberately does not auto-unlock (no VAULT_PASSPHRASE_FILE, the
// documented posture for anything on a LAN). Reporting it as unhealthy would
// mean a brand-new container is marked unhealthy from first boot until a human
// opens a browser and types a passphrase, and under any supervisor that acts on
// health, it would be killed and restarted on a loop before that human ever got
// the chance. The vault's own state has a route that reports it honestly —
// GET /api/vault/status, with `locked` — and that is where a UI or an operator
// should read it. This route answers a different question, for a different
// caller, and conflating the two would break the install path.
//
// WHAT IS NOT IN THE BODY. Status, and the version already printed by
// `bloxsmith --version` and by the release artifacts. No tenant names, no
// account ids, no filesystem paths (the failure case says the state directory is
// unreachable; it does not say where it looked), no vault or key material. That
// matters because this is the one route exempt from the Host allowlist — see
// HostGuard in internal/httpx — so a DNS-rebound page can read this response
// when it can read no other. Everything here is safe for that reader; nothing
// added to it later is, unless it is checked against that sentence first.
func (d *Deps) healthz(w http.ResponseWriter, r *http.Request) {
	if _, err := os.Stat(d.StateDir); err != nil {
		// 503, not 500: the process is fine, its storage is not, and a
		// supervisor reading status codes should treat that as "not ready to
		// serve" rather than "crashed". The error itself is logged, not
		// returned, because it contains the path.
		log.Printf("[healthz] state directory unreachable: %v", err)
		d.json(w, r, http.StatusServiceUnavailable, map[string]any{
			"status":  "unavailable",
			"version": d.Version,
			"reason":  "state directory unreachable",
		})
		return
	}
	d.json(w, r, http.StatusOK, map[string]any{"status": "ok", "version": d.Version})
}

// --- POST /api/update/apply (Phase 3) ----------------------------------------

// updateApply admin-gates the self-update, audit-logs the authorized apply, and
// delegates to the download+verify+swap handler from main. The Go self-updater
// is safe (it swaps only its own binary — no docker socket, no privilege), so
// unlike the Docker banner this is a real one-click apply. Denials audit
// rbac_denied and return 403; without admin auth a caller never reaches main.
func (d *Deps) updateApply(w http.ResponseWriter, r *http.Request) {
	role := d.Guard.ResolveRole(r)
	if !httpx.RoleAtLeast(role, "admin") {
		d.auditAppend("rbac_denied", role,
			map[string]any{"required": "admin", "path": "/api/update/apply"})
		d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "admin required"})
		return
	}
	d.auditAppend("update-apply", httpx.Actor(r), map[string]any{"from": d.Version})
	d.UpdateApply(w, d.withUpdateGate(r))
}

// updateAuto admin-gates both verbs of the overnight update settings. Reading
// them is admin-only too: they say when the app will next restart.
func (d *Deps) updateAuto(w http.ResponseWriter, r *http.Request) {
	if !d.roleGate(r, "admin") {
		d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "admin required"})
		return
	}
	d.UpdateAuto(w, r)
}

// --- the 14 /api/vault/* POST routes -----------------------------------------

func (d *Deps) registerVaultRoutes(mux router) {
	// 1. init
	mux.HandleFunc("POST /api/vault/init", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.InitR(str(b, "passphrase")))
	}))
	// 2. unlock — 200 ok / 401 wrong passphrase / 429 locked out / 503 busy.
	//
	// The only route in this file that is rate limited, because it is the only
	// one that spends a 128 MiB scrypt derive per call on behalf of a caller
	// who has proved nothing. Why the limit is two mechanisms and what each of
	// them stops is in internal/httpx/unlock_throttle.go; the shape here is
	// that UnlockR runs inside the closure, so a refusal costs no derive.
	//
	// A wrong passphrase that is NOT yet locked out still returns exactly the
	// 401 it always did — the throttle adds statuses, it changes none.
	mux.HandleFunc("POST /api/vault/unlock", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		var res map[string]any
		verdict, wait := d.UnlockThrottle.Do(r, func() bool {
			res = d.Vault.UnlockR(str(b, "passphrase"))
			ok, _ := res["ok"].(bool)
			return ok
		})
		switch verdict {
		case httpx.UnlockBlocked:
			// Retry-After is set BEFORE d.json, which writes the status line.
			// A header added after that call is silently discarded — the
			// response still says 429 and the client is told nothing about how
			// long to wait, which is the failure this ordering exists to avoid.
			secs := httpx.RetryAfterSeconds(wait)
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			d.json(w, r, http.StatusTooManyRequests, map[string]any{
				"ok":    false,
				"error": fmt.Sprintf("too many failed unlock attempts, retry in %ds", secs),
			})
		case httpx.UnlockBusy:
			// Another unlock held the single derive slot past the acquire
			// timeout. Same {ok,error} shape, and a Retry-After for the same
			// reason: a derive takes well under a second, so 1 is honest.
			w.Header().Set("Retry-After", "1")
			d.json(w, r, http.StatusServiceUnavailable, map[string]any{
				"ok":    false,
				"error": "another unlock is already in progress, retry in 1s",
			})
		default:
			d.json(w, r, code(res, 401), res)
		}
	}))
	// 3. tenant (add) — 200 / 400
	mux.HandleFunc("POST /api/vault/tenant", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.AddTenant(str(b, "label"), str(b, "key"), optStr(b, "groq"))
		d.json(w, r, code(res, 400), res)
	}))
	// 4. tenant-remove — 200 / 400
	mux.HandleFunc("POST /api/vault/tenant-remove", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.RemoveTenant(str(b, "id"))
		d.json(w, r, code(res, 400), res)
	}))
	// 5. tenant-update — 200 / 400
	mux.HandleFunc("POST /api/vault/tenant-update", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.UpdateTenant(str(b, "id"), str(b, "key"), optStr(b, "label"))
		d.json(w, r, code(res, 400), res)
	}))
	// 6. active — 200 / 400
	mux.HandleFunc("POST /api/vault/active", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.SetActive(str(b, "id"))
		d.json(w, r, code(res, 400), res)
	}))
	// 7. groq — set LLM key only
	mux.HandleFunc("POST /api/vault/groq", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.SetLLM(str(b, "key"), nil, nil))
	}))
	// 8. llm — key + base_url + model
	mux.HandleFunc("POST /api/vault/llm", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.SetLLMEffort(str(b, "key"), optStr(b, "base_url"), optStr(b, "model"), optStr(b, "effort")))
	}))
	// 8a. axur — set, or with an empty key clear, the Axur credential.
	//
	// Its own route rather than a field on /api/vault/tenant, where the Groq key
	// is set. The Axur credential belongs to the DEPLOYMENT, not to any one
	// Infoblox tenant, so hanging it off "add a connection" would tie it to
	// whichever tenant happened to be added first and imply it switches with
	// them. It does not.
	//
	// The response carries `stored`, so a caller that sent "" can tell whether
	// Axur is now off or has merely fallen back to AXUR_API_KEY — clearing and
	// disabling are not the same thing when the environment also holds a key.
	// vault.SetAxur's doc comment has the full rule.
	mux.HandleFunc("POST /api/vault/axur", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.SetAxur(str(b, "key"))
		d.json(w, r, code(res, 400), res)
	}))
	// 8b. kentik — set the Kentik login (email and token together), or with
	// both empty clear it. Its own route for the same reason as Axur's.
	mux.HandleFunc("POST /api/vault/kentik", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		res := d.Vault.SetKentik(str(b, "email"), str(b, "token"))
		d.json(w, r, code(res, 400), res)
	}))
	// 9. test-key
	mux.HandleFunc("POST /api/vault/test-key", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.TestKey(str(b, "key")))
	}))
	// 10. conn-test
	mux.HandleFunc("POST /api/vault/conn-test", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.ConnTest(d.Auth.Value()))
	}))
	// 11. llm-test
	mux.HandleFunc("POST /api/vault/llm-test", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.LLMTestEffort(str(b, "key"), optStr(b, "base_url"), optStr(b, "model"), str(b, "effort"), d.Cfg.LLMModel, d.Cfg.LLMBaseURL))
	}))
	// 11a. llm-models — the model names the provider offers, for the picker.
	mux.HandleFunc("POST /api/vault/llm-models", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.LLMModels(str(b, "key"), optStr(b, "base_url"), d.Cfg.LLMBaseURL))
	}))
	// 12. refresh-names
	mux.HandleFunc("POST /api/vault/refresh-names", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		d.json(w, r, 200, d.Vault.RefreshNames())
	}))
	// 13. lock — auth-gated (401), then 200
	mux.HandleFunc("POST /api/vault/lock", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.lockAuthorized(r) {
			d.json(w, r, 401, map[string]any{"ok": false, "error": "unauthorized"})
			return
		}
		d.json(w, r, 200, d.Vault.LockR())
	}))
	// 14. reset — auth-gated (401), then 200
	mux.HandleFunc("POST /api/vault/reset", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.lockAuthorized(r) {
			d.json(w, r, 401, map[string]any{"ok": false, "error": "unauthorized"})
			return
		}
		d.json(w, r, 200, d.Vault.ResetR())
	}))
}

// lockAuthorized mirrors the lock/reset gate (server.py:6061/6068): an active
// applied key OR a valid DASHBOARD_TOKEN authorizes the destructive op.
func (d *Deps) lockAuthorized(r *http.Request) bool {
	return d.Auth.Value() != "" || d.Guard.Authed(r)
}

// --- POST body handling (server.py:6005-6015) --------------------------------

func requestBodyLimit(path string) int {
	switch path {
	case "/api/protected-names/preview", "/api/protected-names/apply":
		// One JSON string per DNS name, including quotes, a comma and an optional final dot.
		return dashboard.MaxListDomains*257 + 4096
	default:
		return maxBody
	}
}

// body wraps a POST handler with Content-Length validation, a size cap, and
// JSON parsing. An empty body parses to {}.
func (d *Deps) body(fn func(http.ResponseWriter, *http.Request, map[string]any)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		limit := requestBodyLimit(r.URL.Path)
		if r.ContentLength > int64(limit) {
			http.Error(w, "Request Too Large", http.StatusRequestEntityTooLarge)
			return
		}
		raw, err := io.ReadAll(io.LimitReader(r.Body, int64(limit)+1))
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": "invalid Content-Length"})
			return
		}
		if len(raw) > limit {
			http.Error(w, "Request Too Large", http.StatusRequestEntityTooLarge)
			return
		}
		b := map[string]any{}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &b); err != nil {
				d.json(w, r, 400, map[string]any{"error": "invalid JSON body"})
				return
			}
		}
		fn(w, r, b)
	}
}

// str coerces body[k] to a string (Python str(body.get(k, ""))).
func str(b map[string]any, k string) string {
	switch v := b[k].(type) {
	case string:
		return v
	case nil:
		return ""
	default:
		if raw, err := json.Marshal(v); err == nil {
			return string(raw)
		}
		return ""
	}
}

// optStr returns a *string when the key is present and non-null, else nil —
// mirrors Python passing body.get(k) (None when absent) into an optional arg.
func optStr(b map[string]any, k string) *string {
	v, ok := b[k]
	if !ok || v == nil {
		return nil
	}
	s := str(b, k)
	return &s
}

// code returns 200 when the result is ok, else the given failure status —
// mirrors `self._json(r, 200 if r.get("ok") else <fail>)`.
func code(res map[string]any, fail int) int {
	if ok, _ := res["ok"].(bool); ok {
		return 200
	}
	return fail
}
