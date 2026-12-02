package mcp

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net"
	"net/http"
	"sync"
	"syscall"
	"time"

	"bloxsmith/internal/via"
)

// WHAT BLOXSMITH REMEMBERS ABOUT THE MCP, PER ACCOUNT.
//
// The MCP is tried first for every read (route.go, QueryCubeErr). A slow,
// refusing or busy MCP must never make every page slow, so three things are
// remembered for each credential (the key, with the MCP address), never across
// credentials:
//
//   - A 403 (the account's user lacks the MCP Server group) or a 401: the MCP
//     is skipped for that key for deniedFor. A refusal does not fix itself in
//     seconds, and asking again on every call would add a round trip to each.
//   - Three timeouts in a row: the MCP is skipped for quietFor.
//   - The gateway's rate limit (about 28 calls in 8 seconds, seen 2026-09-26,
//     scripts/test_mcp_rate_limit.py): a read that would go past it goes to the
//     API instead of queueing.
//
// Settings' Test MCP button calls Forget, which clears all three for the key.
// The memory is process-wide on purpose: the pinned per-request clients and
// the background client share it, keyed by credential.

const (
	deniedFor  = time.Hour
	quietAfter = 3
	quietFor   = 2 * time.Minute
	rateCalls  = 28
	rateWindow = 8 * time.Second
)

// clock is time.Now; tests move it.
var clock = time.Now

type mcpState struct {
	deniedUntil time.Time
	deniedWhy   string
	timeouts    int
	quietUntil  time.Time
	busyUntil   time.Time
	calls       []time.Time
	// writeDeniedUntil: the MCP refused an approval for this key (write.go).
	writeDeniedUntil time.Time
	// groupsRead: the key's Infoblox groups were read; hasWrite: one of them
	// is ib-mcp-server-admin, which has MCP Server Write (NoteHasWrite).
	groupsRead, hasWrite bool
}

var health = struct {
	mu sync.Mutex
	m  map[string]*mcpState
}{m: map[string]*mcpState{}}

// healthCap bounds the memory. Credentials are few; past this it starts over.
const healthCap = 256

func credTag(url, auth string) string {
	sum := sha256.Sum256([]byte(url + "\x00" + auth))
	return hex.EncodeToString(sum[:8])
}

func (c *Client) tag() string { return credTag(c.url, c.auth()) }

func stateFor(tag string) *mcpState {
	st := health.m[tag]
	if st == nil {
		if len(health.m) >= healthCap {
			health.m = map[string]*mcpState{}
		}
		st = &mcpState{}
		health.m[tag] = st
	}
	return st
}

// countCall notes one request to the gateway for the rate window.
func countCall(tag string) {
	health.mu.Lock()
	defer health.mu.Unlock()
	st := stateFor(tag)
	now := clock()
	st.calls = trimWindow(st.calls, now)
	st.calls = append(st.calls, now)
}

func trimWindow(calls []time.Time, now time.Time) []time.Time {
	i := 0
	for i < len(calls) && now.Sub(calls[i]) >= rateWindow {
		i++
	}
	return calls[i:]
}

// Skip says why the MCP should not be asked now for this key, or "" to ask it.
// need is how many gateway calls the read is expected to make.
func (c *Client) Skip(need int) string {
	if c == nil {
		return via.NoService
	}
	health.mu.Lock()
	defer health.mu.Unlock()
	st := stateFor(c.tag())
	now := clock()
	switch {
	case now.Before(st.deniedUntil):
		return st.deniedWhy
	case now.Before(st.quietUntil):
		return via.Quiet
	case now.Before(st.busyUntil):
		return via.Busy
	}
	st.calls = trimWindow(st.calls, now)
	if len(st.calls)+need > rateCalls {
		return via.Busy
	}
	return ""
}

// Note records how an MCP read went, and returns the reason to show when it
// failed ("" on success).
func (c *Client) Note(err error) string {
	why := WhyFailed(err)
	health.mu.Lock()
	defer health.mu.Unlock()
	st := stateFor(c.tag())
	now := clock()
	switch why {
	case "":
		st.timeouts = 0
	case via.Denied, via.BadKey:
		st.deniedUntil, st.deniedWhy = now.Add(deniedFor), why
	case via.Busy:
		st.busyUntil = now.Add(rateWindow)
	case via.Quiet:
		if isTimeout(err) {
			st.timeouts++
			if st.timeouts >= quietAfter {
				st.quietUntil = now.Add(quietFor)
				st.timeouts = 0
			}
		}
	}
	return why
}

// Forget clears everything remembered for this key. Test MCP calls it.
func (c *Client) Forget() {
	health.mu.Lock()
	defer health.mu.Unlock()
	delete(health.m, c.tag())
}

// WhyFailed is the via reason for a failed MCP call, "" for nil.
func WhyFailed(err error) string {
	if err == nil {
		return ""
	}
	var se *StatusError
	if errors.As(err, &se) {
		switch se.Code {
		case http.StatusForbidden:
			return via.Denied
		case http.StatusUnauthorized:
			return via.BadKey
		case http.StatusTooManyRequests:
			return via.Busy
		}
	}
	return via.Quiet
}

func isTimeout(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}

// fastFailure is a failure worth one more try straight away: the gateway
// dropped the session (404 on a call that carried one) or the connection was
// reset. Anything slower is not retried; the API answers instead.
func fastFailure(err error) bool {
	var se *StatusError
	if errors.As(err, &se) {
		return se.Code == http.StatusNotFound
	}
	return errors.Is(err, syscall.ECONNRESET) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}
