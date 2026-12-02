// Package dashboard ports server.py's read-path aggregation: the _norm_*
// shapers (3201-3363), fetch_dashboard_data (3581) behind /api/data, and the
// three operator-hub fetchers (fetch_hub_health/security/domains 3648-3849). It
// reuses the shared internal/rest proxy for every outbound call and the shared
// internal/cache for TTL parity with the Python warm-loop.
package dashboard

import (
	"strconv"
	"strings"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

// Service bundles the two dependencies every fetcher needs. Mcp is the
// hand-rolled MCP client used only by the AI tool loop (RunAITool, Phase 1h);
// the /api/data read path deliberately uses Rest (the parquet path is broken).
// failReason is the sentence a panel shows for a failed Infoblox call: the one
// mcp.Reason has for it (a refused call, a call that timed out), else fallback.
func failReason(err error, fallback string) string {
	if r := mcp.Reason(err); r != "" {
		return r
	}
	return fallback
}

type Service struct {
	Rest  *rest.Client
	Cache *cache.Cache
	Mcp   *mcp.Client
	// McpFor is the MCP client that sends exactly the given key
	// (mcp.Router.ClientFor). With uses it so a request's MCP calls carry the
	// key its REST calls are pinned to. Nil keeps Mcp as it is.
	McpFor func(auth string) *mcp.Client
	// Axur is the brand-protection vendor's API, on its own credential and its
	// own base URL. It is a SEPARATE field rather than a base-URL swap on Rest,
	// and With() deliberately leaves it alone: Rest follows the Infoblox account
	// switch, and a call to a third party must not. Nil when AXUR_API_KEY is
	// unset — that is what switches the Security tab's Axur panel off, and
	// FetchAxurTickets is the only reader. See axur.go.
	Axur *rest.Client
	// AxurLocked reports whether the vault is shut, and exists only so
	// FetchAxurTickets can tell "no Axur key was ever configured" apart from "a
	// key may be stored but the vault holding it is locked". Those are different
	// sentences to an operator and the second one must never be reported as the
	// first. Nil in tests and when there is no vault, which reads as "not
	// locked" — correct, because without a vault the only source is the
	// environment, and an environment variable is never locked.
	AxurLocked func() bool
	// AxurCustomer is AXUR_CUSTOMER_KEY when the operator set it, and empty
	// otherwise. Empty means "ask Axur", which is the normal path; a value here
	// short-circuits discovery rather than seeding it, because an explicit
	// answer outranks anything this code could infer.
	AxurCustomer string
	// KentikCreds returns the Kentik login (email, token) from the vault, read
	// once per lookup. Nil or an empty token means not set up. See kentik.go.
	KentikCreds func() (email, token string)
	// KentikLocked tells "vault locked" apart from "not set up", as AxurLocked does.
	KentikLocked func() bool
	// KentikURL overrides the query endpoint; empty means KentikDefaultURL.
	KentikURL string
	// ent is the shared 403 entitlement backoff (entitlement.go). A pointer so
	// With's shallow copy keeps one process-wide memory; nil (bare Service
	// literals in tests) disables the backoff rather than panicking.
	ent *entitlement
	// secCube remembers, per tenant, that the security Cube.js service is
	// failing (cube_query.go). A pointer for the same reason as ent; nil
	// disables the memory.
	secCube *cubeFallback
}

// New builds the dashboard service.
func New(r *rest.Client, c *cache.Cache) *Service {
	return &Service{Rest: r, Cache: c, ent: &entitlement{}, secCube: &cubeFallback{}}
}

// With returns a copy of the service bound to a different rest.Client — in
// practice the request-scoped pinned one (see rest.Client.Pin). The copy is
// shallow on purpose: Cache, Mcp and ent are shared process-wide and must stay
// shared; only the outbound credential changes. Service holds no lock directly
// (ent carries its own), so copying it is safe.
//
// Axur is shared by the same shallow copy, which is the correct semantics and
// not an oversight: the Axur credential belongs to this deployment, not to the
// Infoblox tenant the request is pinned to, so it must survive an account
// switch unchanged. TestAxurClientIgnoresAccountSwitch pins that down.
func (s *Service) With(r *rest.Client) *Service {
	cp := *s
	cp.Rest = r
	// The MCP is pinned with the REST client: never another account's key.
	if s.McpFor != nil && r != nil && r.Pinned() {
		if _, key := r.PinResolved(); key != "" {
			cp.Mcp = s.McpFor(key)
		}
	}
	return &cp
}

// --- Python-semantics coercion helpers --------------------------------------

// asMap coerces a decoded JSON value to an object, empty on mismatch (Python
// `x or {}`).
func asMap(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

// asSlice coerces to a JSON array, nil on mismatch (Python `x or []`).
func asSlice(v any) []any {
	if s, ok := v.([]any); ok {
		return s
	}
	return nil
}

// idOf is Python's x.get("id", ""): the raw value passes through unchanged
// (an id may be a string like "dns/view/…" or a bare int like a named_list's
// numeric id), defaulting to "" when absent. Using getStr here would wrongly
// blank a numeric id.
func idOf(v any) any {
	if v == nil {
		return ""
	}
	return v
}

// getStr is str(x) for a value known to be a string, "" otherwise.
func getStr(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

// truthy is Python truthiness for the `a or b` chains: "", 0, nil, {}, [] and
// false are falsy; everything else is truthy.
func truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case string:
		return t != ""
	case float64:
		return t != 0
	case int:
		return t != 0
	case []any:
		return len(t) > 0
	case map[string]any:
		return len(t) > 0
	}
	return true
}

// orAny is Python `a or b or c …`: the first truthy value, else the last arg.
func orAny(vals ...any) any {
	for _, v := range vals {
		if truthy(v) {
			return v
		}
	}
	if len(vals) > 0 {
		return vals[len(vals)-1]
	}
	return nil
}

// orStr is orAny rendered as a string.
func orStr(vals ...any) string { return getStr(orAny(vals...)) }

// firstPresent returns the value of the first of keys that the map actually
// REPORTS, and whether any of them did.
//
// It exists because orAny cannot answer this question: orAny is Python's `a or
// b`, so it treats a reported 0 exactly like a missing key. That is the right
// rule for picking a display name and the wrong one for deciding whether a
// measurement happened — "the subnet holds 0 addresses" and "nobody told us how
// many addresses the subnet holds" must not collapse into the same answer.
// A key present with a JSON null also counts as not reported.
func firstPresent(m map[string]any, keys ...string) (any, bool) {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			return v, true
		}
	}
	return nil, false
}

// toInt is Python int(x): truncates floats, parses numeric strings, bool→0/1.
func toInt(v any) int {
	switch t := v.(type) {
	case float64:
		return int(t)
	case int:
		return t
	case bool:
		if t {
			return 1
		}
		return 0
	case string:
		s := strings.TrimSpace(t)
		if n, err := strconv.Atoi(s); err == nil {
			return n
		}
		if f, err := strconv.ParseFloat(s, 64); err == nil {
			return int(f)
		}
	}
	return 0
}

// isDigit is str(x).isdigit(): all runes are ASCII digits and non-empty (used
// by the http_code guards in norm_audit / _num).
func isDigit(v any) bool {
	s := strings.TrimSpace(vToStr(v))
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// vToStr renders a value the way Python str() would for the http_code guard:
// an integer-valued float prints without a trailing ".0".
func vToStr(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case float64:
		if t == float64(int64(t)) {
			return strconv.FormatInt(int64(t), 10)
		}
		return strconv.FormatFloat(t, 'g', -1, 64)
	case bool:
		if t {
			return "True"
		}
		return "False"
	}
	return ""
}
