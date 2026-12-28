package dashboard

import (
	"math"
	"net/url"
	"strings"
	"time"
)

// normSubnets is norm_subnets (server.py:3201).
func normSubnets(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		s := asMap(item)
		u := asMap(orAny(s["utilization"], s["dhcp_utilization"], map[string]any{}))
		// A row that does not report a capacity tells us nothing about its
		// capacity — it does NOT tell us the capacity is zero. The old
		// total=0/used=0/pct=0 default made every such subnet render as a
		// healthy, entirely-unused 0% row, indistinguishable from a genuinely
		// empty subnet that had actually been measured, and it took those rows
		// out of the exhaustion alerting silently.
		//
		// The test is whether a total was REPORTED, not whether a utilization
		// object exists, so an object that arrives carrying only `used` is
		// unknown rather than zero.
		//
		// Key PRESENCE is the test, not truthiness: orAny treats a reported
		// total of 0 as absent, which would turn a real measurement back into
		// an "unknown" — the opposite lie. A reported 0 is kept, including the
		// total != 0 guard that holds such a subnet at 0% rather than dividing
		// by zero.
		//
		// SCOPE, measured not assumed: on the live tenant today all 6,629
		// subnets report a total, so this changes nothing there. The 295 rows
		// sitting at 0% — every one IPv6 — were checked and they DO report
		// total=0; that is a real measurement and is left alone. This guards
		// the unreported case, which upstream is free to start returning.
		rawTotal, totalReported := firstPresent(u, "total", "total_count")
		var totalV, usedV, utilV any
		if totalReported {
			total := toInt(rawTotal)
			totalV = total
			// A known capacity alone does not establish that no addresses are used.
			if rawUsed, ok := firstPresent(u, "used", "used_count"); ok {
				used := toInt(rawUsed)
				pct := 0
				if total != 0 {
					pct = int(math.RoundToEven(float64(used) / float64(total) * 100))
				}
				usedV, utilV = used, pct
			}
		}
		tags := asMap(s["tags"])
		cloud, cloudDetail := cloudOfSubnet(s)
		out = append(out, map[string]any{
			"id":     idOf(s["id"]),
			"name":   orStr(s["name"], s["address"], ""),
			"addr":   orStr(s["address"], ""),
			"space":  s["space"],
			"parent": s["parent"],
			"tags":   s["tags"],
			"cidr":   s["cidr"],
			"total":  totalV,
			"used":   usedV,
			"util":   utilV,
			"site":   orStr(tags["site"], tags["location"], "–"),
			// Which public cloud it was discovered in, if any (cloud.go).
			"cloud":        cloud,
			"cloud_detail": cloudDetail,
		})
	}
	return out
}

// normLeases is norm_leases (server.py:3221).
func normLeases(raw []any) []map[string]any {
	active := map[string]bool{"used": true, "issued": true, "dynamic": true}
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		l := asMap(item)
		state := getStr(l["state"])
		mapped := "expired"
		if active[state] {
			mapped = "active"
		}
		hostname := strings.Trim(orStr(l["hostname"], l["client_id"], ""), `"`)
		out = append(out, map[string]any{
			"addr":      orStr(l["address"], ""),
			"host":      hostname,
			"subnet":    orStr(l["subnet_name"], ""),
			"subnet_id": "",
			"state":     mapped,
		})
	}
	return out
}

// normZones is norm_zones (server.py:3237).
func normZones(raw []any, viewMap map[string]string) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		z := asMap(item)
		za := asMap(z["zone_authority"])
		cloud, cloudDetail := cloudOfZone(asMap(z["tags"]))
		fqdn := orStr(z["fqdn"], z["name"], "")
		viewRef := getStr(z["view"])
		view := viewMap[viewRef]
		if view == "" {
			seg := viewRef
			if i := strings.LastIndex(viewRef, "/"); i >= 0 {
				seg = viewRef[i+1:]
			}
			if len(seg) > 12 {
				seg = seg[:12]
			}
			view = seg
			if view == "" {
				view = "default"
			}
		}
		// An unreported TTL used to default to 3600 — the single most plausible
		// real TTL there is — and that invented number was then run through the
		// three checks below, which it passes, so the zone was counted on the
		// clean side of "Zones w/ issues". An unreported TTL is now nil and the
		// checks are skipped outright: issues/anomaly stay nil so the zone is
		// neither asserted healthy nor accused of a problem.
		//
		// The test is whether default_ttl was REPORTED, not whether a
		// zone_authority object exists, so an authority block that omits the
		// TTL is unknown rather than 3600. Key presence, not truthiness: a
		// genuine TTL of 0 is a measurement and must survive as one.
		//
		// SCOPE, measured not assumed: on the live tenant all 1,542 zones
		// report a default_ttl, and the 121 sitting at exactly 3600 were
		// checked — they really do report 3600, which is the standard default.
		// Nothing on screen today changes; this guards the unreported case.
		ttlV, negTTLV, issuesV, anomalyV := ZoneTTLs(za)
		out = append(out, map[string]any{
			"id":            idOf(z["id"]),
			"fqdn":          fqdn,
			"view":          view,
			"ttl":           ttlV,
			"neg_ttl":       negTTLV,
			"records":       0,
			"issues":        issuesV,
			"anomaly":       anomalyV,
			"dnssec_status": getStr(z["dnssec_status"]),
			"dnssec_keys":   ZoneKeySchedule(z["dnssec_keys"]),
			"cloud":         cloud,
			"cloud_detail":  cloudDetail,
		})
	}
	return out
}

