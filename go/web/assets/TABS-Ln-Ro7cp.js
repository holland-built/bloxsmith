var e=`# Bloxsmith pages

### Moving around

Novice and Advanced at the top change how much the menu shows. Novice has five choices: Overview, Investigate, Make a change, History and Demos. All pages, reports and settings at its end opens the full menu. Advanced is the full menu, described below. Switching keeps the page you are on and what you typed, and changes nothing about what you are allowed to do.

The menu has six groups. Overview holds the current picture, Morning review and Ask AI. Investigate holds the pages for finding out what is wrong. Make a change holds the jobs that change Infoblox. History shows what changed and lets you undo a job. Demos holds everything for preparing and practising a demo. Reports holds checks, results and charts. Click the arrow beside a group to open or close it. Click a group's name to open its page. Investigate, Demos and Reports open a page that lists what is in the group, with one line about each page. History opens Changes by item. Bloxsmith remembers the open groups and opens the group for the page you visit. On a phone, All pages opens the same list.

Ask AI is beside Search at the top of every page. It opens the chat and sends nothing. Type the name of a page or job in Search and press Enter to open it; older names such as Provision and Editor work too.

Settings stays on the button at the top, and at the foot of the menu. Settings > Pages controls which parts of the app are available. The page Help button explains the page you are reading. Settings > Appearance > What these controls do links to Your first 10 minutes and Words used in Bloxsmith.

Security events and Incidents are in Investigate, but their write buttons can change Infoblox. Their about blocks say Changes your Infoblox. Reading either page changes nothing.

A failed load says what could not be read and offers a next step. It never looks like a successful search with no results. An empty list means the request worked and returned no matching rows.

### Preview and changes

Preview checks a proposed change without making it. Read every line before pressing Apply or the job's build button. Changing an answer clears the preview. A longer network, site or demo form checks the plan again when you apply it, so changes in Infoblox can change that plan.

Delete has its own confirmation. It permanently removes the items named in that confirmation. On a look only account, write buttons are off. Use Settings > Allow changes to allow changes to the account you intend to use.

Bloxsmith checks where a change came from before accepting it.

### Arranging a page

Arrange panels opens the list of panels. Move up and Move down change their order. Take off the page hides one; Put back on the page adds it at the end. A panel's menu also offers Move. Use the arrow keys to move it, Enter to keep the place, or Escape to cancel. The right edge resizes a panel. Each page saves its own layout automatically.

### Pages at a glance

| Page | What it can change |
|---|---|
| Overview | Look only |
| Morning review | Look only |
| Ask AI | Changes your Infoblox |
| Investigate | Look only |
| Networks and DHCP | Look only |
| DNS | Copy or move zones and their records |
| Devices and IP history | Manage or unmanage devices |
| Servers and services | Look only |
| Security events | Changes your Infoblox |
| Incidents | Changes your Infoblox |
| Check risky names | Look only |
| Make a change | Changes your Infoblox |
| Reserve an IP | Changes your Infoblox |
| Add a DNS record | Changes your Infoblox |
| Create a network | Changes your Infoblox |
| Build a site | Changes your Infoblox |
| Return an IP | Changes your Infoblox |
| Edit DNS record | Changes your Infoblox |
| Create or edit an item | Changes your Infoblox |
| Block or allow websites | Changes your Infoblox |
| Changes by item | Look only |
| Activity | Look only |
| Undo a job | Changes your Infoblox |
| Demos | Look only |
| Build a demo | Changes your Infoblox |
| Demo server | Changes your Infoblox |
| Regional sites | Changes your Infoblox |
| Build a lab | Changes your Infoblox |
| Practise with a risky name | Look only |
| Reports | Look only |
| Check setup | Look only |
| Grid health report | Look only |
| Monthly results | Look only |
| Compare a site | Look only |
| Build a chart | Look only |
| Coverage gaps | Look only |

## Overview

What it is for: See what needs attention across your network.
When to use it: Start here when you open Bloxsmith.
What it can change: Look only. The links open the page with more detail.

### How do I find what needs attention?

1. Read the Needs action list at the top. Its most urgent line is already open beside it.
2. Open an issue to see its detail.
3. Follow the service name to its page.

The buttons under the page name start the jobs people use most. Present a demo opens the customer demo, which uses sample data only. It is hidden when the Demo switch in Settings is off.

The five services are DNS, DHCP, IPAM, Hosts and Security. Their states are Needs action, Review, Healthy or Not checked. A partial reading cannot prove a service is healthy.

In Advanced, the list has a filter by urgency or service. A line with ten small marks covers the last ten days, newest on the right: the filled marks are the day the problem was first seen and today. An empty mark means no record, not a day without the problem. A problem nobody dated has no marks. In Novice, Filter and trends in Advanced above the list opens both.

Five key numbers, the first panel, shows services down, hosts not online, networks 90% full, the latest hourly DNS query rate, and threats blocked over the last 7 days. The share for Networks uses the whole network count; a partial host count says how many hosts were read. Missing checks and days are named, and a failed refresh keeps the previous number with a warning. Each number links to its detail page.

Also today lists changes, new issues, active DHCP leases and licenses, followed by healthy services and services not fully checked when there are any.

Updated shows when the inventory arrived. Point at it to see how much was read. Last 10 days shows whether an issue still open now was already open that day. An empty day means there is no record for that day.

In Novice, the panels are under Charts, licenses and saved panels. The other panels are:

- DNS queries, last 24 hours shows the average number of lookups each second, hour by hour. The bright column is the latest hour.
- Hosts and Networks give each state a bar scaled to the total read, with its count and percentage beside it. Only warnings and problems get color. The fullest group of networks comes first.
- Threat lookups shows blocked lookups above the line and allowed lookups below it, for the last 7 days.
- DNS queries by day shows the last 7 days and their total. A day with no reading stays empty and says No data.
- Services shows the last 10 days for each of the five services.

Select Arrange panels to move, resize or hide a chart. License inventory shows each license and when it expires.

License use shows tokens used per pool from the latest readings in the last 7 days. Purchased amount is not available, so there is no percentage or grand total. A failed pool says it could not be read and has its own Try again; the other pools keep their readings. Servers keeps its three readings separate. Expand What uses these tokens for Management's breakdown. The supplied “as of” value comes from Management's \`last_updated\`; it does not date the other pools. A numeric value whose time format is unknown is shown as supplied. The panel checks again every 15 minutes.

<!-- panel-sources:start -->
| Page | Panel | Built from | Can Build a chart redraw it? | Why not |
|---|---|---|---|---|
| Overview | License use | Infoblox's V1 token use records | No | it reads the newest value per group in each pool; purchased amounts are unavailable |
<!-- panel-sources:end -->

<a id="daily-report"></a>

## Morning review

What it is for: See the issues to review today.
When to use it: Use it for your morning check.
What it can change: Look only. It shows the latest network and security readings.

### How do I do a morning check?

1. Read the first line. It says what was found, and what could not be checked.
2. Read what is new since yesterday.
3. Open a count under Open Issues.
4. Review the networks with the fewest free addresses.
5. Check servers and DNS zones that need attention.

The counts follow the same rules as Overview. Services, incidents and licenses are checked on Overview, so this page never says they are fine. New since yesterday compares today with the last full reading this browser kept on an earlier day. The first time, it says Nothing to compare with yet. It says Not compared when a list could not be read in full. Copy and Print include every line, also the ones a table on the screen leaves out.

Security, last hour shows the last hour of threat events. A count may cover a sample; the note says how many events were read. Small, nearly full network links are left out of Networks with the least room. The page normally refreshes every 30 seconds.

## Investigate

What it is for: Pick where to look when you want to find out what is wrong.
When to use it: Use it when you have a question but do not know which page answers it.
What it can change: Look only. Some of the pages it opens, such as Security events and Incidents, can change your Infoblox.

### How do I find the right page?

1. Read the question under each page name.
2. Click the one closest to yours.
3. Press Back to return to the list.

A page that is switched off in Settings > Pages is not listed.

<a id="network"></a>

## Networks and DHCP

What it is for: See your networks, available addresses and DHCP leases.
When to use it: Use it when a network is filling up or a device needs an address.
What it can change: Look only. Edit links open a separate job.

### How do I find a network?

1. Search the network list by name or address.
2. Choose an IP space or site to narrow the list.
3. Open a row for its detail.

Show unused networks lists networks with no addresses taken apart from the first and last address. It checks IPv4 networks with at least four addresses. While it is on, the list uses its own Next and Previous buttons.

Overlapping ranges shows address ranges that touch across IP spaces. Open a row to see the spaces and ranges. A range opens Create or edit an item with that item selected.

Cloud: planned vs built compares a planned network with discovered cloud networks by address and size. It reports Built, Not built, Not planned or Check. An incomplete list prevents the comparison.

DHCP Leases lists the addresses devices have borrowed. DHCP Requests counts requests for today and the last 30 complete days. Two servers in a pair can both answer a request, so the count can be higher than the number of devices.

The small /29 to /32 links are hidden unless you tick their box. Full-network warning counts still include them.

## DNS

What it is for: See how DNS is answering and check your zones.
When to use it: Use it when a name does not work or lookups are slow.
What it can change: Changes your Infoblox. Copy or move a zone and its records to another DNS view or saved account. Comparing DNS views changes nothing.

### How do I check a DNS problem?

1. Read Failed lookups and DNS Answers.
2. Pick the time period you need in Failed lookups.
3. Find the zone in DNS zones and open it. Edit its records opens Edit DNS record on that zone.

In Novice, every panel except Failed lookups opens when you press its name. On a phone, a name or zone you open fills the page, and Back to the list returns to where you were.

Compare views appears when a zone exists in more than one view. Choose the zone and two views. Press Compare to see missing records and different values or cache times.

### Copy or move a zone

1. Press Copy or move beside Compare views, or open a zone and press Copy or move this zone.
2. Choose Copy or Move, then the destination account, DNS view and zone name.
3. Check the counts by record type. Identical records are left alone. Records with different data are listed and never overwritten.
4. Copy the zone and records. Bloxsmith reads the destination back to check it matches.
5. For a verified move, check removal and separately confirm removing the original zone and records. Removal cannot be undone.

A zone can contain up to 5,000 records. SOA, zone NS and zone settings are listed as not copied. Unsupported record types or different destination records prevent removal of the original. A failed or interrupted copy also keeps the original. Each account's Allow changes setting and required change reference still apply.

Failed lookups leads the page with the names that failed most. Open a name to see how often it failed, and the reasons. The reasons cover every name in the period, because Infoblox gives no reason for a single name. A note says which records were counted. No readings means Infoblox had no measurements for the period; it does not prove there were no failures.

Zone problems counts each kind of problem, and pressing one lists its zones. Zone signing checks public names. Internal and reverse zones are counted separately. DNS Services, Blocklist zones and Load-balanced names show the related services and settings.

Bloxsmith reads up to 5,000 zones at once. On a larger account the page says there may be more.

<a id="devices"></a>

## Devices and IP history

What it is for: Find the devices Infoblox knows about.
When to use it: Search when you need a device's addresses, type or last sighting.
What it can change: Changes your Infoblox. Manage or unmanage up to 100 selected devices, after a preview. This changes how many managed devices count toward your license.

### How do I find a device?

1. Type its name, IP address or hardware address in Search.
2. Choose a type to narrow a name search.
3. Open a row to see its addresses, model and location.

A name search checks every device on the server. An address search checks devices seen in the last seven days, so a device that has been offline longer may not appear. The type filter does not apply to an address search.

Typing a complete IP address also shows Who has had this address above the result list. Open a device name for its details, with Past addresses and Who had this address? behind their names. Both histories show the newest records first, distinguish a failed read from nothing on record, and offer Try again when a read fails. They list what Infoblox has seen; an old holder may be missing. A shortened history says it shows the newest 200 records.

The Coverage gaps panel compares devices seen on your network with the tools that should know them. Open a count to see its devices. Discovery connections lists which connections are working, failing or turned off.

### Manage or unmanage devices

1. In Device list, choose Managed (the default), Unmanaged or All. The switch shows the counts, and each row says Yes or No under Managed.
2. Tick the devices to change. Ticks stay when you search, sort, turn the page or switch Managed, Unmanaged or All. Manage devices, in an open device, ticks that one. The bar offers Manage and Unmanage with their own counts.
3. Open the preview to see the names, the license effect, and anything left out because it is no longer returned by inventory or already in the chosen state. More than 100 selected cannot be sent.
4. Enter a change reference if needed, then press the blue button. Cancel leaves everything unchanged. Viewers cannot make changes, and the account must allow writes.
5. Bloxsmith reads the inventory for up to 60 seconds. Three matching reads confirm the change; otherwise it says how many are not confirmed yet. Undo reverses only devices confirmed changed by this run.

These changes use the Infoblox API because the MCP has no manage or unmanage tool. Each manage, unmanage and undo has its own Activity entry with its device count and change reference. Coverage gaps reports managed and unmanaged counts; Build a chart can split devices by Managed; Monthly results counts confirmed device changes under their own names.

Address searches use a managed-only list covering the last seven days. The page states that limit; choosing Unmanaged for an address search cannot provide an unmanaged inventory.

This page refreshes when you ask, so the table stays still while you read it. Use Refresh at the top for a new reading.

<a id="servers"></a>

## Servers and services

What it is for: Check the servers and services running Infoblox.
When to use it: Use it when a server is offline or a service needs attention.
What it can change: Look only. It shows health, recent jobs and loaded settings.

### How do I check a server?

1. Look at the first list. The hosts with trouble come first, each with the reason when Infoblox gave one.
2. Open a host to see its services beside the list. Open Load and settings for its CPU, memory and loaded settings.
3. Check Host Status and Service Health for related problems. In Novice, open them by name under the list.

Host Status shows CPU and memory when Infoblox reports them. A missing reading says Not checked. Host Apps lists the apps on each server. Jobs lists recent work. DFP Services lists DNS forwarding services and their reported state.

<a id="security"></a>

## Security events

What it is for: Review threats and devices exposed to risk.
When to use it: Use it when a security event needs a closer look.
What it can change: Changes your Infoblox. Block and Unblock change a website list, after you review the change.

### How do I review a threat?

1. Start with Latest requests, newest first.
2. Open an event to read what happened.
3. Check the related device or domain before you press Block.

An empty result does not prove you are safe. Read the note beside it. Panels load separately because they read different sources.

Lookalike Domains finds names pretending to be yours. Set your own domain by clicking the logo at the top left.

Axur is a separate service with its own subscription. Add its key through Settings > Integrations > Axur (brand protection). The saved key belongs to this Bloxsmith installation, so switching Infoblox accounts does not change it. Suppliers are ordered by exposed credentials. Types affected counts kinds of problem, not individual problems.

The exposure panels show devices and names reachable from the internet. Unknown counts stay unknown.

## Incidents

What it is for: Review incidents and suggested actions.
When to use it: Use it to decide what needs attention next.
What it can change: Changes your Infoblox. Resolve and Reopen change an action in Infoblox.

### How do I work through incidents?

1. Pick a severity or category to narrow the list.
2. Open an incident to read its details.
3. Mark it Seen when you have reviewed it.

A filter says how many open incidents it hides. Show all brings them back. When only the first incidents were loaded, the number counts those. A dash for a severity means a check could not finish, so the count is not known.

Seen is saved in this browser for 14 days. It does not close an action in Infoblox.

Suggested actions lists Infoblox actions, open ones first. Resolve closes an action in Infoblox. Reopen opens it again. Both need permission to make changes. Open an action to see its status and priority in words. Infoblox does not say who owns an action. Action volume shows how many actions there were each day. The page normally refreshes every 20 seconds.

<a id="what-changed"></a>

## Changes by item

What it is for: See who changed what, in the last 24 hours or yesterday.
When to use it: Use it when you need to trace a recent change.
What it can change: Changes your Infoblox. The latest job can be removed, after a check you confirm.

### How do I trace a recent change?

1. Read the four questions under Worth a look.
2. Find the item under Changed objects.
3. Open its group to see the changes in order.

### Who changed something yesterday?

1. Press **Yesterday**. It covers midnight to midnight on your own clock.
2. Changes by people and Bloxsmith jobs come first. Pick one to see who, when and the result.
3. Use Find for a name, or the list beside it to see only people, automatic changes or Bloxsmith jobs.

Infoblox names the kind of item, not the item itself. A line above the list says when part of the day could not be read. Review removal on the latest job checks what would be removed; nothing is deleted until you confirm.

The questions cover deletions, failed changes, changes outside working hours and people newly making changes. Automated accounts are left out of these counts. They remain in the item list.

The list shows at most 500 recent changes. If it does not reach the start of the day, the page shows the time it actually covers. A count with a plus sign may be incomplete. Unknown means the readings cannot prove an answer.

<a id="activity-log"></a>

## Activity

What it is for: See who did what in Bloxsmith and the Infoblox Portal.
When to use it: Use it to trace an action or check the Bloxsmith log.
What it can change: Look only. Searching or loading older entries changes nothing.

### How do I trace an action?

1. Search the Bloxsmith log for the item or person.
2. Use Load older if the entry is not in the newest 2,000 entries.
3. Check Infoblox Portal Audit for changes made outside Bloxsmith.

Bloxsmith locks each entry so it can tell if anyone changed or removed one later. The box at the top says Intact, Tampered, or Not verified. Tampered names the entry and the problem. Not verified means Bloxsmith could not check the log; it does not mean someone changed it. A missing or replaced checking key also gives Not verified.

Search only covers loaded entries. Routine nightly checks with no update share one row; open it to see each check. Failed checks and installed updates keep their own rows.

## Reports

What it is for: Pick a check, a result or a chart.
When to use it: Use it when you need something to review or share.
What it can change: Look only.

### How do I open a report?

1. Read the line under each report name.
2. Click the report you need.
3. Press Back to return to the list.

Grid health report is listed only when it is turned on for the account, in Settings > Allow changes.

<a id="health-check"></a>

## Check setup

What it is for: Find problems in your Infoblox setup.
When to use it: Use it before a review or when checking a new setup.
What it can change: Look only. It lists findings and does not fix them.

### How do I review the findings?

1. Open a finding marked High, Medium or Low.
2. Read why it matters and which items it affects.
3. Use the Infoblox Portal to review the setting before changing it.

Passed means the whole list was checked and no problem was found. Couldn't tell means the data was missing, incomplete or unable to prove the answer.

Checks include offline servers, Grid Masters without a backup, older DHCP pair settings, DNS update settings and risky DNS records. A record may appear under several findings. A finding can show the first 50 records with a count of the rest.

<a id="results"></a>

## Monthly results

What it is for: See security results and completed work over the last 30 days.
When to use it: Use it for a monthly review or a printed report.
What it can change: Look only. Printing saves or prints a copy of the report.

### How do I save a monthly report?

1. Check the period shown on the page.
2. Review Security results, Platform performance and Bloxsmith activity.
3. Press Print report.
4. Choose Save as PDF or a printer in your browser.

Time saved is an estimate of 10 minutes per completed job. Deleted jobs and jobs later removed are not counted. Jobs from another account, or old jobs with no account recorded, are left out and counted separately in the note. A missing measurement never becomes zero.

<a id="compare-to-template"></a>

## Compare a site

What it is for: Compare a saved template with what exists in Infoblox.
When to use it: Use it when a site should match a known setup.
What it can change: Look only. It lists differences and does not fix them.

### How do I compare a site?

1. Pick a template.
2. Check the IP space.
3. Press Compare.

Missing means the template has an item that Infoblox does not. Changed means a value differs. Extra means an item exists only in Infoblox. Changing the template or space clears the result. Use Build a site for missing items or Create or edit an item for a specific change.

<a id="charts"></a>

## Build a chart

What it is for: Make a chart from your Infoblox data.
When to use it: Use it when you want to compare counts or see a trend.
What it can change: Look only. Saving a chart changes your Bloxsmith page, not Infoblox.

### How do I make a chart?

1. Pick What to count.
2. Pick how to split the result and the time period.
3. Choose whether to show changes over time.
4. Read the sentence above the chart to check what it counts.

Show as changes the chart to bars, sideways bars, a line, an area, a doughnut or a table; choices that do not fit explain why when you hover or focus them. Colour picks the main colour, and both choices stay with the chart when you save it.

Start from a question fills the choices for a ready-made chart. Only show narrows the result to one value. How this chart was made lists the choices. Download as CSV saves the returned rows.

Add to a page saves the chart on Overview, DNS, Security events, Networks and DHCP or Servers and services. Only its choices are saved, so it reads from the active Infoblox account whenever that page opens. Every account sees the same saved charts.

Open these devices in Infoblox opens the Infoblox Portal with the chart's filter. Check the account there and press Apply. Some fields cannot be carried across, and those bars have no link.

## Ask AI

What it is for: Ask questions about your network in plain words.
When to use it: Use it when you need help finding or understanding something.
What it can change: Changes your Infoblox. Questions only read; job forms can make changes after Preview.

### How do I ask a question?

1. Type a question about your network.
2. Press Enter to send it, or Shift+Enter for a new line.
3. Open How I got this to check the readings behind the answer.

A question you type in Search, or open from an Ask AI link, waits in the box. Nothing is sent until you press Ask or Enter. It is still there after a reload or Back. If the account changed since you opened it, Ask AI asks you to ask again instead of sending it.

Stop ends the current question. New chat clears the conversation. A follow-up can use the last three questions and answers. Each Infoblox account has its own conversation.

Add an AI key through Settings > Integrations > AI provider. Questions and the readings used to answer them go to that provider.

A request to do a job can open a filled form. Check the answers and press Preview before using its write button. The AI does not run the job on its own.

Use Search at the top to look up a domain, address or device. **Block this website** on a search result checks your block list first: it names the list, the policies that use it and the account, and nothing changes until you press **Add it to the list**. **Unblock this website** works the same way.

If Infoblox refuses access, ask your Infoblox account administrator to check your permissions. Settings > Connections > Test MCP checks the connection. An administrator may need to add the Portal user behind your key to the ib-mcp-server-user group for reading, or the ib-mcp-server-admin group for changes.

<a id="quick-jobs"></a>

## Make a change

What it is for: Make, change or remove something in Infoblox.
When to use it: Pick a job when you know what you need to do.
What it can change: Changes your Infoblox. Preview shows the plan before you run it.

### Ask for a change reference

Some teams need a ticket number on every change. In **Settings**, under **Allow changes**, switch on **Ask for a change reference**. The switch shows once the account allows changes. It starts off, and it belongs to that one account. Only an admin can use it.

With it on, a **Change reference** box appears next to every **Apply** button. **Apply** stays off until the box holds a ticket number such as CHG0012345. Use letters, numbers, dashes and underscores, up to 64 characters, with no spaces. Bloxsmith keeps the last number you typed until you close the browser window, so a run of changes under one ticket asks once. **Preview** never asks, and changes nothing.

Bloxsmith saves the number on what it makes, as a tag called \`change_ref\` and at the start of the comment in square brackets. An edit adds the number to the tags and comment already there and keeps everything else. If Bloxsmith cannot read the item first, it does not make the edit. Deleting and tearing down need a number too, but nothing is left to tag, so the number goes only into **Activity**. These jobs tag the number on what they make: every job on Make a change, Regional sites, and Create or edit an item. For lab builds, your demo space, website lists, risky names, block and unblock domain, and the retag in Create or edit an item, the number goes only into **Activity**. Those changes still need a number.

If a change reaches the server without a valid number, the server refuses it and the page says "needs a change reference. Nothing was changed." With the switch off, nothing changes anywhere.

### How do I run a job?

1. **What do you want to do:** choose a job and press Next. Reserve an IP, Create a network and Build a site skip this step when you open them by name, and have steps of their own.
2. **Where:** choose the IP space or DNS zone.
3. **Details:** fill in the name and other answers, then press Next.
4. **Check what will be made:** the preview opens automatically. Read every proposed change before pressing the last button, which is named after the job.
5. **Built:** read what was made and any notes about parts that could not be finished. Press Start another to begin a new job.

Numbered steps stand beside the question on a wide screen and above it on a narrow one. Back and the next button stay at the foot of the question. Back takes you to an earlier step. Changing an answer clears the old preview. After Built, Back starts a new job at the first step, with no live write button.

Preview works on a look only account. The last button then reads "Preview only, changes are off". Allow changes appears at the check step; it names the account before you confirm, and you preview again before applying. The line beside the write button says whether the change will go through the Infoblox MCP or API. The result says which route was used.

Other things you can do, on the first step, opens Describe a job, Return an IP or Edit DNS record. Describe a job suggests jobs from one sentence and fills what it can. Check the answers before writing anything.

More options opens the longer network, site or demo form. The site form can build a saved template as it is or tear down a site. The longer forms check the plan again when you apply it.

Safe answers are remembered for the same account. Passwords, keys and previews are never saved. Start another clears the finished job's answers.

In Demos and practice mode, examples appear above the address, DNS name and network questions. Choosing one fills answers and changes nothing. Examples use your demo space, or your real records when the account is look only and demo data is not ready. Switching to My real network hides examples but does not delete demo data.

The check step offers Ansible and Terraform recipes for one address, one DNS name or one network when the recipe can make every requested change. Extra DNS names, device reservations, a custom lifetime, reverse records and cloud reservations may make a recipe unavailable.

Undo a job lists completed work and items left by failed jobs. A full form's Tear down control removes work made by that form.

## Describe a job

What it is for: Say what you need in one sentence and get matching jobs.
When to use it: Use it when you are not sure which job to pick.
What it can change: Changes your Infoblox. Plan it changes nothing; the job it opens can make changes after Preview.

### How do I describe a job?

1. Type one sentence in Describe the job.
2. Press Plan it and read the jobs it suggests.
3. Press Open this job, then check every answer it filled in.
4. Preview the job before you build anything.

The sentence goes to your AI provider. Anything it could not match is listed as not planned.

<a id="get-an-address"></a>

## Reserve an IP

What it is for: Take a free address from a network.
When to use it: Use it for a device that needs an address or a DNS name.
What it can change: Changes your Infoblox. It can reserve addresses and add DNS names.

### How do I take an address?

1. **Choose a network:** pick an IP space, then a network. Your only or usual IP space is already picked, and the page says why. Any network with room lets Bloxsmith choose one.
2. **How many addresses?** This starts at 1 and is skipped when you pick a network. Press Change how many to ask for up to 64.
3. **Name the device:** everything here is optional. Type a name, the device's MAC address to keep the address for that device only, or add a DNS name.
4. **Check what will be made:** read the network, IP space, device and number of addresses, then the proposed address, and press Reserve an IP. If the network has too few free addresses, the page says so and reserves nothing.
5. **Address reserved:** read the address you got, what to do next and how to undo it. Start another opens a fresh job.

A reverse DNS record is offered only when a reverse zone covers the address. If someone takes an address after your preview, the job stops and asks you to preview again. A reservation stays in place if its DNS record fails.

## Add a DNS record

What it is for: Give a device or service a DNS name.
When to use it: Use it when a name should point to an address, another name or some text.
What it can change: Changes your Infoblox. It adds one record, and its reverse record if you ask for it.

### How do I add a DNS record?

1. Choose Add a DNS record on the first step and press Next.
2. In Where, pick the DNS zone.
3. In Details, enter the name, the kind of record and its value.
4. Press Next to open the preview. Read it before pressing Create.
5. In Built, read the result and any note about the reverse record.

A reverse DNS record is offered only when a reverse zone covers the address.

<a id="build-a-network-or-site"></a>

## Create a network

What it is for: Make one new network from free space.
When to use it: Use it when devices need a network of their own.
What it can change: Changes your Infoblox. It makes one network, and a DNS zone if you ask for one.

<a id="how-do-i-build-a-network-or-site"></a>

### How do I create a network?

1. **Choose an address block:** pick an IP space, then the block to take the network from. Your only or usual IP space is already picked, and the page says why.
2. **How big should it be?** Say how many devices need an address, and whether the network is for AWS, Azure or Google Cloud. Those keep a few addresses for themselves, so Bloxsmith holds them back.
3. **Name the network:** a name is optional. Press Preview.
4. **Check what will be made:** read the network you would get, then press Create network. If the block has no free network of that size, pick another block or a smaller size.
5. **Network created:** read what was made and how to undo it. Start another opens a fresh job.

More options opens the full form, with any size, a comment or a matching DNS zone. The full form checks the plan again when you apply it. To set up a whole office, use Build a site.

## Build a site

What it is for: Set up an office from a saved site template.
When to use it: Use it when a new office should match your other offices.
What it can change: Changes your Infoblox. It can make networks, DNS zones, DHCP ranges and hosts.

### How do I build a site?

1. **Choose an IP space:** your only or usual one is already picked, and the page says why.
2. **Choose a template:** pick the saved site template to follow.
3. **Name your site:** use small letters, numbers and hyphens. Press Preview.
4. **Check what will be made:** read every network, zone, DHCP range and host, then press Build site and networks.
5. **Site built:** the page lists what was created, what was skipped and why, and anything that may be left behind. It also says how to undo the job. Start another opens a fresh job.

If a build stops part way, Bloxsmith takes out what it had made. Anything it could not take out is listed on the same step, with a link to Undo a job.

Existing items are skipped where the template allows it. More options opens the full form, which can build a template as it is. The full form checks the plan again when you apply it.

Tear down this site previews a permanent removal. It needs an administrator token and the site name typed in. Use the same full form to remove a site made there.

## Return an IP

What it is for: Give back an address nobody uses any more.
When to use it: Use it when a device has gone and its address should be free again.
What it can change: Changes your Infoblox. It releases the address you confirm.

### How do I return an IP?

1. Pick the IP space and network.
2. Find the address and check the name beside it is the device you expect.
3. Press Release beside it.
4. Read the question, then press Confirm release.

Check that nothing still uses the address first.

## Edit DNS record

What it is for: Change or delete one DNS record.
When to use it: Use it when a name points to the wrong place or is no longer needed.
What it can change: Changes your Infoblox. Preview comes first, then Make this change. Delete has its own confirmation.

### How do I edit a DNS record?

1. Pick the DNS zone and find the record.
2. Press Edit beside it.
3. Change the value, lifetime or comment and press Preview.
4. Read the preview, then apply the change.

Only what you changed is sent. To remove a record, press Delete beside it and then Confirm delete.

<a id="edit-one-item"></a>

## Create or edit an item

What it is for: Find one item by name and change it in five steps.
When to use it: Use it when another job does not cover the change you need.
What it can change: Changes your Infoblox. Preview comes first, then Make this change. Delete has its own confirmation.

### How do I change one item?

1. Pick the kind of item.
2. Search for it by name, address or comment.
3. Pick the result and change the needed fields.
4. Review the Preview in Check, then press Make this change.
5. Read the result in Done.

Choose Make a new one in the second step to create an item. Enter an ID is a fallback when you cannot find it by name. Tags asks for one IP space and one address block. Updating sends only the fields you changed. Address blocks can only be deleted here.

Delete is separate from Preview. It names the item and waits for Permanently delete. Deleting a network or zone can remove what it contains. Check those contents first.

<a id="block-or-allow-sites"></a>

## Block or allow websites

What it is for: Add websites to a policy in five steps.
When to use it: Use it to block, allow or record visits to a list of websites.
What it can change: Changes your Infoblox. Preview comes before Apply. Added websites affect every policy that uses the list.

<a id="how-do-i-add-sites-to-a-policy"></a>

### How do I add websites to a policy?

1. Paste the websites in, or choose a CSV file or Top websites.
2. Choose an existing list or name a new one.
3. Choose the policy, action and rule position.
4. In Check, review the Preview and any threat choices, then press the button under the preview.
5. Read the result in Done.

Top websites compares Infoblox's popular-website list with websites used by your network; you pick which go in. Repeats, lines that are not a website and names left out are counted, and each count opens to the names. Websites never to add excludes names from every source. Save never-add list saves it for this account.

Threat checks leave out dangerous websites and websites they could not check. The preview explains the choices for including them. Adding websites affects every policy that uses the list. A changed policy stops the write and requires another preview.

Daily proposals checks for changes once a day while Bloxsmith runs. It proposes removals only for websites it added itself. Nothing changes until you preview and approve a proposal. Stop turns proposals off.

<a id="undo-and-history"></a>

## Undo a job

What it is for: See what Bloxsmith made and remove items you no longer need. Restore deleted items that have a saved copy.
When to use it: Use it to clean up a job or check what it changed.
What it can change: Changes your Infoblox. Delete and Remove permanently delete the items you confirm. Restore creates a replacement with a new ID.

### How do I remove something Bloxsmith made?

1. Find it by name or use Still there, Deleted or All.
2. Press Delete for one item, or Remove for a whole job.
3. Read what will be removed and what must stay.
4. Confirm only the items you intend to delete.

Undo all checks the remaining items and shows one summary. Each item is checked again before deletion. If it changed, cannot be checked, or belongs to another account, it stays. Try the failed one again checks it before another attempt.

A network or zone that now holds items the job did not make stays. An address block must be empty before it can be deleted. Remove those contents first, then try again. An existing zone reused by a job is never removed with the job.

To delete an item that is not in the history, press Delete another item. It opens its own page, where you find the item by name or address. The same link is on Make a change. Policies cannot be deleted here. Use the Infoblox Portal for those.

Whole-job Remove and demo servers are separate from Undo all. Full forms have their own Tear down controls. Old jobs with no recorded account may not be removable here; the row says why.

### Restore a deleted item

1. Choose Deleted and press Restore beside the item.
2. Read What comes back and Where. The preview checks the saved location and whether the name or address is free.
3. Enter a Change reference if this account requires one, then press Restore it.
4. Read the result. Show it in the list opens the replacement under Still there.

It gets a new ID. Anything that pointed at the old one will not point at this one. Restore uses the saved copy and the fields shown in the preview; it does not recreate missing parents or restore old links to the item. An old row marked Deleted before Bloxsmith kept a copy cannot be restored. Unsupported kinds, deletes from another account and items already restored have no Restore link.

A look only account can preview, but Restore it stays off. If the preview is refused, its reason appears with no Restore it button. If Infoblox refuses the change, the result says Nothing was restored and gives the reason. If the answer is uncertain or the item was created but its history could not be saved, check the stated result in Infoblox before trying again. Escape closes the card.

## Demos

What it is for: Pick a way to practise, or prepare an account for a demo.
When to use it: Use it before a customer call, or to try a job with sample items.
What it can change: Look only. The list changes nothing, but every page under Prepare a demo account makes real changes.

### How do I choose between samples and a demo account?

1. Use Present a demo to show a customer Bloxsmith on sample data. Check readiness first to see that every sample is ready.
2. Use Practise with a risky name to practise. Nothing in your Infoblox account changes.
3. Use Prepare a demo account to create real items for a demo.
4. Check the account name at the top of the page before you create anything, and never use a customer's account.
5. Use Runs and teardown to open, undo or delete what you made earlier.

## Demo server

What it is for: Set up and build a demo DNS server in five steps.
When to use it: Use it to show a Proxmox server being built and answering a DNS lookup.
What it can change: Changes your Infoblox. It also builds a server on Proxmox after Preview and Build it. Tear down has its own confirmation.

### How do I build a demo server?

1. Enter your Proxmox host.
2. Enter the demo network.
3. Choose the image, sign-up code and size; Next saves these settings securely.
4. Press Next to check what will be made. Follow any fix shown beside a failed check, then press Preview again.
5. Read the account, the items and the server size, then press Build it. Built shows the result.

Show all settings opens the full form, including the start of each demo server name. The sign-up code is never saved in your browser or the page address. Proxmox uses this computer’s saved sign-in key.

It builds a server on Proxmox, waits for it to join the Infoblox Portal, starts DNS and checks that a name answers. Use a demo account. The Docker version cannot run this job.

A build goes on if you leave the page. The page shows it when you come back, and a second build cannot start until it ends.

Tear down lists the items and the account first. It removes only items that still belong to the run. If it stops part way, the result lists what was removed and what still has to be checked. The shared demo network stays for another run. See [Demo server setup](DEMO_SERVER.md) for the one-time setup.

<a id="demo-data"></a>

## Regional sites

What it is for: Build sample networks and sites for selected regions or clouds.
When to use it: Use it to fill a demo account before a presentation.
What it can change: Changes your Infoblox. It makes real items in the account you select.

### How do I fill a demo account?

1. Pick the demo IP space.
2. Tick the regions and clouds to include.
3. Press Preview.
4. Read the sites to be made before pressing Make demo data.

The Seed demo form uses the template library and makes real networks, DNS zones, ranges and hosts. Keep it on a demo account. Progress names failed templates as well as successful ones. The result lists what was made, what was already there and what did not finish. Press Preview and Make demo data again to make only the rest. If the result says a site may be half made, tear that site down first, because a site with anything left in it is skipped. You can leave or reload the page while it runs; a second run cannot start until it ends. The page shows the job that is running, or the last one on this account, until Bloxsmith restarts. Runs and teardown shows it too. Only someone who can run the job sees what it did; anyone else sees that one is running or has ended.

Tear down demo removes the selected regions' demo sites. It needs an administrator token and DELETE typed in. Preview the removal before applying it. The preview names the account, and a change of account after it blocks the removal. A reverse DNS zone listed as kept in the preview is deleted if only the demo sites you are removing use it.

<a id="get-a-demo-ready"></a>

## Build a demo

What it is for: Build a customer demo with a network, sample names and, if you want one, a demo server.
When to use it: Use it when you want one job to prepare a demo.
What it can change: Changes your Infoblox. It creates a network and DNS names, and a Proxmox server only if you tick it.

### How do I prepare a customer demo?

1. Open Build a demo. It opens on Where.
2. In Where, choose the IP space for the demo.
3. In Details, enter the customer name and region. The demo server is off until you tick it.
4. Press Next to read the account and the proposed work, then press Build it.
5. Read the Built result. Start another opens a fresh job.

More options opens the longer form for several regions or clouds, or for tearing demo data down. The demo server uses the settings saved on Demo server.

With a demo server the job takes about 15 minutes, and the server runs on your own Proxmox computer until you remove it. The job keeps going if you close the page. The recent-work list shows its progress. If the server does not join the Infoblox Portal, check the join token on Demo server. Remove the failed demo before building it again.

<a id="visibility"></a>

## Coverage gaps

What it is for: Review missing records, device coverage and other findings.
When to use it: Use it to prepare a visibility assessment.
What it can change: Look only. Downloading the report changes nothing in Infoblox.

### How do I review the assessment?

1. Open a category to see its findings.
2. Read Why it matters and How to fix it.
3. Use Counts (CSV) or Glean report file to save the results.

Counts are findings, not unique devices. One device can appear more than once. Not read means a source could not be checked. It is never counted as zero. Refresh keeps the previous results visible until new ones arrive.

<a id="protected-names"></a>

## Check risky names

What it is for: Check DNS names that can cause problems on a network.
When to use it: Use it to find risky names and the settings that refer to them.
What it can change: Look only. The results do not prove a name is blocked.

### How do I check risky names?

1. Read the risk and the result beside each name.
2. Pick a name to see the records and settings that use it.
3. Press Check again for fresh results.

Only names found is on to begin with, so names nothing uses are hidden. Untick it to see them all. Search names looks in every name.

Found means a record or setting uses the name. Not found means it was checked and no use was found. Could not check means a read failed. Not checked by this screen means Bloxsmith does not look for it. A block rule alone does not prove a lookup is blocked. DHCP checks may take a minute on a large account.

<a id="demo-sandbox"></a>

## Practise with a risky name

What it is for: Try the risky-name checks with sample items.
When to use it: Use it to practise the steps before reviewing real findings.
What it can change: Look only. The buttons change sample items only, not your Infoblox account.

### How do I try the sample check?

1. Press Create sample conflict.
2. Press Run demo check.
3. Review the sample findings.
4. Press Reset demo data to remove the sample items.

Preview and Apply demonstrate a policy change inside the sandbox. They do not change a customer account.

## Build a lab

What it is for: Build one lab in a NIOS Grid and one cloud: AWS, Azure or Google Cloud.
When to use it: Use it to show the same network and names in both places.
What it can change: Changes your Infoblox. It also creates or removes items in the selected cloud.

### How do I build the lab?

1. Enter who the lab is for, its Grid space and parent block, and choose one cloud.
2. Enter the AWS profile, Azure subscription or Google Cloud project, plus that cloud's region.
3. Press Preview.
4. Read the plan before pressing Build.

The computer running Bloxsmith needs OpenTofu and the selected cloud's signed-in command line tool: \`aws\`, \`az\` or \`gcloud\`. Bloxsmith does not save cloud keys. It remembers the cloud and its profile, subscription or project after a successful preview. The size choices show usable addresses for that cloud: AWS and Azure reserve five addresses per network; Google Cloud reserves four. The Infoblox Portal may take about 12 minutes to catch up with the Grid.

The page names the Infoblox connection and account before you build or delete. If it cannot tell, or the account changed after Preview, the button stays off.

A build or tear down goes on if you leave the page. The page shows it when you come back, and nothing else can start until it ends.

Tear down lists its items first. The result then lists what was deleted, kept on purpose, left in place with the reason, and not deleted yet. Press Tear down again to delete only what is still there. It keeps a network, zone or cloud network that now holds something else. It refuses a different Infoblox account or cloud account, subscription or project. Checking that DNS names answer is not done by this page.

<a id="health-check-report"></a>

## Grid health report

What it is for: Read a printable report of connected NIOS grids and the problems the Infoblox Portal can show.
When to use it: Review a grid before a health discussion or download its network map.
What it can change: Look only. It reads your Infoblox Portal and changes nothing.

### How do I read a report?

1. Open Settings > Allow changes and turn on Show the Grid health report for the current account. This switch works for look only accounts too.
2. Leave Settings > Pages > Health check on, then open Grid health report in Reports.
3. Read the five counts, the verdict and the problems, highest first. Each problem lists the first 50 affected items and says how many more there are.
4. Open the passed checks and read What this report could not see. Not read means that section failed, not that it passed.
5. Use Print report for a light, letter-sized copy, or Download network map (.drawio) to open the map in diagrams.net.

The account name and time read identify this report. The map button is off when no NIOS grids are connected. Loading disables both buttons. A failed report shows the reason and Try again. Turning either report switch off hides the page from the menu and stops report reads; a saved page address explains which switch is off.
`;export{e as default};