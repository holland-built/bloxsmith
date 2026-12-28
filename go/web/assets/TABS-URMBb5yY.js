var e=`# Bloxsmith pages

### Moving around

The left menu opens Overview, DNS, Addresses, Servers, Security and History. More opens Devices, Reports, Ask AI and Risky names. Your account and Settings are at the bottom.

| Page | Where to look |
|---|---|
| Overview | Review problems at the top or expand Morning review. |
| DNS | Add a record from its zone's row. Edit or delete a record from its own page (search for it). |
| Addresses | Reserve an IP or return one from its network's row. |
| History | Switch between History, Made in Bloxsmith, Deleted and Audit log. |
| Reports | Opens on Monthly report. Choose Setup check, Grid health (when enabled), Coverage gaps or Charts for the others. |
| Risky names | Open Practice to try a risky name. |

Open an item from search to edit or delete it where supported.

Search, the magnifying glass at the top, finds pages, addresses, networks and names. It also takes a question for the AI. Type the name of a page and press Enter to open it. A job's name, such as Reserve an IP, opens the page where that job starts, not a form.

### The top bar

The same on every page, left to right.

| Item | What it does |
|---|---|
| Search | Looks up an address, a network or a name. |
| Updated | Says when data last arrived. |
| Refresh | Reloads the page's data now. |
| The arrow beside Refresh | Sets how often it reloads by itself: 30 sec, 1 min, 5 min, 15 min or Off. |
| Help | Explains the page you are reading. |

Use the tabs along the top of a page to switch between groups of panels.

### Account and Settings

Press your account name in the left menu to see every account you can switch to. A long list has a box to filter it. Under the name is whether this account takes changes: Changes allowed, Look only, or Can't tell.

Settings opens on General.

1. Look picks light, dark, or Auto, which follows your computer.
2. Density picks Comfortable, or Compact to fit more rows on screen.
3. Settings > General > Parts turns whole parts on or off. Tick or untick Dashboard, Automation and Reports. Unticked, a part leaves the menu, and the server refuses its reads and changes. Nothing is deleted. The last one left cannot be unticked.

With Automation unticked, the buttons that change Infoblox on the other pages are off too, and say so. When an update is ready or did not finish, Settings says so in the left menu.

Settings > General > What these controls do names every control and links to Your first 10 minutes and Words used in Bloxsmith.

### The line at the bottom

It says how the page was read, with the Infoblox MCP or the normal API, and why.

Bloxsmith is made for a computer screen, not a phone.

### Preview and changes

Preview checks a proposed change without making it. Read every line before pressing Apply or the job's build button. Changing an answer clears the preview.

Delete has its own confirmation. It permanently removes the items named in that confirmation. On a look only account, write buttons are off. Use Settings > Allow changes to allow changes to the account you intend to use.

Bloxsmith checks where a change came from before accepting it.

### Pages at a glance

| Page | What it can change |
|---|---|
| Overview | Look only |
| Morning review | Look only |
| Ask AI | Changes your Infoblox |
| Networks | Changes your Infoblox |
| DNS | Changes your Infoblox |
| Devices | Manage or unmanage devices |
| Servers | Look only |
| Security | Changes your Infoblox |
| Incidents | Changes your Infoblox |
| Risky names | Edit the local never-add list |
| Make a change | Changes your Infoblox |
| Reserve an IP | Changes your Infoblox |
| Add a DNS record | Changes your Infoblox |
| Return an IP | Changes your Infoblox |
| Edit DNS record | Changes your Infoblox |
| Create or edit an item | Changes your Infoblox |
| History | Look only |
| Made in Bloxsmith | Changes your Infoblox |
| Practice with a risky name | Look only |
| Setup check | Look only |
| Grid health | Look only |
| Monthly report | Look only |
| Charts | Look only |
| Coverage gaps | Look only |

## Reports

What it is for: Review the monthly report, check setup and explore coverage gaps.
When to use it: Open More and choose Reports to review the account.
What it can change: Look only. You can save charts in Bloxsmith.

### How do I open a report?

1. Open More and choose Reports. It opens on Monthly report.
2. Choose Setup check, Coverage gaps or Charts for the others. Grid health appears when enabled for this account.

## Overview

What it is for: See what needs attention across your network.
When to use it: Start here when you open Bloxsmith.
What it can change: Look only. The links open the page with more detail.

### How do I find what needs attention?

1. Read the first five issues. Outages come first, then security events, full networks and warnings.
2. Open a named item or expand a summary to see what Infoblox reported.
3. Choose a person under Last 5 changes to see their work in History.

Each line shows how long it has lasted. "Since" is a start time Infoblox gave. "First seen" is when Bloxsmith first noticed, so the problem may be older. Offline servers share one line, which shows the longest. It says "longest known" when Infoblox gave no start time for one of them. The security line gives the time of its oldest event, not a length, because separate events are not one long problem. It adds "or earlier" when only the newest events could be read. Not known means Infoblox gave no time for an offline server. Another line with no time means nobody recorded one.

Open Charts for trends or Details for licenses, service checks and the source of the readings. Bloxsmith remembers each choice in this browser.

The five services are DNS, DHCP, IPAM, Hosts and Security. Their states are Needs action, Review, Healthy or Not checked. A partial reading cannot prove a service is healthy.

Also today lists changes, new issues, active DHCP leases and licenses, followed by healthy services and services not fully checked when there are any.

Last 10 days shows whether an issue still open now was already open that day. An empty day means there is no record for that day.

Charts includes these panels.

- DNS queries, last 24 hours shows the average number of lookups each second, hour by hour. The bright column is the latest hour.
- Hosts and Networks give each state a bar scaled to the total read, with its count and percentage beside it. Only warnings and problems get color. The fullest group of networks comes first.
- Threat lookups shows blocked lookups above the line and allowed lookups below it, for the last 7 days.
- DNS queries by day shows the last 7 days and their total. A day with no reading stays empty and says No data.
- Services shows the last 10 days for each of the five services.

License inventory shows each license and when it expires.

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
4. Review the networks with the fewest free addresses. Press Used % to put the fullest first.
5. Check servers and DNS zones that need attention.

The counts follow the same rules as Overview. Services, incidents and licenses are checked on Overview, so this page never says they are fine. New since yesterday compares today with the last full reading this browser kept on an earlier day. The first time, it says Nothing to compare with yet. It says Not compared when a list could not be read in full. Copy and Print include every line, also the ones a table on the screen leaves out.

Security, last hour shows the last hour of threat events. A count may cover a sample; the note says how many events were read. Small, nearly full network links are left out of Networks with the fewest free addresses. The page normally refreshes every 30 seconds.

<a id="network"></a>

<a id="networks-and-dhcp"></a>

## Networks

What it is for: See your networks, available addresses and DHCP leases.
When to use it: Use it when a network is filling up or a device needs an address.
What it can change: Changes your Infoblox. Choose Reserve next free on a network, review the address offered, then choose Reserve.

### How do I find a network?

1. Type part of a name, address or site in Filter networks. The fullest networks come first.
2. Press a network's address to open its own page: how full it is, its site and IP space, and Reserve an IP, Add a DHCP range and Edit.
3. Press a heading to sort by it, and again to turn the order round. The box beside the filter keeps one site or cloud. Previous and Next, Show tiny networks and Show unused networks are under the table.

The ••• at the end of a row reserves the next free address or returns one. To see a network's IP space, open the network. Overlapping network means the same range is in more than one IP space: open it to see which one, and choose Reserve an IP there.

Use is amber from 70% full and red from 90%. A network nobody measured says Not known and stays at the bottom whichever way you sort.

The menu calls this page Addresses. Show unused networks lists networks with no addresses taken apart from the first and last address. It checks IPv4 networks with at least four addresses. While it is on, the list uses its own Next and Previous buttons.

Overlapping ranges shows address ranges that touch across IP spaces. Open a row to see the spaces and ranges. A range opens Create or edit an item with that item selected.

Cloud: planned vs built compares a planned network with discovered cloud networks by address and size. It reports Built, Not built, Not planned or Check. An incomplete list prevents the comparison.

DHCP Leases lists the addresses devices have borrowed. DHCP Requests counts requests for today and the last 30 complete days. Two servers in a pair can both answer a request, so the count can be higher than the number of devices.

Tiny networks, 8 addresses or fewer (/29 to /32), are hidden until you press Show tiny networks. The button says how many of them are nearly full.

## DNS

What it is for: See how DNS is answering and check your zones.
When to use it: Use it when a name does not work or lookups are slow.
What it can change: Changes your Infoblox. Choose Add record beside a zone, pick the type, enter the name and value, and read the check before choosing Create. Comparing DNS views changes nothing.

### How do I check a DNS problem?

1. Read Failed lookups under Zones and DNS Answers under Traffic.
2. Pick the time period you need in Failed lookups.
3. Find the zone in the list and press its name. Its page shows the DNS view, signing and any issue, then its records. Zone settings, above the records, opens the rest.
4. Press Edit or delete beside a record to change it, or Add a DNS record to add one.

Zones with a problem come first. State says what the problem is. Not checked means the zone publishes no cache time, so the checks never ran. Press a heading to sort by it, and again to turn the order round. The box beside the filter keeps one DNS view or cloud.

Compare views, under the list, appears when a zone exists in more than one view. Choose the zone and two views. Press Compare to see missing records and different values or cache times.

Failed lookups leads the page with the names that failed most. Open a name to see how often it failed, and the reasons. The reasons cover every name in the period, because Infoblox gives no reason for a single name. A note says which records were counted. No readings means Infoblox had no measurements for the period; it does not prove there were no failures.

Zone problems, under Other lists, counts each kind of problem, and pressing one lists its zones. Zone signing checks public names. Internal and reverse zones are counted separately. DNS Services, Blocklist zones and Load-balanced names show the related services and settings.

Bloxsmith reads up to 5,000 zones at once. On a larger account the page says there may be more.

<a id="devices-and-ip-history"></a>

## Devices

What it is for: Find the devices Infoblox knows about.
When to use it: Search when you need a device's addresses, type or last sighting.
What it can change: Changes your Infoblox. Manage or unmanage up to 100 selected devices, after a preview. This changes how many managed devices count toward your license.

### How do I find a device?

1. Type its name, IP address or hardware address in Search.
2. Choose a type to narrow a name search.
3. Open a row to see its addresses, model and location.

A name search checks every device on the server. An address search checks devices seen in the last seven days, so a device that has been offline longer may not appear. The type filter does not apply to an address search.

Typing a complete IP address also shows Who has had this address above the result list. Open a device name for its details, with Past addresses and Who had this address? behind their names. Both histories show the newest records first, distinguish a failed read from nothing on record, and offer Try again when a read fails. They list what Infoblox has seen; an old holder may be missing. A shortened history says it shows the newest 200 records.

The Coverage gaps panel compares devices seen on your network with the tools that should know them. Open a count to see its devices. Discovery connections lists which connections are working, failing or turned off. A failing one says when Bloxsmith first saw it fail, because Infoblox gives only the last try.

### Manage or unmanage devices

1. In Device list, choose Managed (the default), Unmanaged or All. The switch shows the counts, and each row says Yes or No under Managed.
2. Tick the devices to change. Ticks stay when you search, sort, turn the page or switch Managed, Unmanaged or All. Manage devices, in an open device, ticks that one. The bar offers Manage and Unmanage with their own counts.
3. Open the preview to see the names, the license effect, and anything left out because it is no longer returned by inventory or already in the chosen state. More than 100 selected cannot be sent.
4. Enter a change reference if needed, then press the button under the preview. Cancel leaves everything unchanged. Viewers cannot make changes, and the account must allow writes.
5. Bloxsmith reads the inventory for up to 60 seconds. Three matching reads confirm the change; otherwise it says how many are not confirmed yet. Undo reverses only devices confirmed changed by this run.

These changes use the Infoblox API because the MCP has no manage or unmanage tool. Each manage, unmanage and undo has its own Activity entry with its device count and change reference. Coverage gaps reports managed and unmanaged counts; Build a chart can split devices by Managed; Monthly report counts confirmed device changes under their own names.

Address searches use a managed-only list covering the last seven days. The page states that limit; choosing Unmanaged for an address search cannot provide an unmanaged inventory.

This page refreshes when you ask, so the table stays still while you read it. Use Refresh in the top bar for a new reading.

<a id="servers-and-services"></a>

## Servers

What it is for: Check the servers and services running Infoblox.
When to use it: Use it when a server is offline or a service needs attention.
What it can change: Look only. It shows health, recent jobs and loaded settings.

### How do I check a server?

1. Look at the list. Servers that are offline come first, in red, the longest first. Offline for says how long and since when. Not known means Infoblox gave no time. The column is there only while a server is offline. Review, Unknown or a stopped service come next, in amber. The count keeps warnings, such as high memory, apart from offline servers.
2. Select a server's name to open its own page: location, IP, NAT IP, version, when it was checked, services not running and its saved settings.
3. Check Host Status and Service Health for related problems. They are under Health.

Press a heading to sort by it, and again to turn the order round. The box beside the filter keeps one type of server. A server's IP address looks up that address.

Host Status shows CPU and memory when Infoblox reports them. A missing reading says Not checked. Host Apps counts the apps on each server. Jobs lists recent work. DNS forwarding proxies lists those services and their reported state. All of these are under Health.

<a id="security-events"></a>

## Security

What it is for: Review threats and devices exposed to risk.
When to use it: Use it when a security event needs a closer look.
What it can change: Changes your Infoblox. Block and Unblock change a website list, after you review the change.

On Threats, select a row in Threat insights for its description, affected devices and top indicators. Each section can have different permissions. Infoblox produces Earlier threat insights separately. The counts stay separate.

### How do I review a threat?

1. Start at the top of the list. Each row is one name, critical or high first, then newest.
2. Pick a row to read what happened, under it.
3. Check the related device or domain before you press Block.

All includes requests that went through. Pick Blocked or Logged to see just those requests. The choice stays on when you switch to critical or high events and back.

An empty result does not prove you are safe. Read the note beside it. Panels load separately because they read different sources.

Lookalike Domains finds names pretending to be yours. Set your own domain by clicking the logo at the top left.

Axur is a separate service with its own subscription. Add its key through Settings > Integrations > Axur (brand protection). The saved key belongs to this Bloxsmith installation, so switching Infoblox accounts does not change it. Suppliers are ordered by exposed credentials. Types affected counts kinds of problem, not individual problems.

The exposure panels show devices and names reachable from the internet. Unknown counts stay unknown.

## Incidents

What it is for: Review incidents and suggested actions.
When to use it: Use it to decide what needs attention next.
What it can change: Changes your Infoblox. Changing the status updates an action in Infoblox.

### How do I work through incidents?

1. Pick a severity or category to narrow the list.
2. Open an incident to read its details.
3. Mark it Seen when you have reviewed it.

A filter says how many open incidents it hides. Show all brings them back. When only the first incidents were loaded, the number counts those. A dash for a severity means a check could not finish, so the count is not known.

Seen is saved in this browser for 14 days. It does not close an action in Infoblox.

Suggested actions lists Infoblox actions, open ones first. Choose Change status to see the choices Infoblox allows. If the choices cannot be read, only Resolve or Reopen may be available. Review the change before sending it. You need permission to make changes. Open an action to see its status and priority in words. Infoblox does not say who owns an action. Action volume shows how many actions there were each day. The page normally refreshes every 20 seconds.

<a id="what-changed"></a>

<a id="changes-by-item"></a>

<a id="activity-log"></a>

## History

What it is for: See who changed what, in the last 24 hours, today or yesterday.
When to use it: Use it when you need to trace a recent change.
What it can change: Look only. To undo a job, open Made in Bloxsmith.

### How do I trace a recent change?

1. Read the line above the list. It says how much of the day is covered and what people deleted.
2. Read Changes by people, which comes first. Automatic changes are under it, one closed line for each kind of item.
3. Press a line, such as DNS zone, to open it. Press Next to see the rest, or type a name in Find a change.
4. Press a change to see everything recorded about it, with its audit ID to copy.

### Who changed something yesterday?

1. Press **Yesterday**. It covers midnight to midnight on your own clock.
2. Read who, what and when, and the result.
3. Use Find a change for a name.

Press **Today** for changes since midnight on your own clock. It says partial when the list does not go back that far. After midnight, a list read the day before says when it was read; press Refresh. Identity not recorded means Infoblox recorded no name or ID for the item. Somebody switching into the account is not a change, so it is left out. To see those, open Audit log, then Portal audit.

Choose a person to filter their changes. Open an item by name when Infoblox supplies it. A line above the list says when part of the day could not be read. Activity in Bloxsmith opens the log of what was done here.

Open Summary to see four counts. They cover deletions, failed changes, changes outside working hours (20:00 to 08:00) and people newly making changes. Automated accounts are left out of these counts. They remain in the item list.

The list shows at most 500 recent changes. If it does not reach the start of the day, the page shows the time it actually covers. A count with a plus sign may be incomplete. Unknown means the readings cannot prove an answer.

### Audit log

What it is for: See who did what in Bloxsmith and the Infoblox Portal.
When to use it: Use it to trace an action or check the Bloxsmith log.
What it can change: Look only. Searching or loading older entries changes nothing.

### How do I trace an action?

1. Search the Bloxsmith log for the item or person.
2. Use Load older if the entry is not in the newest 2,000 entries.
3. Check Infoblox Portal Audit for changes made outside Bloxsmith.

Bloxsmith locks each entry so it can tell if anyone changed or removed one later. The box at the top says Intact, Tampered, or Not verified. Tampered names the entry and the problem. Not verified means Bloxsmith could not check the log; it does not mean someone changed it. A missing or replaced checking key also gives Not verified.

Search only covers loaded entries. Routine nightly checks with no update share one row; open it to see each check. Failed checks and installed updates keep their own rows.

<a id="health-check"></a>

<a id="check-setup"></a>

## Setup check

What it is for: Find problems in your Infoblox setup.
When to use it: Use it before a review or when checking a new setup.
What it can change: Look only. It lists findings and does not fix them.

### How do I review the findings?

1. Open a finding marked High, Medium or Low.
2. Read why it matters and which items it affects.
3. Use the Infoblox Portal to review the setting before changing it.

Passed means the whole list was checked and no problem was found. Couldn't tell means the data was missing, incomplete or unable to prove the answer.

Checks include offline servers, Grid Masters without a backup, older DHCP pair settings, DNS update settings and risky DNS records. A problem says when Bloxsmith first saw it, and an offline server how long it has been offline when Infoblox knows. A record may appear under several findings. A finding can show the first 50 records with a count of the rest.

<a id="monthly-results"></a>
<a id="results"></a>

## Monthly report

What it is for: See security results and completed work over the last 30 days.
When to use it: Use it for a monthly review or a printed report.
What it can change: Look only. Printing saves or prints a copy of the report.

### How do I save a monthly report?

1. Check the period shown on the page.
2. Review Security results, Platform performance and Bloxsmith activity.
3. Press Print report.
4. Choose Save as PDF or a printer in your browser.

Time saved is an estimate of 10 minutes per completed job. Deleted jobs and jobs later removed are not counted. Jobs from another account, or old jobs with no account recorded, are left out and counted separately in the note. A missing measurement never becomes zero.

<a id="build-a-chart"></a>

## Charts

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

Add to a page saves the chart on Overview, DNS, Security events, Networks or Servers. Only its choices are saved, so it reads from the active Infoblox account whenever that page opens. Every account sees the same saved charts.

Select the ⓘ on a panel to see how it was built. If Replace this panel is available, you can save your own chart in its place. To bring the built-in panel back, select the ⓘ on your chart and choose Restore original. This deletes the replacement chart.

Open these devices in Infoblox opens the Infoblox Portal with the chart's filter. Check the account there and press Apply. Some fields cannot be carried across, and those bars have no link.

## Ask AI

What it is for: Ask questions about your network in plain words.
When to use it: Use it when you need help finding or understanding something.
What it can change: Changes your Infoblox. Questions only read; a job form changes something only when you press its last button.

### How do I ask a question?

1. Type a question about your network.
2. Press Enter to send it, or Shift+Enter for a new line.
3. Open How I got this to check the readings behind the answer.

A question you type in Search, or open from an Ask AI link, waits in the box. Nothing is sent until you press Ask or Enter. It is still there after a reload or Back. If the account changed since you opened it, Ask AI asks you to ask again instead of sending it.

Stop ends the current question. New chat clears the conversation. A follow-up can use the last three questions and answers. Each Infoblox account has its own conversation.

Add an AI key through Settings > Integrations > AI provider. Questions and the readings used to answer them go to that provider.

A request to do a job can open a filled form. Check the answers first. For a DNS record, press Create. To reserve an IP, press Preview, then the button the preview shows. Nothing changes until you press that last button. The AI does not run the job on its own.

Use Search to look up a domain, address or device. **Block this website** on a search result checks your block list first: it names the list, the policies that use it and the account, and nothing changes until you press **Add it to the list**. **Unblock this website** works the same way.

If Infoblox refuses access, ask your Infoblox account administrator to check your permissions. Settings > Connections > Test MCP checks the connection. An administrator may need to add the Portal user behind your key to the ib-mcp-server-user group for reading, or the ib-mcp-server-admin group for changes.

<a id="quick-jobs"></a>

## Make a change

What it is for: Make, change or remove something in Infoblox.
When to use it: Pick a job when you know what you need to do.
What it can change: Changes your Infoblox. Preview shows the plan before you run it.

### Ask for a change reference

Some teams need a ticket number on every change. In **Settings**, under **Allow changes**, switch on **Ask for a change reference**. The switch shows once the account allows changes. It starts off, and it belongs to that one account. Only an admin can use it.

With it on, a **Change reference** box appears next to every **Apply** button. **Apply** stays off until the box holds a ticket number such as CHG0012345. Use letters, numbers, dashes and underscores, up to 64 characters, with no spaces. Bloxsmith keeps the last number you typed until you close the browser window, so a run of changes under one ticket asks once. **Preview** never asks, and changes nothing.

Bloxsmith saves the number on what it makes, as a tag called \`change_ref\` and at the start of the comment in square brackets. An edit adds the number to the tags and comment already there and keeps everything else. If Bloxsmith cannot read the item first, it does not make the edit. Deleting and tearing down need a number too, but nothing is left to tag, so the number goes only into **Activity**. These jobs tag the number on what they make: every job on Make a change and Create or edit an item. For risky names, block and unblock domain, and the retag in Create or edit an item, the number goes only into **Activity**. Those changes still need a number.

If a change reaches the server without a valid number, the server refuses it and the page says "needs a change reference. Nothing was changed." With the switch off, nothing changes anywhere.

### How do I run a job?

1. **What do you want to do:** choose a job from the list. It opens straight away.
2. Fill in the form. Add a DNS record is one short form; Reserve an IP asks in steps: **Network**, **Device**, **Check what will be made** and **Result**.
3. Read what will change before pressing the last button, which is named after the job.
4. Read what was made and any notes about parts that could not be finished. Press Start another, or Add another for a DNS record, to begin again.

In a job with steps, the numbers stand beside the question. Back and the next button stay at the foot of the question. Changing an answer clears the old preview.

The check works on a look only account, and the last button is off. In a job with steps, Allow changes appears at the check step; it names the account before you confirm, and you preview again before applying. The line beside the write button says whether the change will go through the Infoblox MCP or API. The result says which route was used.

Describe a job suggests jobs from one sentence and fills what it can. Check the answers before writing anything.

Safe answers are remembered for the same account. Passwords, keys and previews are never saved. Start another clears the finished job's answers. What you type in Add a DNS record is not remembered.

The check offers Ansible and Terraform recipes for one address or one DNS name when the recipe can make every requested change. Extra DNS names, device reservations, a TTL, and reverse records may make a recipe unavailable.

Made in Bloxsmith lists completed work and items left by failed jobs.

## Describe a job

What it is for: Say what you need in one sentence and get matching jobs.
When to use it: Use it when you are not sure which job to pick.
What it can change: Changes your Infoblox. Plan it changes nothing; the job it opens can make changes once you confirm.

### How do I describe a job?

1. Type one sentence in Describe the job.
2. Press Plan it and read the jobs it suggests.
3. Press Open this job, then check every answer it filled in.
4. Read the check it shows before you press the last button. A DNS record is checked as you type; other jobs have a Preview button.

The sentence goes to your AI provider. Anything it could not match is listed as not planned.

<a id="get-an-address"></a>

## Reserve an IP

What it is for: Take a free address from a network.
When to use it: Use it for a device that needs an address or a DNS name.
What it can change: Changes your Infoblox. It can reserve addresses and add DNS names.

### How do I take an address?

1. **Choose a network:** pick an IP space, then a network. Your only or usual IP space is already picked, and the page says why. Any network with room lets Bloxsmith choose one.
2. **Name the device:** everything here is optional. Type a name, the device's MAC address to keep the address for that device only, or add a DNS name.
3. **Check what will be made:** read the network, IP space and device, then the proposed address, and press Reserve an IP. If the network has no free address, the page says so and reserves nothing.
4. **Address reserved:** read the address you got, what to do next and how to undo it. Start another opens a fresh job.

A reverse DNS record is offered only when a reverse zone covers the address. If someone takes an address after your preview, the job stops and asks you to preview again. A reservation stays in place if its DNS record fails.

## Add a DNS record

What it is for: Give a device or service a DNS name.
When to use it: Use it when a name should point to an address, another name or some text.
What it can change: Changes your Infoblox. It adds one record, and its reverse record if you ask for it.

### How do I add a DNS record?

1. On DNS, press Add record beside the zone. A zone's own page has Add a DNS record. The form opens in place.
2. Pick the type, then enter the name and value. Leave the TTL empty to use the zone's.
3. Wait for the check under the fields. It says when the same record already exists.
4. Press Create, then read the result.

Make a change opens the same form and asks for the DNS zone first.

A reverse DNS record is offered only when a reverse zone covers the address.

## Return an IP

What it is for: Give back an address nobody uses any more.
When to use it: Use it when a device has gone and its address should be free again.
What it can change: Changes your Infoblox. It returns the address you confirm.

### How do I return an IP?

1. On Addresses, open the ••• menu on the network's row and press Return an IP. The form opens under the row.
2. Type the IP address. Bloxsmith reads it and shows who holds it, its IP space and who made it.
3. Check it is the device you expect, then press Return.

See the addresses in use opens the network's whole list. There, press Return beside an address, then Confirm return.

Check that nothing still uses the address first.

From an IP search result, open the ••• menu and choose Return in the right IP space. Check who holds the address and press Check DNS records before confirming. Returning the address leaves those records in place.

## Edit DNS record

What it is for: Change or delete one DNS record.
When to use it: Use it when a name points to the wrong place or is no longer needed.
What it can change: Changes your Infoblox. Preview comes first, then Make this change. Delete has its own confirmation.

### How do I edit a DNS record?

1. On DNS, press the zone's name and find the record.
2. Press Edit or delete beside it.
3. Change the value, TTL or comment and press Preview.
4. Read the preview, then apply the change.

Only what you changed is sent. To remove a record, press Edit or delete, then Delete and Confirm delete.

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

For an existing network, use Edit or Delete on its page. Create networks in Proxblox. For other items, choose Make a new one in the second step. Enter an ID is a fallback when you cannot find it by name. Tags changes the Status tag of one address block: pick its IP space, then the block by its address and size. Setting it back to available also resets its other tags, and the preview lists every tag it changes. Apply changes only the block the preview showed. Updating sends only the fields you changed. Address blocks can only be deleted here.

Delete is separate from Preview. It names the item and waits for Permanently delete. Deleting a network or zone can remove what it contains. Check those contents first.

<a id="undo-and-history"></a>

<a id="undo-a-job"></a>

## Made in Bloxsmith

What it is for: See what Bloxsmith made and remove items you no longer need. Restore deleted items that have a saved copy.
When to use it: Use it to clean up a job or check what it changed.
What it can change: Changes your Infoblox. Delete and Remove permanently delete the items you confirm. Restore creates a replacement with a new ID.

### How do I remove something Bloxsmith made?

1. Open Made in Bloxsmith and use Find a change to find it by name.
2. Press Undo beside it.
3. Read what will be removed and what must stay.
4. Confirm only the items you intend to delete.

Undo all checks the remaining items and shows one summary. Each item is checked again before deletion. If it changed, cannot be checked, or belongs to another account, it stays. Try the failed one again checks it before another attempt.

A network or zone that now holds items the job did not make stays. An address block must be empty before it can be deleted. Remove those contents first, then try again. An existing zone reused by a job is never removed with the job.

To delete another item, search for its name or address. Open the matching result and choose Return for an IP address or Delete for other items. Check the item before confirming. Policies cannot be deleted here. Use the Infoblox Portal for those.

For earlier work outside Undo all, open **Older labs and personal examples** or **Older demo servers** under Made in Bloxsmith. Review what will be removed before confirming. Old jobs with no recorded account may not be removable here; the row says why.

### Restore a deleted item

1. Open Deleted, beside the page title, and press Restore beside the item.
2. Read What comes back and Where. The preview checks the saved location and whether the name or address is free.
3. Enter a Change reference if this account requires one, then press Restore it.
4. Read the result. Show it in the list opens the replacement under Made in Bloxsmith.

It gets a new ID. Anything that pointed at the old one will not point at this one. Restore uses the saved copy and the fields shown in the preview; it does not recreate missing parents or restore old links to the item. An old row marked Deleted before Bloxsmith kept a copy cannot be restored. Unsupported kinds, deletes from another account and items already restored have no Restore link.

A look only account can preview, but Restore it stays off. If the preview is refused, its reason appears with no Restore it button. If Infoblox refuses the change, the result says Nothing was restored and gives the reason. If the answer is uncertain or the item was created but its history could not be saved, check the stated result in Infoblox before trying again. Escape closes the card.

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

<a id="check-risky-names"></a>

## Risky names

What it is for: Check DNS names that can cause problems on a network.
When to use it: Use it to find risky names and the settings that refer to them.
What it can change: Look only. You can edit the never-add list locally without changing Infoblox. The results do not prove a name is blocked.

### How do I keep a name off the block list?

Under Never-add list, enter a domain and press Add name. Press Remove beside a name to take it off. Risky names skips matches, and Block this website warns you before blocking a match. This includes parent domains and subdomains. Editing the list leaves existing Infoblox rules alone.

### How do I check risky names?

1. Read the risk and the result beside each name.
2. Pick a name to see the records and settings that use it.
3. Press Check again for fresh results.

Only names found is on to begin with, so names nothing uses are hidden. Untick it to see them all. Search names looks in every name.

Found means a record or setting uses the name. Not found means it was checked and no use was found. Could not check means a read failed. Not checked by this screen means Bloxsmith does not look for it. A block rule alone does not prove a lookup is blocked. DHCP checks may take a minute on a large account.

<a id="demo-sandbox"></a>

<a id="practise-with-a-risky-name"></a>

## Practice with a risky name

What it is for: Try the risky-name checks with sample items.
When to use it: Use it to practise the steps before reviewing real findings.
What it can change: Look only. The buttons change sample items only, not your Infoblox account.

### How do I try the sample check?

1. Press Create sample conflict.
2. Press Run demo check.
3. Review the sample findings.
4. Press Reset demo data to remove the sample items.

Preview and Apply demonstrate a policy change inside the sandbox. They do not change a customer account.

<a id="health-check-report"></a>

<a id="grid-health-report"></a>

## Grid health

What it is for: Read a printable report of connected NIOS grids and the problems the Infoblox Portal can show.
When to use it: Review a grid before a health discussion or download its network map.
What it can change: Look only. It reads your Infoblox Portal and changes nothing.

### How do I read a report?

1. Open Settings > Allow changes and turn on Show the Grid health report for the current account. This switch works for look only accounts too.
2. Leave Reports ticked in Settings > General, then open Grid health in the Reports row.
3. Read the five counts, the verdict and the problems, highest first. Each problem lists the first 50 affected items and says how many more there are.
4. Review older or mixed NIOS releases for all Grids. Under Grid checks, pick one connected Grid. A single Grid opens automatically. A Grid with no online member says Not connected. Use the account’s API key for these checks.
5. Look for failed services, database use, backup settings, DNS and sign-in risks, time and log settings, and expired licenses or renewals due within 90 days. An idle backup does not tell you when one last worked. The Portal’s normal API carries these reads because the MCP does not offer Grid WAPI pass-through.
6. Open the passed checks and read What this report could not see. Not read means that section failed, not that it passed.
7. Use Print report for a light, letter-sized copy including the selected Grid, or Download network map (.drawio) to open the map in diagrams.net.

The account name and time read identify this report. The map button is off when no NIOS grids are connected. Loading disables both buttons. A failed report shows the reason and Try again. Turning the report off for the account, or Reports off, hides the page and stops its reads; a saved page address explains which one is off.
`;export{e as default};