// normViews is norm_views (server.py:3263).
func normViews(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		v := asMap(item)
		out = append(out, map[string]any{
			"id":      idOf(v["id"]),
			"name":    getStr(v["name"]),
			"comment": getStr(v["comment"]),
		})
	}
	return out
}

var hostStatusMap = map[string]string{
	"online": "online", "active": "online",
	"degraded": "degraded",
	"offline":  "offline", "inactive": "offline", "stopped": "offline",
	"error":   "error",
	"pending": "pending", "awaiting_provisioning": "pending",
}

// HostState is the one rule for a host's status in the app's words and, when
// Infoblox proves it, the time it has been offline since (its disconnected_at).
// Servers, Overview, Setup check and the health report all count by it.
//
// Checked on a real account of 551 hosts (2026-12-28): a host that lost its
// connection reads "error" with a config that says Disconnected. That, or a
// connectivity monitor that says offline, is what shows it is disconnected
// now. disconnected_at alone shows nothing: a host that is back online keeps
// the one of its last outage. One Infoblox calls online or waiting to be set
// up is taken at its word.
func HostState(h map[string]any) (status, offlineSince string) {
	// Two different unknowns used to land on "pending": a host reporting no
	// status at all, and a host reporting a status this map has never heard
	// of. Neither means the host is awaiting provisioning — "pending" is a
	// real lifecycle state an operator acts on, so both fabricated a
	// specific, actionable claim out of an absence. Both now say so.
	monitor := getStr(asMap(h["connectivity_monitor"])["status"])
	status, ok := hostStatusMap[strings.ToLower(orStr(h["composite_status"], monitor, ""))]
	if !ok {
		status = "unknown"
	}
	disconnected := strings.EqualFold(monitor, "offline")
	for _, c := range asSlice(h["configs"]) {
		message := getStr(asMap(asMap(c)["status"])["message"])
		disconnected = disconnected || strings.EqualFold(strings.TrimSpace(message), "disconnected")
	}
	if !disconnected || status == "online" || status == "pending" {
		return status, ""
	}
	// Go's zero time, other placeholders and a time still to come are no time
	// at all. Five minutes allows for two clocks that differ.
	if t, err := time.Parse(time.RFC3339, getStr(h["disconnected_at"])); err == nil && t.Year() >= 2000 && time.Until(t) < 5*time.Minute {
		offlineSince = t.UTC().Format(time.RFC3339)
	}
	return "offline", offlineSince
}

// normHosts is norm_hosts (server.py:3266).
func normHosts(raw []any) []map[string]any {
	typeMap := map[string]string{
		"dns": "DNS", "dhcp": "DHCP", "ntp": "NTP",
		"dfp": "Forwarder", "cdc": "Connector",
	}
	hostTypeMap := map[string]string{
		"bloxone_appliance": "Appliance", "bloxone_vm": "VM",
		"k8s": "K8s", "cloud": "Cloud",
	}
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		h := asMap(item)
		status, since := HostState(h)
		configs := asSlice(h["configs"])
		var svcTypes []string
		for _, c := range configs {
			if st := getStr(asMap(c)["service_type"]); st != "" {
				svcTypes = append(svcTypes, st)
			}
		}
		htype := ""
		if len(svcTypes) > 0 {
			htype = typeMap[svcTypes[0]]
		}
		if htype == "" {
			ht, ok := hostTypeMap[strings.ToLower(getStr(h["host_type"]))]
			if ok {
				htype = ht
			} else {
				htype = "Host"
			}
		}
		row := map[string]any{
			"id":     idOf(h["id"]),
			"name":   orStr(h["display_name"], h["name"], ""),
			"ip":     orStr(h["ip_address"], ""),
			"type":   htype,
			"status": status,
		}
		if since != "" {
			row["offline_since"] = since
		}
		out = append(out, row)
	}
	return out
}

