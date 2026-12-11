// Package rest ports Bloxsmith's Infoblox REST proxy from server.py
// (_rest_get 354, _rest_get_ex 371, _rest_write 390, _cspq/_cspq_field 334/345,
// _lit 5159). It is the single outbound path to the Infoblox CSP API: every
// tile, fetcher, and write goes through one Client so auth, timeout, and error
// handling stay identical to the Python reference.
package rest

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/via"
)

// timeout matches server.py's 35-second urlopen timeout on every REST call.
const timeout = 35 * time.Second

// A read that fails for a reason that often clears by itself (429, 500, 502,
// 503, 504 or a timeout) is asked once more after retryPause, or after the
// server's Retry-After when it gives one, never longer than retryAfterCap.
// Writes are never asked twice: a POST that timed out may already have run.
const (
	retryPause    = 500 * time.Millisecond
	retryAfterCap = 3 * time.Second
)

// retrySleep pauses for d, or until ctx ends, whichever comes first; tests
// swap it to record the pause. A caller with no deadline (context.Background)
// pauses exactly as long as before.
var retrySleep = func(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
	case <-ctx.Done():
	}
}

// doGet sends one GET, and a second after a pause when the first failed for a
// reason that often clears by itself. The caller reads and closes the
// response it gets back.
func (c *Client) doGet(ctx context.Context, path string, params map[string]string) (*http.Response, error) {
	resp, err := c.getOnce(ctx, path, params)
	wait, again := retryWait(resp, err)
	// A caller whose deadline has passed gets no second try: the answer would
	// arrive after it stopped waiting.
	if !again || ctx.Err() != nil {
		return resp, err
	}
	if resp != nil {
		resp.Body.Close()
	}
	retrySleep(ctx, wait)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return c.getOnce(ctx, path, params)
}

func (c *Client) getOnce(ctx context.Context, path string, params map[string]string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", c.url(path, params), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", c.authValue())
	req.Header.Set("Accept", "application/json")
	return c.http.Do(req)
}

// retryWait says whether a failed GET is worth one more try, and how long to
// wait first. A 429 that is Infoblox's 4 MiB size cap ("grpc: trying to send
// message larger than max", dashboard/csp.go CSPExposedHostnames) fails the
// same way every time, so it is not retried; its body is put back for the
// caller to read.
func retryWait(resp *http.Response, err error) (time.Duration, bool) {
	if err != nil {
		// A timeout or a dropped connection: a GET is safe to ask again.
		// A read this app cancelled itself is not asked again.
		return retryPause, !errors.Is(err, context.Canceled)
	}
	switch resp.StatusCode {
	case 429:
		head, _ := io.ReadAll(io.LimitReader(resp.Body, snippetCap))
		resp.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(head), resp.Body), resp.Body}
		if bytes.Contains(head, []byte("larger than max")) {
			return 0, false
		}
	case 500, 502, 503, 504:
	default:
		return 0, false
	}
	if s, perr := strconv.Atoi(strings.TrimSpace(resp.Header.Get("Retry-After"))); perr == nil && s >= 0 {
		return min(time.Duration(s)*time.Second, retryAfterCap), true
	}
	return retryPause, true
}

// maxIdleConnsPerHost raises http.DefaultTransport's default of 2. Every call
// in this process goes to ONE host (the CSP API), so the default meant a
// fan-out wider than 2 opened fresh TCP+TLS connections that were then thrown
// away instead of pooled — a handshake tax on every burst. /api/data's
// aggregate now issues up to dashboardFanOut concurrent calls and the hub
// endpoints add more alongside it, so the pool is sized to hold all of them
// idle between the 5-minute TTL refreshes rather than churning.
//
// 12 = dashboardFanOut, the widest CONCURRENT burst /api/data can put in
// flight. It is NOT the aggregate's call count — that used to be 12 too, which
// made the old justification ("the aggregate's full call count") look right by
// coincidence; the count is now 21 since the subnet first page was split into
// 10 concurrent offset pages. The pool must be sized to what is in flight at
// once, which the fan-out bound caps, not to how many calls happen in total.
// The value is therefore still exactly right, but the two constants are tied:
// if dashboardFanOut rises, raise this with it. The tie can only be
// documentary — dashboard imports rest, so a cross-package const reference
// would be an import cycle.
//
// The caveat stands: hub endpoints stack on top of that 12-wide burst, so the
// pool has zero headroom. Cost is bounded: idle sockets still expire on the
// inherited IdleConnTimeout (90s), so a quiet process drains back to zero.
const maxIdleConnsPerHost = 12

