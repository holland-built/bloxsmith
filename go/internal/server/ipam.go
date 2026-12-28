package server

import (
	"encoding/json"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/rest"
)

// registerIPAMReadRoutes wires the IPAM/DNS read helpers the resource editor +
// self-service wizard use (server.py 5296-5430): ipam/spaces, ipam/blocks,
// dns/zones, dns/records (GET), ipam/addresses (GET), ipam/subnets. Each is a
// thin, shaped REST passthrough. A bad filter value (rest.CSPQ / CSPQField)
// maps to Python's ValueError -> HTTP 400.
func (d *Deps) registerIPAMReadRoutes(mux router) {
	mux.HandleFunc("GET /api/ipam/spaces", d.ipamSpaces)
	mux.HandleFunc("GET /api/ipam/blocks", d.ipamBlocks)
	mux.HandleFunc("GET /api/dns/zones", d.dnsZones)
	mux.HandleFunc("GET /api/dns/records", d.dnsRecordsGet)
	mux.HandleFunc("GET /api/ipam/addresses", d.ipamAddressesGet)
	mux.HandleFunc("GET /api/ipam/subnets", d.ipamSubnets)
	mux.HandleFunc("GET /api/ipam/subnets/unused", d.ipamUnusedSubnets)
	mux.HandleFunc("GET /api/ipam/overlaps", d.ipamOverlaps)
	mux.HandleFunc("GET /api/ipam/cloud-plan", d.ipamCloudPlan)
	mux.HandleFunc("GET /api/ipam/cloud-plan/spaces", d.ipamCloudPlanSpaces)
	mux.HandleFunc("GET /api/dns/zone-compare", d.dnsZoneCompare)
}

