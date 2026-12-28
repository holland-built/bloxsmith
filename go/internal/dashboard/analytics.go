package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"strings"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

// This file ports the MCP/REST-backed analytics + SOC fetchers:
// fetch_actions (server.py:4160), fetch_mcp_events (4188), fetch_insights
// (4252) + norm_insights (4229), fetch_dns_analytics (4302), fetch_host_metrics
// (4319) and threat_lookup (4551). Each degrades gracefully — never panics into
// the route — mirroring the Python contract.

// --- IQ Actions (server.py fetch_actions 4160 / _fetch_actions_async 4149) ----

// FetchActions is fetch_actions: IQ Actions (SOC incidents) via the
// iq-actions_list_actions MCP tool. Never raises — degrades to an
// {"actions":[],"unavailable":...} shape.
//
// availability distinguishes a genuinely failed read (transport/init error,
// or an unrecognised response shape — actionsAsync's ok=false, or a non-map
// result) from a genuinely empty tenant (a real, successful zero-action
// response), the same way FetchDNSAnalytics/FetchHostMetrics/FetchHubSecurity
// already do. The mere presence of "unavailable" cannot tell the two apart:
// before this field existed, it was also set on a genuine empty tenant.
func (s *Service) FetchActions(ctx context.Context) map[string]any {
	raw, ok, err := s.actionsAsync(ctx)
	if !ok {
		return map[string]any{"actions": []any{},
			"unavailable":  failReason(err, "IQ Actions service unavailable."),
			"availability": "error"}
	}
	data, isMap := raw.(map[string]any)
	if !isMap {
		return map[string]any{"actions": []any{},
			"unavailable":  "IQ Actions returned unexpected data.",
			"availability": "error"}
	}
	if v, has := data["actions"]; !has || v == nil {
		data["actions"] = []any{}
	}
	if !truthy(data["actions"]) {
		if _, hasU := data["unavailable"]; !hasU {
			data["unavailable"] = "No IQ Actions for this account."
		}
	}
	data["availability"] = "ok"
	return data
}

// actionsMaxFetch caps the total actions read across pages, protecting
// against a runaway upstream (e.g. has_more never going false).
const actionsMaxFetch = 500

// actionsPageSize is the per-page limit passed to iq-actions_list_actions.
const actionsPageSize = 50