// sharedTransport is the single connection pool for every Client in the
// process. It MUST be shared: a per-Client transport would fragment the pool so
// each Client (and every Pin-derived copy) kept its own connections, defeating
// the point. Cloned from http.DefaultTransport so proxy/TLS/timeout defaults
// are unchanged — only the idle-conn cap differs.
var sharedTransport = newTransport()

func newTransport() http.RoundTripper {
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		return http.DefaultTransport // stdlib changed shape; keep working, unpooled
	}
	t := base.Clone()
	t.MaxIdleConnsPerHost = maxIdleConnsPerHost
	return t
}

// Auth is the single mutable Authorization slot, replacing Python's global
// MCP_HEADERS["Authorization"] (set by _apply_active). Value() returns the
// active tenant key with the static API_KEY as fallback, mirroring
// `MCP_HEADERS.get("Authorization") or API_KEY` (server.py:359/379/398). It is
// RWMutex-guarded, which closes the long-known _apply_active read/write race
// (plans/README.md session-2) without changing behavior.
type Auth struct {
	mu       sync.RWMutex
	override string // portal account-switch key; consulted FIRST when set
	// overrideAccount is the account override belongs to, set in the same write
	// so the two can be read together. "" when the writer did not say.
	overrideAccount string
	fallback        string        // API_KEY from the environment (server.py:41)
	active          func() string // active tenant key, e.g. vault.ActiveKey
	// overrideEpoch fences a stale account-switch JWT against a tenant
	// transition that happened while the switch was in flight. See
	// OverrideEpoch / InvalidateOverride / SetOverrideAt below.
	overrideEpoch uint64
}

// NewAuth builds the slot from the env API_KEY and an active-key resolver.
func NewAuth(fallback string, active func() string) *Auth {
	return &Auth{fallback: fallback, active: active}
}

// Value resolves the current Authorization header: active tenant key, else the
// env fallback. Matches `MCP_HEADERS.get("Authorization") or API_KEY`.
// THE LOCK IS RELEASED BEFORE active() IS CALLED, and that is not a
// micro-optimisation. active is a resolver owned by another package — in the
// server it is vault.ActiveKey, which takes the vault's own mutex. Holding
// a.mu across it means this goroutine holds a.mu and wants v.mu, while a tenant
// switch holds v.mu and wants a.mu. That cycle hung the server for four hours
// on 2026-08-26; vault.rotateAuth's comment has the full account.
//
// Cutting THIS edge is not by itself what fixed the outage (vault no longer
// calls out under its own lock either, which is the change that breaks every
// cycle through it). It is here because the alternative is relying on a
// promise about what a foreign function does under a lock it cannot see, and
// that promise is the one that was already broken once.
//
// The three fields are copied, not read live, so the resolved answer is built
// from one coherent observation rather than three reads racing a writer.
func (a *Auth) Value() string {
	v, _, _ := a.resolve()
	return v
}

// resolve is Value, plus whether that value is a portal account switch's and
// which account it is for.
func (a *Auth) resolve() (value, account string, switched bool) {
	a.mu.RLock()
	override, account, active, fallback := a.override, a.overrideAccount, a.active, a.fallback
	a.mu.RUnlock()
	// A portal account switch takes precedence over everything: in vault mode
	// active() is non-empty, so without this the switched-in JWT would be
	// shadowed and REST calls would keep hitting the PRIOR tenant (cross-tenant
	// leak). The override is set by account.SwitchAccount and cleared when
	// switching back to the home account.
	if override != "" {
		return override, account, true
	}
	if active != nil {
		if k := active(); k != "" {
			return k, "", false
		}
	}
	return fallback, "", false
}

