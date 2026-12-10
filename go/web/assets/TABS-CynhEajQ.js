var e=`# Dashboard tabs

What each tab in Bloxsmith does, what it reads, and what it can change.

Tabs fall into two groups:

- **Read-only**: Overview, Daily, Value, Visibility, Network, DNS, Security, Infra, Assets, Incidents, Audit, Changes. They refresh on a timer and only show data. They never write to Infoblox. Assets is the exception to the timer: it reads again only when you ask, for the reason given in its own section. The refresh times on this page are the normal ones. The list at the top of the screen can slow them to 1, 5 or 15 minutes or turn them off, and the round arrow beside it reloads the page now. Connection status and job progress keep updating whatever the list says.
- **Can make changes**: Automate and Demo server. These create, change or delete real objects in your tenant. Compare to template and Ask AI sit in between. Both only read. Blocking a domain is on the search result you get from the search box at the top.

Almost every panel follows one rule: information that failed to load never looks like information that loaded and came back empty. When a request fails, times out, or returns something the panel can't trust, the panel says so. You see "feed unavailable", a warning, or a line naming the error, never the blank state of a healthy, empty tenant. So a panel with no rows means there are no rows.

## Finish setting up

After the first Infoblox key is saved, the dashboard opens with a **Finish setting up** checklist on top. The dashboard already works; everything on the list is optional.

The list starts with one question: **What is this Bloxsmith for?**

- **Demos and practice** adds a demo space named after you, and examples on every Automate job. Examples only change that demo space.
- **My real network** shows no examples and makes no demo space. Everything you run changes your real Infoblox network, after a preview.

An install that never answered is on **My real network**. You can change the answer later in **Settings** > **What it's for**. The answer is kept in this browser, like the theme, so another browser asks again.

**Your demo data** is one IP space, an address block and one network in it, one DNS view, one zone and one reverse zone, all named \`bloxsmith-demo-<you>\` after the person the Infoblox key belongs to. The name shows once Bloxsmith has found out who that is; if it cannot, the row says why and offers nothing to run. With **Demos and practice** picked, the row offers **Set up demo data**: it first lists what it would make, and nothing is made until you press **Make it**. If some of it is missing, the row says what, and **Set up demo data** makes only what is missing. In Settings the row also has **Remove demo data**, which lists what it would delete and deletes it only after you press **Delete demo data**. Switching to **My real network** hides the demo data but never deletes it. On a read-only account both buttons are off, and the row says why.

| Item | What it sets up |
|---|---|
| AI answers | The provider for the Ask AI page. Buttons fill in the address and model for Groq, Claude, Gemini, OpenAI or Ollama on this computer; paste a key, press **Test**, then **Save**. |
| Demo server | The Demo server page's settings: the Proxmox login, demo network, NIOS-X image and join token. The Docker version of Bloxsmith cannot run the demo server, so there it says so instead. |
| Logo and company name | Opens the logo and name window, the same one the logo at the top left opens. |

Each item shows whether it is already set. **Do this later** closes an item, and **Finish** closes the list with items left. **Setup checklist** at the top of **Settings** > **Connections** opens it again any time.

## The write flow

Every page that writes to Infoblox uses the same two buttons, in the same order:

1. **Preview** sends the request to the server marked as a trial run. Nothing is written. The server checks it and shows you exactly what it would do.
2. **Apply** appears only after a preview that worked, and makes the change.

The preview looks the same everywhere it is a list of changes: it starts "Preview. Nothing has been changed yet." and gives each change Bloxsmith will make its own line with a box, with a short second line under it. Changes the job always makes are ticked and greyed. Extra ones you can choose, such as a DNS name or a reverse (PTR) record for a new address, can be ticked or unticked, and what you tick is what gets sent. A line that cannot be made, such as a reverse record with no reverse zone to hold it, says why and cannot be ticked. Under the lines, a green tick says in a sentence what was checked, such as "Nothing in 10.250.1.0/24 uses 10.250.1.1: no DHCP range, reservation or host overlaps it." **What Bloxsmith sends to Infoblox** opens a plain list of the requests. The button counts what is ticked: **Make this change** or **Make these 2 changes**. **Change the form** takes you back to the form (a delete has **Cancel** instead).

The flow enforces three rules, so you don't have to remember them:

- **A preview always goes to the server.** It is a real request, so it catches mistakes your browser can't see, such as a badly formed MX record, a TTL that isn't a whole number, or a missing field.
- **Apply only follows a fresh preview.** You can't write anything without seeing the plan first.
- **Changing any field after a preview hides Apply** and shows "inputs changed — preview again". The plan on screen is dimmed, because it describes what you had typed before, not what is there now.

If a preview looks wrong, it is wrong. Fix the input and preview again.

One limit: the full forms under **More options** on Make a new network, Set up a branch office and Get a demo ready stream their plan from the server, and the server plans again when you press Apply. They promise that your inputs are the same between preview and apply, not that the plan is byte for byte the same. Every other job on Automate sends exactly the request you reviewed.

Actions that delete things have extra safeguards. Teardown needs an admin token and a typed confirmation. Edit anything else's Delete is a separate button with its own confirm box, and it never goes through preview.

If the tenant you are using is read-only, the buttons that would write are greyed out and the panel says why. Preview still works on Automate.

| Tab | Writes? | Purpose |
|---|---|---|
| [Overview](#overview) | no | Your network at a glance |
| [Daily report](#daily-report) | no | What needs attention today |
| [Network](#network) | no | IP addresses and DHCP in detail |
| [DNS](#dns) | no | Query rate, services, DNSSEC, RPZ, DTC |
| [Security](#security) | no | Threats, exposures, lookalike domains |
| [Infra](#infra) | no | Host and service health |
| [Assets](#assets) | no | Every device Infoblox has found, searchable, a page at a time |
| [Incidents](#incidents) | no | The IQ for Threat Defense action queue |
| [Audit](#audit) | no | Who changed what |
| [Changes](#changes) | no | What changed in the last 24 hours |
| [Automate](#automate) | **yes** | Every job that makes, changes or removes something, in one list |
| [Compare to template](#compare-to-template) | no | Your template compared with what is really there |
| [Protected names](#protected-names) | no | Search risky DNS names across Portal scopes and review returned records and rules |
| [Demo sandbox](#demo-sandbox) | sample only | Try the protected-name workflow with sample data on a separate page |
| [Demo server](#demo-server) | **yes** | Build a NIOS-X server on Proxmox for a demo, then remove it |
| [Ask AI](#ask-ai) | one action | Ask questions, look up threats |
| [Build a chart](#build-a-chart) | no | Make a DNS or security chart by picking from menus |

## Rearranging panels

You can rearrange every tab, and each tab remembers its own layout. Moving a panel on Network changes nothing on DNS. Automate keeps three layouts, one each for the full forms of Make a new network, Set up a branch office and Get a demo ready.

- **Move**: open the ⋯ menu in a panel's header and drag **Move**. Press Escape while dragging to cancel. Without a mouse, Tab to ⋯ and press Enter, Tab to **Move** and press Enter, move with ← and →, then press Enter to keep the new place or Escape to put it back.
- **Resize**: drag a panel's right edge. Press Escape while dragging to keep the old width. When moving with the keyboard, ↑ and ↓ resize.
- **Take a panel off the page**: **Take off the page**, in the same ⋯ menu. Nothing is deleted and no data is lost. The tab just stops showing the panel until you put it back.
- **Arrange panels**: a button above the panels opens a window called "Arrange this page". It lists what is on the page, in the order you see it, and lists separately anything you took off. Drag a row up or down, or use its **Move up** and **Move down** buttons. **Take off the page** and **Put back on the page** hide a panel and bring it back. A panel you put back goes to the *end* of the page, not where it was before, and the window says so. The window also explains all of this in words, for anyone who hasn't used a ⠿ grip before.
- **Saving**: there is no Save button. Every move, resize and hide is saved as soon as you let go, the page tells you it saved, and the layout is still there on your next visit and after a server restart.

**Compare to template** and **Build a chart** are forms, not panels, and so are Automate's jobs. They have no ⠿, ✕, ⓘ or **Arrange panels**. On Compare to template and Build a chart, what you fill in is on the left, and what it produces (a preview, a result or a chart) is on the right, beside the button that made it; on a narrow screen the two stack, form first. On Automate the job list is on the left, and each job's preview sits under its form.

On wide screens, Demo server, and Automate's full forms under **More options**, also have an **On this page** list. It names every panel on the page, and clicking a name jumps to that panel. The panel you are looking at is marked. The list keeps up as the page changes.

You can't add or delete panels. Each tab has a fixed set that comes with the app, and **Take off the page** only hides one. If a panel is missing and you didn't hide it, the service behind it wasn't found on this tenant. The tab says so, in a row that offers to show the panel anyway.

---

## Moving around

**Settings** > **Pages** has three switches. **Product** (on) is the everyday pages and jobs. **Health check** (on) is Daily report, Best practices, Visibility, Compare to template and Protected names. **Demo** (off) is Demo server, Demo sandbox, Get a demo ready, and demo data and examples; it starts on where one of these was already used. A group that is off leaves the menu and the search, its addresses say it is switched off, and the server refuses it, including removing a demo it made: turn Demo back on first. With only Demo on, built demos are listed on Automate with their **Remove**. Changing a switch needs the admin role and applies to everyone using this server.

The app opens on **Overview**. Every page is in the menu down the left side. The everyday jobs, **Overview**, **Automate**, **Daily report** and **Build a chart**, are on top. Below them, the other pages sit in five groups: **Status**, **Inventory**, **Risk**, **Change** and **Ask**. Click a group's name to open or close it, and the app remembers which ones you left open. On a phone the everyday jobs are a bar along the bottom, and every other page is under **All pages** at the top left.

The box at the top takes two kinds of input:

- **Something to look up**: an IP address, a subnet like \`10.0.0.0/24\`, a host name, or one word that reads like a device name, with a digit or a hyphen in it, such as \`printer-02\`. Press Enter to see what Infoblox knows about it. For an IP address, the **Traffic (Kentik)** row also shows what Kentik saw it send and receive in the last hour: its total in and out, then its busiest conversations. That needs a Kentik login saved under ⋯ Settings, Integrations; without one the row says so, and never claims there was no traffic.
- **A question**: anything else. Enter opens the AI and asks it straight away. The **Ask why** links on Overview do the same.

Asking for an address ("give me an address in Dublin") opens Get an IP address on Automate, and asking for a chart opens Build a chart. Before you press Enter, the box tells you where Enter will take you. A network that can't exist, like \`10.0.0.0/33\`, is not searched or sent to the AI; the box says it is not a valid network. Write the size as \`/24\`, not as a mask like \`255.255.255.0\`. Cmd+K (Ctrl+K on Windows) opens the same search from anywhere, and on a phone the Search button does. There, matching page names come first, then matching Automate jobs. The old page names still find their jobs: "provision" finds Make a new network, Set up a branch office and Get a demo ready, and "editor" finds Edit anything else.

## Overview

What is wrong right now, service by service, and the page the app opens on. Refreshes every 30 seconds.

- **Updated** (top right) is when the inventory arrived. Hover or tap it to see how much of the network the page could read: how many subnets and hosts loaded out of the total, and whether the service list was cut short. If the inventory could not be read, it says so in red.
- **Five tiles**, one each for DNS, DHCP, IPAM, Hosts and Security. Each shows the main number and a one-word state: **Needs action** (something critical), **Review** (a warning), **Healthy**, or **Not checked** when a source that would report a problem did not answer. Click a tile to show its detail underneath: for DNS, the last 24 hours of queries per second (the last hour is dashed because it is not finished; hover or tap a point for its value), plus the average time to answer a lookup and the share answered without an error, both over the last 24 hours. For the others it is a bar of how much is affected, with a link to its page.
- **The service board**: one row each for DNS, DHCP, IPAM, Hosts and Security. Each row shows:
  - **The number**, with what it was counted over in its tip, such as "of 334 leases loaded" or "last hour". On a very busy hour, Security says how many of the newest events it counted.
  - **Open issues**, as tags. Hover or tap one to see Critical or Warning, what is wrong, and since when. An issue open longer than a day has a hollow dot, so old problems don't look like a new outage. The tag links to the page where you fix it, and **Ask why** (shown when you point at an issue) opens the AI with a question about it. An issue that belongs to no service is listed under **Other**.
  - **Last 10 days**: a coloured day means an issue still open now was already open that day. Bloxsmith keeps no daily history, so any other past day is an empty outline ("no record"), never a green day.
  - **State**: the service's health from Infoblox when it has one, otherwise the tile's word.

  "none open" means Infoblox answered and found nothing. A source that could not be read says "not checked", never "none". **Hide** folds the board to one line of counts.
- **DNS Query Rate — 24h**: the average queries-per-second trend, with the change since the first hour shown. Under the big number: the average answer time and the share of lookups answered without an error, over the last 24 hours. Either one says "not checked" if it could not be read, and "no readings" if Infoblox had none for that day.
- **License Inventory**: each licence's SKU, state, expiry date and time left. Under 30 days is red, under 90 is amber.

Subnet and host detail lives on [Network](#network) and [Infra](#infra). The service names on the board link there.

## Daily report

The morning check. Also refreshes every 30 seconds.

- **Open Issues**: one count of the things waiting for a decision.
- **Security Today**: threat events from the last hour, up to 50.
- **Top Capacity Risks**: the 10 subnets with the least free space, small links left out.
- **Hosts Needing Attention**: every host that isn't healthy.
- **DNS Zone Issues**: zones with a setup problem.

## Best practices

Checks your Infoblox design against best practices and lists what to fix. It only reads, and changes nothing.

Each check shows one of three results:

- **A problem**, with how serious it is (High, Medium or Low). Open it to see why it matters and which items it affects.
- **Passed**: the whole list was read and nothing was wrong.
- **Couldn't tell**: a list couldn't be read, or came back cut short, or the data can't prove the answer either way. A check never says passed when it couldn't see everything.

The checks:

- **On-prem hosts offline or in error**, from the host list. Infoblox-managed hosts aren't in that list, so they aren't checked.
- **Grid Masters with no HA and no candidate.** Losing such a Grid Master leaves the grid unmanaged until it's rebuilt from backup. A grid is only judged when all of its members are visible in the Portal, because otherwise a candidate could exist that the Portal doesn't show. Those grids are counted under the check instead.
- **DHCP HA groups in Advanced Active/Passive mode.** That mode is deprecated and doesn't support DHCPv6.
- **DDNS update settings.** Shows DDNS fields Portal returns from global DHCP settings, configuration profiles and subnet profiles. It says **Couldn't tell** when a read fails or when those values do not prove the effective inherited setting.
- **Risky DNS records**, four checks, from the records Infoblox already flags (the DNS Record Classification in the Portal). A record with two flags is listed under both checks. Each record shows its full name, type, zone, where it points, and the day it was last looked up, or "no lookup on record" when Infoblox has none. A long list shows the first 50 and says how many more.
  - **Points at something that no longer exists** (Infoblox calls these Dangling), high. Someone else can claim the name it points at and take over your subdomain.
  - **Points at something that doesn't answer** (Abandoned), high. The address or name is there but nothing answers.
  - **Points outside what you manage** (Untrusted), medium. The target isn't in your Infoblox inventory.
  - **Not used in 180 days** (Stale), low. Infoblox only checks this in internal primary zones, and only with the Reporting licence.

The rules come from a colleague's Infoblox CSP tool for Claude, used with his permission.

## Value

Results from Infoblox and Bloxsmith over the last 30 days, on one screen. This page is read-only.

- **Security results — 30 days**: lookups Infoblox blocked (known threats, and lookups stopped by your policy and content rules), with a chart of each day you can read by pointer, tap or arrow keys, domains it caught as zero-day threats before other feeds listed them, and domains it rated suspicious that were later confirmed malicious.
- **Platform performance — 30 days**: how much DNS work your servers did and how well: queries answered, answers from cache, and roaming devices protected. DNS server uptime and DHCP addresses assigned are left out, here and on the printed report, while Infoblox does not offer them.
- **Bloxsmith activity — 30 days**: the jobs Bloxsmith finished on this tenant, by job or page (Automate's recorded builds, Get an IP address, Add a DNS name, Edit anything else, and Site lists), and the items they made in Infoblox. Deletes, and jobs later undone with Remove, are not counted. **Time saved** is an estimate: 10 minutes for each job done by hand in the Infoblox Portal. Jobs are counted in the whole days (UTC) the page names, so this panel and the printed report always match. Jobs recorded before 13 November 2026 have no account on record; they are left out, and the panel says how many. Jobs made on another tenant are not counted, and the panel says how many of those there are too.

A number that could not be read says "not checked", never 0.

**Print report** opens your browser's print window with a one-page monthly report of these numbers, without the app's menus. Choose Save as PDF there to keep a copy.

## Visibility

The findings of the Glean "Visibility Assessment Tech Debt" report, read live from this tenant. It shows 19 findings as counts only, never a dollar value. This page is read-only: opening it, refreshing it and downloading from it change nothing in Infoblox.

- Four tiles at the top add up the findings in each category: **Security risk**, **Exposure**, **Cost** and **Effort**. They count items found, not assets, because one asset can appear in more than one finding. A count that could not be read is left out of its tile, and the tile says how many were not read.
- Under each category is one panel per finding group (High-risk DNS records, Non-compliant assets, Zombie cloud assets, CMDB gaps, Subnet use, Missing DNS records). Each row shows the count and what fixing it brings, such as "Takeover path closed". **Why it matters** and **How to fix it** open a short note.
- **Overlapping cloud DNS zones**, in High-risk DNS records, counts each zone name hosted in two or more clouds once. Uppercase letters and a trailing dot make no difference; several accounts in one cloud do not count as an overlap. Zones with no cloud are left out. An incomplete zone list says **Not read**. Its outcome is "One answer for each name".
- A count Bloxsmith could not read says **Not read**, never 0, with the reason and the Portal screen to read it from. A real 0 is shown in grey.
- The line under each panel says whether its reads came from the Infoblox MCP or the Infoblox API, and why.

The assessment takes up to 25 seconds to read. **Refresh** reads it again and keeps the last result on screen until the new one arrives; if the refresh fails, the last result stays and the page says it was not updated.

**Glean report file** saves the file to upload to the Glean agent; it carries the charts too. **Counts (CSV)** saves the same counts as a spreadsheet with Finding, Count, Where to look and Note columns; an unread count is left blank.

## Network

IP addresses and DHCP in detail.

- **Utilization Distribution**: how many subnets fall in each fullness band.
- **IPAM Spaces — Top Used**: addresses used in each IP space.
- **Overlapping ranges**: address ranges used in more than one IP space, the most spaces first. Click a row to see each space and its own ranges there. Each space name opens that space in the Infoblox Portal in a new tab, and each range opens Edit anything else on Automate with that block or subnet picked. A row is ranges that touch, so two of its spaces need not overlap each other. Read once when the page opens; it changes nothing in Infoblox.
- **Cloud: planned vs built**: pick the IP space that holds your plan, and its subnets are compared with the subnets cloud discovery found, whichever IP space discovery put them in. **Built** is the same network address and the same size; an overlap does not count. **Not built** is a planned subnet no cloud account has, and **Not planned** is a cloud subnet your plan does not have. **Check** marks a planned range found in more than one place. Rows run Built, then Not built, then Not planned, 100 to a page, with a search box. Account shows Unknown when discovery did not record it. Address blocks are not compared. If any subnet or IP space could not be read, it says Incomplete and compares nothing. It changes nothing in Infoblox.
- **DHCP Leases**: a lease table you can filter.
- **DHCP Requests**: how many times devices asked your DHCP servers for an address (DHCP DISCOVER), and how many of those requests got no address, each as a total for today and for the last 30 days (which ends with yesterday). Infoblox counts these every 5 minutes and the panel adds the counts up. If your DHCP servers run in HA pairs, both answer each request, so these counts can be up to twice the devices asking. A number that could not be read says "not checked", and "no readings" means Infoblox had none for that time, or some were missing, so a total would be too low.
- **Subnet table**: the full list, without /29 to /32 links unless you tick **/29–/32 links**. Those small links are nearly always full, so they would bury the real subnets. The ≥90% counts on Overview, Daily and the tile above include them, and clicking one of those counts opens the list with them ticked.
- **Show unused networks**: ticking it lists only networks where nothing but the first and last address is taken (the network and broadcast address). The number next to it counts every network in Infoblox, and the table lists all of them, 50 a page, in address order. Use Next and Previous under the table to move between pages. While it is ticked, the search box, the site list and sorting by column are switched off, because they only work on the networks loaded on this page. Only IPv4 networks of 4 addresses or more are checked. /31, /32 and IPv6 networks report their usage differently, so they are left out.
- **Cloud** column: AWS, Azure or GCP for networks found by cloud discovery, blank for the rest. Point at it to see the Azure subscription and resource group, the GCP project, or the AWS zone and subnet. AWS does not tell Infoblox the account number, so it is not shown.

You can link straight to a view: \`#network?subnet=10.0.0.0\`, \`#network?minUtil=90\`, \`#network?minUtil=90&links=1\`, \`#network?unused=1\`, \`#network?focus=leases\`.

## DNS

Everything about DNS. Refreshes every 30 seconds.

- **DNS Query Rate — 24h** and **Query Volume — 7d**.
- **DNS Answers — 24h**: how your DNS answered over the last 24 hours. The average time to answer, for all lookups, for lookups answered from your own zones, and for lookups your servers had to ask other DNS servers about. Then the share answered from cache, the share that failed (SERVFAIL), the share for names that do not exist (NXDOMAIN), and how many times a second your servers gave up waiting for another server (timeouts). Each number is read on its own: one that could not be read says "not checked" and the rest are still shown. "No readings" means Infoblox had none for that day. These are for all your DNS servers together; Infoblox does not report them per server on every tenant.
- **Failed Lookups**: how many DNS lookups failed, split by why (name not found, server failed, refused, other), and the ten names that failed most. Pick **Today**, **Yesterday**, **This week** or **Last 30 days**; the pick is remembered in this browser. Last 30 days ends with yesterday. Infoblox keeps a separate record of failed lookups for about 3 days, so a window inside the last 3 days is counted from that, and a window going further back is counted from the full query logs. The line at the bottom of the panel says which. A number that could not be read says "not checked", never 0. If Infoblox returns nothing for the window, the panel says "couldn't tell", because either nothing failed or DNS logging sent no data.
- **DNS Zones**: every zone and the view it is in. The **Cloud** column says AWS, Azure or GCP for zones copied in from a cloud, blank for the rest; point at it to see the Azure subscription, the GCP project or the AWS hosted zone.
- **Compare views** (on DNS Zones, when a zone name is in two or more views): pick the zone and two of its views, then **Compare**. It reads every record in both and lists the records only in the first view, only in the second, and those whose value or cache time (TTL) differs. If Infoblox stops answering part-way, it says how many records were read and that the lists may be missing some. It changes nothing.
- **DNS Services**: each DNS service and its state.
- **DNSSEC Health**: which zones with public names (such as .com) are signed. Internal zones, like reverse zones or .local names, are counted apart and not flagged.
- **RPZ Policy Zones**: how many response policy zones there are, and their state.
- **DTC Load-Balanced Names**: names that DNS Traffic Control shares out across servers.

## Security

Threats and exposures. This tab reads several Infoblox feeds, so its panels can load at different speeds. The Triage Inbox comes first, because that is where you act.

- **Triage Inbox**: events waiting for you.
- **Threat Events by hour** and **Threat Feed Activity**.
- **Lookalike Domains**: domains pretending to be yours. Set your own domain from the header.
- **Axur Supplier Risk**: problems Axur found at your suppliers, worst first, one row per supplier.
- **CTEM Exposure**, **Exposures**, **Exposed Surface**, **CTEM Assets**: what of yours can be reached from the internet.
- **Asset Insights** and **Asset Risk**.
- **IQ for Threat Defense** (formerly SOC Insights).

An empty panel means Infoblox returned nothing. It doesn't mean you are safe. Check the panel's note.

### Axur, in four points

Axur is a separate company from Infoblox, with its own subscription and its own key.

- **Where the key goes.** Paste it under ⋯ Settings, where it is encrypted with your Infoblox keys. Setting \`AXUR_API_KEY\` also works, for setups that never open a vault. If both are set, the saved key wins. The key belongs to this installation, so switching Infoblox accounts doesn't change it.
- **What the order means.** Suppliers are sorted by credentials exposed, the only figure that compares fairly between them. Axur's other measures count different things, so the biggest number isn't always the worst problem.
- **What "Types affected" means.** How many kinds of problem a supplier has, not how many problems. It sits beside the ranking but doesn't change it.
- **When there is no number.** A dash means nothing was counted, and the panel says why: no key, a locked vault, an account code it couldn't work out, or a failed read. An empty list says "no suppliers monitored in Axur", which is not the same as "no problems found".

## Infra

Host and service health. Jobs refresh every 15 seconds, the rest every 30 to 60.

- **Tiles** across the top: hosts, not online, degraded, unknown, and discovered assets (opens Assets).
- **Host Inventory**, **Host Status**, **Service Health**.
- **Host Status** also lists each host's CPU and memory use, from the latest reading Infoblox holds, busiest first. A host with no reading says "not checked", never 0%. Under the list are the DNS answer time and timeouts over the last 24 hours. Each one Infoblox reports per host becomes a column, and any host with a reading is listed even if it sent no CPU or memory. One reported only for all hosts together stays on the line.
- **Host Apps**: each on-prem box and how many Infoblox apps it runs.
- **Jobs**: recent job runs.
- **DFP Services**: each DNS forwarding proxy, and its state when Infoblox reports one.

You can link straight to a view: \`#infra?status=offline\`.

## Assets

The list behind the counts. Infra's **Asset Discovery** tile and Security's **Asset Insights** tile tell you how many assets there are. This tab tells you which ones.

- **Tiles** across the top: how many assets, how many are **Unclassified** (assets discovery found but could not name) with their share of the total, and how many types. Click Unclassified to show only those.
- **Asset Inventory**: the asset types, largest first, each with its count, its share and a bar. The biggest show first; **more** opens the rest. Click a type to show only that type, and click it again to clear it. Only the types *your tenant has* are listed, so a type never filters down to nothing.
- **Assets**: the list itself, with name, type, provider, vendor and last seen. Last seen shows how long ago ("8h ago"); point at it for the exact time. Sort on any of the five columns. 50 rows to a page.
- **Row detail**: click a row to see the fields that are too often empty for their own column: OS, IP addresses, MAC addresses, model and location. Only about a quarter of assets have an OS recorded, so a column for it would be mostly blank, but on the asset you picked it is often the first thing you want.
- **Coverage gaps**: devices seen on the network (by DHCP Logs, NIOS Grid or Network Insight) that a tool meant to know every device has never reported. There is one tile for each such tool your account has: Infoblox Endpoint, a security agent (CrowdStrike, SentinelOne, Microsoft Defender), an asset register (ServiceNow) or device management (Intune, Jamf). Click a tile to list exactly the devices it counted, and click it again, or **Show all devices**, to go back. If the server can't be sure of a number, the tile says **couldn't count** instead of guessing. Cloud sources such as AWS, Azure and GCP aren't compared, because their assets aren't devices on your network. If your account has no such tool, the panel says there is nothing to compare.
- **Discovery connections**: each discovery connection (AWS, Azure, GCP, Active Directory and so on) with its type, a status word (**Failing**, **Partly working**, **Syncing**, **Working** or **Turned off**), how long ago it last synced, and its message. Failing ones come first. A long message is cut short; click it to read all of it. Working and turned-off connections wait behind the button under the list. This panel only reads; nothing on it changes a connection.

Search looks at the asset **name** and ignores upper and lower case. It searches every asset on the server, not just the page on screen. Searching from page 4 of 48 searches all 48 pages and takes you to page 1 of the results.

Type an **IP address** (IPv4 or IPv6) or a **MAC address** instead, and the search finds the devices that carry it, with **Seen by** showing which sources reported each one. MAC addresses can be written with colons, dashes or dots, in upper or lower case. This search asks Infoblox's asset search, which only knows devices synced in the **last 7 days**, so a device that has been off the network longer than that is not found, and the page says "No device with that address was seen in the last 7 days". The type filter does not apply to an address search.

The server does the searching, filtering, sorting and paging. Your browser is never sent 2,000 or more assets just to show you 50.

**This tab doesn't refresh on a timer, on purpose.** The other read-only tabs refresh themselves because what they watch changes minute to minute. The asset list only changes when a discovery sync runs, so a timer would fetch the same rows again and again. It would also move the table while you were halfway down page 4, which is the one time a table must stay still. Press **Refresh** to ask the server to read the list again. The server keeps its own short cache, so two refreshes close together can return the same rows.

A panel that says **unavailable** couldn't be read, and it names the reason. A list that is really empty says so in different words. The two never look the same, so an empty table here means your filter matched nothing. The total works the same way: if the count fails but the list loads, the total shows as unavailable, because a wrong total is worse than none.

### Why is a device missing?

A colleague's testing in October 2026, syncing a demo company's devices from nine vendors into Infoblox, found these reasons a device can be missing or look wrong. They are Infoblox or vendor behaviour, not something this app does. He reported them to Infoblox as bugs, so some may since be fixed:

- **Only managed devices seen in the last 7 days are listed** by the address search. A device Infoblox took in but marked unmanaged never comes back from it. In that testing 137 demo devices were marked unmanaged, and the reason wasn't found.
- **CrowdStrike labels Windows servers as workstations**, so they show under the wrong type.
- **CrowdStrike can show the location as "Unassigned"**, even when ServiceNow or the network knows the site.
- **ServiceNow location needs a custom field called \`u_region\`.** A ServiceNow without it never gives a device a location, even when the city and country are filled in. Windows servers from ServiceNow weren't mapped at all in that testing, while Linux servers were.
- **Very large Intune fleets can time out.** About 88,000 devices hit a one-hour limit and only 50,000 arrived, even with Intune syncing on its own. Jamf, syncing at the same moment as Intune, failed too, and worked when synced on its own.
- **A device's stored detail can lag a sync by hours.** In that testing, one device synced at 13:11 still showed its 08:12 detail until about 14:40.

## Incidents

The IQ for Threat Defense action queue. Refreshes every 20 seconds.

- **Severity Counts**: at the top, how many of the loaded incidents are critical, high, medium and low. Click one to show only that level in the list.
- **Categories**: click a category to show only its incidents in the list.
- **Triage**: the incident list. Click a row for the detail. Tick **Seen** on the ones you've dealt with. This browser remembers your ticks for 14 days, so a reload doesn't undo them.
- **IQ Actions**: actions from Infoblox IQ for Threat Defense, with the detail of each one. Each says whether it is open or resolved, open ones first. **Resolve** closes an open one; **Reopen** on a resolved one shows when you point at its row.
- **Action volume**: actions per day.

## Audit

Who changed what. The Audit Log comes first, with the Activity Summary beside it on wide screens.

- **Audit Log**: actions taken *through Bloxsmith*, from this app's own log. Each entry carries a hash of the one before it and an HMAC signature made with a key kept outside the log's folder, and a separately sealed count says how many entries there should be. The box at the top of the page shows the result of checking all this. It says the log is intact, or tampered with (naming the entry where it broke **and why**: a forged entry, missing entries at the end, or a changed seal), or that it could not be verified (**with the reason**: a file that can't be read, or a key this copy of the app doesn't have). A check that fails to run says "Not verified", never "Intact", because a broken check must not look like a clean result. A lost or replaced key also gives "Not verified", never "Tampered". The log may be fine, the app just can't check it, and saying otherwise would accuse someone with no evidence. What the key does and doesn't protect against is in [DEPLOYMENT.md](DEPLOYMENT.md#the-audit-chains-key). The panel loads the newest 2,000 entries. If the log is longer, a line says how many are shown, and **Load older** fetches the ones before. The filter box only searches what has loaded. Nightly update checks that found nothing to install share one line, such as "30 nightly checks, nothing new"; click it to list them. Failed checks and real updates keep their own rows, filtering lists every match, and the counts still include every entry.
- **Activity Summary**: recent event counts.
- **CSP Portal Audit**: activity in the Infoblox Portal itself, from the Portal's audit log. Changes made outside Bloxsmith show up here, not in the Bloxsmith log. It loads the latest activity as soon as you open the tab, and the search box filters that list. You don't have to search before anything appears.

There are two logs on purpose: one records what this app did, the other what everything else did.

---

## Changes

What changed in the Portal in the last 24 hours. It reads the same Portal audit log as the Audit tab's Portal panel, limited to one day and grouped by what was changed.

- **Worth a look**: four questions about the changes people made that day: anything deleted, any failed changes, changes made out of hours, and anyone new making changes. Automated accounts, meaning services and devices, are left out, and these four counts come from their own read, so they cover the whole 24 hours even when the list below does not. Each question gets an answer, None, or Unknown when the data can't tell. Someone counts as new if they made changes in the later half of the 24 hours and none in the earlier half. There is no history before that to check.
- **Changed objects**: the changes grouped by the object they touched, newest group first, by people and automated accounts alike. Deletions and failures are red. A line above the list says how many of the changes shown are automated, such as "434 of these 500 are automated".

The list shows at most the 500 latest changes from the last 24 hours, so on a busy day the oldest are left out. When that happens the list says so, and the box at the top shows how far back the list really reaches instead of "Last 24 hours". The four counts look through up to 10,000 changes, leaving out known automated account names first, and count at most the 500 newest by people. When that was not enough to reach the start of the 24 hours, a note under them says so, a count reads "6+", and a count that would be 0 reads Unknown.

---

## Automate

**Writes to Infoblox.** Every job that makes, changes or removes something, in one list down the left:

- **Make**: Get an IP address, Add a DNS name, Make a new network, Set up a branch office, Get a demo ready.
- **Change or remove**: Give back an address, Change a DNS record, Edit anything else.
- **What was made**: Made with Bloxsmith, which opens [its own page](#made-with-bloxsmith).

Pick a job, answer its questions, and press **Preview** to see what will happen. Nothing changes until you press the button under the preview. The job you are on is marked in the list, and its name is read out when you pick it. Jobs you looked at keep what you typed while you look at another. On a phone the list folds away: the page shows the job you are on and **Pick another job**, which opens the list.

**Examples, in demo mode.** With **Demos and practice** picked, each job that can act only on your demo data shows **Show 3 examples, in your demo data** above its form, folded shut. Each example is a name and a line on what it shows. Clicking one fills the form the same way a link does, so the form starts afresh: anything typed in it is replaced and any earlier preview is gone. Press **Preview**, then the job's own button; nothing changes before that. If your demo data is not set up, or is only partly made, the list says so and offers **Set up demo data** instead.

| Job | Its three examples |
|---|---|
| Get an IP address | printer-02; three addresses at once, the first named lab-cam-01; voip-desk-7, locked to one MAC address |
| Add a DNS name | www pointing at an address in your demo network; intranet as another name for www; a text record named notes |
| Make a new network | guest-wifi for 62 devices; lab-cameras for 14; voice for 30, each the next free network in your demo address block |
| Give back an address | Finds printer-02, lab-cam-01 or voip-desk-7 from the examples above |
| Change a DNS record | Finds www, intranet or notes from the examples above |
| Edit anything else | A DHCP range in the top half of your demo network; a DNS zone under your demo zone; your demo zone itself, to change its comment or tags |

Set up a branch office and Get a demo ready have no examples, because their site templates make a DNS zone outside your demo data. With **My real network** picked, none of this shows.

Get an address, Provision and the Editor used to be pages of their own. Since 1 December 2026 they are jobs here, and their old links still work: \`#selfservice\` opens Get an IP address, \`#selfservice?task=record\` Add a DNS name, \`?task=records\` Change a DNS record and \`?task=addresses\` Give back an address; \`#provision\` opens Make a new network with **More options** open; and \`#editor?…\` opens Edit anything else. Each keeps what the link filled in.

| Job | What it asks | What it makes |
|---|---|---|
| Get an IP address | An IP space, a network, how many, and a name. Under **More options**: an address block, **Lock to one device (MAC address)** and **Also give it a DNS name** | The next free addresses in that network, a DHCP reservation for one device, or an address with its DNS name |
| Add a DNS name | A zone, the name, the kind of record and what it points to. Under **More options**: a TTL | One DNS record |
| Make a new network | An IP space, an address block, a size and a name. **More options** opens the full form | The next free network of that size in the block |
| Set up a branch office | A site template, a site name and an IP space. **More options** opens the full form | The template's networks, DHCP ranges, DNS zone and hosts |
| Get a demo ready | An IP space, the customer or call name, a region, and whether to include a demo server. **More options** opens the full form | A site from the region's lab template, five sample DNS names (www, mail, app, vpn, files) and, if picked, a demo DNS server |
| Give back an address | An IP space and a network | Nothing; releases the address you pick |
| Change a DNS record | A zone | Nothing new; changes or deletes the record you pick |
| Edit anything else | What kind of item, and which one | Creates, changes or deletes one DNS zone, network, address block, DHCP range, host or set of site tags |

**Networks for a cloud.** Make a new network asks what the network is for: None, AWS, Azure or Google Cloud. Each cloud keeps a few addresses of every network for itself, counted from the network's first address. AWS keeps the next three (router, DNS, future use), Azure the next three (gateway and two for DNS), and Google Cloud the next one (gateway) and the second-to-last. For 10.0.0.32/28 that is .33, .34 and .35 on AWS, and .33 and .46 on Google Cloud. Preview lists them and how many addresses that leaves for devices. Build makes the network first, then reserves each of those addresses in Infoblox with a comment such as "Kept by AWS: router", so nobody hands one out by mistake. AWS does not allow a network smaller than /28 (16 addresses), so with AWS picked the smallest size is /28. If an address cannot be reserved, the network is still made and kept, and the message names each address that was not held so you can reserve it by hand. Remove deletes the reserved addresses first, then the network. None works as before and reserves nothing. The Ansible and Terraform copies make only the network, not the reservations.

**Run it from Ansible.** After Preview, Get an IP address (one address, nothing under More options), Add a DNS name (no TTL or reverse record) and Make a new network show **Run this from Ansible instead**. It holds the same change as a playbook for Infoblox's \`infoblox.universal_ddi\` collection, with a button to copy it and a **Download ready to run** button. The download is one file, \`run-ansible.sh\`. In Terminal, go to the folder it was saved in and type \`sh run-ansible.sh\`. It makes a new folder named after the job and the time, puts \`playbook.yml\` in it, installs the Infoblox collection if it is missing, and asks for your API key without showing it (or uses \`INFOBLOX_PORTAL_KEY\` if you set it). The key is never saved in a file. It runs the playbook in check mode first, which changes nothing, then asks you to type yes before making the change. It uses the Infoblox Portal this Bloxsmith is connected to, unless \`INFOBLOX_PORTAL_URL\` is set. If Ansible is not installed, it says how to install it and stops. A change made from the playbook is not listed in Made with Bloxsmith. The branch office and demo jobs have no playbook, because they are many steps and a demo server uses Terraform.

**Run it from Terraform.** The same three jobs also show **Run this from Terraform instead**, with a **Copy as Terraform** button. It holds the change as a \`main.tf\` for Infoblox's \`infobloxopen/bloxone\` Terraform provider. **Download ready to run** saves one file, \`run-terraform.sh\`; run it with \`sh run-terraform.sh\`. It makes a new folder, puts \`main.tf\` in it, asks for your API key the same way, and runs \`terraform init\` and \`terraform plan\`, which only shows what would change. Then \`terraform apply\` shows the plan again and changes nothing until you type yes. It uses OpenTofu (\`tofu\`) if Terraform is not installed, and says how to install Terraform if neither is. Terraform keeps the one address or network it made: running apply again does not take another. A change made this way is not listed in Made with Bloxsmith. The branch office and demo jobs have no Terraform file either.

**Demo servers.** Get a demo ready builds the demo server with the settings saved on the Demo server page, including its join token. It takes about 15 minutes and keeps going if you close the page; **Made with Bloxsmith on this page** shows how far it got. If the server never joins the Infoblox Portal, the join token may have expired: paste a new one on the Demo server page, then remove the demo and build it again. Demo servers made on the Demo server page are listed on Made with Bloxsmith, and are removed only when you press Remove.

To look something up, use the search box at the top of every page. It changes nothing.

**Describe a job**, the first row of the job list, takes one sentence, such as "set up a lab in Austin and a demo for acme-bank". Bloxsmith's AI suggests which jobs match and fills in the answers it can find in the sentence. Press **Plan it**. It never builds anything: press **Open this job** on each one, check the answers, then Preview and Build as usual. IP spaces, networks and zones are never taken from the sentence; you pick those in the form. Anything the AI could not match is listed under "Not planned". It uses the same AI key and daily token count as the Ask AI page.

**IP space order.** The best places to build come first in the IP space list, and the first one is picked for you when it is yours. Spaces you have built in before come first, then spaces named for the person signed in, then the spaces with the most free addresses. The reason is shown beside each name. You can pick any space from the list. A list of nine or more is one box: click it or type in it, and the list under it narrows as you type. The arrow keys move through the list, Enter picks, and Escape puts back what was chosen.

**Your own demo data.** People who share one Infoblox account each get their own place to build examples, so nobody overwrites anyone else's. It is named after the login of the person the API key belongs to (the part of the email before the @): an IP space and a DNS view called \`bloxsmith-demo-<login>\`, a zone \`<login>.bloxsmith-demo.test.\` and a reverse zone \`250.10.in-addr.arpa.\` in that view (so a reverse (PTR) record for a demo address has somewhere to go), and, in that space, an address block 10.250.0.0/16 holding an example network 10.250.1.0/24. A login with characters Infoblox names cannot hold, such as a dot, gets dashes and a short code on the end, so \`john.smith\` and \`john_smith\` never share. **Set up** previews what is missing, then makes only that, and is safe to press again: it finds what is already there and never makes a second copy. If it stops partway, it says what is missing, and pressing it again finishes the job. What it makes is one entry on Made with Bloxsmith. **Remove** lists everything it would delete, including the records and addresses inside your zones and network, then deletes them, the zones, the network, the address block, the view and the space, in that order. It never deletes anything that is not yours: a space or view that still holds something else is left and named. When Bloxsmith cannot tell who the API key belongs to, it makes nothing. The Demo server page builds in the same IP space. Behind the page: \`GET /api/demo-data\` reports it, \`POST /api/demo-data\` sets it up, and \`POST /api/demo-data/remove\` removes it. Each previews with \`{"dry": true}\`, and the real run needs the preview's code (\`{"dry": false, "confirm": "<code from the preview>"}\`). Both wait while a demo server is being built or removed. Remove also finds parts made for you whose IDs were never recorded, by their name and owner tag.

**Made with Bloxsmith on this page** shows the newest three items built here that are still in this account, each with **Delete**. Above them are jobs still building or removing, and jobs that failed and still left something to remove, with their status, error and **Remove**. A failed job that left nothing behind, and a job made on another Infoblox account, are not pinned here; they are on Made with Bloxsmith. **See everything made** opens Made with Bloxsmith, which has **Remove** for every job. **Remove** first lists what is still there, then **Delete these** deletes exactly those items and nothing else. Bloxsmith keeps the exact Infoblox ID of everything it builds here, so Remove never touches anything it did not make. If an item cannot be deleted, the change says so, and Remove again retries only what is left. Remove works only on the Infoblox account the change was made on. On any other account, when the account was not recorded (changes before 13 November 2026), or when Bloxsmith cannot tell which account is in use, Remove is off and the row says why. A demo server made before its account was recorded can still be removed on any account Bloxsmith can identify, so it is never stranded. If an Automate change with no recorded account still has its demo server, the row points to **Tear down** on the Demo server page.

Deleting a network or a DNS zone in Infoblox also deletes everything inside it. So Remove keeps a network that now holds addresses or DHCP ranges this change did not make, and a zone that holds records this change did not make, and says so. Remove those first, then press Remove again. A DNS zone that was already there before a branch office or demo was built is never removed.

Changes made with the full forms under **More options**, and on the Demo server page, are not in this list and cannot be removed from it. Tear them down from the same form: **Tear down this site** or **Tear down demo**.

### Get an IP address

Take the next free address, or several, from a subnet.

1. Pick **IP space** (yours first), then **subnet**. An address block, to narrow the subnets, is under **More options**. To narrow a long list, type part of a name or address in its box. Leave the subnet on **Any network with room** to use the one with the most free addresses.
2. Set how many addresses you want, and a name if you want one.
3. **More options** holds the address block and the two choices below. It opens by itself when a link fills one in.
4. To give a single address a DNS name too, tick **Also give it a DNS name** and pick the zone. Only forward zones are listed. The Name you typed becomes the DNS name, for example \`printer-3.example.com\`. The preview then offers the reverse (PTR) record as a line you can tick. Infoblox makes it only when a reverse zone covers the address, so Preview checks first: with no reverse zone, the line says so and cannot be ticked, and when the check could not run, it says that too. If the DNS record cannot be made, the address is handed back.
5. To keep a single address for one device, tick **Lock to one device (MAC address)** and type the device's MAC address, such as \`aa:bb:cc:dd:ee:ff\`. DHCP then gives that address to that device only. Preview refuses a device that already has a reservation. The button under the preview takes the exact address it showed; if someone took it meanwhile, nothing is made and you preview again. With a DNS name as well, the reservation is made first, and it stays even if the DNS record fails.
6. **Preview** lists each change: the address it would take (or reserve), and the DNS name and reverse record when asked for. Untick the DNS name to leave it out. The button counts the ticked lines, and it takes the addresses and names the one you got.

### Add a DNS name

Add a record to a zone you already have.

1. Pick the **zone** and record **type**. The common types (A, AAAA, CNAME, TXT) come first; MX, SRV, PTR, NS and CAA are under **More types**. The zone list shows forward zones, or only reverse zones when the type is PTR. Type in its box to find a zone.
2. Fill in the **name** (\`@\` for the zone itself) and the **value**. A TTL is under **More options** if you want one.
3. **Preview** sends it to the server to check and lists the record it would make. If the same record (same name, type and value) is already there, it says so and nothing is created.
4. For an A or AAAA record, the preview offers the matching reverse (PTR) record as a line you can tick. Infoblox makes it only if a reverse zone covers the address, so with none the line says so and cannot be ticked. **Make this change** (or **Make these 2 changes**) writes it.

The preview shows the record the way the *server* read it, which is often not how you typed it. For example, an SRV value of \`10 5 5060 sip.example.com\` comes back split into priority, weight, port and target. It is worth a look.

### More options on Make a new network, Set up a branch office and Get a demo ready

**More options** swaps the short form for the full one, which starts with what you typed. **Fewer options** goes back. The full forms use the [Preview and Apply flow](#the-write-flow) and show progress line by line as the plan runs. Your role is shown at the top right (\`VIEWER\`, \`OPERATOR\` or \`ADMIN\`). Live teardown needs admin.

#### Make a new network

Make one subnet inside an address block you already have.

1. Pick an **IP space**, then a **block** inside it. Spaces you built in before, or named for you, are listed first, and the top one is picked for you.
2. Set the **Size** (the prefix, such as \`24\` for 256 addresses; the size in addresses is shown under it), a **name**, and a comment if you want one.
3. Tick **Create matching DNS zone** if you want one.
4. Press **Preview** to see the plan without writing anything. Then press the button under it.

When it works you get the new subnet's ID and address.

#### Set up a branch office

Build a whole site from a template in your template library in one run: address block, DNS zone, subnets, DHCP ranges and hosts.

1. Pick a **template**. Only site templates are listed, by a plain name such as "Americas lab"; the file name is shown under the list. You can choose a different **IP space** from the one the template uses.
2. Press **Preview**, read the plan, then press the button under it.
3. If the site already exists, the run says *skipped* and why, instead of making a second copy.

**Tear down this site** deletes what that template built, for good. Preview it first like anything else. The live run needs admin and the site name typed in to confirm.

If the template list is empty, no templates are installed. The release download and the container image include them.

#### Get a demo ready

Builds a full demo network in the regions you tick (AMER, EMEA, APAC) from the template library, all at once. Each region lists the sites it will build. Made for demos and lab tenants. You can also tick AWS, Azure and Google Cloud, which start unticked: each builds that cloud's demo sites in its own address block, and keeps hosts and DHCP ranges off the addresses the cloud keeps for itself.

Progress for each template adds up as \`done/total\`, and each failure is listed. The last message says what happened, not just that the run ended. A clean run says "Demo data made." A mixed one says "Demo data partly made — *X* of *N* succeeded, *Y* failed". A run where nothing worked says "Demo data failed — 0 of *N* template(s) succeeded".

**Tear down demo** deletes the demo sites for the ticked regions in the chosen space: each site's DNS zone, DHCP ranges, reverse zones, networks and hosts. Nothing else is touched. The live run needs admin and \`DELETE\` typed in to confirm.

> Do not point Demo data at a production tenant. It writes many objects quickly, and teardown is the only way back.

### Give back an address

Give an address back so it can be used again.

Pick an **IP space**, then a **subnet**, to list its addresses. Find one by its full IP address or by a word in its comment, or press **Show 200 more**. **Release** works like Delete when changing records. It opens a confirm box naming the address, with a red **Confirm release** button and **Cancel**.

### Change a DNS record

Edit or delete a record that is already in a zone.

Choose **Forward zones** or **Reverse zones**, then pick a **zone** (type in the box to find one by name). The list shows the first 200 records; type in **Find a record** to search by name or value, or press **Show 200 more**. Press **Edit** on any row you can change. Record types that can't be changed are marked, and have no Edit or Delete. Change the value, TTL or comment and press **Preview**, which checks it on the server just like the create form. **Update** reads the record again just before writing and compares it with the copy the preview used. If they differ, Update stops with "record changed since you previewed — preview again", so it never overwrites a change someone else made.

**Delete** opens a confirm box that names the exact record as it is right now (\`<type> <name> -> <value>\`), with a red **Confirm delete** button and **Cancel**. The box stays until you choose. If the record can't be re-checked, or someone else already removed it, no box opens and the page says why.

### Edit anything else

Create, update and delete single items directly. It is the blunt tool, so use the other jobs when they can do it.

It handles six object types: DNS Zone, Subnet, Address Block, DHCP Range, Host, and Tags (set the site tags on an address block).

**To change or delete one, find it first.** Type part of its name, address or comment in **Change or delete an existing…** and pick it from the list. The form fills with what it has now, and a Delete button appears. **Update** sends only the fields you changed, so it never overwrites someone else's newer edit to a field you left alone. Address blocks can only be deleted here, so picking one only fills in its ID.

- Leave the search and the ID box empty and the form **creates** a new object.
- You can still paste an object's ID into the ID box instead.

**Then:** press **Preview** to see the exact request it will send. If it is right, press **Make this change**. See [the write flow](#the-write-flow).

**Delete** is separate and doesn't go through preview. It opens a confirm box with a red **Permanently delete** button and **Cancel**, and the box stays until you choose. Delete can't be undone.

Other pages open this job with the form filled in, using a link such as \`#automate?job=edit&type=subnet&id=abc123\`.

> Subnets and address blocks made here belong to no site template, so Compare to template will list them as extra.

## Compare to template

**Read-only.** Compares a site template with what is really in Infoblox.

1. Pick a **template**. You can choose a different **IP space** from the one the template uses.
2. Press **Compare**.

Changing the template or the IP space clears the last result.

The result is either \`✓ Matches the template\` or a count of differences, grouped by kind, worst first. Each difference is marked:

- **missing**: the template has it and Infoblox doesn't.
- **changed**: it exists, but a value is different from the template.
- **extra**: it is in Infoblox but not in the template.

Compare to template never fixes anything. To close a gap, provision the site again (missing), or edit or delete the object (changed, extra).

## Site lists

**Writes to Infoblox.** Puts a list of websites into a security policy, with the action you pick. It uses the [Preview and Apply flow](#the-write-flow).

1. Pick where the sites come from:
   - **Top sites**: type how many from the top (up to 50,000) and press **Get both lists**. The page gets two lists and compares them: Infoblox's InfoRank list of the most popular sites on the internet (updated daily; the page says which day), and your network's busiest sites, the sites looked up most here in the last 7 days. Names are counted by site, so www.google.com and mail.google.com both count for google.com. It shows how many are on both lists, only on InfoRank and only on your network; open each to see the sites. Then pick which go in: InfoRank's, your network's, only those on both, or those on either. If one list cannot be read, you can still use the other.
   - **A CSV file**: one site per row, in the first column. A header row is skipped.
   - **Paste them in**: one per line, or separated by commas.
   Anything that is not a site name is listed and left out.
   **Sites never to add** holds sites to leave out whatever the source, kept for this tenant. Press **Save never-add list** after changing it; saving works on read-only tenants too. The box stays off until the saved list has loaded, because Save replaces the whole list. If you switched accounts in another browser tab, Save is refused and asks you to reload the page. A site is also left out when it is under a never-add site, or would cover one: google.com is left out if www.google.com is on the list, because a list entry covers the names under it. The page says how many are left out, and so does the preview.
2. Pick the list: **Make a new list** and name it, or **Add to a list I have**. Adding never removes what the list already holds.
3. Pick the **policy**, what it does with the sites (**Block**, **Allow**, **Log only**, **Redirect**, **Block without logging** or **Redirect without logging**), and where the rule goes. Rules are checked from the top, so a rule higher up wins.
4. **Preview** lists what will change (the list, and the policy's new rule) and shows the policy's rules in their new order, with the new one marked. It also warns when the list is used by other policies, because new sites take effect there too.
   Preview also checks every site about to be added against Infoblox's threat data, 100 at a time. A site listed as a threat is shown with its threat type and level and left out; tick **Add anyway** and preview again to put it in. If the check cannot look sites up, they are left out too and the preview says why; tick **Add them without the check** to add them anyway. **Add to policy** checks again, and if the answer changed since the preview, nothing is written and you preview again.
5. The button under the preview, such as **Make these 2 changes**, makes the change.

Some things are refused before anything changes: a new list name that is already taken, and a policy that already uses the list with a different action. If the policy already uses the list with the same action, only the list gets the new sites.

**Sites in this list** appears under the form once you pick a list under **Add to a list I have**. It lists the list's sites, 100 at a time, with a search box when there are more. **Delete** takes one site out of the list after one check, the same check as on [Made with Bloxsmith](#made-with-bloxsmith): a site in a list Bloxsmith made says "In a list Bloxsmith made", any other asks "Are you sure?". The change takes effect in every policy that uses the list. Afterwards Bloxsmith reads the list back to see the site went.

**Daily proposals** keeps a list in step with the top sites. Set the form up with **Top sites**, a list under **Add to a list I have** and a policy, then press **Propose changes to (list) every day**. Once a day, while Bloxsmith is running, it works out which of the top sites the list is missing, and which sites it added earlier have left the top. It never proposes dropping a site it did not add. Sites on the never-add list are left out, and so are sites the threat check flags or cannot look up; the proposal names them, and you can add one with the form. A waiting proposal shows here and on **Overview**, under Security. Nothing changes until you press **Preview** and then the button under the list of changes. **Stop** turns a list's daily proposal off. Turning it on or off works on read-only tenants; approving does not.

If someone changes the policy between your Preview and the button under it, nothing is written to the policy and you preview again. After the change, the page reads the policy back and tells you if any rule it had before is missing.

## Protected names

Checks the workbook's risky DNS names, such as **wpad**, against the selected Portal account. It only reads; nothing changes.

There is one line per name. Open a line to see where it was found (DNS system, view, zone and value), the DHCP places that name it, and what to do next. **Only names found** is on to start with. Names that could not be checked stay on the list either way. Search and the DNS system list work on what has already been read. **Check again** reads everything afresh.

Each answer is one of these:

- **Found**: a DNS record, or a configured DHCP option, uses the name.
- **Not found**: it was checked and nothing uses it.
- **Not checked by this screen**: the workbook row is a description, a wildcard, a placeholder or a full hostname.
- **Could not check**: a read failed. These names are never counted as clear.

Records are read from every zone except reverse zones. Wildcard records have their own line.

DHCP loads after DNS and can take a minute or more on a large account. A complete answer is kept for 10 minutes. It covers global settings, server profiles, option groups, IP spaces, address blocks, subnets, ranges and fixed addresses, and shows each option where it is set. When you pick one DNS system, a DHCP setting that belongs to none (global settings, and profiles and option groups not imported from a Grid) stays on the list marked account-wide. It does not count towards a Grid's totals. Option 252 counts for **wpad**. Options 15, 42, 66, 67, 119 and 150 count when a hostname in the value starts with a listed name. It shows what is configured, not what each device received.

NIOS RPZ rules cannot be checked here. A configured block rule does not prove that a lookup is blocked. The A to F codes are the workbook's mitigation codes. See [Demo sandbox](#demo-sandbox) to try the blocking steps with sample objects.

## Demo sandbox

This is a separate page from the production search. It uses sample objects only and labels every check as sample data. **Create sample conflict** plants a fake WPAD record, **Run demo check** shows it in the report, and **Reset demo data** removes only the sample objects created by the demo. Preview and Apply demonstrate a Universal DDI policy change inside the sandbox; none of these actions changes a customer account.

## Made with Bloxsmith

**Writes to Infoblox.** Lists everything Bloxsmith made and deleted, newest first, and deletes what you pick.

- **What Bloxsmith made and deleted**: every change from Automate and Site lists, and every delete, one line per thing. The top line counts them: **N still there · M deleted · K made in all**. Under it are a search box (it matches names), **Still there / Deleted / All** (it opens on Still there), a kind filter that lists only kinds in the data, and a sort (newest first, oldest first, name, kind). Things sit under headings that open and close: by day when sorted by date, by kind when sorted by kind, one list when sorted by name. The first heading is open; each says how many things it holds and how many are still there. A line shows the name, its date and where it was made, its kind, **Still there** or **Deleted**, and **Delete** while it is still there. A delete shows on the line of the thing it deleted; a delete that matches nothing listed has a **Deleted** line of its own. Nothing is hidden: **Deleted** and **All** show everything. An Automate job has a line of its own at the head of its things in each group, with **Remove**, which lists what is still there and then removes the whole job; see [Automate](#automate). Demo servers made on the Demo server page are listed below, with the same Remove.
- **Made with Bloxsmith on this page**, on Automate and Site lists: the newest three items made there that are still in this account. Deleted items and items from another account are left out. **See everything made** opens this page.
- **Delete something else**: pick what kind of item, type a name (or the full address for an IP address), and press **Find**. Up to 25 matches show.

Address blocks can be deleted here too, once they are empty (owner, 9 December 2026; before that Bloxsmith made them but could not delete them). IP spaces and DNS views can be deleted here too, once they are empty (owner, 9 December 2026: "if bloxsmith creates it, can delete"). Policies still cannot: a row of a kind with no Delete says "Bloxsmith cannot delete this kind here. Remove it in Infoblox."

Every **Delete** asks once before it deletes. The question says either **Made by Bloxsmith on (date). Safe to delete.**, **Made by Bloxsmith, but it has changed since. Are you sure?**, or **Not made by Bloxsmith. Are you sure?** Only **Delete it** deletes.

In the list, **Delete** shows only on items recorded on the account in use now.

**Undo all (n)** sits on the count line and shows how many items are still there on this account; it is hidden when none are. It checks every one of them, newest first, with the same check each **Delete** uses, and shows one summary: first how many will be deleted, stay or are already gone, then each item by name (never by its id; an item with no saved name says so). What stays shows in the warning colour with the reason; what is already gone is folded into one line (**2 already gone**) that opens. **Delete n items** is the one confirmation; deleting cannot be undone in the Grid, and the summary names the items that are in the Grid. Then each item is deleted on its own, one at a time, and each result is listed. Before each delete the item is checked again: if it changed since the summary, or Infoblox gave no answer, it is not deleted and says so. **Try the failed one again** checks first, so it never deletes a replacement. If write access is switched off or the account changes mid-run, the rest are skipped. When it finishes the panel says **Done: n deleted** (and how many failed), and that the list has not been refreshed yet. **Refresh the list** reloads it so the deleted items show as **Deleted**; **Close** reloads it too. On a read-only account the summary shows but the final button is off. Whole-job **Remove** and demo servers are not part of Undo all; demo servers keep their own **Delete**, and the page says when any are left.

Some deletes are refused, and the page says why:
- a DNS or IP item Bloxsmith made on another Infoblox account
- a DNS or IP item from before Bloxsmith recorded the account (13 November 2026), when it is not found on the account in use now
- a site in a list, when Bloxsmith made it but did not record the account
- a custom list a policy still uses (delete its rule first)
- a network or zone that holds things Bloxsmith did not make
- an address block that still holds anything: networks, other address blocks, addresses, DHCP ranges or reverse DNS zones, whoever made them. The check says how many of each. Delete those first (Bloxsmith's own too), then try again. A block that Bloxsmith cannot check, such as an IPv6 block, is refused rather than guessed. Undo all shows such a block as **Stays**, with "Then run Undo all again.", and deletes it on the next run once its networks are gone The refused Delete also lists what is inside (up to 10 items, then "And N more"), each with **Made by Bloxsmith** or **Not made by Bloxsmith** and its own **Delete**, which opens that item's own check and one confirmation. Only networks, address blocks, addresses, DHCP ranges and DNS zones are listed; anything else is counted in the sentence but not listed. When the contents could not be read, nothing is listed. After you delete something inside, the check runs again, so the block, space or view offers **Delete it** once it is empty. When the list is complete (nothing past "And N more", nothing counted but not listable), the refused box also has **Delete what is inside, then this IP space / DNS view / address block**. It checks every item and the container afresh and shows one confirmation listing all of them in delete order (addresses, ranges, networks, address blocks with the longer prefix first, zones, then the container last), each marked Made or Not made by Bloxsmith, with "N of these were not made by Bloxsmith. Deleting cannot be undone in Infoblox." **Delete N items** then deletes one at a time, each with its own server check and code; access and the account are read again before each. The first failure stops the run, keeps the results on screen with the exact reason on that item, and offers **Try the rest again** (which checks first), **Refresh the list** and **Close**. It does not run while Undo all runs in another tab. Nothing is deleted that the confirmation did not list. A refused or failed single Delete keeps its box open with the reason and is never reloaded away.
- an IP space that still holds anything (address blocks, networks, DHCP ranges or addresses), or a DNS view that still holds zones or forward zones, whoever made them. The check says how many of each (50 or more when it stops counting), and is made again just before the delete. Delete those first, then try again. When Bloxsmith cannot read what is inside, it refuses rather than call it empty. Undo all shows such a space, view or block as **Stays: it still holds ...**, with the same list of what is inside and a Delete on each, then "Delete what is inside, then run Undo all again." Undo all itself never deletes what is inside a Stays item.
- a policy changed by someone else since you pressed Delete (press Delete again to check it afresh)

What Bloxsmith makes carries the tag **made_by=bloxsmith** in Infoblox, where the item allows tags. Custom lists say "Made by Bloxsmith" in their description instead. The tag is only a label: Bloxsmith decides what it made from its own record of each item's exact ID, because Infoblox can copy tags down from a parent. Items made on Get an address (now Get an IP address and Add a DNS name on Automate) and Site lists before 13 November 2026 are not in that record.

On a read-only tenant, **Delete** still shows the question, and **Delete it** is off.

## Demo server

**Writes, after a preview.** Builds a NIOS-X server on Proxmox and shows each Infoblox step as code. Made for showing a customer what automation looks like from start to finish, usually in about five minutes once the NIOS-X image is on Proxmox.

Before the first run, Proxmox needs a private bridge for the demo network, and this computer needs OpenTofu and an SSH key for Proxmox. The Docker version of Bloxsmith can't run the demo. The [README's Demo server section](../README.md#demo-server) has the setup, step by step.

1. Fill in **Settings** once: the Proxmox login, a demo bridge and network on it, the NIOS-X image (only needed on this computer if Proxmox doesn't have it yet), and a join token. The token is kept in the vault and never shown again. Once the settings are saved and complete they fold away; press **Change settings** to open them.
2. Press **Preview**. It checks the settings, the API key, OpenTofu (or Terraform), the image, SSH to Proxmox and the bridge, and shows the code. Nothing is created.
3. Press **Build it**. The steps run in order. It makes sure the demo network exists in your own IP space, \`bloxsmith-demo-<your login>\` (the same space your demo data uses, so people sharing one Infoblox account each build in their own; a demo network this computer already made keeps its space and name), reserves the next free address, builds the VM, and waits for it to join the Portal. Then it starts DNS on it with a name server group and a demo zone, and looks up a name from the Proxmox host to prove it answers.

Every run gets an ID like \`c-20261030-150000\`. The ID is tagged on the address, DNS service, name server group, zone and records the run made. It is also written into the VM's description and kept in a run record in the app's state folder.

**Tear down** lists what it would remove first, and removes nothing until you confirm. Before deleting each item it checks that the item still belongs to the run: the VM's name, bridge, seed disk and description, and that the Portal host is still at the run's address. Anything that fails a check is left alone and named. The demo network stays for the next run. Tear down works only on the Infoblox account the run was built on, and is off when Bloxsmith cannot tell which account is in use. Runs built before the account was recorded can be torn down on any account Bloxsmith can identify.

## Build a lab

One customer's lab in a NIOS Grid and in AWS at the same time, one step at a time: who it is for and where, what to make, a preview, then the result. It makes a network with reservations and the names app01, db01 and app in a zone ending \`.test\`, and in AWS a VPC, a subnet and a private DNS zone with the same names. If the parent block is not in the Grid yet, Preview says so and Build makes it first; it stays after tear down.

It needs OpenTofu and the AWS command line tool on the computer running Bloxsmith, signed in with \`aws login --profile <name> --region <region>\`. Bloxsmith never stores AWS keys.

Preview changes nothing. The Portal tick waits about 12 minutes, because the Portal is behind the Grid. Tear down lists its items first and removes only what that build made; a network, zone or VPC that now holds something else is left and named. It refuses to run from a different Infoblox or AWS account than the one that built the lab.

Not checked in this version: that the DNS names answer queries. Choosing a Grid primary and restarting DNS are not done for you.

## Ask AI

**Reads only.** One chat in the middle of the page. Looking up one name, and blocking a domain, is on the search result: see [Look up a domain, IP or host](#look-up-a-domain-ip-or-host).

### Ask AI

Ask questions about your own data in plain words, such as "which subnets are nearly full?" or "what changed in the last 24 hours?". It works like the chat boxes in Claude or ChatGPT: type in the box at the top, press Enter to send, and Shift+Enter for a new line. Suggested questions take one click. While an answer is on its way, **Ask** becomes **Stop**: it ends the question, starts no more lookups, and puts your words back in the box. **New chat** clears the conversation. The AI sees your last three questions and answers, so a follow-up like "which of those is fullest?" works. The chat stays put when you visit another page and clears when you close the browser tab. Each Infoblox account has its own chat: switch accounts and you see only that account's chat, and nothing from one account is sent while you ask in another.

Asked what Bloxsmith made, or whether a site matches its template, it names the page that shows it: Made with Bloxsmith or Compare to template. Each answer is one short sentence in the middle of the chat. Under it, a small line shows the numbers Bloxsmith counted itself, so you can check the answer against them; **How I got this** opens the lookups the AI made, and a link such as **See the hosts** opens the page that lists them. Ask for a Visibility Assessment and **Download the assessment file** appears under the answer. Under **Ask next**, tap a question to ask it. It needs a key for an AI model that can use tools. See the AI query box section in the [README](../README.md). Without one, an error box says to add it in **Settings** > **Integrations** > **AI provider**, and the rest of the dashboard still works. If the AI provider fails or takes too long, **Try again** asks the same question once more. It is not offered when the provider says your limit for the day is used up. An answer too long for the AI to finish ends by saying it was cut short.

If the vault is locked, questions get "Vault locked — unlock to query."

You can also ask for a job, such as "add www pointing to 10.250.1.20". The AI never makes the change. Its reply is that job's Automate form, filled in, right in the chat: check it, press **Preview**, then the job's own button, exactly as on Automate. If the AI fills in something a job cannot take, the chat says so and no form opens. Under the box, **Do a job** has example jobs and **Ask about your network** has example questions. A job example opens its filled form without asking the AI, so it works with no AI key; in Demos and practice mode the job examples use your demo data. Typing your own ask, and the example questions, need an AI key, and the page says so when there is none.

### Look up a domain, IP or host

Type it in the search box at the top of any page and press Enter. The result page shows **Threat record matches** and the threat details, beside what your assets, DNS and IP addresses say about the same name. **Look up again** asks once more. If that fails, the earlier answer stays, marked with its time. To look up a name the search box takes as a question, such as \`printer02\`, type it in the result page's own box. A network's page has a link to look for that network in the threat records.

**Block domain** adds the domain you looked up to your blocking policy, which is a real change to your account. It is off on a read-only account, and while an earlier answer is shown. It needs a dashboard token (set it under ⋯ Settings), and **Unblock** in the same place undoes it.

### Ask for a change reference

Some teams need a ticket number on every change. In **Settings**, under **Write access**, switch on **Ask for a change reference**. The switch shows once the tenant allows changes, it is off until you turn it on, and it belongs to that one tenant. Only an admin can use it.

With it on, a **Change reference** box appears next to every **Apply** button, and **Apply** stays off until the box holds a ticket number such as CHG0012345: letters, numbers, dashes and underscores, up to 64 characters, no spaces. The last number you typed is kept until you close the browser tab, so a run of changes under one ticket asks once. **Preview** never asks, and changes nothing.

The number is saved on what Bloxsmith makes: as a tag called \`change_ref\`, and at the start of the comment in square brackets. An edit adds it to the tags and comment already there and keeps everything else; if Bloxsmith cannot read the item first, the edit is not made. Deleting and tearing down need a number too, but there is nothing left to tag, so those are recorded only in the **Audit** history, with the number. The number is tagged on what these make: the Automate jobs, Get an address, Provision (sites, blocks and single networks), the demo seeding and the Editor. It is only in the Audit history, not on the item, for lab builds, your demo data, site lists, protected names, block and unblock domain, and the Edit-anything-else retag. Those changes still need the number.

If a change reaches the server without a valid number, the server refuses it with "needs a change reference. Nothing was changed." and the page shows that sentence. With the switch off, nothing changes anywhere.

### Infoblox AI connection (MCP)

Bloxsmith reads through Infoblox's AI connection, called MCP, first. It uses Infoblox's normal API only when it has to, and then says why. A small line under each panel says which way its data came:

- **From the Infoblox MCP**: the MCP answered.
- **Used the Infoblox API: this account doesn't have MCP permission**: Infoblox refused the MCP (HTTP 403). Your Infoblox account admin can add your Portal user to the \`ib-mcp-server-user\` group. Bloxsmith remembers the refusal for an hour, so pages do not slow down asking again.
- **Used the Infoblox API: the MCP didn't answer**: the MCP took longer than 4 seconds or failed. After three in a row, Bloxsmith goes straight to the API for 2 minutes.
- **Used the Infoblox API:** followed by what the MCP can't do yet, for example a list longer than 300 rows, a filter on a field inside another field, a date range that starts more than 30 days back, or a list whose MCP answer has not yet been checked against the API's.

A panel that reads several lists, some each way, says **Partly from the Infoblox MCP** and gives the reason for the rest. Nothing is switched off when the MCP is refused: the same data comes from the API.

A single change (one network or address in Automate, a DNS record or an object in Editor or Self-service, Block domain) goes to the MCP first, after Bloxsmith's own preview and your press of the button. The MCP answers with an approval form. Bloxsmith checks the form says exactly what the preview showed, approves it, and then reads the item back; only then is the change called done. If the form says anything else, Bloxsmith turns it down and changes nothing.

- **Through the Infoblox MCP** beside the button: the change will go to the MCP. Afterwards the line says **Made through the Infoblox MCP**.
- **Used the Infoblox API: Infoblox refused MCP writes for this key. MCP writes may not be switched on yet, or the key lacks MCP Server Write.**: Infoblox refused the approval, so nothing was written through the MCP, and the API made the change instead. Bloxsmith remembers this for an hour, so the line beside the button says **Through the Infoblox API** before you press it.
- **Used the Infoblox API: Infoblox refused MCP writes for this key, although it has MCP Server Write. MCP writes may not be switched on yet.**: the same refusal, for a key whose Portal user is in the \`ib-mcp-server-admin\` group, which has MCP Server Write. So the missing permission is ruled out.
- If Bloxsmith cannot tell whether an approved change was made, it says so and does not send it again through the API, because that could make it twice. Check the item before trying again.

Jobs that make many changes (site builds, teardowns, Site Lists) go through the API, and the line says why: **Through the Infoblox API: this makes many changes, and the MCP needs an approval for each one**. IQ Actions change things through the MCP, as before.

**Test MCP** in **Settings** > **Connections** forgets what Bloxsmith remembered about the MCP for this account, asks it once with a call that reads and changes nothing, and says how that went. It also reads which Infoblox groups the key's Portal user is in, which only reads, and says what the key can do through the MCP:

- **Read and write (MCP Server Admin group)**: the user is in \`ib-mcp-server-admin\`, which has MCP Server Write.
- **Read only (MCP Server User group)**: the user is in \`ib-mcp-server-user\`, which has MCP Server Read only.
- **Can't tell: no MCP group found; access may come from a custom role**: neither group, but a custom role in the Portal can grant the same permissions.
- **Couldn't check whether this key can read or write through the MCP:** followed by why, when Infoblox did not hand over the group list.

The MCP uses the same Infoblox API key as everything else, so it works with no AI key.

Infoblox offers 32 actions through the MCP; the table below lists the ones Bloxsmith uses. Which lists go through the MCP is a checked list in Bloxsmith (\`go/internal/mcp/mcp_paths.json\`). A list joins it only after \`scripts/mcp-parity.py\` has read it both ways on a live account and the rows matched.

| You want to | Go to | Infoblox action it uses |
|---|---|---|
| Read lists such as subnets, zones and hosts | Every page, first, for lists on the checked list | \`infoblox-portal_make_get_request\`, then \`infoblox-portal_query_stored_data\` for the rows |
| Count and chart activity and assets | **Assets**, **Security**, **Build a chart** and other charts, for the last 30 days | \`infoblox-portal_query_cube\` |
| See Infoblox IQ's suggested actions | **Incidents** > **IQ Actions** | \`iq-actions_list_actions\` |
| Read one action in full | Click its row in **IQ Actions** | \`iq-actions_get_action\` |
| Close an action, or open it again | **Resolve** or **Reopen** in **IQ Actions**. This changes it in Infoblox | \`iq-actions_update_action\` |
| See the DNS or DHCP settings an on-prem host loaded | **Infra** > **Host Inventory**, click the host | \`infoblox-hosts_get_host_config\` |
| Look up a domain, IP or host in threat records | The search box at the top of any page. **Ask AI** uses the same search | \`infoblox-portal_entity_search\` |
| Make one change: a network, an address, a DNS record, an object | **Automate**, **Self-service**, **Editor**. The MCP first, the API if Infoblox refuses the approval | \`infoblox-portal_make_post_request\`, \`infoblox-portal_make_patch_request\`, \`infoblox-portal_make_put_request\` or \`infoblox-portal_make_delete_request\`, then \`infoblox-portal_submit_approval\` |
| Check an approval went through, or turn down a form that does not match the preview | After each change above | \`infoblox-portal_get_approval_form\`, \`infoblox-portal_deny_approval\` |
| Block a bad domain, or unblock it | **Block domain** or **Unblock** on that search result. This changes your block list, the same way as one change above | \`infoblox-portal_make_patch_request\`, then \`infoblox-portal_submit_approval\` |
| Ask a question in plain words | **Ask AI** page, which uses this to pick which Infoblox data to read | \`infoblox-portal_search_available_services\` |
| Test the connection | **Test MCP** in **Settings**. It reads the key's groups through the API (\`/v2/current_user/groups\`) | \`infoblox-portal_app_ping\` |

The rest are not used:

- **Approve every change from now on:** \`infoblox-portal_always_allow_approval\`. Bloxsmith never calls it: each change is checked and approved on its own.
- **Describe Infoblox's catalog:** \`infoblox-portal_list_all_available_services\`, \`infoblox-portal_get_service_info\`, \`infoblox-portal_get_method_info\`, \`infoblox-portal_search_available_cubes\`, \`infoblox-portal_list_all_cubes\`, \`infoblox-portal_get_cube_info\`, \`infoblox-portal_read_resource\`. Bloxsmith keeps its own copy, and a nightly check compares it with Infoblox's.
- **Action states:** \`iq-actions_list_action_states\`, \`iq-actions_list_allowed_transitions\`. Bloxsmith only moves an action between open and resolved.
- **For Infoblox's own chat app:** \`infoblox-portal_show_table\`, \`infoblox-portal_get_table_page\`, \`infoblox-portal_export_table_data\`, \`infoblox-portal_get_dashboard\`, \`infoblox-portal_user_action\`. They drive its tables and dashboards.

## Build a chart

**Read-only.** Make a chart by picking from menus. No typing, no AI.

Pick **What to count** (DNS queries, Security hits, DNS queries per second, DHCP lease changes, Assets, or New assets still held), what to **Split by**, **When**, **Over time**, and **How many**. Only choices that work together are listed:

- DNS queries can be split by device, record type, domain or answer (answered, no such name, server failed). Security hits can be split by what happened, threat type, policy or severity. Hits that Infoblox gave no severity show as **Not graded**. DHCP lease changes can be split by what changed. These are the changes the lease log recorded, not the leases held now.
- **Assets** counts every asset Infoblox holds now, so its only time choice is **Latest inventory**. Split it by asset type, category, operating system, what found it, cloud or on-premises, vendor or region. **Problem** (noncompliant, unregistered, zombie, lifecycle) and **Missing record** (DNS name, reverse DNS, IPAM) count each one separately, so an asset with two problems is in both bars.
- **New assets still held** counts assets by when Infoblox first saw them. An asset that has since been removed isn't counted.
- By hour goes with Today or the last 24 hours. By day goes with the last 7 or 30 days or a calendar month. By week goes with the last 30 or 90 days. DNS queries per second has no By week.
- How far back a chart can go depends on how long your account keeps the data.
- Infoblox stores security hits one day at a time, so they are never offered by hour or over the last 24 hours.
- Only blocked against allowed can be split and shown over time together. Every other split is a top 5, 10 or 25.

Pick **No, one total** under Over time to show the count as one large number. When names are too long to fit under a bar, such as domains, the bars turn sideways so each name gets its own row.

**Start from a question** sets every menu at once for a ready-made chart, such as *Which kinds of asset have no DNS name?* or *Which policies blocked the most this week?* Most come from the tested questions in the [UAI Query Library](https://github.com/IngmarVG-IB/infoblox-uai-query-library). You can change any menu afterwards.

**Only show** narrows the chart to one value of another field. Pick the field, then *is* or *is not*, then one of the values Infoblox has for it (the 50 most common). For Problem and Missing record it reads *includes* or *does not include*. If you change what you count or split by, a filter that no longer fits is dropped.

The picks decide the chart type, and the sentence above the chart says what it shows. The app builds the query from a fixed list, sends it to your Infoblox account and draws what comes back. **How this chart was made** lists the picks in short lines. Open **The query as sent** to see the exact query and the first rows Infoblox returned, so you can check every number. **Download as CSV** saves every row Infoblox sent back as a spreadsheet file.

**Open these assets in Infoblox** appears under an asset chart. It opens the Asset Inventory in the Infoblox Portal in a new tab with the same filter filled in. Press **Apply** there. Click a bar, or open **Open one of the bars**, to see only that bar's assets. The Portal opens on whichever account your browser used last, so switch it to the same account as this app or the counts won't match. Bars for a blank value ("Not reported"), and splits the Portal can't filter on (Category, Region), have no link.

**Add to a page** puts the chart on Overview, DNS, Security, Network or Infra under a name you choose. There it becomes a normal panel. Arrange panels moves or hides it, and **Remove from this page** in its About (ⓘ) takes it off. Only the picks are saved, so the chart is drawn again from your Infoblox account each time the page opens, using whichever account is active. Saved charts are stored on this computer with the panel layouts, and every account sees the same ones.

**Chart other Infoblox data** lets you chart any data set Infoblox lists. Those charts can't be saved, so it isn't offered while you change a saved chart or replace a panel.

**Show technical names** swaps the plain names for the technical data and field names, for anyone who wants to copy them. This browser remembers the setting.

If Infoblox doesn't answer, the chart says so in red. That is different from "no activity", which means Infoblox answered and there was nothing to count.

## How each panel is built

Every panel's About (ⓘ) ends with a line saying where its numbers come from and whether Build a chart can draw it again. Here are the same facts for every panel:

- **Yes** means Build a chart draws the same chart from the same Infoblox records.
- **As a copy** means it draws the chart, but not something extra the panel adds, such as a headline figure.
- **No** means the panel isn't built from the activity records Build a chart reads, or the app works out something a chart of plain counts can't show.

<!-- panel-sources:start -->
| Page | Panel | Built from | Can Build a chart redraw it? | Why not |
|---|---|---|---|---|
| Overview | DNS Query Rate — 24h | Infoblox's DNS server metrics | As a copy | the latest-hour figure and the comparison beside it are worked out in the app |
| Overview | License Inventory | the licence list | No | it is a list, not a chart |
| Daily | Open Issues | the subnet, host and zone lists | No | the issues are worked out in the app |
| Daily | Security Today | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Daily | Top Capacity Risks | the subnet list | No | how full each subnet is, and its colour band, is worked out in the app |
| Daily | Hosts Needing Attention | the host list | No | it is a list, not a chart |
| Daily | DNS Zone Issues | the DNS zone list | No | the zone problems are worked out in the app |
| Network | Utilization Distribution | the subnet list | No | how full each subnet is, and its colour band, is worked out in the app |
| Network | IPAM Spaces — Top Used | the IP space tree | No | it ranks spaces by addresses used, worked out in the app |
| Network | Overlapping ranges | the address block list and the subnets not inside a block | No | it groups ranges that touch across IP spaces, worked out in the app |
| Network | Cloud: planned vs built | the subnet list and the IP space list | No | it matches planned subnets to discovered cloud subnets, worked out in the app |
| Network | DHCP Leases | the DHCP lease list | No | it is a searchable list, not a chart |
| Network | DHCP Requests | Infoblox's DHCP server metrics | No | it adds up two DHCP server measures for two windows, one read each |
| Network | Which Subnets Run Out First? | the subnet list | No | how full each subnet is, and its colour band, is worked out in the app |
| DNS | DNS Query Rate — 24h | Infoblox's DNS server metrics | As a copy | the latest-hour figure and the comparison beside it are worked out in the app |
| DNS | DNS Answers — 24h | Infoblox's DNS server metrics | No | it puts eight separate DNS server measures side by side, one read each |
| DNS | Failed Lookups | Infoblox's DNS failure records, or the DNS query logs for windows older than 3 days | No | it chooses which records to read by how far back the window goes, and groups failures by response code |
| DNS | Zone Counts | the DNS zone list | No | the counts and zone checks are worked out in the app |
| DNS | DNS Services | the DNS service list | No | it is a list, not a chart |
| DNS | Query Volume — 7d | Infoblox's DNS activity records | Yes |  |
| DNS | DNS Zones | the DNS zone list | No | it is a list, not a chart |
| DNS | DNSSEC Health | the DNS zone list | No | the signing checks are worked out in the app |
| DNS | RPZ Policy Zones | the response policy zone list | No | it is a list, not a chart |
| DNS | DTC Load-Balanced Names | the load-balanced name list | No | it is a list, not a chart |
| Security | Threat Events by hour | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Security | Response Summary | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Security | Triage Inbox | a sample of the last hour's DNS security events | No | it is a list to work through, not a chart |
| Security | Security Inventory | the security policy, feed and service lists | No | it counts several lists in the app |
| Security | Lookalike Domains | Infoblox's lookalike domain service | No | it is a list, not a chart |
| Security | Axur Supplier Risk | Axur's supplier risk service | No | it comes from Axur, not Infoblox |
| Security | CTEM Exposure | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security | Threat Feed Activity | Infoblox's security hit records | As a copy | the blocked and allowed totals above the bars are worked out in the app |
| Security | Threat insights | Infoblox IQ for Threat Defense insights | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security | Asset Insights | Infoblox's asset insight records | No | it counts a different set of asset records from the ones Build a chart reads |
| Security | Exposures | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security | Asset Risk | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security | Exposed Surface | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security | CTEM Assets | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Infra | Host Inventory | the host list | No | it is a list, not a chart |
| Infra | Host Status | the host list | No | the hosts are counted by status in the app |
| Infra | Service Health | the service list | No | each group's health is rolled up in the app |
| Infra | Host Apps | the on-prem host list | No | it is a list, not a chart |
| Infra | Jobs | the job list | No | it is a list, not a chart |
| Infra | DFP Services | the DNS forwarding proxy list | No | it is a list, not a chart |
| Assets | Coverage gaps | Infoblox's asset records | No | the gaps are worked out in the app from which sources reported each device |
| Assets | Discovery connections | the discovery connection list | No | it is a list, not a chart |
| Assets | Asset Inventory | Infoblox's asset records | No | it is the search and filter controls, with a total and a count for each type |
| Assets | Assets | Infoblox's asset records | No | it is a searchable, paged table, not a chart |
| Assets | Asset detail | Infoblox's asset records | No | it shows one asset's details, not a chart |
| Incidents | Categories | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Severity Counts | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Triage | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Suggested actions | Infoblox IQ actions | No | it is a list of actions to work through, not a chart |
| Incidents | Action volume | Infoblox IQ actions | No | the actions are counted by day in the app, not read from activity records |
| Audit | Activity Summary | this app's own audit log | No | it is this app's own record, not Infoblox's |
| Audit | Audit Log | this app's own audit log | No | it is a list, not a chart |
| Audit | Infoblox Portal Audit | the Infoblox audit log | No | it is a list, not a chart |
| Changes | Worth a look | the Infoblox audit log | No | how notable each change is, is worked out in the app |
| Changes | Changed objects | the Infoblox audit log | No | it is a list, not a chart |
| Automate | Make a new network: Request | the Infoblox API | No | it is a form, not a chart |
| Automate | Make a new network: Live log | the Infoblox API | No | it is a live log, not a chart |
| Automate | Make a new network: Result | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Set up a branch office: Request | the Infoblox API | No | it is a form, not a chart |
| Automate | Set up a branch office: Live log | the Infoblox API | No | it is a live log, not a chart |
| Automate | Set up a branch office: DHCP ranges not created | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Set up a branch office: Result | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Set up a branch office: Tear down this site | the Infoblox API | No | it is a form, not a chart |
| Automate | Set up a branch office: Teardown log | the Infoblox API | No | it is a live log, not a chart |
| Automate | Set up a branch office: Teardown result | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Get a demo ready: Request | the Infoblox API | No | it is a form, not a chart |
| Automate | Get a demo ready: Progress | the Infoblox API | No | it is a live log, not a chart |
| Automate | Get a demo ready: Log | the Infoblox API | No | it is a live log, not a chart |
| Automate | Get a demo ready: Summary | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Get a demo ready: Tear down demo | the Infoblox API | No | it is a form, not a chart |
| Automate | Get a demo ready: Teardown progress | the Infoblox API | No | it is a live log, not a chart |
| Automate | Get a demo ready: Teardown log | the Infoblox API | No | it is a live log, not a chart |
| Automate | Get a demo ready: Teardown summary | the Infoblox API | No | it reports what a change did, not a chart |
| Automate | Made with Bloxsmith on this page | the app's own run records | No | it is a list, not a chart |
| Made with Bloxsmith | What Bloxsmith made and deleted | the app's own run records | No | it is a list, not a chart |
| Made with Bloxsmith | Delete something else | the Infoblox API | No | it is a form, not a chart |
| Best practices | Checks | the Infoblox API | No | it checks design rules against what is there, worked out in the app |
| Value | Security results — 30 days | Infoblox security activity: blocked lookups, zero-day DNS and suspicious-to-malicious records | No | it adds up 30 days into a few totals, worked out in the app |
| Value | Platform performance — 30 days | Infoblox host metrics and endpoint records | No | it adds up 30 days into a few totals, worked out in the app |
| Value | Bloxsmith activity — 30 days | Bloxsmith's own record of what it made | No | it counts the app's own records, not a chart |
| Visibility | High-risk DNS records | Infoblox's DNS record classifications and DNS zones | No | it counts the Visibility Assessment's findings, worked out in the app |
| Visibility | Non-compliant assets | Infoblox's asset records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Visibility | Zombie cloud assets | Infoblox's asset records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Visibility | CMDB gaps | Infoblox's asset records and discovery connections | No | it counts the Visibility Assessment's findings, worked out in the app |
| Visibility | Subnet use | the subnet list | No | it counts the Visibility Assessment's findings, worked out in the app |
| Visibility | Missing DNS records | Infoblox's asset records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Demo server | Settings | the app's own vault | No | it is a form, not a chart |
| Demo server | Build | Proxmox and the Infoblox API | No | it is a live log, not a chart |
| Demo server | The Infoblox code | the app's own files | No | it is code, not a chart |
| Demo server | Runs | the app's own run records | No | it is a list, not a chart |
| Ask AI | Ask AI | the AI model, reading the Infoblox API | No | the AI writes the answer, and Build a chart uses no AI |
<!-- panel-sources:end -->

---

## Security posture

The five build and teardown streams (the subnet, site and seed runs under **More options** on Automate, and their teardowns) are \`EventSource\` GET requests. A browser's \`EventSource\` can't send any other method or custom headers, but a GET is also what a hostile web page could send without seeing the answer. So those five routes are checked more strictly than the other write routes. A request must carry \`Sec-Fetch-Site: same-origin\` (or \`none\`), or an Origin or Referer that matches. A request from this computer with no fetch headers at all is refused, although the ordinary write routes still accept it. Setting \`DASHBOARD_TOKEN\` replaces this check. Because \`EventSource\` can't set the \`X-Auth-Token\` header, the dashboard passes the token on the stream address as \`?token=\` instead.

The server also checks the \`Host\` header of every request against an allowed list (\`localhost\`, \`127.0.0.1\`, \`[::1]\`, and whatever address it listens on). A \`Host\` it doesn't recognise gets \`421 Misdirected Request\`, which stops DNS rebinding attacks. When it listens on every address (\`HOST=0.0.0.0\`, the Docker default) it can't know its own name, so this check is off until you set \`ALLOWED_HOSTS\`. The full list of settings and the rest of the security notes are in [docs/DEPLOYMENT.md](DEPLOYMENT.md#security-notes). This section only says what exists, not how to set it up.
`;export{e as default};