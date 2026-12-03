package dashboard

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"bloxsmith/internal/mcp"
)

// This file ports the security-policy write engine (server.py:4554-4593):
// block_domain / unblock_domain. Both validate the domain against a strict FQDN
// regex and require an allowlisted BLOCK_LIST_ID (never a fuzzy name match),
// then add or remove the named-list item (listItemsWrite: the Infoblox MCP
// first, with its approval step, else the Infoblox API). The
// route layer adds the X-Auth-Token gate + audit entry (server.py:6110/6127).
//
// Live-proven bug this file fixes: the write tools' success payload shape is
// UNOBSERVED here (no BLOCK_LIST_ID was configured when this was traced, so a
// real success reply was never captured) — but upstream tool REJECTIONS
// arrive as ordinary payloads with a transport-level err == nil. Reporting
// success on `err == nil` alone told an operator a malicious domain was
// blocked when it was not. The fix: the named list is read back to prove the
// list's actual final state.

// blockListRE is _TABLE_RE (server.py:173): the block-list id must match before
// it is interpolated into the endpoint path.
var blockListRE = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.\-]{0,127}$`)

// Four outcomes, and only four: "invalid" (a local fault, detected before any
// request is built — nothing was ever sent upstream; fix the request or config
// and retry), "rejected" (Infoblox refused the change, or the call failed on
// the wire; the audit log records it), "verified" (read-back
// confirms the desired state), "unverified" (submitted, but convergence wasn't
// observed within the budget; refresh before retrying).

// --- read-back verification budget ------------------------------------------
//
// This is on the write hot path, so it is deliberately small and bounded:
//   - verifyAttempts GETs of the named list (each a fresh snapshot),
//   - verifyReadTimeout caps each individual GET so one hung request can't
//     stall the whole call,
//   - verifyBackoff idles between attempts to give eventual consistency /
//     caching a chance to converge,
//   - verifyMaxItems caps how much of an unexpectedly huge item list is
//     scanned per attempt.
//
// Worst-case wall clock ≈ verifyAttempts * (verifyReadTimeout + verifyBackoff)
// = 3 * (5s + 1s) = 18s.
const (
	verifyAttempts    = 3
	verifyReadTimeout = 5 * time.Second
	verifyBackoff     = 1 * time.Second
	verifyMaxItems    = 20000
)

// canonDomain normalises a domain for comparison: whitespace trimmed, a
// single trailing dot stripped, and ASCII-lower-cased. Used on BOTH the
// submitted domain and every item read back, so a service-side normalization
// on either side can never manufacture a false mismatch.
//
// KNOWN LIMITATION: this does NOT handle internationalised/punycode
// equivalence (e.g. a unicode domain vs. its "xn--" ASCII form comparing
// equal). Doing that requires golang.org/x/net/idna, which pulls in
// golang.org/x/net and golang.org/x/text and forces golang.org/x/crypto down
// a minor version to satisfy their shared go.mod graph — downgrading a
// crypto dependency (used here for vault and update-signature verification)
// to gain IDNA matching in a security-hardening change is a bad trade, so it
// is deliberately left unhandled.
func canonDomain(d string) string {
	d = strings.ToLower(strings.TrimSpace(d))
	d = strings.TrimSuffix(d, ".")
	return d
}

// namedListItems fetches the named list and returns its canonicalised item
// set. Bounded by verifyReadTimeout regardless of the underlying REST
// client's own timeout, since GetEx takes no context.
func (s *Service) namedListItems(blockListID string, timeout time.Duration) ([]string, error) {
	type result struct {
		body   any
		status int
		err    error
	}
	ch := make(chan result, 1)
	go func() {
		body, status, err := s.Rest.GetEx("/api/atcfw/v1/named_lists/"+blockListID, nil)
		ch <- result{body, status, err}
	}()

	select {
	case r := <-ch:
		if r.err != nil {
			return nil, r.err
		}
		if r.status >= 400 {
			return nil, fmt.Errorf("named list read-back: http %d", r.status)
		}
		m := asMap(r.body)
		if inner, ok := m["results"].(map[string]any); ok {
			m = inner
		} else if inner, ok := m["result"].(map[string]any); ok {
			m = inner
		} else {
			return nil, errors.New("named list read-back: missing results or result object")
		}
		raw := asSlice(m["items"])
		if len(raw) > verifyMaxItems {
			raw = raw[:verifyMaxItems]
		}
		items := make([]string, 0, len(raw))
		for _, it := range raw {
			if str, ok := it.(string); ok {
				items = append(items, canonDomain(str))
			}
		}
		return items, nil
	case <-time.After(timeout):
		return nil, fmt.Errorf("named list read-back: timed out after %s", timeout)
	}
}

// verifyState polls the named list, within the read-back budget above, until
// domain's presence matches wantPresent. This proves the LIST'S final state —
// not that this specific call caused it, since the domain may already have
// been present/absent before the write. Returns false when the budget is
// exhausted without convergence (caller reports "unverified", not "rejected":
// eventual consistency/caching can hide an already-committed write).
func (s *Service) verifyState(blockListID, domain string, wantPresent bool) bool {
	target := canonDomain(domain)
	for attempt := 0; attempt < verifyAttempts; attempt++ {
		if attempt > 0 {
			time.Sleep(verifyBackoff)
		}
		items, err := s.namedListItems(blockListID, verifyReadTimeout)
		if err != nil {
			continue
		}
		present := false
		for _, it := range items {
			if it == target {
				present = true
				break
			}
		}
		if present == wantPresent {
			return true
		}
	}
	return false
}

// verifyOutcome builds the verified/unverified result once a write has been
// submitted without a transport-level rejection. detail is the write tool's
// raw reply, kept only as diagnostic context — see the file-level comment on
// why it cannot be trusted as a success signal by itself.
func (s *Service) verifyOutcome(blockListID, domain string, wantPresent bool, detail string) map[string]any {
	state := "absent from"
	if wantPresent {
		state = "present in"
	}
	if s.verifyState(blockListID, domain, wantPresent) {
		return map[string]any{
			"ok": true, "outcome": "verified", "domain": domain, "list": blockListID,
			"message": fmt.Sprintf("read-back confirms %s is %s block list %s (this proves the list's current state, not that this call caused it)", domain, state, blockListID),
			"detail":  detail,
		}
	}
	return map[string]any{
		"ok": false, "outcome": "unverified", "domain": domain, "list": blockListID,
		"error":  fmt.Sprintf("write submitted but read-back did not confirm %s is %s block list %s within the verification budget; the mutation may already have landed — refresh and re-check before retrying", domain, state, blockListID),
		"detail": detail,
	}
}

// transportFailure answers a write whose call failed on the wire. A refusal
// (HTTP 403) says why. A timeout is "unverified": the reply never came, so the
// write may already have landed, and the person is told to re-check before
// retrying. It used to be "rejected", which the Security tab words as "nothing
// was applied, safe to retry". Every other transport failure is unchanged.
func transportFailure(verb, domain, blockListID string, err error, detail string) map[string]any {
	res := map[string]any{
		"ok": false, "outcome": "rejected", "domain": domain, "list": blockListID,
		"error": verb + " request rejected: " + err.Error(), "detail": detail,
	}
	switch r := mcp.Reason(err); {
	case r == "":
	case errors.Is(err, context.DeadlineExceeded):
		res["outcome"] = "unverified"
		res["error"] = r + " The change may already have applied: refresh and re-check before retrying."
	default:
		res["error"] = r
	}
	return res
}

// BlockDomain is block_domain (server.py:4574 / _block_domain_async 4556).
func (s *Service) BlockDomain(ctx context.Context, domain, blockListID string) map[string]any {
	if !isFQDN(domain) {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "invalid domain"}
	}
	if blockListID == "" {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "block list not configured (set BLOCK_LIST_ID)"}
	}
	if !blockListRE.MatchString(blockListID) {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "invalid block list id"}
	}
	return s.listItemsWrite(ctx, "block", domain, blockListID, true, map[string]any{
		"inserted_items_described": []map[string]any{{"item": domain, "description": "Blocked via NOC dashboard"}}})
}

// listItemsWrite adds or removes one domain on the block list through the same
// write path as every single-item change: the Infoblox MCP first, with its
// approval step, and the Infoblox API when the MCP cannot (rest.WriteIfMatch,
// mcp/write.go). It used to send make_patch_request / make_delete_request
// and never approve them, so a block never landed. The read-back of the list
// decides the outcome, as before.
func (s *Service) listItemsWrite(ctx context.Context, verb, domain, blockListID string, want bool, body map[string]any) map[string]any {
	if s.Rest == nil {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "internal error"}
	}
	_, st, err := s.Rest.WithMCPWrites(ctx).Write("PATCH", "/api/atcfw/v1/named_lists/"+blockListID+"/items", body, nil)
	detail := ""
	switch {
	case errors.Is(err, mcp.ErrFormDiffers):
		return map[string]any{"ok": false, "outcome": "not-sent", "domain": domain, "list": blockListID, "error": err.Error()}
	case errors.Is(err, mcp.ErrUnclear):
		detail = err.Error()
	case err != nil:
		return transportFailure(verb, domain, blockListID, err, "")
	case st == http.StatusUnauthorized || st == http.StatusForbidden || st == http.StatusNotFound || st == http.StatusBadRequest:
		return map[string]any{"ok": false, "outcome": "rejected", "domain": domain, "list": blockListID,
			"error": fmt.Sprintf("Infoblox refused to %s %s (HTTP %d). Nothing was changed.", verb, domain, st)}
	case st >= 400:
		detail = fmt.Sprintf("Infoblox answered HTTP %d", st)
	}
	return s.verifyOutcome(blockListID, domain, want, detail)
}

// UnblockDomain is unblock_domain (server.py:4592 / _unblock_domain_async 4577).
func (s *Service) UnblockDomain(ctx context.Context, domain, blockListID string) map[string]any {
	if !isFQDN(domain) {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "invalid domain"}
	}
	if blockListID == "" || !blockListRE.MatchString(blockListID) {
		return map[string]any{"ok": false, "outcome": "invalid", "error": "block list not configured (set BLOCK_LIST_ID)"}
	}
	return s.listItemsWrite(ctx, "unblock", domain, blockListID, false, map[string]any{
		"deleted_items_described": []map[string]any{{"item": domain}}})
}