// IdentityValue resolves the credential that identifies the PERSON, not the
// account they switched into: the env fallback when set, else the active tenant
// key, and NEVER the account-switch override.
//
// The override is a short-lived Bearer JWT minted FOR one target account by
// /v2/session/account_switch. Letting it leak into an identity call would ask
// CSP "who is this account?" instead of "who is this user, and what may they
// switch to?" — so the account list would narrow to the switched-in account and
// an expired JWT would lock the user out of switching back (this package's doc
// comment forbids exactly that). Value() is therefore the wrong resolver here:
// it returns the override FIRST by design, because every REST proxy call must
// follow the switch.
//
// Fallback is consulted before active() so env-key mode behaves byte-identically
// to reading the env API_KEY directly, which is what account.Manager did before
// it used this method.
// Releases a.mu before calling active(), for the reason spelled out on Value.
// This one matters more, not less: account.Manager calls it from cspJSON while
// holding its OWN mutex across an outbound HTTP request, so under the old code a
// single /api/accounts call held m.mu, took a.mu, and then wanted v.mu.
func (a *Auth) IdentityValue() string {
	a.mu.RLock()
	active, fallback := a.active, a.fallback
	a.mu.RUnlock()
	if fallback != "" {
		return fallback
	}
	if active != nil {
		return active()
	}
	return ""
}

// SetFallback replaces the env fallback key. Guarded so concurrent reads are safe.
func (a *Auth) SetFallback(k string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.fallback = k
}

// OverrideActive reports whether a portal account switch is currently in force.
// The per-tenant write lock needs this to know whether the outbound credential
// belongs to the stored key's own account or to a switched-in one — the value
// itself is a secret and is never returned.
func (a *Auth) OverrideActive() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.override != ""
}

// SetOverride sets (or, with "", clears) the account-switch Authorization slot
// that Value() consults BEFORE the active-tenant key and the env fallback. This
// is how a portal account switch actually takes effect through the same resolver
// the REST proxy reads — matching Python's last-writer-wins auth slot where the
// switch wins. Guarded so a concurrent request reads either the old or the new
// value, never a torn one.
func (a *Auth) SetOverride(k string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.override, a.overrideAccount = k, ""
}

// THE OVERRIDE EPOCH, and why clearing the override is not enough on its own.
//
// A vault tenant switch clears the override, but an account switch that started
// BEFORE that clear is still in flight: it is inside its POST to
// /v2/session/account_switch, and when that returns it publishes a JWT minted
// for an account belonging to the tenant being switched away from. Clearing
// first does not stop it, because the write happens after.
//
// account.Manager holding its own mutex across the whole switch makes the reset
// and the switch mutually exclusive, which guarantees the stale JWT is CLEARED
// eventually. It does not stop it being OBSERVED: between the switch publishing
// and the reset winning the mutex, withPinnedTenant can pin that credential to
// an inbound request, which then runs to completion against the old tenant.
// That is Codex's blocking finding on the first version of this fix.
//
// So the override carries an epoch. A caller reads it before it starts, and can
// only publish while it is unchanged; a tenant transition bumps it. An
// account switch that spans a transition therefore cannot publish at all, and
// there is no window in which a stale JWT is visible to anything.

// OverrideEpoch is the value a caller must present to SetOverrideAt to publish.
func (a *Auth) OverrideEpoch() uint64 {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.overrideEpoch
}

// InvalidateOverride clears the override AND bumps the epoch, so any account
// switch already in flight is refused when it tries to publish. This is what a
// vault tenant transition calls.
func (a *Auth) InvalidateOverride() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.override, a.overrideAccount = "", ""
	a.overrideEpoch++
}

// SetOverrideAt publishes k, the credential for account, only if no tenant transition has happened since the
// caller read epoch. It reports whether the value was published; false means the
// credential is stale by construction and must be discarded, not retried with a
// fresh epoch — the account it was minted for belongs to the previous tenant.
func (a *Auth) SetOverrideAt(k, account string, epoch uint64) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.overrideEpoch != epoch {
		return false
	}
	a.override, a.overrideAccount = k, account
	return true
}

// Client is the Infoblox REST proxy. One process-wide Client resolves auth
// live on every outbound call; Pin() derives a request-scoped copy that does
// not.
type Client struct {
	baseURL string
	auth    *Auth
	http    *http.Client

	// pinned freezes the Authorization value for the life of one inbound
	// request. Empty means "resolve live", which is right for background work
	// and wrong for anything serving a request — see Pin.
	pinned string

	// router offers each read to the Infoblox MCP first (mcp.Router). Nil
	// means every read goes to the API, as in tests that build a bare Client.
	router ReadRouter
	// trace records which way each call of one request went. Nil for
	// background work.
	trace *via.Trace
	// mcpWrites offers this client's writes to the MCP first (WithMCPWrites).
	// Off by default: only single-item changes opt in; site builds and
	// teardowns make many changes and stay on the API.
	mcpWrites bool
	writeCtx  context.Context
}

