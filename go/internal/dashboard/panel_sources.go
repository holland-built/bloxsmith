package dashboard

import (
	"fmt"
	"strings"
)

// How every panel is built: where its numbers come from and whether Build a
// chart can redraw it. These are the facts a test can check. The sentence the
// About disclosure shows is composed from them in ui/src/lib/panelHelp.js,
// and the "How each panel is built" table in docs/TABS.md is generated from
// them, so neither can drift from this list. ui/src/lib/panelSources.json is
// the same list for the UI; TestPanelSources_MatchTheUIFile keeps it current.
//
// Traced 2026-10-22 (research/bloxsmith-chart-builder-v2/panel-inventory.md).

// PanelSource is one panel. Kind is cube (Infoblox's activity records, the
// ones Build a chart reads), rest (the ordinary Infoblox API), local (the
// app's own data) or vendor (another company's service). Builder is exact
// (Build a chart draws the same thing), copy (it draws the chart but not what
// the panel adds) or no. Why says what stops an exact redraw; Picks are the
// menu choices that draw it, for exact and copy.
type PanelSource struct {
	ID      string      `json:"id"`
	Page    string      `json:"page"`
	Name    string      `json:"name"`
	Kind    string      `json:"kind"`
	Source  string      `json:"source"`
	Builder string      `json:"builder"`
	Why     string      `json:"why,omitempty"`
	Picks   *ChartPicks `json:"picks,omitempty"`
}

// The reasons that repeat, said once.
const (
	whyList     = "it is a list, not a chart"
	whyForm     = "it is a form, not a chart"
	whyLog      = "it is a live log, not a chart"
	whyResult   = "it reports what a change did, not a chart"
	whyAPI      = "it comes from the ordinary Infoblox API, not the activity records Build a chart reads"
	whyFullness = "how full each network is, and its colour band, is worked out in the app"
	whySample   = "it reads a sample of the last hour's events, not a full count"
	whyIncident = "the incidents are worked out in the app"
	whyTotal    = "it counts a different set of device records from the ones Build a chart reads"
	whyTable    = "it is a searchable, paged table, not a chart"
	whyTotals   = "it adds up 30 days into a few totals, worked out in the app"
	whyFindings = "it counts the Visibility Assessment's findings, worked out in the app"

	srcSubnets = "the network list"
	srcHosts   = "the host list"
	srcZones   = "the DNS zone list"
	srcEvents  = "a sample of the last hour's DNS security events"
	srcAPI     = "the Infoblox API"
	srcASM     = "Infoblox's attack surface service"
	srcAudit   = "the Infoblox audit log"
	srcQps     = "Infoblox's DNS server metrics"
)

var (
	picksQps     = &ChartPicks{Count: "qps", Split: "none", Window: "24h", Over: "hour"}
	picksVolume  = &ChartPicks{Count: "dns", Split: "none", Window: "7d", Over: "day"}
	picksThreats = &ChartPicks{Count: "threats", Split: "action", Window: "7d", Over: "day"}
)

func restPanel(id, page, name, source, why string) PanelSource {
	return PanelSource{ID: id, Page: page, Name: name, Kind: "rest", Source: source, Builder: "no", Why: why}
}

