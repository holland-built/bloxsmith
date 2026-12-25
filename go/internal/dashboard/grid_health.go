package dashboard

import (
	"context"
	"fmt"
	"net/netip"
	"sort"
	"strings"
	"time"

	"bloxsmith/internal/labcleanup"
)

// Only display values cross this boundary. A Grid settings object may contain
// credentials even when only one of its nested fields is needed.
type gridFact struct {
	Where    string `json:"where"`
	Check    string `json:"check"`
	Value    string `json:"value"`
	Severity string `json:"severity,omitempty"`
}
type GridResult struct {
	Rows     []gridFact      `json:"rows"`
	Read     map[string]bool `json:"read"`
	Appendix string          `json:"appendix,omitempty"`
	Reason   string          `json:"reason,omitempty"`
}

const (
	settings = "Grid settings"
	backups  = "Backup schedule"
	capacity = "Capacity and database percent"
	licenses = "Grid licenses"
)

func gridAppendix(read map[string]bool) string {
	var missing []string
	for _, name := range []string{settings, capacity, backups, licenses} {
		if !read[name] {
			missing = append(missing, strings.ToLower(name))
		}
	}
	if len(missing) == 0 {
		return "Bloxsmith does not read feature use."
	}
	return "Bloxsmith does not read " + strings.Join(missing, ", ") + ", or feature use in full for this report."
}

type gridRows []gridFact

func (r *gridRows) add(where, check, value, severity string) {
	if value == "" {
		value = "Not read — the Grid did not report this value."
		severity = "unknown"
	}
	*r = append(*r, gridFact{where, check, value, severity})
}
func (r *gridRows) flag(where, check string, v any, off string) {
	switch v {
	case true:
		r.add(where, check, "On", "")
	case false:
		r.add(where, check, "Off", off)
	default:
		r.add(where, check, "", "")
	}
}

const dnsFields = "allow_recursive_query,recursive_query_list,allow_transfer,allow_update,dnssec_validation_enabled,response_rate_limiting"
const licenseFields = "type,expiration_status,expiry_date"

type gridRead struct {
	section, object, fields, member string
}

