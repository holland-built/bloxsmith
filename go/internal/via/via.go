// Package via records which way each Infoblox call went: through the Infoblox
// MCP, or straight to the Infoblox API, and why the API when it was the API.
//
// Bloxsmith exists to show off the MCP, so the MCP is the default for every
// read, and the screen says so under each panel and write button. When a call
// had to use the API instead, the line under it says that, and why, in plain
// words. This package holds only the record and the words. The routing lives
// in internal/mcp (route.go), the hooks in internal/rest, and the line on
// screen in ui/src/components/ViaLine.jsx.
//
// It imports nothing from this module, so rest, mcp and server can all use it.
package via

import (
	"context"
	"regexp"
	"strings"
	"sync"
)

// The reasons a call went to the API instead of the MCP. Each is the end of
// the sentence "Used the Infoblox API: ...", so it starts lower case and has
// no full stop. ui/src/components/ViaLine.jsx shows them as they are.
const (
	// The account's user is not in the MCP Server group, so every MCP call
	// answers 403. Remembered for an hour per account (mcp/health.go).
	Denied = "this account doesn't have MCP permission"
	// The MCP took longer than its deadline, failed on the wire, or gave an
	// answer that could not be read.
	Quiet = "the MCP didn't answer"
	// The gateway's own limit (about 28 calls in 8 seconds) is near, so
	// Bloxsmith went straight to the API rather than queue.
	Busy = "the MCP was busy, so Bloxsmith didn't wait"
	// Infoblox did not accept the key for the MCP (401).
	BadKey = "the MCP didn't accept this key"

	// A job that makes many changes (site builds, teardowns, list updates)
	// stays on the API: every MCP change stops at its own approval form.
	// Single-item changes go to the MCP first (rest.WithMCPWrites).
	Write = "this makes many changes, and the MCP needs an approval for each one"

	// The MCP made an approval form, but Infoblox refused the approval (seen
	// live 2026-12-02). Why is not known from here: Infoblox's MCP access
	// ticket (PTCI-4674) says MCP writes come after general release, and they
	// also need the MCP Server Write permission, so the screen names both.
	// Remembered for an hour per account (mcp/write.go).
	WriteDenied = "Infoblox refused MCP writes for this key"
	// The same refusal for a key in the MCP Server Admin group, which has MCP
	// Server Write, so the screen names only the other cause.
	WriteDeniedHasWrite = "Infoblox refused MCP writes for this key, although it has MCP Server Write"
	// The MCP could not prepare the change (it answered with an error), so
	// nothing was written.
	WriteFailed = "the MCP couldn't prepare this change"
	// Several items at once: the MCP's approval confirms only one of them.
	WriteMany = "this makes several items at once, and the MCP can confirm only one"
	// The change has options (query params) the MCP's approval form doesn't
	// show, so Bloxsmith could not check them before approving.
	WriteOptions = "the MCP's approval form doesn't show this change's options"

	// Reads the MCP cannot do yet, decided before asking it.
	NoService   = "the MCP has no way to read this yet"
	NotChecked  = "the MCP's answer here hasn't been checked against the API yet"
	NestedField = "the MCP can't filter on a field inside another field"
	TagFilter   = "the MCP can't filter by tag"
	NeedsETag   = "a safe save needs the version tag only the API returns"
	NeedsPages  = "this list is read page by page, and the MCP doesn't return page totals"
	TooMany     = "the list is longer than the MCP hands back at once"
	LongRange   = "the MCP only looks back 30 days"
	CubeOption  = "the MCP can't run this kind of activity query"
)

// Call is one Infoblox call: MCP true when the MCP answered it.
type Call struct {
	MCP  bool
	Why  string // empty when MCP is true
	Path string // the Infoblox API path, without ids; empty when not known
}