// WriteRouter is the MCP side of a write: mcp.Router. done false means
// nothing was written and the API should make the change, for the reason why.
// done true means the MCP handled it, and status, body and err are the
// outcome; an err then must never be retried by the API.
type WriteRouter interface {
	Write(ctx context.Context, auth, method, path string, body any, params map[string]string,
		readBack func(path string) (any, int, error)) (respBody any, status int, err error, done bool, why string)
}

// How an MCP write (mcp/write.go) can end without the change confirmed. Each
// has its own words on screen (via.Trace.WriteProblem); none is ever sent
// again by the API.
var (
	// ErrWriteUnclear: approved, or perhaps approved, and not confirmed.
	ErrWriteUnclear = errors.New("The Infoblox MCP was asked to make this change, but Bloxsmith could not confirm it was made, so it did not send it again. Refresh and check before trying again.")
	// ErrFormDiffers: the approval form was not what was previewed; turned down.
	ErrFormDiffers = errors.New("The Infoblox MCP's approval form did not match the preview, so Bloxsmith turned it down. Nothing was changed.")
	// ErrApprovalMayWait: the MCP did not answer the request for a form.
	ErrApprovalMayWait = errors.New("The Infoblox MCP did not answer in time. Nothing was changed, but a request to approve this change may be waiting in the Infoblox Portal: turn it down there before trying again.")
)

// WithMCPWrites returns a copy whose writes go to the MCP first, bounded by
// ctx (the request's, so a person who gives up does not leave a write waiting).
func (c *Client) WithMCPWrites(ctx context.Context) *Client {
	cp := *c
	cp.mcpWrites, cp.writeCtx = true, ctx
	return &cp
}

// MCPWrites reports whether this client offers its writes to the MCP.
func (c *Client) MCPWrites() bool { return c != nil && c.mcpWrites }

// ReadRouter is the MCP side of a read: mcp.Router. ok true means the MCP
// answered and body is shaped as this API's reply; otherwise why says why the
// API answers instead. needs is "", "etag" or "pages" (see mcp.Router.Read).
// An interface so this package does not import the MCP client.
type ReadRouter interface {
	Read(ctx context.Context, auth, path string, params map[string]string, needs string) (body any, ok bool, why string)
}

// WithRouter returns a copy that offers its reads to r first.
func (c *Client) WithRouter(r ReadRouter) *Client {
	cp := *c
	cp.router = r
	return &cp
}

// WithTrace returns a copy that records which way each call went on t.
func (c *Client) WithTrace(t *via.Trace) *Client {
	cp := *c
	cp.trace = t
	return &cp
}

// Trace is the trace this client records on, or nil.
func (c *Client) Trace() *via.Trace {
	if c == nil {
		return nil
	}
	return c.trace
}

// routeRead offers a read to the MCP and records which way it went. ok true
// means body is the MCP's answer; otherwise the caller asks the API.
func (c *Client) routeRead(ctx context.Context, path string, params map[string]string, needs string) (any, bool) {
	if c.router == nil {
		return nil, false
	}
	body, ok, why := c.router.Read(ctx, c.authValue(), path, params, needs)
	if ok {
		c.trace.MCPAt(path)
		return body, true
	}
	c.trace.APIAt(path, why)
	return nil, false
}

// New builds a Client. baseURL is INFOBLOX_URL (default handled by config);
// auth is the shared mutable slot.
func New(baseURL string, auth *Auth) *Client {
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		auth:    auth,
		http:    &http.Client{Timeout: timeout, Transport: sharedTransport},
	}
}

