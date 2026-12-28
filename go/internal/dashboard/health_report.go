package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ReportSection keeps a failed read distinct from an empty, successful table.
type ReportSection struct {
	Status                string `json:"status"`
	Label                 string `json:"label"`
	Reason                string `json:"reason,omitempty"`
	Data                  any    `json:"data"`
	MembersNotInNamedGrid *int   `json:"members_not_in_named_grid,omitempty"`
}

type HealthReportSummary struct {
	High             *int   `json:"high"`
	Medium           *int   `json:"medium"`
	Low              *int   `json:"low"`
	Passed           *int   `json:"passed"`
	Unknown          *int   `json:"unknown"`
	Grids            *int   `json:"grids"`
	Members          *int   `json:"members"`
	MembersNotOnline *int   `json:"members_not_online"`
	Sentence         string `json:"sentence"`
}

type HealthReportModel struct {
	Title            string              `json:"title"`
	ReadAt           string              `json:"read_at"`
	Summary          HealthReportSummary `json:"summary"`
	Checks           []bpCheck           `json:"checks"`
	ChecksStatus     string              `json:"checks_status"`
	Grids            ReportSection       `json:"grids"`
	Members          ReportSection       `json:"members"`
	Services         ReportSection       `json:"services"`
	ServiceInventory ReportSection       `json:"service_inventory"`
	PortalLicences   ReportSection       `json:"portal_licences"`
	Overlaps         ReportSection       `json:"overlaps"`
	IPSpaces         ReportSection       `json:"ip_space_utilization"`
	FullestSubnets   ReportSection       `json:"fullest_subnets"`
	Appendix         []string            `json:"appendix"`
}

// hostGridKey is shared with the resilience check and the exported map: names
// are not unique across grids, so the Grid Master address stays in the key.
func hostGridKey(h map[string]any) string {
	tags := asMap(h["tags"])
	return getStr(tags["host/grid_name"]) + "|" + getStr(tags["host/gridmaster_ip"])
}

func reportSummary(checks []bpCheck, grids, members, notOnline *int) HealthReportSummary {
	out := HealthReportSummary{Grids: grids, Members: members, MembersNotOnline: notOnline}
	high, medium, low, passed, unknown := 0, 0, 0, 0, 0
	for _, c := range checks {
		switch c.Status {
		case "passed":
			passed++
		case "unknown":
			unknown++
		case "problem":
			switch c.Severity {
			case "high":
				high++
			case "medium":
				medium++
			case "low":
				low++
			}
		}
	}
	count := func(n *int) string {
		if n == nil {
			return "couldn't tell"
		}
		return strconv.Itoa(*n)
	}
	out.Sentence = "Checks could not be read."
	if len(checks) > 0 {
		out.High, out.Medium, out.Low, out.Passed, out.Unknown = &high, &medium, &low, &passed, &unknown
		out.Sentence = fmt.Sprintf("%d high, %d medium, %d low; %d passed, %d could not tell.", high, medium, low, passed, unknown)
	}
	out.Sentence += fmt.Sprintf(" Grids: %s; members: %s; members not online: %s.", count(grids), count(members), count(notOnline))
	return out
}

func reportSection(status, reason string, data any) ReportSection {
	label := "Read"
	switch status {
	case "error":
		label = "Not read"
	case "unknown":
		label = "Couldn't tell"
	case "partial":
		label = "Partly read"
	}
	return ReportSection{Status: status, Label: label, Reason: reason, Data: data}
}

func reportFeed(data map[string]any, fallback string) ReportSection {
	if data == nil {
		return reportSection("error", fallback, nil)
	}
	status := getStr(data["status"])
	if a := getStr(data["availability"]); a != "" {
		status = a
	}
	if status == "error" {
		return reportSection("error", orStr(data["reason"], data["error"], fallback), data)
	}
	reason := getStr(data["reason"])
	if status == "partial" || data["atLimit"] == true {
		if reason == "" {
			reason = fmt.Sprintf("The list reached its %v-row limit; more rows may exist.", data["limit"])
		}
		return reportSection("partial", reason, data)
	}
	return reportSection("ok", "", data)
}

