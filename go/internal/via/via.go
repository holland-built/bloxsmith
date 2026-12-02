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

	// Writes stay on the API until the MCP's approval step has been seen to
	// work: its write tools stop at an approval form, and what they return has
	// not been confirmed. Every write records this.
	Write = "the MCP's approval step isn't confirmed yet"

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
	MCP bool
	Why string // empty when MCP is true
}

// Trace collects the calls one request made. Nil-safe: a nil Trace records
// nothing, which is what background work with no request gets.
type Trace struct {
	mu    sync.Mutex
	calls []Call
}

// New starts an empty trace for one request.
func New() *Trace { return &Trace{} }

// maxCalls bounds what one request keeps. A teardown stream can make hundreds
// of calls; the summary only needs the counts and the reasons, so past this the
// counts still grow but no more reasons are kept.
const maxCalls = 512

// MCP records a call the MCP answered.
func (t *Trace) MCP() { t.add(Call{MCP: true}) }

// API records a call that went to the API, and why.
func (t *Trace) API(why string) { t.add(Call{Why: why}) }

func (t *Trace) add(c Call) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.calls) < maxCalls {
		t.calls = append(t.calls, c)
	}
}

// Summary is what the screen is told: how many calls went each way, and the
// one reason that matters most for the API ones. Nil when nothing was called,
// so a response built from the app's own data says nothing.
type Summary struct {
	MCP int    `json:"mcp"`
	API int    `json:"api"`
	Why string `json:"why,omitempty"`
}

// rank orders the reasons: what the person can act on first (permission),
// then what went wrong just now, then what the MCP cannot do yet.
var rank = map[string]int{Denied: 0, BadKey: 1, Quiet: 2, Busy: 3}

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
	for _, c := range t.calls {
		if c.MCP {
			s.MCP++
			continue
		}
		s.API++
		r, ok := rank[c.Why]
		if !ok {
			r = 10
		}
		if r < best {
			best, s.Why = r, c.Why
		}
	}
	return s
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