// actionsAsync mirrors _fetch_actions_async: (parsed, gotResponse). On any
// transport/init error it reports gotResponse=false (the outer upstream-error
// degrade); a JSON decode failure returns a {"actions":[],"_raw":...} map, true.
// It pages through iq-actions_list_actions via limit/offset, merging results
// until pagination.has_more is false or actionsMaxFetch is reached, and always
// publishes actions_truncated saying which of those it was — see the block at
// the end of this function for the five exits and why the flag is unconditional.
func (s *Service) actionsAsync(ctx context.Context) (any, bool, error) {
	if s.Mcp == nil {
		return nil, false, nil
	}
	if err := s.Mcp.Initialize(ctx); err != nil {
		return nil, false, err
	}
	merged := []any{}
	seen := map[any]bool{}
	fetched := 0
	var last map[string]any
	// TRUNCATED UNTIL PROVEN OTHERWISE. The loop below has five exits and only
	// ONE of them means "this is the whole set": upstream answering
	// has_more:false. The default is therefore true, and exactly one branch
	// clears it, so a new break added later is incomplete by default rather than
	// silently complete. See the actions_truncated block after the loop.
	truncated := true
	offset := 0
	for {
		text, err := s.Mcp.CallTool(ctx, "iq-actions_list_actions", map[string]any{
			"limit": actionsPageSize, "offset": offset,
			"sort_field": "last_activity", "sort_order": "desc", "format": "json",
		})
		if err != nil {
			if offset == 0 {
				return nil, false, err
			}
			break
		}
		var v any
		if json.Unmarshal([]byte(text), &v) != nil {
			if offset == 0 {
				return map[string]any{"actions": []any{}, "_raw": trunc(text, 200)}, true, nil
			}
			break
		}
		page, isMap := v.(map[string]any)
		if !isMap {
			if offset == 0 {
				return v, true, nil
			}
			break
		}
		last = page
		rows := asSlice(page["actions"])
		fetched += len(rows)
		for _, row := range rows {
			id := asMap(row)["id"]
			switch id.(type) {
			case string, float64:
				if id == "" {
					break
				}
				if seen[id] {
					continue
				}
				seen[id] = true
			}
			merged = append(merged, row)
		}

		hasMore := false
		if pg, ok := page["pagination"].(map[string]any); ok {
			hasMore = truthy(pg["has_more"])
		}
		// Tested BEFORE the cap, and the order matters: a final page that both
		// says has_more:false and lands exactly on actionsMaxFetch is a COMPLETE
		// merge, and checking the cap first would label it truncated.
		if !hasMore {
			truncated = false
			break
		}
		if fetched >= actionsMaxFetch {
			break
		}
		offset += actionsPageSize
	}
	if last == nil {
		last = map[string]any{}
	}
	last["actions"] = merged

	// `last` is the FINAL PAGE's map with the merged list swapped in, so every
	// other key it carries still describes that one page. Measured live on
	// 2026-08-20: /api/actions served 78 merged rows (78 distinct ids, zero
	// duplicates) under total_count:28, message:"Found 28 actions" and
	// pagination:{has_more:false,limit:50,offset:50}. Three fields describing a
	// page of 28 sat next to a body of 78, and "total" is the word an operator
	// trusts, so the payload's own summary contradicted its own contents.
	//
	// DELETED, not recomputed, one reason each:
	//   - total_count: len(actions) already states the count, and it cannot
	//     drift from the list it is measured on. A recomputed total_count is a
	//     second derivation of the same fact, which is a field that can later
	//     disagree with the rows beside it for no gain.
	//   - message: upstream prose about ONE page ("Found 28 actions"). Nothing
	//     here knows what sentence would be true of the merged set, and writing
	//     one would be inventing upstream's voice.
	//   - pagination: limit/offset described the last request this loop happened
	//     to make, which is an artefact of paging, not a property of the result.
	//     Its has_more was the only surviving signal that the merge stopped
	//     early, and it is replaced by actions_truncated below rather than simply
	//     dropped — see that block for why re-emitting has_more would have been
	//     the wrong shape.
	//
	// The deletes are UNCONDITIONAL, and must stay that way: on the single-page
	// path `last` IS the only page and still carries all three. Dropping them
	// only when several pages were fetched would make the response shape depend
	// on how many actions the tenant happens to have, so a consumer would read
	// total_count successfully until the tenant crossed actionsPageSize and then
	// silently start reading a per-page figure. delete() on an absent key is a
	// no-op, so this costs nothing when upstream sends none of them.
	//
	// The two early returns above are exempt BY CONSTRUCTION, checked rather
	// than assumed: the offset==0 decode failure returns a hand-built
	// {"actions":[], "_raw":...} that never had these keys, and the offset==0
	// non-map return hands back raw `v`, which FetchActions' isMap check turns
	// into the "returned unexpected data" error shape without ever reading a
	// field. Neither can reach this point, and neither can carry a page total.
	for _, k := range []string{"total_count", "message", "pagination"} {
		delete(last, k)
	}

	// actions_truncated: THE INCOMPLETENESS SIGNAL `pagination` USED TO CARRY.
	//
	// Deleting pagination was right — limit/offset describe one request, not the
	// merged result — but pagination.has_more was the only field on this payload
	// that could say the merge stopped before upstream ran out. Removing it with
	// nothing in its place would make a merge that was cut short byte-identical
	// to a complete one, which is the same class of silent lie the deletes above
	// exist to remove, re-introduced on the same endpoint.
	//
	// FIVE EXITS FROM THE LOOP, and four of them leave the set INCOMPLETE with
	// the last page still reporting has_more:true. Naming all of them, because a
	// comment that said "the only other exit is the actionsMaxFetch cap" was
	// wrong here until 2026-08-21 and undercounted the risk by three:
	//   1. the actionsMaxFetch (500) cap        -> truncated
	//   2. a mid-page CallTool error            -> truncated
	//   3. a mid-page JSON decode failure       -> truncated
	//   4. a mid-page non-map response          -> truncated
	//   5. upstream reporting has_more:false    -> COMPLETE, the only one
	// Exits 2-4 have offset==0 twins that return early (an outright degrade, or
	// the raw body) and never reach this line; only their mid-merge forms break
	// out of the loop holding a partial `merged`.
	//
	// A BOOLEAN, NOT A RE-EMITTED has_more, and not a "fetched N of M": there is
	// no trustworthy M. total_count was per-page (see above), so the honest claim
	// is the narrow one — this list may not be all of them — and inventing a
	// denominator would be the fabrication that started this whole change.
	//
	// ALWAYS PRESENT, false included, matching `truncated` on /api/audit/log
	// (server/state.go). A flag that appears only when it fires is a flag a
	// consumer never learns to read, so the one response that sets it looks like
	// every other response with a missing key. Consumers must never have to infer
	// incompleteness from an absent field again — that inference is exactly what
	// pagination.has_more used to require.
	//
	// MEASURED on the live tenant, 2026-08-21: /api/actions merged 79 rows, well
	// under the 500 cap, exit 5. So today this field is false in production and
	// changes nothing an operator sees; it exists for the day the tenant grows
	// past 500 actions or a page fails, when nothing else would say so.
	last["actions_truncated"] = truncated
	return last, true, nil
}