// HealthReport reads independent sections side by side. A failed section stays
// in its own slot; it cannot blank the evidence returned by another section.
func (s *Service) HealthReport(ctx context.Context) HealthReportModel {
	out := HealthReportModel{Title: "Health Check report", ReadAt: time.Now().UTC().Format(time.RFC3339), Checks: []bpCheck{}, ChecksStatus: "error"}
	var hosts []any
	var total int
	var totalOK, hostsOK bool
	var hub []map[string]any
	var inventory, licences, overlaps, spaces map[string]any
	var subnetRows []any
	var subnetTotal int
	var subnetTotalOK, subnetsOK bool
	fanOut(6,
		func() {
			if checks, ok := s.BestPractices(ctx)["checks"].([]bpCheck); ok && len(checks) > 0 {
				out.Checks, out.ChecksStatus = checks, "ok"
			}
		},
		func() { var err error; hosts, total, totalOK, err = s.fetchHosts(""); hostsOK = err == nil },
		func() { hub = s.FetchHubHealth() },
		func() { inventory = s.FetchServiceInventory() },
		func() { licences = s.CSPLicenseAlerts() },
		func() { overlaps = s.FetchOverlaps() },
		func() { spaces = s.CSPIpamUtil() },
		func() {
			rows, body, err := s.Rest.GetPageStrictCtx(ctx, "/api/ddi/v1/ipam/subnet", map[string]string{
				"_fields": subnetFields, "_limit": "200", "_is_total_size_needed": "true",
				"_order_by": "utilization.utilization desc",
			})
			subnetRows, subnetsOK = rows, err == nil
			subnetTotal = pageTotalSize(body, -1)
			subnetTotalOK = subnetTotal >= 0
		},
	)
	hostStatus, hostReason := "ok", ""
	switch {
	case !hostsOK:
		hostStatus, hostReason = "unknown", "Couldn't read the host list."
	case hostsTruncated(hosts, total, totalOK):
		hostStatus, hostReason = "unknown", hostsReason
	case !listComplete(hosts, total, totalOK):
		hostStatus, hostReason = "unknown", "The host list has no consistent total, so its completeness couldn't be established (1000-row limit)."
	}
	members := make([]map[string]any, 0, len(hosts))
	grids := map[string]map[string]any{}
	notOnline, unknownStatus, unnamedGrid := 0, 0, 0
	gridStatusUnknown := map[string]bool{}
	for _, raw := range hosts {
		h := asMap(raw)
		tags := asMap(h["tags"])
		status := strings.ToLower(getStr(h["composite_status"]))
		switch status {
		case "online", "active", "offline", "inactive", "error", "degraded", "pending", "awaiting_provisioning", "stopped":
		default:
			status = "unknown"
			unknownStatus++
		}
		// "error" with a lost connection is offline (HostState).
		state, since := HostState(h)
		if status == "error" {
			status = state
		}
		if status != "online" && status != "active" && status != "unknown" {
			notOnline++
		}
		member := map[string]any{"id": getStr(h["id"]), "name": getStr(h["display_name"]), "status": status,
			"grid": getStr(tags["host/grid_name"]), "gridmaster_ip": getStr(tags["host/gridmaster_ip"]), "role": getStr(tags["host/nios_role"]),
			"ha_pair": getStr(tags["host/ha_pair"]), "version": getStr(h["host_version"]), "ip_address": getStr(h["ip_address"]), "nat_ip": getStr(h["nat_ip"]), "location": h["location"]}
		if since != "" {
			member["offline_since"] = since
		}
		members = append(members, member)
		if member["grid"] == "" {
			unnamedGrid++
			continue
		}
		key := hostGridKey(h)
		if status == "unknown" {
			gridStatusUnknown[key] = true
		}
		gr := grids[key]
		if gr == nil {
			gr = map[string]any{"key": key, "name": member["grid"], "gridmaster_ip": member["gridmaster_ip"], "members": 0, "members_not_online": 0, "connected": false}
			grids[key] = gr
		}
		if status == "online" || status == "active" {
			gr["connected"] = true
		}
		gr["members"] = gr["members"].(int) + 1
		if status != "online" && status != "active" && status != "unknown" {
			gr["members_not_online"] = gr["members_not_online"].(int) + 1
		}
	}
	sort.SliceStable(members, func(i, j int) bool { return getStr(members[i]["name"]) < getStr(members[j]["name"]) })
	gridRows := make([]map[string]any, 0, len(grids))
	for key, gr := range grids {
		if gridStatusUnknown[key] {
			gr["members_not_online"] = nil
		}
		gridRows = append(gridRows, gr)
	}
	sort.Slice(gridRows, func(i, j int) bool { return getStr(gridRows[i]["key"]) < getStr(gridRows[j]["key"]) })
	out.Grids = reportSection(hostStatus, hostReason, nil)
	out.Members = reportSection(hostStatus, hostReason, nil)
	var ng, nm, nn *int
	if hostStatus == "ok" {
		out.Grids.Data, out.Members.Data = gridRows, members
		out.Grids.MembersNotInNamedGrid = &unnamedGrid
		a, b, c := len(grids), len(members), notOnline
		ng, nm = &a, &b
		if unknownStatus == 0 {
			nn = &c
		}
	}
	out.Summary = reportSummary(out.Checks, ng, nm, nn)
	out.Services = reportSection("error", "Service summary information is unavailable", hub)
	if hub != nil {
		out.Services = reportSection("ok", "", hub)
		for _, row := range hub {
			if row["availability"] == "error" {
				out.Services = reportSection("error", getStr(row["reason"]), hub)
				break
			}
			if row["availability"] == "partial" {
				out.Services = reportSection("partial", getStr(row["reason"]), hub)
			}
		}
	}
	out.ServiceInventory = reportFeed(inventory, "Service inventory information is unavailable")
	out.PortalLicences = reportFeed(licences, "Portal licenses could not be read.")
	out.Overlaps = reportFeed(overlaps, "Overlapping address space could not be read.")
	out.IPSpaces = reportFeed(spaces, "IP space utilization could not be read.")
	// Fullest first is the existing subnet read order (ai_tools.go).
	// CSPIpamUtil above is IP spaces, not individual subnets.
	subnets := normSubnets(subnetRows)
	sort.SliceStable(subnets, func(i, j int) bool { return toInt(subnets[i]["util"]) > toInt(subnets[j]["util"]) })
	subnetStatus, subnetReason := "ok", ""
	if !subnetsOK {
		subnetStatus, subnetReason = "error", "Fullest networks could not be read."
	} else if !listComplete(subnetRows, subnetTotal, subnetTotalOK) {
		subnetStatus, subnetReason = "partial", "Fullest networks: a maximum of 200 rows is read; no consistent total was returned."
		if subnetTotalOK && subnetTotal > len(subnetRows) {
			subnetReason = fmt.Sprintf("Fullest networks: %d of %d shown (200-row limit); %d networks are not listed.", len(subnetRows), subnetTotal, subnetTotal-len(subnetRows))
		}
	}
	out.FullestSubnets = reportSection(subnetStatus, subnetReason, subnets)
	out.Appendix = []string{}
	if unknownStatus > 0 {
		out.Appendix = append(out.Appendix, fmt.Sprintf("Members: status was not reported or recognized for %d hosts; the number not online could not be established.", unknownStatus))
	}
	if out.ChecksStatus != "ok" {
		out.Appendix = append(out.Appendix, "Best practices: Not read.")
	}
	for _, c := range out.Checks {
		if c.Status == "unknown" {
			out.Appendix = append(out.Appendix, c.Title+": "+c.Reason)
		}
		if c.Note != "" {
			out.Appendix = append(out.Appendix, c.Title+": "+c.Note)
		}
	}
	for _, part := range out.sections() {
		if part.section.Reason != "" {
			out.Appendix = append(out.Appendix, part.name+": "+part.section.Reason)
		}
	}
	if overlaps["names_unavailable"] == true {
		out.Appendix = append(out.Appendix, "Overlapping address space: IP space names were not read; identifiers are shown.")
	}
	out.Appendix = append(out.Appendix, gridAppendix(nil))
	return out
}