// normPolicies is norm_policies (server.py:3302).
func normPolicies(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		p := asMap(item)
		// A policy whose action upstream did not report used to default to
		// "action_allow" and render as a confident "allow". On a security
		// product that is the worst possible direction to guess in: an
		// operator reading the policy list saw a definite permit where nobody
		// had actually said what the policy does, and a policy that in reality
		// blocks would have been indistinguishable from one that permits.
		//
		// Presence is the test, not truthiness — firstPresent, not orStr, so a
		// key that IS reported is honoured whatever it holds. A reported action
		// passes through byte-identically (minus the "action_" prefix the UI
		// never wanted); only a genuine absence says "unknown". A present key
		// carrying nothing usable ("" or a bare "action_") is an absence too:
		// it is not the name of a real action, exactly as normHosts treats a
		// status word its map has never heard of.
		action := "unknown"
		if raw, ok := firstPresent(p, "default_action", "action"); ok {
			if a := strings.ReplaceAll(getStr(raw), "action_", ""); a != "" {
				action = a
			}
		}
		rules := len(asSlice(orAny(p["rules"], p["rule_names"], p["network_lists"], []any{})))
		created := orStr(p["created_time"], "")
		if len(created) > 10 {
			created = created[:10]
		}
		isDefault, _ := p["is_default"].(bool)
		out = append(out, map[string]any{
			"id":      vToStr(orAny(p["id"], "")),
			"name":    getStr(p["name"]),
			"action":  action,
			"rules":   rules,
			"created": created,
			"active":  !isDefault,
		})
	}
	return out
}

// normFeeds is norm_feeds (server.py:3318).
func normFeeds(raw []any) []map[string]any {
	levels := map[string]string{"high": "critical", "medium": "high", "low": "medium"}
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		f := asMap(item)
		// Two fabrications lived here, and the first manufactured the second.
		// An unreported confidence defaulted to "MEDIUM", and that invented
		// word was then fed through the levels map to DERIVE a threat_level of
		// "high" — so a feed nobody had graded arrived at the operator (and at
		// the AI tools, which read these rows verbatim) carrying two confident
		// gradings, neither of which upstream ever made. Separately, any
		// confidence word this code did not recognise was silently rewritten to
		// "medium", quietly restating an unknown grade as a known middling one.
		//
		// Presence is the test — firstPresent, not orStr — so a confidence that
		// really was reported passes through unchanged. Only a genuine absence,
		// or a word outside the high/medium/low vocabulary, is "unknown", and
		// an "unknown" confidence derives nothing: levels has no such key, so
		// the threat level stays unknown rather than being invented from a
		// guess.
		conf := "unknown"
		if raw, ok := firstPresent(f, "confidence_level"); ok {
			switch c := strings.ToLower(getStr(raw)); c {
			case "high", "medium", "low":
				conf = c
			}
		}
		// A REPORTED threat_level is a real value in its own right and does not
		// depend on confidence, so it is kept exactly as before. Only a feed
		// that reported no threat_level falls back to the confidence
		// derivation, and that derivation now fires only for a confidence that
		// was genuinely reported and recognised.
		threatLevel := strings.ToLower(getStr(f["threat_level"]))
		if threatLevel == "" {
			if v, ok := levels[conf]; ok {
				threatLevel = v
			} else {
				threatLevel = "unknown"
			}
		}
		out = append(out, map[string]any{
			"id":      idOf(f["id"]),
			"name":    getStr(f["name"]),
			"level":   threatLevel,
			"conf":    conf,
			"cat":     orStr(f["type"], f["category"], "Mixed"),
			"entries": orAny(f["item_count"], f["items_described"], 0),
			// f.get("is_default") or not f.get("is_default", False) is always True.
			"active": true,
		})
	}
	return out
}

// auditClass is _audit_class (server.py:3335).
func auditClass(userName, subjectType string) string {
	u := strings.ToLower(strings.TrimSpace(userName))
	if strings.HasPrefix(u, "ngp.device") || subjectType == "Device" {
		return "device"
	}
	if strings.HasPrefix(u, "provider_id.") || strings.EqualFold(strings.TrimSpace(subjectType), "service") {
		return "service"
	}
	if strings.Contains(u, "@") {
		return "person"
	}
	if subjectType != "" {
		return strings.ToLower(subjectType)
	}
	return "other"
}

// portalJob reports the Portal's own clean-up. It deletes old roaming devices
// itself and logs each as a delete by the user "Auto deleted" with a User
// subject, so it read as a person deleting them. Only that exact name (case
// and spacing aside) on a delete counts: "auto-deleted2" is somebody's name,
// and an update under it is not the clean-up. Kept in step with isPortalJob in
// ui/src/lib/auditWords.js.
func portalJob(userName, action string) bool {
	return strings.EqualFold(strings.Join(strings.Fields(userName), " "), "auto deleted") &&
		strings.HasPrefix(letters(action), "delete")
}