// Pin resolves the Authorization value ONCE and returns a Client that uses that
// value for every call made through it, whatever happens to the shared slot
// afterwards.
//
// WHY. The auth slot is process-global and was read afresh on every outbound
// call. A single inbound request usually makes many: /api/data fans out across
// a dozen fetchers, and a provisioning or teardown stream makes dozens over
// minutes. If an account switch landed midway, the first half of the request
// ran against tenant A and the rest against tenant B, silently. The worst case
// is not a confusing dashboard — it is a teardown that starts deleting subnets
// and DNS zones in tenant A and finishes deleting them in tenant B.
//
// Pinning to the value resolved at the START of the request is the correct
// semantics, not merely the safe one: a teardown of tenant A should finish on
// tenant A, and a read that began on tenant A should return tenant A's rows or
// nothing. The switch takes effect on the NEXT request, which is what a user
// clicking "switch account" actually expects.
//
// Background work (pollers, the account manager's own calls) deliberately keeps
// using the unpinned Client: it belongs to no request and must see live state.
// BaseURL is the Infoblox address this client talks to (INFOBLOX_URL),
// without a trailing slash.
func (c *Client) BaseURL() string { return c.baseURL }

func (c *Client) Pin() *Client {
	cp := *c
	cp.pinned = c.auth.Value()
	return &cp
}

// PinTo binds a direct API client to an already resolved Authorization value.
// It never offers destination work to the source account's MCP router.
func (c *Client) PinTo(auth string) *Client {
	cp := *c
	cp.pinned, cp.router, cp.mcpWrites = auth, nil, false
	cp.auth = NewAuth("", nil) // an empty pin must never fall back to the source
	return &cp
}

// PinSwitched is Pin, plus whether the credential it froze is a portal account
// switch's and for which account, from one look at the slot.
func (c *Client) PinSwitched() (pin *Client, account string, switched bool) {
	cp := *c
	cp.pinned, account, switched = c.auth.resolve()
	return &cp, account, switched
}

// Pinned reports whether this Client is request-scoped.
func (c *Client) Pinned() bool { return c.pinned != "" }

// PinResolved is Pin plus the value it froze.
//
// It exists because "is a credential configured?" and "send the request" must
// not be two separate reads of the same mutable slot. A caller that asks
// Value(), concludes the integration is configured, and then lets the request
// resolve the slot again can send a DIFFERENT credential than the one it
// checked — or an empty one, if a vault lock landed between the two. Handing
// back the frozen client together with the exact string it will send makes that
// gap impossible to open.
//
// An empty value means nothing is configured, and a caller that receives one
// should not make the request at all. An Authorization header of "" reaches
// upstream as an anonymous call and returns 401, which reads to an operator as
// "your key is wrong" when the truth is "you have no key".
// dashboard.FetchAxurTickets checks for exactly that before it fetches.
func (c *Client) PinResolved() (*Client, string) {
	v := c.authValue()
	cp := *c
	cp.pinned = v
	return &cp, v
}

// authValue is the single place an outbound call resolves its Authorization:
// the pinned value when this Client belongs to a request, else the live slot.
func (c *Client) authValue() string {
	if c.pinned != "" {
		return c.pinned
	}
	return c.auth.Value()
}

// TenantTag is a short, one-way fingerprint of the credential this client
// sends (with the base URL), for keying server-side caches by tenant. Two
// requests pinned to different tenants get different tags, so a cached read
// can never be handed to the other tenant even in the moment around a switch.
// It is a hash, so the credential itself never becomes part of a key. Nil-safe.
func (c *Client) TenantTag() string {
	if c == nil {
		return ""
	}
	v := c.pinned
	if v == "" && c.auth != nil {
		v = c.auth.Value()
	}
	sum := sha256.Sum256([]byte(c.baseURL + "\x00" + v))
	return hex.EncodeToString(sum[:8])
}

func (c *Client) url(path string, params map[string]string) string {
	u := c.baseURL + path
	if len(params) > 0 {
		q := url.Values{}
		for k, v := range params {
			q.Set(k, v)
		}
		u += "?" + q.Encode()
	}
	return u
}