// GetAction is a single-action read via iq-actions_get_action. Degrades to
// {"unavailable": ...} on any error, matching FetchActions' degrade style.
func (s *Service) GetAction(ctx context.Context, id string) map[string]any {
	const unavailable = "IQ Actions service unavailable."
	if s.Mcp == nil {
		return map[string]any{"unavailable": unavailable}
	}
	if err := s.Mcp.Initialize(ctx); err != nil {
		return map[string]any{"unavailable": failReason(err, unavailable)}
	}
	text, err := s.Mcp.CallTool(ctx, "iq-actions_get_action", map[string]any{
		"id": id, "format": "json",
	})
	if err != nil {
		return map[string]any{"unavailable": failReason(err, unavailable)}
	}
	var v any
	if json.Unmarshal([]byte(text), &v) != nil {
		return map[string]any{"unavailable": "IQ Actions returned unexpected data."}
	}
	m, isMap := v.(map[string]any)
	if !isMap {
		return map[string]any{"unavailable": "IQ Actions returned unexpected data."}
	}
	return m
}

// ActionOutcomeApplied and ActionOutcomeUnknown are the only two words this
// function is entitled to say about a dispatched write, and the caller keys its
// audit row on them (server/noc.go actionStatus).
//
// There are TWO and not three because only two are provable. "applied" is
// grounded: mcp.SuccessFieldTrue recognises {"success":true,...}, the shape
// observed live from this tool. There is deliberately no "refused" word to go
// with it — mcp.ErrRejected does NOT mean the write missed. Its own doc says so
// (mcp.go: "The call reached the tool; the write may or may not have landed
// upstream"), and CallToolChecked returns it for an empty payload, an
// unparseable payload, and any payload the predicate does not affirmatively
// recognise. A {"success":false} reply has never been observed from
// iq-actions_update_action, so calling one "refused" would assert something
// about the customer's tenant on the strength of a shape nobody has seen —
// the same class of false claim this pair exists to remove.
const (
	ActionOutcomeApplied = "applied"
	ActionOutcomeUnknown = "unknown"
)