// urlPath is the path of the address a change was sent to, without the host
// or the query. Some changes (roaming devices) carry no resource ID, and the ID
// at the end of this path is all there is to find the item by.
func urlPath(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if u, err := url.Parse(raw); err == nil {
		return u.Path
	}
	if i := strings.IndexAny(raw, "?#"); i >= 0 {
		raw = raw[:i]
	}
	return raw
}

// normAudit is norm_audit (server.py:3348).
func normAudit(raw []any) []map[string]any {
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		l := asMap(item)
		userName := getStr(l["user_name"])
		subjectType := getStr(l["subject_type"])
		whoRole := ""
		if groups := asSlice(l["subject_groups"]); len(groups) > 0 {
			whoRole = getStr(groups[0])
		}
		// action and result are both three-state, not two. A record that carries
		// no http_code at all used to default to 200 here, so an entry whose
		// outcome was never recorded rendered as a confirmed green
		// "success" — indistinguishable from a verified 2xx. Now an absent
		// http_code yields "unknown": neither the fabricated success nor
		// the wrong-in-the-other-direction "failure". action was missed by that
		// fix and had exactly the same defect: with neither action nor
		// http_method present it defaulted to "READ", so an operation that was
		// never captured read as a harmless, verified lookup. It is "unknown"
		// too now. Note the literal lowercase — ToUpper is applied only to a
		// value that really came from upstream.
		action := "unknown"
		if a := orStr(l["action"], l["http_method"], ""); a != "" {
			action = strings.ToUpper(a)
		}
		// The Portal's own clean-up is automatic, whatever subject it carries.
		whoKind := auditClass(userName, subjectType)
		if portalJob(userName, action) {
			whoKind = "service"
		}
		result := "unknown"
		if isDigit(l["http_code"]) {
			code := toInt(l["http_code"])
			if code >= 400 {
				result = "failure"
			} else {
				result = "success"
			}
		}
		out = append(out, map[string]any{
			"id":            orStr(l["id"], ""),
			"ts":            orStr(l["created_at"], ""),
			"user":          orStr(l["user_name"], l["user_email"], l["subject_type"], ""),
			"who_kind":      whoKind,
			"who_role":      whoRole,
			"action":        action,
			"resource":      orStr(l["resource_type"], ""),
			"resource_name": orStr(l["resource_name"], ""),
			"resource_id":   orStr(l["resource_id"], ""),
			"resource_desc": orStr(l["resource_desc"], ""),
			"resource_path": urlPath(getStr(l["http_url"])),
			"result":        result,
		})
	}
	return out
}

// ZoneKeySchedule keeps just the metadata needed to match the rollover
// schedule to a key status. Never forward the Portal's public_key.
func ZoneKeySchedule(raw any) []map[string]any {
	var out []map[string]any
	for _, entry := range asSlice(raw) {
		key := asMap(entry)
		id, ok := key["key_id"].(float64)
		kind, _ := key["type"].(string)
		when, _ := key["next_rollover_event"].(string)
		if ok && (kind == "KSK" || kind == "ZSK") {
			meta := map[string]any{"type": kind, "key_id": id, "next_rollover_event": when}
			if status, ok := key["status"].(string); ok {
				meta["status"] = status
			}
			out = append(out, meta)
		}
	}
	return out
}

// ZoneTTLs judges a zone's cache times from its zone_authority: the TTL, the
// "not found" TTL, the issues they raise and whether any did. Each is nil when
// the zone did not report it, so an unreported time is never called healthy.
func ZoneTTLs(za map[string]any) (ttlV, negTTLV, issuesV, anomalyV any) {
	rawTTL, ttlReported := firstPresent(za, "default_ttl")
	rawNegTTL, negTTLReported := firstPresent(za, "negative_ttl")
	// Each TTL is judged only if it was reported. An unreported one is not
	// evidence of a healthy value, so it contributes no issue and no
	// all-clear; a zone that reported neither is left entirely unjudged,
	// with issues/anomaly nil rather than an empty list that reads as
	// "checked and found clean".
	issues := []any{}
	if ttlReported {
		ttl := toInt(rawTTL)
		ttlV = ttl
		if ttl < 60 {
			issues = append(issues, "TTL Too Low")
		}
		if ttl > 86400 {
			issues = append(issues, "TTL Too High")
		}
	}
	if negTTLReported {
		negTTL := toInt(rawNegTTL)
		negTTLV = negTTL
		if negTTL > 3600 {
			issues = append(issues, "High Neg-TTL")
		}
	}
	if ttlReported || negTTLReported {
		issuesV, anomalyV = issues, len(issues) > 0
	}
	return ttlV, negTTLV, issuesV, anomalyV
}