// GetEx is _rest_get_ex (server.py:371): status-surfacing REST GET returning
// (parsed_body, http_status, error). status is 0 on a network error (Python
// returns None — Go uses 0 as the no-response sentinel). Body is nil on an
// HTTP error, a decode error, or a shape error.
//
// A 200 whose body is not valid JSON (a proxy/gateway interstitial) or whose
// decoded JSON is neither an object nor an array (a bare scalar) used to be
// silently swallowed here — `_ = json.Unmarshal(...)` — so callers saw
// (nil, 200, nil): a successful-looking empty read indistinguishable from a
// genuine empty body. That is now surfaced as a non-nil error, mirroring
// GetStrict's decode/shape categorization (getStrict below) without changing
// GetEx's signature. A 204/empty body is NOT a decode failure — it is
// checked for and passed through as (nil, status, nil) before the JSON
// parse is even attempted.
func (c *Client) GetEx(path string, params map[string]string) (any, int, error) {
	return c.GetExCtx(context.Background(), path, params)
}

// GetExCtx is GetEx that stops when ctx ends, retry included.
func (c *Client) GetExCtx(ctx context.Context, path string, params map[string]string) (any, int, error) {
	body, status, _, err := c.getETag(ctx, path, params, "")
	return body, status, err
}

// GetETag is GetEx plus the response's ETag header, so a later WriteIfMatch
// can refuse to save over a change someone else made in between.
func (c *Client) GetETag(path string, params map[string]string) (any, int, string, error) {
	return c.getETag(context.Background(), path, params, "etag")
}

func (c *Client) getETag(ctx context.Context, path string, params map[string]string, needs string) (any, int, string, error) {
	if body, ok := c.routeRead(ctx, path, params, needs); ok {
		return body, http.StatusOK, "", nil
	}
	resp, err := c.doGet(ctx, path, params)
	if err != nil {
		return nil, 0, "", err
	}
	defer resp.Body.Close()
	etag := resp.Header.Get("ETag")
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 400 {
		return nil, resp.StatusCode, "", nil
	}
	if len(raw) == 0 {
		// A genuinely empty body (204, or a 200 with no content) is a
		// legitimate no-op result, not a decode failure.
		return nil, resp.StatusCode, etag, nil
	}
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, resp.StatusCode, "", fmt.Errorf("rest: decode response body for %s: %w", path, err)
	}
	switch parsed.(type) {
	case map[string]any, []any:
		return parsed, resp.StatusCode, etag, nil
	default:
		return nil, resp.StatusCode, "", fmt.Errorf("rest: unexpected response shape %T for %s", parsed, path)
	}
}

// snippetCap bounds how much of an upstream body GetStrict retains in an
// UpstreamError. It is enforced at read time via io.LimitReader, never by
// slicing an already fully-read body, so an oversized error page can't blow
// up memory before we know we're about to discard most of it.
const snippetCap = 8 << 10 // 8KiB

// UpstreamError is a failed upstream read that a caller must not mistake for
// an empty result. Category distinguishes the failure modes that all
// previously collapsed to an empty slice via Get/GetEx.
type UpstreamError struct {
	Path      string
	Status    int    // 0 on a transport failure
	Category  string // "network" | "status" | "body" | "decode" | "shape"
	Snippet   string // bounded copy of the upstream body, for logs only
	Truncated bool   // Snippet was cut
}

// Error is short and safe for general logs: category, status, path. It NEVER
// includes Snippet, which may carry sensitive upstream response content.
func (e *UpstreamError) Error() string {
	if e.Status > 0 {
		return fmt.Sprintf("upstream %s error (status %d) on %s", e.Category, e.Status, e.Path)
	}
	return fmt.Sprintf("upstream %s error on %s", e.Category, e.Path)
}

// Public is one sanitized sentence fit to show a user — no path, no snippet.
func (e *UpstreamError) Public() string { return e.PublicFor("Infoblox") }

// PublicFor is Public naming the service that actually failed, for a client
// pointed at something other than Infoblox.
func (e *UpstreamError) PublicFor(service string) string {
	switch e.Category {
	case "network":
		return fmt.Sprintf("Could not reach %s.", service)
	case "status":
		return fmt.Sprintf("%s returned an error (status %d).", service, e.Status)
	case "decode":
		return fmt.Sprintf("%s's response could not be read.", service)
	case "shape":
		return fmt.Sprintf("%s returned an unexpected response.", service)
	default:
		return fmt.Sprintf("The %s request failed.", service)
	}
}