// UpdateAction checks the choices again because the tool has no version
// precondition. The current status is read first (via
// iq-actions_get_action) so the caller can audit old->new; if that read
// fails, the write still proceeds with old status "unknown".
//
// THE ERROR RETURN MEANS "NOTHING WAS SENT". Every non-nil error below is
// returned before CallToolChecked is reached, so a caller may record it as a
// definite non-event. Once the call is dispatched the error return is never
// used again: the outcome is reported through the map's "outcome" field, which
// is at best "applied" and otherwise UNKNOWN. TestUpdateActionErrorsOnlyBefore
// Dispatch (analytics_action_outcome_test.go) holds that split over the syntax
// tree, because it is a claim another package's audit log depends on.
func (s *Service) UpdateAction(ctx context.Context, id, status string) (map[string]any, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("id is required")
	}
	if _, ok := s.ActionStates(ctx, id).States[status]; !ok {
		return nil, fmt.Errorf("invalid status %q for this action", status)
	}
	if s.Mcp == nil {
		return nil, fmt.Errorf("IQ Actions service unavailable")
	}
	if err := s.Mcp.Initialize(ctx); err != nil {
		return nil, fmt.Errorf("%s", failReason(err, "IQ Actions service unavailable"))
	}

	cur := s.GetAction(ctx, id)
	if action, ok := cur["action"].(map[string]any); ok {
		cur = action
	}
	oldStatus := orStr(cur["status_key"], cur["status"], "unknown")

	text, err := s.Mcp.CallToolChecked(ctx, "iq-actions_update_action", map[string]any{
		"id": id, "status_key": status,
	}, mcp.SuccessFieldTrue)
	if err != nil {
		// The request left this process and its fate is UNKNOWN. That covers a
		// transport error (the 12s call timeout can expire after the tool ran, a
		// gateway 5xx can arrive once it may already have run) and equally the
		// fail-closed branch, which fires on any reply SuccessFieldTrue does not
		// recognise — including a success it does not know how to read. err's
		// text is kept as diagnostic context and is never a verdict.
		return map[string]any{
			"ok": false, "outcome": ActionOutcomeUnknown,
			"id": id, "old_status": oldStatus, "new_status": status,
			"error":      failReason(err, err.Error()),
			"result_raw": trunc(text, 200),
		}, nil
	}

	var v any
	_ = json.Unmarshal([]byte(text), &v)
	return map[string]any{
		"ok": true, "outcome": ActionOutcomeApplied,
		"id": id, "old_status": oldStatus, "new_status": status,
		"result": v,
	}, nil
}

// --- SOC Insights (server.py fetch_insights 4252 / norm_insights 4229) -------

// FetchInsights is fetch_insights: the direct REST /api/v1/insights read (the
// SecurityActionSummaryView cube is dead server-side). Degrades to
// {"data":[],"unavailable":...}; never fabricates.
//
// A failed read (network error, bad status, unparseable/unexpected body) must
// never collapse into the "No SOC Insights ... in the last 30 days for this
// tenant." wording — that sentence asserts a fact about the tenant's data,
// which a failed read has no basis to claim. It now goes through GetPageStrict
// so the failure is distinguishable from a genuine zero-row response, and a
// failure is NOT written to the ~5 min cache (SetGen only runs on the success
// path) so a transient outage can't freeze a false "no insights" state for
// the cache's lifetime.
func (s *Service) FetchInsights() map[string]any {
	return shared(s, "insights", func() map[string]any { return s.fetchInsights() })
}

// fetchInsights is FetchInsights without the single-flight wrapper (shared.go).
func (s *Service) fetchInsights() map[string]any {
	ck := cache.Key("insights", s.Rest.TenantTag(), nil, false)
	if v, ok := s.Cache.Get(ck); ok {
		return v.(map[string]any)
	}
	g := s.Cache.Gen()
	_, body, err := s.Rest.GetPageStrict("/api/v1/insights", nil)
	// Only an insightList that is really there can say there are none.
	rows, ok := body["insightList"].([]any)
	for _, r := range rows {
		_, isObject := r.(map[string]any)
		ok = ok && isObject
	}
	if err != nil || !ok {
		return map[string]any{
			"data":         []any{},
			"unavailable":  "IQ for Threat Defense insights unavailable.",
			"availability": "error",
		}
	}
	var result map[string]any
	if len(rows) > 0 {
		result = map[string]any{"data": normInsights(rows), "availability": "ok"}
	} else {
		result = map[string]any{"data": []any{},
			"unavailable":  "No IQ for Threat Defense insights in the last 30 days for this account.",
			"availability": "ok"}
	}
	s.Cache.SetGen(ck, result, g)
	return result
}

