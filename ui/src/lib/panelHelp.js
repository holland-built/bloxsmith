// ---------------------------------------------------------------------------
// PANEL_HELP — one plain-English explanation per panel, keyed by `panelId`.
//
// WHY A DICTIONARY AND NOT A PROP. A `help=` prop next to every `<Card` would
// put the copy 95 places, where nobody can read it as a set and nothing can
// check it is complete. Keyed by panelId it has exactly one home, one reader
// (Card's About disclosure), and one enforcement test — panelHelp.test.js scans the
// tabs and fails when a Card exists that this file has never heard of.
//
// The key is `panelId`, which is also what a saved layout refers to. That is
// deliberate: an id is already required to be stable (renaming one silently
// detaches a user's saved arrangement), so help hangs off the one identifier
// nobody is free to reword. A title cannot be the key — 44 Cards compute their
// title at render time and titles repeat across tabs.
//
// ---------------------------------------------------------------------------
// STYLE GUIDE — read this before adding an entry.
//
//   what   Required. One sentence: what this panel is showing. Written for
//          somebody who runs the network but does not build this app.
//          "how full it is", never "utilization percentile".
//          "the machines running Infoblox", never "the grid members".
//
//   look   Optional, and OMITTED unless there is something real to say —
//          a control that exists, a colour that means something, a click that
//          goes somewhere. Never invent an action to make an entry look
//          finished. An entry with a `what` alone is a complete entry.
//
// Rules that apply to both lines:
//   - Plain words. If a sentence needs a glossary, rewrite the sentence.
//   - Do not repeat the Card's own `title` or `note`. The reader can see them;
//     a disclosure that restates the heading has told them nothing.
//   - Say what the numbers cannot say. The panels in this app distinguish
//     "unknown" from "zero" everywhere, and that distinction is invisible until
//     somebody writes it down — so where a panel shows Unknown, say so.
//   - No promises the app cannot keep. There is no add-panel or delete-panel
//     feature; do not describe one.
//   - Length is capped by the test: 160 chars for `what`, 200 for `look`. That
//     is the disclosure's budget, not a target to fill.
//
// The move/resize sentence is NOT written here. Card appends it automatically
// to any panel that is actually rearrangeable, so it can never drift out of
// step with which grids are managed.
// ---------------------------------------------------------------------------

export { pageAbout } from './pageAbout.js'