// OutcomeUnknown is the message for a write that was sent with no clear answer
// back. The change may have landed, so the message must not say that it failed
// or that no request completed. ui/src/lib/writeFailure.js WRITE_UNKNOWN is the same text.
const OutcomeUnknown = "Bloxsmith did not get an answer, so this may or may not have happened. Refresh and check before trying again."

// NoClearAnswer reports whether a write's status leaves its outcome unknown:
// 0 is no response at all, and a 5xx does not say whether the change landed.
func NoClearAnswer(status int) bool { return status == 0 || status >= 500 }

// UnclearFailure is NoClearAnswer for a write the caller already knows did not
// plainly succeed: a 2xx it could not use says nothing either way. Only a clear
// refusal (a 4xx) makes this false.
func UnclearFailure(status int) bool {
	return NoClearAnswer(status) || (status >= 200 && status < 300)
}

// GetStrict is Get with the failures surfaced. Empty is still a legitimate
// result — only a non-nil error means the read failed. Unlike Get, it does
// not call GetEx: GetEx throws the error body away, and GetStrict needs to
// keep a bounded copy of it for UpstreamError.Snippet. It delegates to
// getStrict, discarding the envelope that GetPageStrict needs.
func (c *Client) GetStrict(path string, params map[string]string) ([]any, error) {
	rows, _, err := c.getStrict(context.Background(), path, params, "")
	return rows, err
}

// GetStrictCtx is GetStrict that stops when ctx ends, retry included.
func (c *Client) GetStrictCtx(ctx context.Context, path string, params map[string]string) ([]any, error) {
	rows, _, err := c.getStrict(ctx, path, params, "")
	return rows, err
}

// GetPageStrict is GetStrict plus the raw envelope: callers that need both
// pagination metadata and a categorized failure must not have to fetch twice.
// It shares getStrict's single request/read/decode routine with GetStrict —
// there is exactly one copy of that logic.
func (c *Client) GetPageStrict(path string, params map[string]string) (rows []any, body map[string]any, err error) {
	return c.getStrict(context.Background(), path, params, "pages")
}

// GetPageStrictCtx is GetPageStrict that stops when ctx ends, retry included.
func (c *Client) GetPageStrictCtx(ctx context.Context, path string, params map[string]string) (rows []any, body map[string]any, err error) {
	return c.getStrict(ctx, path, params, "pages")
}

// getStrict is the one request/read/decode routine behind both GetStrict and
// GetPageStrict. body is the decoded top-level object when the response is a
// JSON object, else nil (a bare top-level array still populates rows via
// Unwrap, but has no envelope to expose). On error, rows and body are nil.
func (c *Client) getStrict(ctx context.Context, path string, params map[string]string, needs string) ([]any, map[string]any, error) {
	if body, ok := c.routeRead(ctx, path, params, needs); ok {
		m, _ := body.(map[string]any)
		return Unwrap(body), m, nil
	}
	resp, err := c.doGet(ctx, path, params)
	if err != nil {
		return nil, nil, &UpstreamError{Path: path, Category: "network"}
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		// The snippet cap bounds only what we KEEP for logs on a failure — it
		// is never applied to a successful body. Read one byte past the cap
		// so we can tell a cap-hit apart from a body that just happens to be
		// exactly snippetCap bytes long.
		raw, err := io.ReadAll(io.LimitReader(resp.Body, snippetCap+1))
		if err != nil {
			return nil, nil, &UpstreamError{Path: path, Category: "network"}
		}
		truncated := len(raw) > snippetCap
		if truncated {
			raw = raw[:snippetCap]
		}
		return nil, nil, &UpstreamError{
			Path:      path,
			Status:    resp.StatusCode,
			Category:  "status",
			Snippet:   string(raw),
			Truncated: truncated,
		}
	}

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		// The reply started (200) and stopped partway: not retried here,
		// because the retry happens before the body is read.
		return nil, nil, &UpstreamError{Path: path, Status: resp.StatusCode, Category: "body"}
	}

	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, nil, &UpstreamError{
			Path:     path,
			Status:   resp.StatusCode,
			Category: "decode",
		}
	}

	switch p := parsed.(type) {
	case map[string]any:
		return Unwrap(parsed), p, nil
	case []any:
		return Unwrap(parsed), nil, nil
	default:
		return nil, nil, &UpstreamError{
			Path:     path,
			Status:   resp.StatusCode,
			Category: "shape",
		}
	}
}