// normInsights is norm_insights (server.py:4229): it maps a REST
// /api/v1/insights row onto the field names the (dead) SecurityActionSummaryView
// cube used to produce, so consumers see one stable contract.
//
// Only some of that contract has a source. insightId/tFamily/threatType/
// priorityText/status/numEvents/feedSource/startedAt/mostRecentAt are real
// upstream fields and are mapped here. totalVerifiedAssets and timeSaved were
// cube columns with NO REST counterpart, and were emitted as a literal 0 —
// "0 assets verified", "0 seconds saved" — which reads as a measurement rather
// than as the absence of one. They are now passed through only when the row
// actually reports them, and are nil (JSON null, an em-dash in the UI)
// otherwise. No alias is guessed for them: if upstream turns out to report
// these under another name (numEvents -> totalEvents is the precedent), the
// name goes in firstPresent's key list here and nowhere else.
//
// PRESENCE, not truthiness, is the test — firstPresent, never orAny: a row
// that genuinely reports 0 verified assets is a real measurement and must
// survive as 0, and orAny (Python's `a or b`) would silently downgrade it to
// unknown, which is the opposite lie. severity is now on the same rule; see
// the comment at the assignment for why its unreported case reads "unknown"
// rather than a grade nobody gave it.
//
// count (always 1) and totalTimeSaved (always 0) are gone rather than nulled:
// both are cube AGGREGATE measures — "how many security actions", "seconds
// saved across them" — that have no per-row meaning at all, no upstream field
// to ever fill them, and no reader anywhere in go/ or ui/. `count` was also the
// visible symptom: json.Marshal sorts keys, so the SOC Insights table's
// first-four-keys column picker put a column of literal 1s in front of the
// operator.
func normInsights(raw []any) []any {
	out := []any{}
	for _, ri := range raw {
		r := asMap(ri)
		// An insight upstream never graded used to arrive graded "medium" — a
		// specific, actionable claim manufactured out of an absence, on the one
		// field a security decision turns on, and sortable as if it had been
		// measured. It is the same fabrication normFeeds made with an
		// unreported confidence (norm.go:294-315), normPolicies with an
		// unreported action, normAudit with an absent http_code and normHosts
		// with an unknown status; this one was missed when those were fixed.
		//
		// A REPORTED value survives whatever it says. The only transformation
		// is trim + lower-case, which is normalisation, not rewriting: unlike
		// normFeeds — where an unrecognised word would be fed through a levels
		// map and DERIVE a second confident grading — nothing here is derived
		// from this word, so replacing an upstream "SEVERE" with "unknown"
		// would discard a real measurement, which is the opposite lie.
		//
		// Absence has four shapes and all four are "unknown": the key missing,
		// the key present with JSON null (firstPresent's rule), an empty
		// string, and a whitespace-only string. getStr does not trim, so the
		// trim happens before the emptiness test.
		severity := "unknown"
		if raw, ok := firstPresent(r, "priorityText"); ok {
			if pt := strings.ToLower(strings.TrimSpace(getStr(raw))); pt != "" {
				severity = pt
			}
		}
		var events any
		if n, reported := firstPresent(r, "numEvents"); reported && n != "" {
			events = toInt(n)
		}
		verifiedAssets, _ := firstPresent(r, "totalVerifiedAssets")
		timeSaved, _ := firstPresent(r, "timeSaved")
		out = append(out, map[string]any{
			"id":                  orStr(r["insightId"], ""),
			"name":                orStr(r["tFamily"], r["threatType"], r["insightId"], ""),
			"severity":            severity,
			"currentStatus":       orStr(r["status"], ""),
			"totalEvents":         events,
			"totalVerifiedAssets": verifiedAssets,
			"timeSaved":           timeSaved,
			"feedSource":          orStr(r["feedSource"], ""),
			"startedAt":           orStr(r["startedAt"], ""),
			"mostRecentAt":        orStr(r["mostRecentAt"], ""),
		})
	}
	return out
}