// Trace collects the calls one request made. Nil-safe: a nil Trace records
// nothing, which is what background work with no request gets.
type Trace struct {
	mu    sync.Mutex
	calls []Call
	// parent, when set, also records every call (Sub).
	parent *Trace
	// problem is how an MCP write of this request ended without the change
	// confirmed, in words for the screen (rest.ErrWriteUnclear and the like).
	problem string
}

// SetWriteProblem keeps the first unconfirmed MCP write's words.
func (t *Trace) SetWriteProblem(msg string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.problem == "" {
		t.problem = msg
	}
}

// WriteProblem is the words SetWriteProblem kept, or "".
func (t *Trace) WriteProblem() string {
	if t == nil {
		return ""
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.problem
}

// New starts an empty trace for one request.
func New() *Trace { return &Trace{} }

// Sub starts a trace for one part of a request, such as one panel's reads out
// of a page-wide run, so that part can say which way its own calls went. Every
// call it records is recorded on t too. A nil t gives a trace of its own.
func (t *Trace) Sub() *Trace { return &Trace{parent: t} }

// maxCalls bounds what one request keeps. A teardown stream can make hundreds
// of calls; the summary only needs the counts and the reasons, so past this the
// counts still grow but no more reasons are kept.
const maxCalls = 512

// MCP records a call the MCP answered.
func (t *Trace) MCP() { t.add(Call{MCP: true}) }

// API records a call that went to the API, and why.
func (t *Trace) API(why string) { t.add(Call{Why: why}) }

// MCPAt is MCP for a read of one Infoblox API path, so a panel that shows only
// part of a reply (one list out of /api/data's dozen) can say which way that
// part came.
func (t *Trace) MCPAt(path string) { t.add(Call{MCP: true, Path: Resource(path)}) }

// APIAt is API for one Infoblox API path.
func (t *Trace) APIAt(path, why string) { t.add(Call{Why: why, Path: Resource(path)}) }

func (t *Trace) add(c Call) {
	if t == nil {
		return
	}
	t.mu.Lock()
	if len(t.calls) < maxCalls {
		t.calls = append(t.calls, c)
	}
	t.mu.Unlock()
	t.parent.add(c)
}

// Summary is what the screen is told: how many calls went each way, and the
// one reason that matters most for the API ones. Nil when nothing was called,
// so a response built from the app's own data says nothing.
type Summary struct {
	MCP int    `json:"mcp"`
	API int    `json:"api"`
	Why string `json:"why,omitempty"`
	// By is the same, one entry per Infoblox API path, in the order first
	// called. A panel that uses only some of a reply's lists picks its own
	// paths, and names the list ("the Infoblox API for zones") when its lists
	// went different ways.
	By []Part `json:"by,omitempty"`
}

// Part is the summary for one Infoblox API path.
type Part struct {
	Path string `json:"path"`
	What string `json:"what"` // plain name of the list, such as "zones"
	MCP  int    `json:"mcp"`
	API  int    `json:"api"`
	Why  string `json:"why,omitempty"`
}

// maxParts bounds By; past it, calls still count in the totals.
const maxParts = 64

// rank orders the reasons: what the person can act on first (permission),
// then what went wrong just now, then what the MCP cannot do yet.
var rank = map[string]int{Denied: 0, WriteDenied: 0, WriteDeniedHasWrite: 0, BadKey: 1, Quiet: 2, Busy: 3}

// Summary reports the calls so far, or nil when there were none.
func (t *Trace) Summary() *Summary {
	if t == nil {
		return nil
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.calls) == 0 {
		return nil
	}
	s := &Summary{}
	best := 1 << 30
	at := map[string]int{}
	partBest := map[string]int{}
	for _, c := range t.calls {
		var p *Part
		if c.Path != "" {
			i, ok := at[c.Path]
			if !ok && len(s.By) < maxParts {
				i, ok = len(s.By), true
				at[c.Path] = i
				s.By = append(s.By, Part{Path: c.Path, What: Plain(c.Path)})
				partBest[c.Path] = 1 << 30
			}
			if ok {
				p = &s.By[i]
			}
		}
		if c.MCP {
			s.MCP++
			if p != nil {
				p.MCP++
			}
			continue
		}
		s.API++
		r := rankOf(c.Why)
		if r < best {
			best, s.Why = r, c.Why
		}
		if p != nil {
			p.API++
			if r < partBest[c.Path] {
				partBest[c.Path], p.Why = r, c.Why
			}
		}
	}
	return s
}

func rankOf(why string) int {
	if r, ok := rank[why]; ok {
		return r
	}
	return 10
}

// idPart is a path segment that is an id, not a word: it has a digit in it.
var idPart = regexp.MustCompile(`[0-9]`)

// Resource is an Infoblox API path without its ids and query, so
// /api/atcfw/v1/named_lists/901 and /api/atcfw/v1/named_lists group together.
func Resource(path string) string {
	path, _, _ = strings.Cut(path, "?")
	segs := strings.Split(strings.Trim(path, "/"), "/")
	// Keep api/<service>/<version>, then the words up to the first id.
	keep := len(segs)
	for i := 3; i < len(segs); i++ {
		if segs[i] == "" || idPart.MatchString(segs[i]) {
			keep = i
			break
		}
	}
	return "/" + strings.Join(segs[:keep], "/")
}

// plainNames are the lists people know by another name than the API's.
var plainNames = map[string]string{
	"/api/ddi/v1/ipam/subnet":         "subnets",
	"/api/infra/v1/detail_hosts":      "hosts",
	"/api/infra/v1/detail_services":   "services",
	"/api/ddi/v1/dns/auth_zone":       "zones",
	"/api/atcfw/v1/named_lists":       "custom lists",
	"/api/ddi/v1/dhcp/lease":          "leases",
	"/api/ddi/v1/dns/view":            "DNS views",
	"/api/ddi/v1/dns/record":          "DNS records",
	"/api/atcfw/v1/security_policies": "security policies",
	"/api/auditlog/v1/logs":           "the audit log",
	"/api/cubejs/v1/query":            "activity counts",
	"/api/cubejs-security/v1/query":   "security activity",
	"/api/cubejs/v1/meta":             "the list of activity counts",
	"/api/cubejs-security/v1/meta":    "the list of security counts",
	"/api/ddi/v1/ipam/ip_space":       "IP spaces",
	"/api/ddi/v1/ipam/address_block":  "address blocks",
	"/api/ddi/v1/dhcp/fixed_address":  "reservations",
	"/api/ddi/v1/dhcp/ha_group":       "DHCP failover groups",
	"/api/ddi/v1/dtc/lbdn":            "load-balanced names",
	"/api/host_app/v1/on_prem_hosts":  "on-prem hosts",
	"/api/dnsdata/v2/dns_event":       "DNS security events",
	"/api/ddi/v1/dns/acl":             "access lists",
}

// Plain is the everyday name of the list at path, such as "zones".
func Plain(path string) string {
	path = Resource(path)
	if n, ok := plainNames[path]; ok {
		return n
	}
	segs := strings.Split(path, "/")
	w := strings.TrimPrefix(segs[len(segs)-1], "detail_")
	w = strings.ReplaceAll(w, "_", " ")
	if w != "" && !strings.HasSuffix(w, "s") {
		w += "s"
	}
	return w
}

type ctxKey struct{}

// With puts t on ctx, so an MCP call made with that ctx is recorded on it.
func With(ctx context.Context, t *Trace) context.Context {
	if t == nil {
		return ctx
	}
	return context.WithValue(ctx, ctxKey{}, t)
}

// From is the trace on ctx, or nil.
func From(ctx context.Context) *Trace {
	if ctx == nil {
		return nil
	}
	t, _ := ctx.Value(ctxKey{}).(*Trace)
	return t
}