export const PANEL_HELP = {
  // ---- Overview ----
  'overview-key-numbers': {
    what: 'Services down, hosts not online, networks 90% full or more, DNS queries a second and threats blocked over the last 7 days.',
    look: 'Click a number to open its page. A reading that failed says Not checked, never zero.',
  },
  'dns-hero': {
    what: 'The average number of DNS lookups a second your servers answered, hour by hour across the last 24 hours.',
    look: 'Over 24 hours: average answer time and the shares answered without an error, not found, and failed. The latest hourly rate is with the key numbers.',
  },
  'overview-hosts': {
    what: 'Hosts grouped by their reported state, using the same counts as Host Status on Servers and services.',
    look: 'Each state has a bar scaled to all hosts read, with its count and percentage beside it. Only warnings and problems get color. An incomplete read is named below.',
  },
  'overview-subnets': {
    what: 'Networks grouped by how full they are, using the same counts as Utilization Distribution on Network.',
    look: 'Bars show shares of networks with a fullness reading, fullest first. Missing readings are named below. Five key numbers counts networks 90% full across the whole network.',
  },
  'overview-threat-lookups': {
    what: 'Blocked and allowed threat lookups each day over the last 7 days.',
    look: 'Blocked rises above the baseline; allowed goes below it. The two totals cover the days shown.',
  },
  'overview-dns-days': {
    what: 'DNS queries each day over the last 7 days, with their total above the columns.',
    look: 'Each date keeps the calendar day reported by Infoblox.',
  },
  'overview-services': {
    what: 'The last 10 days of open service issues, with the current service check included today.',
    look: 'Needs action, Review and OK have solid marks. An outlined mark means no data, not a healthy day.',
  },
  'license-inventory': {
    what: 'Every Infoblox license on this account, what it covers, when it runs out, and how many you hold.',
    look: 'Time Left turns amber under 90 days and red under 30. Sort by that column to see what expires soonest.',
  },
  'licence-use': {
    what: 'Tokens used in each pool, from the latest readings in the last 7 days. Purchased amounts are not supplied.',
    look: 'Expand Management to see what uses its tokens. A failed reading has its own Try again; other readings stay visible. The supplied date belongs to Management only.',
  },

  // ---- Daily ----
  'daily-open-issues': {
    what: 'Three counts: networks 90% full or more (tiny /29 to /32 links included), machines offline or in error, and DNS zones with a problem recorded.',
    look: 'Click a count to open the list behind it, or hover or tap the number to see what is behind it. A count reading "unavailable" in red means that one source failed — the other two counts are still real.',
  },
  'daily-security-today': {
    what: 'Threat events seen in the last hour, counted by how serious each one was, and how many were stopped rather than only written down.',
    look: 'When the hour holds more events than were fetched, the count by the title says so, and its tip says the figures were counted from that sample.',
  },
  'daily-top-capacity-risks': {
    what: 'A big network with only 40 addresses spare is a worse problem than a tiny one sitting at 99% full, so this ranks by addresses left, not by fullness.',
    look: 'Click a row to open that network on Networks and DHCP. The small always-full links, anything under 16 addresses, are left out on purpose.',
  },
  'daily-hosts-attention': {
    what: 'Machines whose state is anything other than online or active, including the ones that never reported a state at all.',
    look: 'Click a row to open Servers and services already narrowed to these. Offline or in error comes first with a red dot, then Review in amber, then the rest in grey.',
  },
  'daily-dns-zone-issues': {
    what: 'DNS zones with at least one configuration problem recorded against them, and what each of those problems is.',
    look: 'The number is how many problems that zone has. Click a row to open the DNS page filtered to just these zones.',
  },

  // ---- Network ----
  'network-utilization-distribution': {
    what: 'How many of your networks are lightly used, filling up, or nearly out of addresses.',
    look: 'Green is under 70% full, amber 70–89%, red 90% or more. A network that reports no figure is left out of the bars and counted in the line at the top right.',
  },
  'network-ipam-spaces': {
    what: 'The twelve busiest address spaces among those read. Past 500 spaces only the first 500 are read, and a line under the list says so.',
    look: 'Bar length is how full a space is, and its colour follows: amber from 70% full, red from 90%. The number on the right is addresses in use, not the percentage.',
  },
  'network-overlaps': {
    what: 'Address ranges shared between IP spaces, the most spaces first. Only each space\'s outermost blocks and networks count.',
    look: 'Click a row to list its spaces and each one\'s own ranges. A row is ranges that touch, so its spaces need not all overlap each other.',
  },
  'network-cloud-plan': {
    what: 'The networks in the IP space you pick as your plan, compared with the networks cloud discovery found. Built means the same address and the same size.',
    look: 'Not planned is a cloud network your plan lacks. Not built is a planned network no cloud has. Check marks a planned range found in several places. A failed read compares nothing.',
  },
  'network-dhcp-leases': {
    what: 'Every address DHCP has leased out, who holds it and when the lease ends. Past 5,000 leases only the first 5,000 are read and searched, and the panel says so.',
    look: 'Search by address, name or MAC, or narrow to one lease state; the leases ending furthest away come first. Hidden when no DHCP service is detected.',
  },
  'network-dhcp-requests': {
    what: 'How many times devices asked your DHCP servers for an address, and how many of those requests got no address, for today and for the last 30 days.',
    look: 'Last 30 days ends with yesterday. With servers in HA pairs both answer each request, so a count can be up to twice the devices asking. A number not read says "not checked".',
  },
  'network-exhaustion': {
    what: 'The networks closest to running out of addresses, how full each one is and how many are still free. It shows 25 at a time, and Show 25 more brings the rest.',
    look: 'Amber from 70% full, red from 90%. A network nobody measured says Not known, gets no bar, and sorts to the bottom whichever way you sort.',
  },

  // ---- A chart saved from Charts, on any page ----
  // Every saved chart's panelId is saved-<id>; they all share this entry
  // (Card's helpKey). panelHelp.test.js knows it has no literal panelId.
  'saved-chart': {
    what: 'A chart you made in Build a chart and added to this page. It is redrawn from your Infoblox account each time the page opens.',
    look: 'Open it in Build a chart to change it. Remove takes it off; on a chart that replaced a panel, Restore original brings that panel back instead.',
  },

  // ---- Dns ----
  'dns-query-rate': {
    what: 'How many lookups a second your DNS servers answered, hour by hour, across the last 24 hours.',
    look: 'The big figure is the latest hour; the note beside it compares it with the same time yesterday, and is left out when there is no such hour. Hidden when no DNS service is found.',
  },
  'dns-answers': {
    what: 'How your DNS answered over the last 24 hours: average time to answer, and how many lookups came from cache, failed, or asked for a name that does not exist.',
    look: 'Point at a label to see what it means. A number that could not be read says "not checked"; the others are still real.',
  },
  'dns-failed-lookups': {
    what: 'How many DNS lookups failed in the window you pick, split by why, and the ten names that failed most. Past about 3 days it reads the query logs.',
    look: 'Your pick of Today, Yesterday, This week or Last 30 days is remembered in this browser. Last 30 days ends with yesterday. A line under the reasons says which records were read.',
  },
  'dns-zone-kpis': {
    what: 'The kinds of problem your DNS zones have, most common first; how many zones are forward and how many reverse; and how many have unusual settings.',
    look: 'Click a kind to list just those zones in DNS Zones. A zone that publishes no cache time is never examined, so it is counted as not checked. Those zones are unchecked, not clean.',
  },
  'dns-services': {
    what: 'Each DNS service running on this account, with any comment written against it and the pool it belongs to.',
    look: 'This panel is hidden when no DNS service is detected; a dashed row takes its place and offers to show it anyway.',
  },
  'dns-query-volume-7d': {
    what: 'The total number of lookups your DNS servers answered on each of the last seven days.',
    look: 'If this cannot be read, the heading says "unavailable" and no line is drawn.',
  },
  'dns-zones': {
    what: 'Every DNS zone that loaded, with its problem and how long answers are cached. Zones with a problem come first. Open one for what you can do with it.',
    look: 'The line under a name says its problem. "Not checked" means the zone publishes no cache time, so the checks never ran, not that the zone is clean.',
  },
  'dns-dnssec-health': {
    what: 'How many zones with public names, such as .com, are signed against tampering, and the share signed. Internal zones (reverse, .local) are counted apart.',
    look: 'The table lists only the zones with public names that are not signed, 150 at most. A .com name can still be internal; the name alone cannot tell.',
  },
  'dns-rpz': {
    what: 'The policy zones that block or rewrite DNS answers, each with its severity, what it overrides, its type, and whether it is switched on.',
  },
  'dns-dtc-lbdn': {
    what: 'Names that hand out different answers to spread traffic across servers, with the rule each one follows and whether it is switched on.',
  },

  // ---- Security ----
  'security-threat-events': {
    what: 'DNS lookups from your own network that an outside threat list flagged in the last hour, counted by the hour of day they happened.',
    look: 'The figures on top count each severity. They and the bars count the events fetched; a line underneath says when that is only part of the hour.',
  },
  'security-response-summary': {
    what: 'What happened to the flagged lookups: how many were stopped, how many were only written down, and how many there were.',
    look: 'The first figure counts critical events not yet seen, red when there are any. The last tile says Total events only when the true count is known; otherwise it says Events shown.',
  },
  'security-triage-inbox': {
    what: 'One row per flagged lookup, newest first: the name that was asked for, how risky it is, and whether it was blocked or only logged.',
    look: 'Pick a row to see the device and time of that request. Mark as seen lasts for this visit. Block first shows the list and its policies; "Not confirmed" means it may or may not have applied.',
  },
  'security-inventory': {
    what: 'How many security policies, threat lists, named lists, devices with the Infoblox app and servers sharing one address are set up on this account.',
    look: 'A count of what is set up, not a measure of what is protected. A row reads "unavailable" when that one source failed, and "none configured" when it really is empty.',
  },
  'security-lookalike-domains': {
    what: 'Domains somebody else registered that are spelled to look like yours, and which of your real domains each one imitates.',
    look: 'A red "yes" means it was judged suspicious. No count means the source was not reached; 0 means checked and none found.',
  },
  'security-axur-incidents': {
    what: 'Security problems Axur found in the suppliers you depend on — exposed logins, dark-web mentions, weak certificates. Axur is a separate service.',
    look: 'Ordered by exposed credentials, the one figure comparable between suppliers. "Types affected" counts categories, not incidents. When nothing was counted no total is shown.',
  },
  'security-ctem-exposure': {
    what: 'Weaknesses found on your internet-facing devices, grouped by how serious they are and how urgent the source rates fixing them.',
    look: 'Severity is red for critical, pink for high, amber for medium, grey for low. Click a heading to re-sort. If the outside source cannot be read the panel says so.',
  },
  'security-threat-feed-activity': {
    what: 'How many requests matched the threat list each day, split into ones that were stopped and ones that were let through.',
    look: 'Each day has blocked lookups above the baseline and allowed lookups below it. Point at a column to read both figures.',
  },
  'security-soc-insights': {
    what: 'Threat campaigns the security service has raised against your account, with how many events each caused and when it was last seen.',
    look: 'A column that reads the same on every row is hidden to save space. A dash means the source never reported that figure; it does not mean zero.',
  },
  'security-asset-insights': {
    what: 'A single count of the security findings raised against your devices.',
    look: 'When the source cannot break that total down by severity, a line says so — the split is never guessed.',
  },
  'security-exposures': {
    what: 'The individual weaknesses found on your internet-facing devices, each with when it was first noticed and last confirmed.',
    look: 'Rows come in the source’s own order, not worst first. The line above the table says how many of the full total loaded, or that the total itself is unknown.',
  },
  'security-asset-risk': {
    what: 'Your internet-facing devices with the most problems first: name and address, kind, how many weaknesses, how many ports.',
    look: 'Sorted by weakness count until you click a heading to sort by something else.',
  },
  'security-exposed-surface': {
    what: 'The names and IP addresses of yours that can be reached from the internet, side by side.',
    look: 'Only the first 25 of each are drawn; the corner carries the full counts, or says "rows loaded" when the real total could not be confirmed. Either side can fail alone.',
  },
  'security-ctem-assets': {
    what: 'A summary of the devices Infoblox watches for exposure: how many different values of each kind were found, with a few examples.',
    look: 'Each chip is one real example, six per group at most; "+N more" is how many were left undrawn.',
  },

  // ---- Infra ----
  'infra-host-triage': {
    what: 'Your hosts, those needing a look first, ordered by reported status, stopped services and CPU or memory readings. Nothing here changes a host.',
    look: 'Open a host for its services, load and saved settings. Advanced can filter by reason. Missing readings say not checked. A cut-short list says how many hosts were read.',
  },
  'infra-service-health': {
    what: 'Whether the DNS, DHCP and Security services you have deployed are running, and how many of each are up.',
    look: 'Green is healthy, amber Review, red critical. A grey badge means that service was not listed because Infoblox sent only part of the list, so it is unknown rather than absent.',
  },
  'infra-host-status': {
    what: 'Your Infoblox machines grouped by state. "Unknown" is its own group: nothing reported a state for those, which is not the same as offline.',
    look: 'Percentages are of the machines that loaded. When those two numbers differ, a line under the list says so. Below, each host\'s CPU and memory; "not checked" means no reading.',
  },
  'infra-onprem-hosts': {
    what: 'The Infoblox boxes installed on your own sites, and how many Infoblox applications each one is running.',
    look: 'Scroll for the rest. Host ID is the ID Infoblox gives that box; Apps is how many services are loaded onto it.',
  },
  'infra-jobs': {
    what: 'Recent background tasks Infoblox ran for this account: when each was created, what kind it was, and how it ended.',
    look: '50 tasks at most. User is deliberately cut at the @ sign, so you can see who ran a task without the full email address ever leaving the server.',
  },
  'infra-dfp-services': {
    what: 'The on-site relays that forward your DNS queries to Infoblox for filtering, and whether each one is up.',
    look: 'An empty panel means none are configured. A failed read says "unavailable".',
  },
  'infra-host-inventory': {
    what: 'Every machine that loaded, with its address, what state it is in, and what type of machine it is.',
    look: 'Search by name or address, or narrow by type. Sorting by Status puts offline first, then struggling, then the ones with no state reported — worst first, not A to Z.',
  },

  // ---- Assets ----
  'assets-coverage': {
    what: 'Devices seen on the network (DHCP Logs, NIOS Grid, Network Insight) that a tool meant to know every device has never reported.',
    look: "Click a tile to list those devices; click it again to show them all. \"couldn't count\" means the server could not be sure of the number.",
  },
  'assets-connectors': {
    what: 'Each discovery connection (AWS, Azure, Active Directory and so on) and whether its last sync worked, failing ones first.',
    look: 'Click a cut-short message to read all of it. Working and turned-off ones wait behind the button under the list. Nothing here changes a connection.',
  },
  'assets-filter-bar': {
    what: 'The types of device discovery found, largest first, each with how many and its share of the total. Unclassified are the ones discovery could not name.',
    look: 'Click a type to show only it; click again to clear. The button under the list opens the smaller types. Nothing refreshes on a timer — Refresh asks the server again.',
  },
  'assets-list': {
    what: 'One row per device, 50 to a page. Searching, sorting and paging all happen on the server, so a sort reorders every device, not this page.',
    look: 'The first 25 show until you ask for more. Click a row to open its details. Provider and Vendor share one column while every row agrees on both, and split back into two when they stop.',
  },
  'assets-detail': {
    what: 'The five fields kept out of the table because most devices have none of them: operating system, IP and MAC addresses, model and location.',
    look: '"not recorded" means nobody filled that field in, not that the device has none. If the device was removed since the list loaded, this says so plainly.',
  },

  // ---- Incidents ----
  'incidents-categories': {
    what: 'One chip per kind of problem currently found, showing how many there are and the colour of the worst one in that group.',
    look: 'Click a chip again to clear it. If a check could not finish you get a warning here, never an all-clear — a missing kind may never have been looked at.',
  },
  'incidents-severity': {
    what: 'How the problems in the list below split across the four seriousness levels.',
    look: 'Pick a level to show only those in the list. A dash instead of a count means nothing could be counted; it does not mean zero. When the list is capped these count only what is on screen.',
  },
  'incidents-triage': {
    what: 'Every problem the last check found: what it affects, how serious it is, and how long ago it first appeared.',
    look: 'Seen marks stay in this browser for 14 days. They do not close the incident in Infoblox. Age reads "unknown" when no first sighting was recorded.',
  },
  'incidents-soc-queue': {
    what: 'Work raised outside this dashboard that still needs somebody to act on it.',
    look: 'Open items come first. Click one for the full record. Resolve and Reopen change it in Infoblox. Both need permission to make changes; check Settings > Allow changes.',
  },
  'incidents-action-volume': {
    what: 'The same work items counted by the day each was last touched, so a growing backlog is visible.',
    look: 'The three figures underneath split those items by how urgent they are. An item with no usable date is missing from the bars but still counted below them.',
  },

  // ---- Audit ----
  'audit-activity-summary': {
    what: 'A tally of the entries below, grouped by the kind of event each one records, largest kind first.',
    look: 'A refusal is amber, a failure red, everything else grey. Past the five largest kinds the rest fold into one row, so the rows still add up. Bars scale to the largest kind, not the total.',
  },
  'audit-log': {
    what: 'Every change made through this app: who, what event, and the detail it was recorded with. Readable and searchable here, but not downloadable.',
    look: 'The box at the top of the page says whether the record has been tampered with. "Not verified" is not the same as intact, and the command shown checks it independently.',
  },
  'audit-csp-portal': {
    what: 'Actions taken in the Infoblox portal itself, by people and by machine accounts, rather than through this app. The search is capped, and the count says so.',
    look: 'Recent activity loads by itself; typing a user or resource and pressing Search narrows that same list. Failed results are red, successful ones green. Nothing here downloads.',
  },

  // ---- Changes ----
  'changes-notability': {
    what: 'What people, not automated accounts, deleted in the last 24 hours, what failed, what happened between 20:00 and 08:00, and who acted for the first time.',
    look: 'A dash instead of a count means the question could not be answered; it does not mean zero. A grey note appears here when older changes by people were not checked.',
  },
  'changes-changed-objects': {
    what: 'Portal actions from the last 24 hours, 500 at most: the local time, what was done, whether it succeeded, and which account did it.',
    look: 'The dot at the start of a row is red for a deletion or a failure, amber for out of hours, grey for routine. Each group heading counts its own rows, not the whole day.',
  },

  // ---- Automate, under More options ----
  'provision-subnet-request': {
    what: 'The details for one new network: which space and address block it is carved out of, how big it is, and what to call it.',
    look: 'Preview runs the whole job without creating anything; the blue Create network button appears only after that, and disappears again the moment you edit a field.',
  },
  'provision-subnet-log': {
    what: 'Every step the server reports while it works, in the order it happens.',
    look: 'Grey is progress, red is a failure, green is the finish. After a preview the last line says nothing was written.',
  },
  'provision-subnet-result': {
    what: 'What Infoblox handed back for the network just created — its id and address. Only a real run produces this; a preview never does.',
  },
  'provision-site-request': {
    what: 'Which saved site template to build, and optionally an IP space to build it into instead of the one the template names.',
    look: 'A template listed as (invalid) has an error in its own file and cannot be selected. Preview walks the whole plan without creating anything; the button to build for real appears only after that.',
  },
  'provision-site-log': {
    what: 'The server’s running commentary on the site build — one line per thing it creates, or would create on a preview.',
    look: 'Red is a failure, green is the finish. Only the newest run is kept; starting another clears it.',
  },
  'provision-site-dhcp-skips': {
    what: 'DHCP ranges the build refused to create, and why — usually because the range the template asks for does not fit inside its own network.',
    look: 'It appears only when something was skipped, on previews too, so you can fix the template before anything is written. The rest of the build still went ahead — only these ranges are missing.',
  },
  'provision-site-result': {
    what: 'What the build produced: the address block it used, the DNS zone, and how many networks, DHCP ranges and hosts it made.',
    look: 'If that site already existed it says Skipped instead, and nothing was changed. The DHCP range count leaves out any range that was skipped — those get their own panel.',
  },
  'provision-site-teardown': {
    what: 'Removes the objects created by the template chosen in the panel above — there is no separate picker here.',
    look: 'Anyone can preview. The red button needs an admin token and the site name typed in exactly, and there is no undo once it runs.',
  },
  'provision-site-teardown-log': {
    what: 'Each object the teardown deletes as it goes — or on a preview, each one it would delete and does not.',
    look: 'Red lines are objects it could not delete.',
  },
  'provision-site-teardown-result': {
    what: 'Which site was targeted, whether its DNS zone went with it, and how many networks, DHCP ranges and hosts were removed.',
    look: 'After a preview these are the counts it would remove — an amber line at the bottom says nothing was actually deleted.',
  },
  'provision-seed-request': {
    what: 'Which of the three regions, and which of AWS, Azure and Google Cloud, to build demo sites for, and which IP space to put them in. The clouds start unticked.',
    look: 'Untick every region and the buttons switch off. These same tick boxes also decide what the teardown panel further down will remove.',
  },
  'provision-seed-progress': {
    what: 'How many of this run’s templates have finished and how many failed, counting up as it goes.',
    look: 'Every failure is listed by name with its reason, and the count turns red as soon as there is one.',
  },
  'provision-seed-log': {
    what: 'The line-by-line output of the run, each line tagged with the template it came from.',
    look: 'Red is a failure, green is the finish. It holds only the current run — starting another clears it.',
  },
  'provision-seed-summary': {
    what: 'The count of templates: how many built, how many failed, and how many were skipped because that site already existed.',
  },
  'provision-seed-teardown': {
    what: 'Deletes what a seed run created in whichever regions are ticked above, plus the shared pool of regional address blocks.',
    look: 'Anyone can preview. The red button needs an admin token and the word DELETE typed in, and nothing can be brought back afterwards.',
  },
  'provision-seed-teardown-progress': {
    what: 'How many templates the teardown has got through and how many it could not, counting up as it goes. A failure is not undone; it moves on to the next template.',
  },
  'provision-seed-teardown-log': {
    what: 'The line-by-line output of the teardown, each line tagged with the template it came from.',
    look: 'Red lines are objects it could not delete. On a preview the last line says nothing was deleted.',
  },
  'provision-seed-teardown-summary': {
    what: 'The count of templates the teardown got through and failed on. Skipped stays at zero — a teardown never skips one.',
  },

  // ---- Automate ----
  'automate-recent': {
    what: 'Jobs still going or that failed, then the newest three items made on this page that are still in this account.',
    look: 'Delete removes one item and asks first. See everything made has every item, and Remove for a whole job.',
  },

  // ---- Made with Bloxsmith ----
  'made-all': {
    what: 'Everything Bloxsmith made and deleted on any page, newest first, and the demo servers still there.',
    look: '"Safe to delete" means Bloxsmith made the item and it has not changed since. Remove, on a Make a change run or a demo server, lists what is still there, then deletes exactly that.',
  },
  'made-find': {
    what: 'Find any item of these kinds by name or address, whoever made it.',
    look: 'Each result says whether Bloxsmith made it. Delete asks once first; for items Bloxsmith did not make, it asks "Are you sure?".',
  },

  // ---- Best practices ----
  'bp-checks': {
    what: 'Design rules checked against this account: hosts down, Grid Masters with no backup, DHCP HA groups in an old mode, and risky DNS records Infoblox flagged.',
    look: 'Problems come first, worst first; open one to see what it affects. "Couldn\'t tell" means the data could not prove the answer, and is never counted as passed.',
  },

  // ---- Value ----
  'value-security': {
    what: 'DNS lookups blocked, including known threats and your policy and content rules, and brand-new malicious domains detected by Zero Day DNS.',
    look: 'Also sites rated suspicious that were later confirmed malicious. Last 30 days.',
  },
  'value-platform': {
    what: 'DNS volume and efficiency for your servers: queries answered and the share answered from cache.',
    look: 'Also roaming devices protected. Last 30 days. DNS server uptime and DHCP addresses are left out while Infoblox does not offer them.',
  },
  'value-work': {
    what: 'Jobs Bloxsmith completed on this account in the last 30 days, by page, and the objects they created in Infoblox. Deletes and undone jobs are excluded.',
    look: 'Time saved is an estimate: 10 minutes for each job done by hand in the Infoblox Portal. "Not checked" means the job history could not be read.',
  },

  // ---- Visibility ----
  'vis-dns-risk': {
    what: 'DNS records Infoblox flags as dangling, abandoned, untrusted, stale or otherwise high-risk, from the Visibility Assessment.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },
  'vis-noncompliant': {
    what: 'Assets open to the internet and assets left unencrypted, from the Visibility Assessment.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },
  'vis-zombie': {
    what: 'Cloud assets left behind: detached storage volumes, orphan public IPs and load balancers, and underutilized virtual machines.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },
  'vis-cmdb': {
    what: 'Assets on the network that the CMDB has no record of, and CMDB records for assets the network no longer sees.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },
  'vis-subnets': {
    what: 'Subnets that are nearly empty, nearly full, or overlapping, from the Visibility Assessment.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },
  'vis-dns-missing': {
    what: 'Assets with no DNS forward record or no DNS pointer record, so alerts show only an address.',
    look: '"Not read" means Bloxsmith could not read that count; the row says which Portal screen shows it.',
  },

  // ---- Demo server ----
  'demo-code': {
    what: 'The OpenTofu or Terraform files the build runs against Infoblox, one tab per step.',
    look: 'This is the same code that runs, not an example. It shows after Preview.',
  },
  'demo-runs': {
    what: 'Every demo build, newest first, with its address, zone and VM.',
    look: 'Tear down lists what it would remove and waits for you to confirm. Anything that no longer belongs to the run is left alone. The demo network is kept.',
  },

  // ---- Ai ----
  'ai-ask': {
    what: 'Ask about your own network in ordinary words. Answers are built by running real lookups against your data, not from what the model remembers.',
    look: 'Each answer lists the lookups behind it and the count each returned, so the wording can be checked against the figures. The token line counts this server only.',
  },
}

// ---------------------------------------------------------------------------
// The last line of every About: where the panel's numbers come from, and
// whether Charts can redraw it. The facts are dashboard/panel_sources.go
// (as panelSources.json); only the sentence around them lives here.
// ---------------------------------------------------------------------------

/** One panel's "how it's built" sentence, or null when there is no source. */
export function builtLine(src) {
  if (!src) return null
  const from = `Built from ${src.source}.`
  if (src.builder === 'exact') return `${from} Build a chart can redraw this.`
  if (src.builder === 'copy') return `${from} Build a chart can draw a copy of the chart, though ${src.why}.`
  return `${from} Build a chart can't redraw it: ${src.why}.`
}