// --- DNS Analytics (server.py fetch_dns_analytics 4302) ----------------------

// cubeQuery runs one cubejs REST query (the same /api/cubejs/v1/query path
// CSPDNSQps/CSPThreats use) and returns its rows, normalized to plain
// (non-prefixed) keys via cubeRow. Upstream errors, "Continue wait", and
// malformed replies return nil; successful replies return a non-nil slice,
// which may be empty. Callers use this distinction to report availability.
func (s *Service) cubeQuery(query map[string]any) []map[string]any {
	q, _ := json.Marshal(query)
	body, st, err := s.Rest.GetEx("/api/cubejs/v1/query", map[string]string{"query": string(q)})
	if errored(st, err) {
		return nil
	}
	return strictCubeRows(body)
}

// FetchDNSAnalytics is fetch_dns_analytics: three DnsActivityV1 cube
// queries (7-day volume trend, top clients, query-type mix) over direct REST.
// DnsActivityV1 replaced NetworkNstarDnsActivity, which Infoblox dropped from
// its cube list in 2026-11; that had replaced NstarDnsActivity (removal set for
// 2027-07-16). Same fields, and the same 7-day total, top 50 clients and query
// types measured on 2026-11-06. OnPremDnsActivityV1 counts ~0.06% lower.
// — the MCP parquet path (query_stored_data) cannot be read back at all.
//
// cubeQuery returns a nil slice on upstream failure and a non-nil (possibly
// empty) slice on a genuine success, even with zero rows — see cubeQuery's
// doc comment. That distinction is preserved here as availability: a dead
// cubejs reports "error" with a reason and empty rows; a tenant with
// real but zero query activity still reports "ok", mirroring the
// availability/reason field names csp.go's exposureFeedUnavailable uses for
// the same failure-vs-empty problem on the attack-surface feeds.
//
// The three queries are independent and run at once (fanOut).
func (s *Service) FetchDNSAnalytics(ctx context.Context) map[string]any {
	var volRows, clientRows, typeRows []map[string]any
	mustFanOut(
		func() {
			volRows = s.cubeQuery(map[string]any{
				"measures": []string{"DnsActivityV1.total_query_count"},
				"timeDimensions": []map[string]any{{
					"dimension": "DnsActivityV1.timestamp",
					"dateRange": "last 7 days", "granularity": "day"}},
			})
		},
		func() {
			clientRows = s.cubeQuery(map[string]any{
				"measures":   []string{"DnsActivityV1.total_query_count"},
				"dimensions": []string{"DnsActivityV1.device_name", "DnsActivityV1.device_ip"},
				"timeDimensions": []map[string]any{{
					"dimension": "DnsActivityV1.timestamp", "dateRange": "last 7 days"}},
				"order": map[string]any{"DnsActivityV1.total_query_count": "desc"}, "limit": 50,
			})
		},
		func() {
			typeRows = s.cubeQuery(map[string]any{
				"measures":   []string{"DnsActivityV1.total_query_count"},
				"dimensions": []string{"DnsActivityV1.query_type"},
				"timeDimensions": []map[string]any{{
					"dimension": "DnsActivityV1.timestamp", "dateRange": "last 7 days"}},
				"order": map[string]any{"DnsActivityV1.total_query_count": "desc"}, "limit": 10,
			})
		},
	)
	if volRows == nil || clientRows == nil || typeRows == nil {
		log.Printf("dashboard: DNS analytics cube query failed (DnsActivityV1 unavailable)")
		return map[string]any{
			"volume": []any{}, "top_clients": []any{}, "query_types": []any{},
			"availability": "error",
			"reason":       "DNS analytics is unavailable.",
		}
	}
	return map[string]any{
		"volume": toAnyN(volRows), "top_clients": toAnyN(clientRows), "query_types": toAnyN(typeRows),
		"availability": "ok",
	}
}