// Write is _rest_write (server.py:390): POST/PATCH/DELETE returning
// (parsed_body, http_status). On an HTTP error it captures the parsed error body
// (Python's e.read() -> json). status is 0 on a network error.
func (c *Client) Write(method, path string, body any, params map[string]string) (any, int, error) {
	return c.WriteIfMatch(method, path, body, params, "")
}

// WriteIfMatch is Write with an If-Match header when etag is not empty, so
// Infoblox can answer 412 instead of saving over a newer version.
func (c *Client) WriteIfMatch(method, path string, body any, params map[string]string, etag string) (any, int, error) {
	// A single-item change (mcpWrites) goes to the MCP first, through its
	// approval step (mcp/write.go). A save that needs the version tag, and
	// every change of a many-change job, stays on the API.
	switch wr, ok := c.router.(WriteRouter); {
	case !c.mcpWrites || !ok:
		c.trace.APIAt(path, via.Write)
	case etag != "":
		c.trace.APIAt(path, via.NeedsETag)
	default:
		direct := *c
		direct.router, direct.trace = nil, nil
		readBack := func(p string) (any, int, error) { return direct.GetEx(p, nil) }
		ctx := c.writeCtx
		if ctx == nil {
			ctx = context.Background()
		}
		out, status, err, done, why := wr.Write(ctx, c.authValue(), strings.ToUpper(method), path, body, params, readBack)
		if done {
			c.trace.MCPAt(path)
			if err != nil {
				c.trace.SetWriteProblem(err.Error())
			}
			return out, status, err
		}
		c.trace.APIAt(path, why)
	}
	var rdr io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, 0, err
		}
		rdr = bytes.NewReader(data)
	}
	req, err := http.NewRequest(strings.ToUpper(method), c.url(path, params), rdr)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", c.authValue())
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	if etag != "" {
		req.Header.Set("If-Match", etag)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 400 {
		var errBody any
		_ = json.Unmarshal(raw, &errBody) // nil if unparseable — matches Python
		return errBody, resp.StatusCode, nil
	}
	if len(raw) == 0 {
		return nil, resp.StatusCode, nil
	}
	var parsed any
	_ = json.Unmarshal(raw, &parsed)
	return parsed, resp.StatusCode, nil
}

// Unwrap mirrors _rest_get's body handling (server.py:364-366): a dict yields
// its "results" (else "result") list; a bare list passes through; anything else
// is empty.
func Unwrap(body any) []any {
	switch b := body.(type) {
	case map[string]any:
		if v, ok := b["results"].([]any); ok {
			return v
		}
		if v, ok := b["result"].([]any); ok {
			return v
		}
		return []any{}
	case []any:
		return b
	default:
		return []any{}
	}
}

// --- filter injection guards ------------------------------------------------

var (
	cspCtrl  = regexp.MustCompile(`[\x00-\x1f\x7f]`)    // control chars (server.py _CSP_CTRL)
	cspField = regexp.MustCompile(`^[A-Za-z0-9_.\-]+$`) // identifier-safe field name
)

// ErrBadFilter maps to HTTP 400 (Python raises ValueError).
var ErrBadFilter = errors.New("invalid character in filter value")

// CSPQ is _cspq (server.py:334): escape a value for a double-quoted CSP
// _filter/_tfilter clause. Backslash-escapes \ and "; rejects control chars.
func CSPQ(v string) (string, error) {
	if cspCtrl.MatchString(v) {
		return "", ErrBadFilter
	}
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(v), nil
}

// CSPQField is _cspq_field (server.py:345): validate an unquoted field name
// (left of ==); only [A-Za-z0-9_.-] is allowed.
func CSPQField(v string) (string, error) {
	if !cspField.MatchString(v) {
		return "", errors.New("invalid filter field name")
	}
	return v, nil
}

// Lit is _lit (server.py:5159): the incidents/audit _filter injection guard.
// User text goes inside a double-quoted _filter literal, so every backslash and
// double-quote is STRIPPED (not escaped) so it cannot break out of the quoted
// clause. Returns the value already wrapped in double quotes, exactly as Python.
func Lit(v string) string {
	s := strings.NewReplacer(`\`, "", `"`, "").Replace(v)
	return `"` + s + `"`
}