type reportPart struct {
	name    string
	section ReportSection
}

func (r HealthReportModel) sections() []reportPart {
	return []reportPart{
		{"Grid summary", r.Grids}, {"Members", r.Members}, {"Service summary", r.Services}, {"Service inventory", r.ServiceInventory},
		{"Portal licenses", r.PortalLicences}, {"Overlapping address space", r.Overlaps}, {"IP space utilization", r.IPSpaces}, {"Fullest networks", r.FullestSubnets},
	}
}

func mdCell(v any) string {
	var text string
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		text = x
	default:
		b, _ := json.Marshal(x)
		text = string(b)
	}
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "|", "&#124;", "\n", " ", "\r", " ", "`", "&#96;").Replace(text)
}

// markdownTable uses the section's existing field names and values without
// inventing narrative or a health score. Nested facts stay JSON in their cell.
func markdownTable(b *strings.Builder, data any) {
	raw, _ := json.Marshal(data)
	var rows []map[string]any
	if json.Unmarshal(raw, &rows) != nil {
		rows = nil
		var values []any
		if json.Unmarshal(raw, &values) == nil && values != nil {
			for _, value := range values {
				rows = append(rows, map[string]any{"value": value})
			}
		} else {
			var object map[string]any
			if json.Unmarshal(raw, &object) != nil || object == nil {
				return
			}
			keys := make([]string, 0, len(object))
			for k := range object {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				switch v := object[k].(type) {
				case []any:
					fmt.Fprintf(b, "\n%s\n\n", mdCell(k))
					markdownTable(b, v)
				default:
					rows = append(rows, map[string]any{"field": k, "value": v})
				}
			}
		}
	}
	if len(rows) == 0 {
		b.WriteString("No rows returned.\n")
		return
	}
	keySet := map[string]bool{}
	for _, row := range rows {
		for key := range row {
			keySet[key] = true
		}
	}
	keys := make([]string, 0, len(keySet))
	for key := range keySet {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	b.WriteString("| " + strings.Join(keys, " | ") + " |\n|")
	for range keys {
		b.WriteString(" --- |")
	}
	b.WriteString("\n")
	for _, row := range rows {
		b.WriteString("|")
		for _, key := range keys {
			b.WriteString(" " + mdCell(row[key]) + " |")
		}
		b.WriteString("\n")
	}
}

func (r HealthReportModel) Markdown() string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Health Check report\n\nAs read on %s.\n\n%s\n\n## Best practices\n\n", mdCell(r.ReadAt), r.Summary.Sentence)
	if r.ChecksStatus != "ok" {
		b.WriteString("Not read.\n")
	}
	for _, c := range r.Checks {
		fmt.Fprintf(&b, "### %s\n\n%s · %s · %s\n\n%s\n\n", mdCell(c.Title), mdCell(c.ID), mdCell(c.Status), mdCell(c.Severity), mdCell(c.Why))
		if c.Reason != "" {
			fmt.Fprintf(&b, "%s\n\n", mdCell(c.Reason))
		}
		if c.Note != "" {
			fmt.Fprintf(&b, "%s\n\n", mdCell(c.Note))
		}
		if len(c.Items) > 0 {
			markdownTable(&b, c.Items)
		}
	}
	for _, part := range r.sections() {
		fmt.Fprintf(&b, "\n## %s\n\n%s\n\n", part.name, part.section.Label)
		if part.section.Reason != "" {
			fmt.Fprintf(&b, "%s\n\n", mdCell(part.section.Reason))
		}
		if part.section.MembersNotInNamedGrid != nil {
			fmt.Fprintf(&b, "Members not in a named grid: %d.\n\n", *part.section.MembersNotInNamedGrid)
		}
		if part.section.Status != "error" && part.section.Status != "unknown" {
			markdownTable(&b, part.section.Data)
		}
	}
	b.WriteString("\n## What this report could not see\n\n")
	for _, line := range r.Appendix {
		fmt.Fprintf(&b, "- %s\n", mdCell(line))
	}
	return b.String()
}