// --- Host Metrics (server.py fetch_host_metrics 4319) ------------------------

// hostDisplayNames builds a uuid/ophid -> display_name lookup from
// /api/infra/v1/detail_hosts, the same endpoint CSPHostHealth already reads.
// Never fabricates a name: a host with no match keeps its raw id upstream.
func (s *Service) hostDisplayNames() map[string]string {
	rows, total, totalOK, err := s.fetchHosts("id,ophid,display_name")
	if err != nil {
		// Not surfaced to the caller: this feeds a uuid/ophid -> display_name
		// lookup map for FetchHostMetrics, which has no error return of its
		// own and already degrades a missing name to the raw id. Aborting
		// here would just turn ALL host names blank instead of leaving the
		// (still-correct) ids in place, so the failure is logged and the map
		// comes back empty.
		log.Printf("dashboard: detail_hosts fetch failed: %v", err)
		return map[string]string{}
	}
	if hostsTruncated(rows, total, totalOK) {
		// This reader has no caller-facing shape to carry a truncation flag —
		// it is a lookup map, and FetchHostMetrics already documents a missing
		// name degrading to the raw id. So the fact is logged rather than
		// invented into a status field nobody can read. The wording is
		// deliberate: these rows were never FETCHED at all, which is not the
		// same as a host whose name failed to resolve.
		log.Printf("dashboard: host name lookup saw %d of %d inventory rows — %s",
			len(rows), total, hostsReason)
	}
	out := make(map[string]string, len(rows))
	for _, item := range rows {
		h := asMap(item)
		name := getStr(h["display_name"])
		if name == "" {
			continue
		}
		if id := getStr(h["id"]); id != "" {
			out[id] = name
		}
		if ophid := getStr(h["ophid"]); ophid != "" {
			out[ophid] = name
		}
	}
	return out
}

// FetchHostMetrics is fetch_host_metrics: one HostMetricsV1 cube query per
// per-host metric (host_cpu, host_memory) over direct REST — HostMetrics has
// no host_name dimension and requires a metric_name filter, unlike the old
// (never-working) MCP query. HostMetrics.host is an opaque UUID; it is
// resolved to a display name via hostDisplayNames. Rows with a null host are
// account-level (e.g. dns_qps_iq) and are skipped, never rendered blank.
// A row whose avg_value is missing or not a number keeps avg_value null, so a
// screen says "not checked" for that host instead of showing 0%.
//
// Same availability treatment as FetchDNSAnalytics: cubeQuery returns nil on
// upstream failure and a non-nil (possibly empty) slice on a genuine
// success. A failure on either metric query reports availability
// "error" with a reason and an empty metrics list; a real tenant with
// no per-host metrics still reports "ok" with an empty metrics list. The
// "metrics" key and its row shape are unchanged.
//
// The name lookup and the two metric queries are independent and run at once
// (fanOut); the rows are then read in the same metric order as before.
func (s *Service) FetchHostMetrics(ctx context.Context) map[string]any {
	readAt := readNow()
	metricNames := []string{"host_cpu", "host_memory"}
	var names map[string]string
	metricRows := make([][]map[string]any, len(metricNames))
	tasks := []func(){func() { names = s.hostDisplayNames() }}
	for i, metricName := range metricNames {
		tasks = append(tasks, func() {
			metricRows[i] = s.cubeQuery(map[string]any{
				"measures":   []string{cubeHost + ".avg_value"},
				"dimensions": []string{cubeHost + ".host", cubeHost + ".metric_name_label"},
				"filters": []map[string]any{{
					"member": cubeHost + ".metric_name", "operator": "equals",
					"values": []string{metricName}}},
			})
		})
	}
	mustFanOut(tasks...)
	metrics := []map[string]any{}
	failed := false
	for i, metricName := range metricNames {
		rows := metricRows[i]
		if rows == nil {
			failed = true
			continue
		}
		for _, row := range rows {
			hostID := getStr(row["host"])
			if hostID == "" {
				continue
			}
			hostName := hostID
			if n, ok := names[hostID]; ok {
				hostName = n
			}
			// A missing reading stays null ("not checked" on screen), never 0.
			metrics = append(metrics, map[string]any{
				"host":              hostID,
				"host_name":         hostName,
				"metric_name":       metricName,
				"metric_name_label": row["metric_name_label"],
				"avg_value":         floatOrNil(row["avg_value"]),
			})
		}
	}
	if failed {
		log.Printf("dashboard: host metrics cube query failed (HostMetrics unavailable)")
		return map[string]any{
			"metrics":      []map[string]any{},
			"availability": "error",
			"reason":       "Host metrics are unavailable.",
		}
	}
	return map[string]any{"metrics": metrics, "availability": "ok", ReadAt: readAt}
}