// getMap coerces a decoded JSON element to an object (Python row dict).
func getMap(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

// pick projects the named keys of every row into a new list (Python's list
// comprehension over r.get(k)).
func pick(rows []any, keys ...string) []any {
	out := []any{}
	for _, ri := range rows {
		r := getMap(ri)
		row := map[string]any{}
		for _, k := range keys {
			row[k] = r[k]
		}
		out = append(out, row)
	}
	return out
}

func (d *Deps) ipamSpaces(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/spaces")
	spaces, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/ip_space", nil)
	if !ok {
		return
	}
	d.json(w, r, 200, map[string]any{"spaces": pick(spaces, "id", "name")})
}

func (d *Deps) ipamBlocks(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/blocks")
	q := r.URL.Query()
	params := map[string]string{}
	var filt []string
	if v := q.Get("space"); v != "" {
		esc, err := rest.CSPQ(v)
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		filt = append(filt, `space=="`+esc+`"`)
	}
	if len(filt) > 0 {
		params["_filter"] = strings.Join(filt, " and ")
	}
	if q.Get("tag_key") != "" && q.Get("tag_value") != "" {
		field, err := rest.CSPQField(q.Get("tag_key"))
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		val, err := rest.CSPQ(q.Get("tag_value"))
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		params["_tfilter"] = field + `=="` + val + `"`
	}
	blocks, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/address_block", params)
	if !ok {
		return
	}
	d.json(w, r, 200, map[string]any{"blocks": pick(blocks, "id", "address", "cidr", "name", "tags")})
}

// parseListLimit validates the shared `_limit` query param used by the
// paginated list handlers below. Absent -> default 200. Present -> must be an
// integer in 1..999 (capped below 1000 so limit+1 is always a genuine
// truncation probe upstream, never clamped back down). On an invalid value
// it writes the 400 itself and returns ok=false so the caller returns
// immediately.
func (d *Deps) parseListLimit(w http.ResponseWriter, r *http.Request) (limit int, ok bool) {
	raw := r.URL.Query().Get("_limit")
	if raw == "" {
		return 200, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 || n > 999 {
		d.json(w, r, 400, map[string]any{"error": "_limit must be an integer between 1 and 999"})
		return 0, false
	}
	return n, true
}

// parseListOffset reads the optional `_offset` used by "Show more" on the
// paged lists. Absent -> 0.
func (d *Deps) parseListOffset(w http.ResponseWriter, r *http.Request) (int, bool) {
	raw := r.URL.Query().Get("_offset")
	if raw == "" {
		return 0, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 || n > 1000000 {
		d.json(w, r, 400, map[string]any{"error": "_offset must be a whole number"})
		return 0, false
	}
	return n, true
}

// searchTerm keeps the characters a person searches by: letters, digits,
// space and . - _ : (names, IPs, IPv6, MACs). CSP's ~ operator is a regular
// expression, so anything else could change the meaning or make it answer 500
// (checked live on 2026-11-06: "(" does). A dot stays a wildcard, which only
// widens a search.
var searchKeep = regexp.MustCompile(`[^A-Za-z0-9 ._:-]`)

func searchTerm(q string) string {
	return strings.TrimSpace(searchKeep.ReplaceAllString(q, ""))
}

// numFromAny coerces a decoded JSON number (float64) or json.Number to an int,
// used when reading a total out of an upstream envelope of unknown shape.
func numFromAny(v any) (int, bool) {
	switch t := v.(type) {
	case float64:
		return int(t), true
	case json.Number:
		if i, err := t.Int64(); err == nil {
			return int(i), true
		}
	case int:
		return t, true
	}
	return 0, false
}

// findTotal hunts an upstream response body for a pagination total. The
// authoritative shape, confirmed by fetchCount/pageTotalSize in
// internal/dashboard (dashboard.go:93-105, ai_tools.go:275-289), is
// body.page.total_size — a STRING that CSP only populates when the request
// carries _is_total_size_needed=true (which pagedFetch now sends). That
// string is parsed with strconv.Atoi (surrounding whitespace trimmed) and
// rejected if it's negative or unparseable — a genuine 0 (an empty subnet)
// is a valid, authoritative total. As a secondary path (kept so
// nothing regresses if CSP ever answers with a differently-shaped or
// numeric total) we also check total_size/total_count at the top level and
// inside a nested page/page_info object, accepting either a numeric or
// string value there too. "count" is deliberately excluded throughout: in
// many list envelopes it means "rows in this page", not the collection
// total. A candidate is also rejected if it's less than rowCount (the
// number of rows the upstream actually returned) — that's definitionally
// not a collection total. Never emit a total we can't stand behind.
func findTotal(body map[string]any, rowCount int) (int, bool) {
	if page, ok := body["page"].(map[string]any); ok {
		if s, ok := page["total_size"].(string); ok {
			if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil && n >= 0 && n >= rowCount {
				return n, true
			}
		}
	}

	keys := []string{"total_size", "total_count"}
	numOrStr := func(v any) (int, bool) {
		if n, ok := numFromAny(v); ok {
			return n, true
		}
		if s, ok := v.(string); ok {
			if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
				return n, true
			}
		}
		return 0, false
	}
	for _, k := range keys {
		if n, ok := numOrStr(body[k]); ok && n >= rowCount {
			return n, true
		}
	}
	for _, nestKey := range []string{"page", "page_info"} {
		if nested, ok := body[nestKey].(map[string]any); ok {
			for _, k := range keys {
				if n, ok := numOrStr(nested[k]); ok && n >= rowCount {
					return n, true
				}
			}
		}
	}
	return 0, false
}

// The upstream-message extractor moved to internal/rest, beside the
// UpstreamError whose Snippet it reads, when the Axur panel needed the same
// allowlisted summary. These keep the names this file already uses.
func extractUpstreamMessage(snippet string) (string, bool) { return rest.UpstreamMessage(snippet) }

// logUpstreamError moved to internal/rest, beside the UpstreamError it
// describes, when the dashboard needed the same safe logging for its Axur
// probes. This stays as the name this file already uses.
func logUpstreamError(ue *rest.UpstreamError) { rest.LogUpstreamError(ue) }

// writeUpstreamError answers a failed upstream fetch with a 502 that carries
// an allowlisted, size-bounded summary of WHY (never the raw body), and logs
// the full redacted, bounded snippet server-side. It takes the
// *rest.UpstreamError already produced by pagedFetch's single GetPageStrict
// call — it must NEVER re-issue the request to recover this information; that
// would double load on an already-failing upstream and risk reporting a
// different failure than the one that actually occurred.
func (d *Deps) writeUpstreamError(w http.ResponseWriter, r *http.Request, ue *rest.UpstreamError) {
	resp := map[string]any{"error": "Infoblox request failed", "status": ue.Status}
	logUpstreamError(ue)
	if msg, found := extractUpstreamMessage(ue.Snippet); found {
		resp["upstream"] = msg
	}
	d.json(w, r, 502, resp)
}

// getStrictOrErr issues path via GetStrict for the un-paginated dropdown
// handlers (spaces/blocks/zones/views/subnets). On a non-nil error it writes
// the shared 502 (via writeUpstreamError — the same error shape and log line
// every migrated handler in this file uses) and returns ok=false so the
// caller returns immediately without re-issuing the request. A genuinely
// empty upstream result is NOT an error — GetStrict only errors on a
// transport failure, non-2xx status, or undecodable/unshaped body — so it
// still flows through here as ok=true with a zero-length rows slice.
func (d *Deps) getStrictOrErr(w http.ResponseWriter, r *http.Request, path string, params map[string]string) (rows []any, ok bool) {
	rows, err := d.restFor(r).GetStrict(path, params)
	if err != nil {
		ue, isUE := err.(*rest.UpstreamError)
		if !isUE {
			// GetStrict only ever returns *rest.UpstreamError; this fallback
			// is defensive, not a path exercised in practice.
			ue = &rest.UpstreamError{Path: path}
		}
		d.writeUpstreamError(w, r, ue)
		return nil, false
	}
	return rows, true
}

// pagedFetch runs the shared upstream-fetch + truncation-metadata logic used
// by dnsRecordsGet and ipamAddressesGet. It issues a SINGLE upstream request
// for limit+1 rows (limit is capped at 999 by parseListLimit, so limit+1
// never exceeds 1000), asking CSP for the authoritative total via
// _is_total_size_needed=true (the same param fetchCount uses in
// internal/dashboard/dashboard.go), and derives both the total (if a
// trustworthy candidate is present in that one response — see findTotal)
// and truncated (true iff more than `limit` rows came back, used only when
// no total was found) from it — never a second fetch. On an upstream
// failure it writes the 502 itself and returns ok=false.
func (d *Deps) pagedFetch(w http.ResponseWriter, r *http.Request, path string, params map[string]string, limit int) (rows []any, extra map[string]any, ok bool) {
	// Copy params so we don't mutate the caller's map when adding _limit.
	p := map[string]string{}
	for k, v := range params {
		p[k] = v
	}

	p["_limit"] = strconv.Itoa(limit + 1)
	p["_is_total_size_needed"] = "true"
	fetchRows, body, err := d.restFor(r).GetPageStrict(path, p)
	if err != nil {
		ue, ok := err.(*rest.UpstreamError)
		if !ok {
			// GetPageStrict only ever returns *rest.UpstreamError; this
			// fallback is defensive, not a path exercised in practice.
			ue = &rest.UpstreamError{Path: path}
		}
		d.writeUpstreamError(w, r, ue)
		return nil, nil, false
	}

	rowCount := len(fetchRows)
	truncated := rowCount > limit
	if truncated {
		fetchRows = fetchRows[:limit]
	}

	if body != nil {
		if total, found := findTotal(body, rowCount); found {
			return fetchRows, map[string]any{"total": total, "limit": limit}, true
		}
	}
	return fetchRows, map[string]any{"truncated": truncated, "limit": limit}, true
}

func (d *Deps) dnsZones(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/dns/zones")
	view := r.URL.Query().Get("view")
	views, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/dns/view", nil)
	if !ok {
		return
	}
	var zoneParams map[string]string
	if view != "" {
		esc, err := rest.CSPQ(view)
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		zoneParams = map[string]string{"_filter": `view=="` + esc + `"`}
	}
	zones, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/dns/auth_zone", zoneParams)
	if !ok {
		return
	}
	d.json(w, r, 200, map[string]any{
		"views": pick(views, "id", "name"),
		"zones": pick(zones, "id", "fqdn", "view"),
	})
}

func (d *Deps) dnsRecordsGet(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/dns/records")
	q := r.URL.Query()
	zone := strings.TrimSpace(q.Get("zone"))
	if zone == "" {
		d.json(w, r, 400, map[string]any{"error": "zone is required"})
		return
	}
	limit, ok := d.parseListLimit(w, r)
	if !ok {
		return
	}
	zoneEsc, err := rest.CSPQ(zone)
	if err != nil {
		d.json(w, r, 400, map[string]any{"error": err.Error()})
		return
	}
	filt := []string{`zone=="` + zoneEsc + `"`}
	if t := q.Get("type"); t != "" {
		esc, err := rest.CSPQ(strings.ToUpper(strings.TrimSpace(t)))
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		filt = append(filt, `type=="`+esc+`"`)
	}
	// Present but empty means the zone apex (@), which Update and Delete
	// re-read by name too.
	if q.Has("name") {
		esc, err := rest.CSPQ(q.Get("name"))
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		filt = append(filt, `name_in_zone=="`+esc+`"`)
	}
	// Search by name or value, so a record past the first page can be found.
	if t := searchTerm(q.Get("q")); t != "" {
		filt = append(filt, `(name_in_zone~"`+t+`" or dns_rdata~"`+t+`")`)
	}
	offset, ok := d.parseListOffset(w, r)
	if !ok {
		return
	}
	params := map[string]string{"_filter": strings.Join(filt, " and ")}
	if offset > 0 {
		params["_offset"] = strconv.Itoa(offset)
	}
	records, extra, ok := d.pagedFetch(w, r, "/api/ddi/v1/dns/record", params, limit)
	if !ok {
		return
	}
	resp := map[string]any{
		"records": pick(records, "id", "name_in_zone", "type", "ttl", "dns_rdata", "comment", "disabled"),
	}
	for k, v := range extra {
		resp[k] = v
	}
	d.json(w, r, 200, resp)
}

// addressHolder is who holds an address: its name, or the names Infoblox keeps
// with it, each once. The list and the check before a release both use it, so
// the two can be compared.
func addressHolder(m map[string]any) string {
	if n := strings.TrimSpace(anyStr(m["name"])); n != "" {
		return n
	}
	var out []string
	list, _ := m["names"].([]any)
	for _, x := range list {
		if n := strings.TrimSpace(anyStr(getMap(x)["name"])); n != "" && !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	return strings.Join(out, ", ")
}

func (d *Deps) ipamAddressesGet(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/addresses")
	subnet := strings.TrimSpace(r.URL.Query().Get("subnet"))
	if subnet == "" {
		d.json(w, r, 400, map[string]any{"error": "network is required"})
		return
	}
	limit, ok := d.parseListLimit(w, r)
	if !ok {
		return
	}
	esc, err := rest.CSPQ(subnet)
	if err != nil {
		d.json(w, r, 400, map[string]any{"error": err.Error()})
		return
	}
	filt := `parent=="` + esc + `"`
	// CSP refuses a partial match on address (500, checked live), so a full
	// IP is matched exactly and anything else searches the comment.
	if t := searchTerm(r.URL.Query().Get("q")); t != "" {
		if ip, err := netip.ParseAddr(t); err == nil {
			filt += ` and address=="` + ip.String() + `"`
		} else {
			filt += ` and comment~"` + t + `"`
		}
	}
	offset, ok := d.parseListOffset(w, r)
	if !ok {
		return
	}
	params := map[string]string{"_filter": filt}
	if offset > 0 {
		params["_offset"] = strconv.Itoa(offset)
	}
	addrs, extra, ok := d.pagedFetch(w, r, "/api/ddi/v1/ipam/address", params, limit)
	if !ok {
		return
	}
	rows := pick(addrs, "id", "address", "comment", "state")
	for i, a := range addrs {
		rows[i].(map[string]any)["name"] = addressHolder(getMap(a))
	}
	resp := map[string]any{
		"addresses": rows,
	}
	for k, v := range extra {
		resp[k] = v
	}
	d.json(w, r, 200, resp)
}

func (d *Deps) ipamSubnets(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/subnets")
	q := r.URL.Query()
	var filt []string
	if v := q.Get("space"); v != "" {
		esc, err := rest.CSPQ(v)
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		filt = append(filt, `space=="`+esc+`"`)
	}
	if v := q.Get("block"); v != "" {
		esc, err := rest.CSPQ(v)
		if err != nil {
			d.json(w, r, 400, map[string]any{"error": err.Error()})
			return
		}
		filt = append(filt, `parent=="`+esc+`"`)
	}
	var params map[string]string
	if len(filt) > 0 {
		params = map[string]string{"_filter": strings.Join(filt, " and ")}
	}
	subnets, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/subnet", params)
	if !ok {
		return
	}
	d.json(w, r, 200, map[string]any{
		"subnets": pick(subnets, "id", "address", "cidr", "name", "utilization", "space", "parent", "tags"),
	})
}

// ipamUnusedSubnets is one page of the tenant's unused networks, for "Show
// unused networks" on the Network tab. It asks with the same filter as the
// tenant-wide count (_totals.subnetsUnused), so the list and its count cannot
// drift, in a stable order (address, then id: measured live 2026-11-18, pages
// 1 and 2 repeat exactly and do not overlap, about 0.3 s a page). Rows get the
// Network table's own normalisation. IPv6 rows report a total of 0, so the
// filter already leaves them out; any that arrive are dropped. "more" follows
// the upstream page being full, not a total, so a dropped row never ends
// paging early. Contains-search on address or name is not offered: CSP
// answered 500 to address~"..." on the live tenant.
func (d *Deps) ipamUnusedSubnets(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/subnets/unused")
	q := r.URL.Query()
	offset, limit := 0, 50
	var err error
	if v := q.Get("offset"); v != "" {
		if offset, err = strconv.Atoi(v); err != nil || offset < 0 {
			d.json(w, r, 400, map[string]any{"error": "offset must be a whole number, 0 or more"})
			return
		}
	}
	if v := q.Get("limit"); v != "" {
		if limit, err = strconv.Atoi(v); err != nil || limit < 1 || limit > 100 {
			d.json(w, r, 400, map[string]any{"error": "limit must be a whole number from 1 to 100"})
			return
		}
	}
	raw, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/subnet", map[string]string{
		"_filter":   dashboard.UnusedSubnetFilter,
		"_fields":   dashboard.SubnetFields,
		"_order_by": "address,id",
		"_offset":   strconv.Itoa(offset),
		"_limit":    strconv.Itoa(limit),
	})
	if !ok {
		return
	}
	rows := []map[string]any{}
	for _, s := range dashboard.NormSubnets(raw) {
		if a, _ := s["addr"].(string); !strings.Contains(a, ":") {
			rows = append(rows, s)
		}
	}
	d.json(w, r, 200, map[string]any{"subnets": rows, "offset": offset, "limit": limit, "more": len(raw) == limit})
}