var panelSources = []PanelSource{
	// ---- Overview ----
	restPanel("overview-key-numbers", "Overview", "Five key numbers", "the service checks, the host and network lists, Infoblox's DNS server metrics and its security hit records", "the five numbers are worked out in the app"),
	{ID: "dns-hero", Page: "Overview", Name: "DNS queries, last 24 hours", Kind: "cube", Source: srcQps, Builder: "copy",
		Why: "the latest-hour figure and the comparison beside it are worked out in the app", Picks: picksQps},
	restPanel("overview-hosts", "Overview", "Hosts", srcHosts, "the hosts are counted by status in the app"),
	restPanel("overview-subnets", "Overview", "Networks", srcSubnets, whyFullness),
	{ID: "overview-threat-lookups", Page: "Overview", Name: "Threat lookups", Kind: "cube", Source: "Infoblox's security hit records",
		Builder: "copy", Why: "the blocked and allowed totals above the bars are worked out in the app", Picks: picksThreats},
	{ID: "overview-dns-days", Page: "Overview", Name: "DNS queries by day", Kind: "cube", Source: "Infoblox's DNS activity records",
		Builder: "copy", Why: "the seven-day total above the bars is worked out in the app", Picks: picksVolume},
	restPanel("overview-services", "Overview", "Services", "the incident history and current service checks", "the service history is worked out in the app"),
	restPanel("license-inventory", "Overview", "License Inventory", "the license list", whyList),
	{ID: "licence-use", Page: "Overview", Name: "License use", Kind: "cube", Source: "Infoblox's V1 token use records", Builder: "no",
		Why: "it reads the newest value per group in each pool; purchased amounts are unavailable"},

	// ---- Daily ----
	restPanel("daily-open-issues", "Morning review", "Open Issues", "the network, host and zone lists", "the issues are worked out in the app"),
	restPanel("daily-security-today", "Morning review", "Security, Last Hour", srcEvents, whySample),
	restPanel("daily-top-capacity-risks", "Morning review", "Networks With the Least Room", srcSubnets, whyFullness),
	restPanel("daily-hosts-attention", "Morning review", "Hosts Needing Attention", srcHosts, whyList),
	restPanel("daily-dns-zone-issues", "Morning review", "DNS Zone Issues", srcZones, "the zone problems are worked out in the app"),

	// ---- Network ----
	restPanel("network-utilization-distribution", "Networks and DHCP", "Utilization Distribution", srcSubnets, whyFullness),
	restPanel("network-ipam-spaces", "Networks and DHCP", "IPAM Spaces — Top Used", "the IP space tree", "it ranks spaces by addresses used, worked out in the app"),
	restPanel("network-overlaps", "Networks and DHCP", "Overlapping ranges", "the address block list and the networks not inside a block", "it groups ranges that touch across IP spaces, worked out in the app"),
	restPanel("network-cloud-plan", "Networks and DHCP", "Cloud: planned vs built", "the network list and the IP space list", "it matches planned networks to discovered cloud networks, worked out in the app"),
	restPanel("network-dhcp-leases", "Networks and DHCP", "DHCP Leases", "the DHCP lease list", "it is a searchable list, not a chart"),
	{ID: "network-dhcp-requests", Page: "Networks and DHCP", Name: "DHCP Requests", Kind: "cube", Source: "Infoblox's DHCP server metrics", Builder: "no",
		Why: "it adds up two DHCP server measures for two windows, one read each"},
	restPanel("network-exhaustion", "Networks and DHCP", "Which Networks Run Out First?", srcSubnets, whyFullness),

	// ---- DNS ----
	{ID: "dns-query-rate", Page: "DNS", Name: "DNS Query Rate — 24h", Kind: "cube", Source: srcQps, Builder: "copy",
		Why: "the latest-hour figure and the comparison beside it are worked out in the app", Picks: picksQps},
	{ID: "dns-answers", Page: "DNS", Name: "DNS Answers — 24h", Kind: "cube", Source: srcQps, Builder: "no",
		Why: "it puts eight separate DNS server measures side by side, one read each"},
	{ID: "dns-failed-lookups", Page: "DNS", Name: "Failed Lookups", Kind: "cube", Source: "Infoblox's DNS failure records, or the DNS query logs for windows older than 3 days", Builder: "no",
		Why: "it chooses which records to read by how far back the window goes, and groups failures by response code"},
	restPanel("dns-zone-kpis", "DNS", "Zone Counts", srcZones, "the counts and zone checks are worked out in the app"),
	restPanel("dns-services", "DNS", "DNS Services", "the DNS service list", whyList),
	{ID: "dns-query-volume-7d", Page: "DNS", Name: "Query Volume — 7d", Kind: "cube", Source: "Infoblox's DNS activity records",
		Builder: "exact", Picks: picksVolume},
	restPanel("dns-zones", "DNS", "DNS Zones", srcZones, whyList),
	restPanel("dns-dnssec-health", "DNS", "DNSSEC Health", srcZones, "the signing checks are worked out in the app"),
	restPanel("dns-rpz", "DNS", "RPZ Policy Zones", "the response policy zone list", whyList),
	restPanel("dns-dtc-lbdn", "DNS", "DTC Load-Balanced Names", "the load-balanced name list", whyList),

	// ---- Security ----
	restPanel("security-threat-events", "Security events", "Threat Events by hour", srcEvents, whySample),
	restPanel("security-response-summary", "Security events", "Response Summary", srcEvents, whySample),
	restPanel("security-triage-inbox", "Security events", "Events to check", srcEvents, "it is a list to work through, not a chart"),
	restPanel("security-inventory", "Security events", "Security Inventory", "the security policy, threat list and service lists", "it counts several lists in the app"),
	restPanel("security-lookalike-domains", "Security events", "Lookalike Domains", "Infoblox's lookalike domain service", whyList),
	{ID: "security-axur-incidents", Page: "Security events", Name: "Axur Supplier Risk", Kind: "vendor", Source: "Axur's supplier risk service",
		Builder: "no", Why: "it comes from Axur, not Infoblox"},
	restPanel("security-ctem-exposure", "Security events", "Exposure by severity", srcASM, whyAPI),
	{ID: "security-threat-feed-activity", Page: "Security events", Name: "Threat List Activity", Kind: "cube", Source: "Infoblox's security hit records",
		Builder: "copy", Why: "the blocked and allowed totals above the bars are worked out in the app", Picks: picksThreats},
	restPanel("security-soc-insights", "Security events", "Threat insights", "Infoblox IQ for Threat Defense insights", whyAPI),
	{ID: "security-asset-insights", Page: "Security events", Name: "Device Insights", Kind: "cube", Source: "Infoblox's device insight records",
		Builder: "no", Why: whyTotal},
	restPanel("security-exposures", "Security events", "Exposures", srcASM, whyAPI),
	restPanel("security-asset-risk", "Security events", "Device Risk", srcASM, whyAPI),
	restPanel("security-exposed-surface", "Security events", "Exposed Surface", srcASM, whyAPI),
	restPanel("security-ctem-assets", "Security events", "Devices checked for exposure", srcASM, whyAPI),

	// ---- Infra ----
	restPanel("infra-host-inventory", "Servers and services", "Host Inventory", srcHosts, whyList),
	restPanel("infra-host-status", "Servers and services", "Host Status", srcHosts, "the hosts are counted by status in the app"),
	restPanel("infra-host-triage", "Servers and services", "Hosts to look at first", "the host list, service list and host metrics", "fixed rules rank hosts by status, stopped services and CPU or memory thresholds"),
	restPanel("infra-service-health", "Servers and services", "Service Health", "the service list", "each group's health is rolled up in the app"),
	restPanel("infra-onprem-hosts", "Servers and services", "Host Apps", "the on-prem host list", whyList),
	restPanel("infra-jobs", "Servers and services", "Jobs", "the job list", whyList),
	restPanel("infra-dfp-services", "Servers and services", "DFP Services", "the DNS forwarding proxy list", whyList),

	// ---- Assets ----
	{ID: "assets-coverage", Page: "Devices and IP history", Name: "Coverage gaps", Kind: "cube", Source: "Infoblox's device records", Builder: "no",
		Why: "the gaps are worked out in the app from which sources reported each device"},
	restPanel("assets-connectors", "Devices and IP history", "Discovery connections", "the discovery connection list", whyList),
	{ID: "assets-filter-bar", Page: "Devices and IP history", Name: "Device Inventory", Kind: "cube", Source: "Infoblox's device records", Builder: "no",
		Why: "it is the search and filter controls, with a total and a count for each type"},
	{ID: "assets-list", Page: "Devices and IP history", Name: "Devices", Kind: "cube", Source: "Infoblox's device records", Builder: "no", Why: whyTable},
	{ID: "assets-detail", Page: "Devices and IP history", Name: "Device detail", Kind: "cube", Source: "Infoblox's device records", Builder: "no",
		Why: "it shows one device's details, not a chart"},

	// ---- Incidents ----
	restPanel("incidents-categories", "Incidents", "Categories", "the app's incident checks over the Infoblox API", whyIncident),
	restPanel("incidents-severity", "Incidents", "Severity Counts", "the app's incident checks over the Infoblox API", whyIncident),
	restPanel("incidents-triage", "Incidents", "Open Incidents", "the app's incident checks over the Infoblox API", whyIncident),
	restPanel("incidents-soc-queue", "Incidents", "Suggested actions", "Infoblox IQ actions", "it is a list of actions to work through, not a chart"),
	restPanel("incidents-action-volume", "Incidents", "Action volume", "Infoblox IQ actions", "the actions are counted by day in the app, not read from activity records"),

	// ---- Audit ----
	{ID: "audit-activity-summary", Page: "Activity", Name: "Activity Summary", Kind: "local", Source: "this app's own audit log",
		Builder: "no", Why: "it is this app's own record, not Infoblox's"},
	{ID: "audit-log", Page: "Activity", Name: "Audit Log", Kind: "local", Source: "this app's own audit log", Builder: "no", Why: whyList},
	restPanel("audit-csp-portal", "Activity", "Infoblox Portal Audit", srcAudit, whyList),

	// ---- Changes ----
	restPanel("changes-notability", "Changes by item", "Worth a look", srcAudit, "how notable each change is, is worked out in the app"),
	restPanel("changes-changed-objects", "Changes by item", "Changed objects", srcAudit, whyList),

	// ---- Automate, under More options (Provision until 2026-12-01) ----
	restPanel("provision-subnet-request", "Make a change", "Create a network: Request", srcAPI, whyForm),
	restPanel("provision-subnet-log", "Make a change", "Create a network: Live log", srcAPI, whyLog),
	restPanel("provision-subnet-result", "Make a change", "Create a network: Result", srcAPI, whyResult),
	restPanel("provision-site-request", "Make a change", "Build a site: Request", srcAPI, whyForm),
	restPanel("provision-site-log", "Make a change", "Build a site: Live log", srcAPI, whyLog),
	restPanel("provision-site-dhcp-skips", "Make a change", "Build a site: DHCP ranges not created", srcAPI, whyResult),
	restPanel("provision-site-result", "Make a change", "Build a site: Result", srcAPI, whyResult),
	restPanel("provision-site-teardown", "Make a change", "Build a site: Tear down this site", srcAPI, whyForm),
	restPanel("provision-site-teardown-log", "Make a change", "Build a site: Teardown log", srcAPI, whyLog),
	restPanel("provision-site-teardown-result", "Make a change", "Build a site: Teardown result", srcAPI, whyResult),
	restPanel("provision-seed-request", "Make a change", "Build a demo: Request", srcAPI, whyForm),
	restPanel("provision-seed-progress", "Make a change", "Build a demo: Progress", srcAPI, whyLog),
	restPanel("provision-seed-log", "Make a change", "Build a demo: Log", srcAPI, whyLog),
	restPanel("provision-seed-summary", "Make a change", "Build a demo: Summary", srcAPI, whyResult),
	restPanel("provision-seed-teardown", "Make a change", "Build a demo: Tear down demo", srcAPI, whyForm),
	restPanel("provision-seed-teardown-progress", "Make a change", "Build a demo: Teardown progress", srcAPI, whyLog),
	restPanel("provision-seed-teardown-log", "Make a change", "Build a demo: Teardown log", srcAPI, whyLog),
	restPanel("provision-seed-teardown-summary", "Make a change", "Build a demo: Teardown summary", srcAPI, whyResult),

	// ---- Automate ----
	{ID: "automate-recent", Page: "Make a change", Name: "Made with Bloxsmith on this page", Kind: "local", Source: "the app's own run records", Builder: "no", Why: whyList},

	// ---- Made with Bloxsmith ----
	{ID: "made-all", Page: "Undo a job", Name: "What Bloxsmith made and deleted", Kind: "local", Source: "the app's own run records", Builder: "no", Why: whyList},
	restPanel("made-find", "Undo a job", "Delete another item", srcAPI, whyForm),

	// ---- Best practices ----
	restPanel("bp-checks", "Check setup", "Checks", "the Infoblox API", "it checks design rules against what is there, worked out in the app"),

	// ---- Value ----
	{ID: "value-security", Page: "Monthly results", Name: "Security results — 30 days", Kind: "cube",
		Source: "Infoblox security activity: blocked lookups, zero-day DNS and suspicious-to-malicious records", Builder: "no", Why: whyTotals},
	{ID: "value-platform", Page: "Monthly results", Name: "Platform performance — 30 days", Kind: "cube",
		Source: "Infoblox host metrics and endpoint records", Builder: "no", Why: whyTotals},
	{ID: "value-work", Page: "Monthly results", Name: "Bloxsmith activity — 30 days", Kind: "local",
		Source: "Bloxsmith's own record of what it made", Builder: "no", Why: "it counts the app's own records, not a chart"},

	// ---- Visibility ----
	// The Visibility Assessment's finding groups (visibility_counts.go), in
	// the Glean report's categories. Counts only, never a dollar figure.
	{ID: "vis-dns-risk", Page: "Coverage gaps", Name: "High-risk DNS records", Kind: "cube", Source: "Infoblox's DNS record classifications and DNS zones", Builder: "no", Why: whyFindings},
	{ID: "vis-noncompliant", Page: "Coverage gaps", Name: "Non-compliant assets", Kind: "cube", Source: "Infoblox's device records", Builder: "no", Why: whyFindings},
	{ID: "vis-zombie", Page: "Coverage gaps", Name: "Zombie cloud assets", Kind: "cube", Source: "Infoblox's device records", Builder: "no", Why: whyFindings},
	{ID: "vis-cmdb", Page: "Coverage gaps", Name: "CMDB gaps", Kind: "cube", Source: "Infoblox's device records and discovery connections", Builder: "no", Why: whyFindings},
	restPanel("vis-subnets", "Coverage gaps", "Subnet use", srcSubnets, whyFindings),
	{ID: "vis-dns-missing", Page: "Coverage gaps", Name: "Missing DNS records", Kind: "cube", Source: "Infoblox's device records", Builder: "no", Why: whyFindings},

	// ---- Demo server ----
	{ID: "demo-code", Page: "Demo server", Name: "The Infoblox code", Kind: "local", Source: "the app's own files", Builder: "no", Why: "it is code, not a chart"},
	{ID: "demo-runs", Page: "Demo server", Name: "Runs", Kind: "local", Source: "the app's own run records", Builder: "no", Why: whyList},

	// ---- AI ----
	{ID: "ai-ask", Page: "Ask AI", Name: "Ask AI", Kind: "local", Source: "the AI model, reading the Infoblox API",
		Builder: "no", Why: "the AI writes the answer, and Build a chart uses no AI"},
}

// PanelSources is every panel, in page order.
func PanelSources() []PanelSource { return panelSources }

// PanelSourcesTable is the "How each panel is built" table in docs/TABS.md.
func PanelSourcesTable() string {
	can := map[string]string{"exact": "Yes", "copy": "As a copy", "no": "No"}
	var b strings.Builder
	b.WriteString("| Page | Panel | Built from | Can Build a chart redraw it? | Why not |\n")
	b.WriteString("|---|---|---|---|---|\n")
	for _, p := range panelSources {
		fmt.Fprintf(&b, "| %s | %s | %s | %s | %s |\n", p.Page, p.Name, p.Source, can[p.Builder], p.Why)
	}
	return b.String()
}