// --- Threat Lookup (server.py threat_lookup 4551 / _threat_lookup_async) -----

// ThreatLookup is threat_lookup: entity_search over one query string.
//
// s.Mcp.Search returns nil on a failed search (no MCP client, a failed
// Initialize, a transport error, a non-2xx, or an unparseable/unexpected
// payload) and a non-nil (possibly empty) slice on a genuine search — see
// mcp.go's Search doc. Collapsing both to entities:[] (the prior behavior)
// made a dead search render identically to a real "no matches" in the UI
// (EntitiesTable). availability distinguishes them for the caller the same
// way FetchDNSAnalytics/FetchHostMetrics/FetchHubSecurity already do; the
// "entities" field itself is unchanged so existing callers keep working.
func (s *Service) ThreatLookup(ctx context.Context, query string) map[string]any {
	var err error
	if s.Mcp != nil {
		if err = s.Mcp.Initialize(ctx); err == nil {
			var hits []any
			if hits, err = s.Mcp.SearchErr(ctx, query); hits != nil {
				return map[string]any{"entities": hits, "query": query, "availability": "ok"}
			}
		}
	}
	return map[string]any{
		"entities":     []any{},
		"query":        query,
		"availability": "error",
		"reason":       failReason(err, "Search is unavailable."),
	}
}

var insightID = regexp.MustCompile("^[A-Za-z0-9_-]{1,256}$")

// V2 is a separate feed. Fetch each section independently since grants can differ.
func (s *Service) ThreatInsights(ctx context.Context, id, part string) map[string]any {
	path, key := "/api/v2/insights", "insight_list"
	if part != "" || id != "" {
		if !insightID.MatchString(id) || (part != "assets" && part != "indicators" && part != "description") {
			return map[string]any{"unavailable": "Invalid insight or section."}
		}
		path += "/" + id
		key = part
		if part != "description" {
			path += "/" + part
		}
	}
	_, body, err := s.Rest.GetPageStrictCtx(ctx, path, nil)
	if e, ok := err.(*rest.UpstreamError); ok && (e.Status == 403 || e.Status == 401) {
		return map[string]any{"unavailable": "Infoblox denied access."}
	}
	if part != "" && err == nil && len(body) == 0 && body != nil {
		return map[string]any{"data": []any{}}
	}
	if err == nil && part == "description" {
		if desc, ok := body[key].(string); ok {
			return map[string]any{"description": desc}
		}
	}
	rows, ok := body[key].([]any)
	for _, row := range rows {
		if _, valid := row.(map[string]any); !valid {
			ok = false
		}
	}
	if err != nil || !ok {
		return map[string]any{"unavailable": "Could not read the Infoblox response."}
	}
	out := map[string]any{"data": rows}
	// This is the one page Infoblox sent. Only its own total can say it is all of them.
	if total := pageTotalSize(body, -1); total >= len(rows) {
		out["total"] = total
	}
	return out
}