// GridHealth resolves the target again under the request's pinned key. The
// account may have gained another Grid since the browser loaded the list.
func (s *Service) GridHealth(ctx context.Context, key string, auto bool) GridResult {
	fail := func(reason string) GridResult { return GridResult{Reason: reason} }
	if key == "" || key == "|" {
		return fail("Pick a Grid from this account.")
	}
	c, auth := s.Rest.PinResolved()
	if auth == "" || strings.TrimSpace(auth) == "Token" {
		return fail("No Infoblox API key is active. Unlock the vault first.")
	}
	if !strings.HasPrefix(auth, "Token ") {
		return fail("A portal account switch is active. Switch back to the API key.")
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	hosts, body, err := c.PinTo(auth).GetPageStrictCtx(ctx, "/api/infra/v1/detail_hosts", hostsParams("display_name,tags,composite_status"))
	if err != nil || pageTotalSize(body, -1) != len(hosts) {
		return fail("Could not verify the complete Grid list.")
	}
	uid := ""
	found, online := false, false
	for _, raw := range hosts {
		h := asMap(raw)
		if hostGridKey(h) != key {
			if auto {
				return fail("The Grid list changed. Read the report again.")
			}
			continue
		}
		found = true
		switch strings.ToLower(getStr(h["composite_status"])) {
		case "online", "active":
			online = true
			if id := getStr(asMap(h["tags"])["host/license_uid"]); id != "" && uid == "" {
				uid = id
			}
		}
	}
	if !found {
		return fail("This Grid is not in this account.")
	}
	if !online {
		return fail("Not connected")
	}
	if uid == "" {
		return fail("The Portal did not identify a connected member.")
	}
	reads := []gridRead{
		{backups, "grid", "scheduled_backup", ""},
		{settings, "grid", "lockout_setting,password_setting,security_setting,external_syslog_server_enable,ntp_setting", ""},
		{"Member services", "member", "host_name,node_info", ""},
		{settings, "grid:dns", dnsFields, ""},
		{settings, "member:dns", "host_name,use_recursive_query_setting,use_allow_transfer,use_update_setting,use_dnssec,use_response_rate_limiting," + dnsFields, ""},
		{settings, "zone_auth", "fqdn,view,use_allow_transfer,allow_transfer,use_allow_update,allow_update", ""},
		{licenses, "member:license", licenseFields + ",kind", ""},
		{licenses, "license:gridwide", licenseFields, ""},
	}
	get := labcleanup.GridReader(c.BaseURL(), auth, uid)
	// capacityreport takes only the Grid's own member name. The Portal's display
	// name for the same member differs, so the member list is read first.
	first, stopFirst := context.WithTimeout(ctx, 30*time.Second)
	members, membersWhy := get(first, "member", nil, "host_name,node_info")
	stopFirst()
	for _, m := range members {
		reads = append(reads, gridRead{capacity, "capacityreport", "role,percent_used,max_capacity,total_objects", getStr(m["host_name"])})
	}
	if len(members) == 0 {
		reads = append(reads, gridRead{capacity, "capacityreport", "", ""})
	}
	now := time.Now()
	results := make([]gridRows, len(reads))
	tasks := make([]func(), len(reads))
	for i, read := range reads {
		tasks[i] = func() {
			where := map[string]string{"grid": "Grid", "grid:dns": "Grid DNS", "member:dns": "Member DNS", "zone_auth": "Authoritative zones", "license:gridwide": "Grid-wide", "member:license": "Member licenses", "member": "Members"}[read.object]
			filters := map[string]string{}
			if read.object == "capacityreport" {
				if read.member == "" {
					results[i].add("Unnamed member", capacity, "Not read — the Grid did not name this member.", "unknown")
					return
				}
				filters["name"] = read.member
				where = read.member
			}
			part, stop := context.WithTimeout(ctx, 30*time.Second)
			defer stop()
			rows, why := members, membersWhy
			if read.object != "member" {
				rows, why = get(part, read.object, filters, read.fields)
			}
			if why == "" && len(rows) == 0 && (read.object == "license:gridwide" || read.object == "zone_auth") {
				results[i].add(where, map[string]string{licenses: "Licenses", settings: "Zones"}[read.section], "None", "")
				return
			}
			if why != "" || len(rows) == 0 {
				if why == "" {
					why = "The Grid returned no rows."
				}
				results[i].add(where, read.section, "Not read — "+why, "unknown")
				return
			}
			results[i] = read.facts(rows, now)
			if len(results[i]) == 0 && (read.object == "zone_auth" || read.object == "member:dns") {
				results[i].add(where, "DNS overrides", "No overrides for these checks", "")
			}
		}
	}
	fanOut(4, tasks...)
	out := GridResult{Read: map[string]bool{settings: true, capacity: true, backups: true, licenses: true}}
	rest := 0
	for i, rows := range results {
		if len(rows) == 0 {
			rows.add(reads[i].object, reads[i].section, "", "")
		}
		for _, row := range rows {
			if row.Severity == "unknown" {
				out.Read[reads[i].section] = false
			}
			if row.Severity == "later" {
				rest++
				continue
			}
			row.Value = strings.ReplaceAll(strings.ReplaceAll(row.Value, uid, "[hidden]"), auth, "[hidden]")
			row.Where = strings.ReplaceAll(row.Where, uid, "[hidden]")
			row.Check = strings.ReplaceAll(row.Check, uid, "[hidden]")
			out.Rows = append(out.Rows, row)
		}
	}
	if rest > 0 {
		out.Rows = append(out.Rows, gridFact{"Grid", licenses, fmt.Sprintf("%d permanent or due in more than 90 days", rest), ""})
	}
	rank := map[string]int{"high": 0, "medium": 1, "unknown": 2, "": 3}
	sort.SliceStable(out.Rows, func(i, j int) bool { return rank[out.Rows[i].Severity] < rank[out.Rows[j].Severity] })
	out.Appendix = gridAppendix(out.Read)
	return out
}

func number(v any) string {
	n, ok := v.(float64)
	if !ok || n < 0 || n != float64(int64(n)) {
		return ""
	}
	return fmt.Sprintf("%.0f", n)
}
func (read gridRead) facts(rows []map[string]any, now time.Time) gridRows {
	var out gridRows
	for _, m := range rows {
		switch read.section {
		case backups:
			b := asMap(m["scheduled_backup"])
			out.flag("Grid", "Scheduled backups", b["enable"], "high")
			dest, level := getStr(b["backup_type"]), ""
			if dest == "LOCAL" {
				dest = "Local only — the copy stays on the Grid"
				level = "medium"
			}
			out.add("Grid", "Backup destination", dest, level)
			out.add("Grid", "Backup frequency", getStr(b["backup_frequency"]), "")
			out.flag("Grid", "Keep a local copy", b["keep_local_copy"], "")
			status := getStr(b["status"])
			level = ""
			switch status {
			case "FAILED", "FAILURE", "ERROR":
				level = "high"
			case "IDLE":
				status = "Idle — the Grid does not say when the last backup worked."
			}
			out.add("Grid", "Backup status", status, level)
		case capacity:
			out.add(read.member, "Role", getStr(m["role"]), "")
			used := number(m["percent_used"])
			if used != "" {
				used += "%"
			}
			out.add(read.member, "Database used", used, "")
			out.add(read.member, "Maximum objects", number(m["max_capacity"]), "")
			out.add(read.member, "Total objects", number(m["total_objects"]), "")
		case licenses:
			out.license(read.object, m, now)
		case settings:
			if read.object == "grid" {
				out.signIn(m)
			} else {
				out.dns(read.object, m)
			}
		default:
			out.services(m)
		}
	}
	return out
}

func (r *gridRows) signIn(m map[string]any) {
	r.flag("Grid", "Lockout after failed sign-ins", asMap(m["lockout_setting"])["enable_sequential_failed_login_attempts_lockout"], "high")
	p := asMap(m["password_setting"])
	level := ""
	if n, ok := p["password_min_length"].(float64); ok && n < 8 {
		level = "high"
	}
	r.add("Grid", "Minimum password length", number(p["password_min_length"]), level)
	mix := "No"
	for _, k := range []string{"num_lower_char", "num_upper_char", "num_numeric_char", "num_symbol_char"} {
		if number(p[k]) == "" {
			mix = ""
		} else if p[k].(float64) > 0 {
			mix = "Yes"
			break
		}
	}
	r.add("Grid", "Character requirements", mix, "")
	r.flag("Grid", "Password expiration", p["expire_enable"], "")
	timeout := number(asMap(m["security_setting"])["session_timeout"])
	if timeout != "" {
		timeout += " seconds"
	}
	r.add("Grid", "Session timeout", timeout, "")
	r.flag("Grid", "External syslog", m["external_syslog_server_enable"], "")
	r.flag("Grid", "NTP", asMap(m["ntp_setting"])["enable_ntp"], "high")
}

func (r *gridRows) license(object string, m map[string]any, now time.Time) {
	where := "Grid-wide"
	if object == "member:license" {
		where = "Member"
		if k := getStr(m["kind"]); k != "" {
			where += " · " + k
		} else {
			r.add(where, "License kind", "", "")
		}
	}
	name := getStr(m["type"])
	if name == "" {
		r.add(where, "License type", "", "")
		name = "License"
	}
	status := getStr(m["expiration_status"])
	n, _ := m["expiry_date"].(float64)
	date := time.Unix(int64(n), 0).UTC()
	switch status {
	case "PERMANENT":
		r.add(where, name, status, "later")
		return
	case "EXPIRED":
		value := "Expired"
		if n > 0 {
			value += " " + date.Format(time.DateOnly)
		}
		r.add(where, name, value, "high")
		return
	case "NOT_EXPIRED", "EXPIRING_SOON", "EXPIRING_VERY_SOON":
	default:
		r.add(where, name+" expiration status", "", "")
	}
	switch {
	case n <= 0:
		r.add(where, name+" expiry date", "", "")
	case !date.After(now):
		r.add(where, name, "Expired "+date.Format(time.DateOnly), "high")
	case !date.After(now.Add(90 * 24 * time.Hour)):
		r.add(where, name, "Expires "+date.Format(time.DateOnly), "medium")
	case status != "":
		r.add(where, name, status, "later")
	}
}

// WAPI addressac is an ordered list of address/permission pairs. A DENY
// before a wildcard excludes at least one address. Never infer ALLOW from
// a missing permission, even though it is the default when creating a rule.
func gridAccess(raw any) string {
	rules, ok := raw.([]any)
	if !ok {
		return ""
	}
	denied := false
	for _, v := range rules {
		m := asMap(v)
		a := getStr(m["address"])
		p := getStr(m["permission"])
		if a == "" && getStr(m["tsig_key_name"]) != "" {
			continue
		}
		if p != "ALLOW" && p != "DENY" {
			return ""
		}
		if strings.EqualFold(a, "any") {
			if p == "ALLOW" && !denied {
				return "Open to anyone"
			}
			return "Restricted"
		}
		prefix, err := netip.ParsePrefix(a)
		if err != nil {
			if _, err := netip.ParseAddr(a); err != nil {
				return ""
			}
		} else if prefix.Bits() == 0 && p == "ALLOW" && !denied {
			return "Open to anyone"
		}
		if p == "DENY" {
			denied = true
		}
	}
	if len(rules) == 0 {
		return "Empty list"
	}
	return "Restricted"
}

func (r *gridRows) dns(object string, m map[string]any) {
	where := "Grid DNS"
	if object == "member:dns" {
		where = getStr(m["host_name"])
	}
	if object == "zone_auth" {
		where = getStr(m["fqdn"])
		if view := getStr(m["view"]); where != "" && view != "" {
			where += " (" + view + ")"
		}
	}
	if where == "" {
		r.add(object, "DNS overrides", "", "")
		where = object
	}
	override := func(flag, label string) bool {
		if object == "grid:dns" {
			return true
		}
		on, ok := m[flag].(bool)
		if !ok {
			r.add(where, label+" override", "", "")
		}
		return on
	}
	acl := func(label, key string) {
		value := gridAccess(m[key])
		level := ""
		if value == "Open to anyone" {
			level = "high"
		}
		r.add(where, label, value, level)
	}
	if override("use_allow_transfer", "Zone transfers") {
		acl("Zone transfers", "allow_transfer")
	}
	update := "use_update_setting"
	if object == "zone_auth" {
		update = "use_allow_update"
	}
	if override(update, "Dynamic updates") {
		acl("Dynamic updates", "allow_update")
	}
	if object == "zone_auth" {
		return
	}
	if override("use_recursive_query_setting", "Recursion") {
		switch m["allow_recursive_query"] {
		case true:
			acl("Recursion", "recursive_query_list")
		case false:
			r.add(where, "Recursion", "Off", "")
		default:
			r.add(where, "Recursion", "", "")
		}
	}
	if override("use_dnssec", "DNSSEC validation") {
		r.flag(where, "DNSSEC validation", m["dnssec_validation_enabled"], "high")
	}
	if override("use_response_rate_limiting", "Response rate limiting") {
		r.flag(where, "Response rate limiting", asMap(m["response_rate_limiting"])["enable_rrl"], "")
	}
}

var serviceLabels = map[string]string{
	"NODE_STATUS": "Node status", "DISK_USAGE": "Disk usage", "ENET_LAN": "LAN interface", "REPLICATION": "Replication", "DB_OBJECT": "Database objects", "NTP_SYNC": "Time synchronization", "CPU_USAGE": "CPU usage", "CORE_FILES": "Crash dumps", "QUERY_LOGGING_ENABLED": "Query logging", "MEMORY": "Memory", "SWAP_USAGE": "Swap usage", "VPN_CERT": "VPN certificate", "DB_WRITES": "Database writes", "POWER_SUPPLY": "Power supply", "RAID": "RAID", "RAID_BATTERY": "RAID battery", "RAID_SUMMARY": "RAID summary",
}

func serviceLabel(name string) string {
	if label := serviceLabels[name]; label != "" {
		return label
	}
	for prefix, label := range map[string]string{"POWER": "Power supply ", "FAN": "Fan ", "RAID_DISK": "RAID disk "} {
		if suffix, ok := strings.CutPrefix(name, prefix); ok && len(suffix) == 1 && suffix >= "0" && suffix <= "9" {
			return label + suffix
		}
	}
	return name
}
func (r *gridRows) services(m map[string]any) {
	name := getStr(m["host_name"])
	if name == "" {
		name = "Unnamed member"
		r.add(name, "Member name", "", "")
	}
	nodes, _ := m["node_info"].([]any)
	if len(nodes) == 0 {
		r.add(name, "Node status", "", "")
	}
	for i, v := range nodes {
		node := asMap(v)
		where := name
		if len(nodes) > 1 {
			where += fmt.Sprintf(" · node %d", i+1)
		}
		r.add(where, "HA status", getStr(node["ha_status"]), "")
		services, _ := node["service_status"].([]any)
		if len(services) == 0 {
			r.add(where, "Service status", "", "")
		}
		for _, raw := range services {
			svc := asMap(raw)
			label := serviceLabel(getStr(svc["service"]))
			status := getStr(svc["status"])
			level := ""
			switch status {
			case "INACTIVE", "WORKING":
				continue
			case "FAILED":
				level = "high"
			case "WARNING":
				level = "medium"
			default:
				level = "unknown"
				status = "Not read — unknown service status"
			}
			if label == "" {
				label = "Unnamed service"
			}
			if desc := getStr(svc["description"]); desc != "" && level != "unknown" {
				status += " — " + desc
			}
			r.add(where, label, status, level)
		}
	}
}
