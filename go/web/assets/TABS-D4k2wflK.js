var e=`
## Overview
What it is for: See what needs attention across your network.
When to use it: Start here when you open Bloxsmith.
What it can change: Look only. The links open the page with more detail.

## Morning review
What it is for: See the issues to review today.
When to use it: Use it for your morning check.
What it can change: Look only. It shows the latest network and security readings.

## Investigate
What it is for: Pick where to look when you want to find out what is wrong.
When to use it: Use it when you have a question but do not know which page answers it.
What it can change: Look only. Some of the pages it opens, such as Security events and Incidents, can change your Infoblox.

## Networks and DHCP
What it is for: See your networks, available addresses and DHCP leases.
When to use it: Use it when a network is filling up or a device needs an address.
What it can change: Look only. Edit links open a separate job.

## DNS
What it is for: See how DNS is answering and check your zones.
When to use it: Use it when a name does not work or lookups are slow.
What it can change: Changes your Infoblox. Copy or move a zone and its records to another DNS view or saved account. Comparing DNS views changes nothing.

## Devices and IP history
What it is for: Find the devices Infoblox knows about.
When to use it: Search when you need a device's addresses, type or last sighting.
What it can change: Changes your Infoblox. Manage or unmanage up to 100 selected devices, after a preview. This changes how many managed devices count toward your license.

## Servers and services
What it is for: Check the servers and services running Infoblox.
When to use it: Use it when a server is offline or a service needs attention.
What it can change: Look only. It shows health, recent jobs and loaded settings.

## Security events
What it is for: Review threats and devices exposed to risk.
When to use it: Use it when a security event needs a closer look.
What it can change: Changes your Infoblox. Block and Unblock change a website list, after you review the change.

## Incidents
What it is for: Review incidents and suggested actions.
When to use it: Use it to decide what needs attention next.
What it can change: Changes your Infoblox. Resolve and Reopen change an action in Infoblox.

## Changes by item
What it is for: See who changed what, in the last 24 hours or yesterday.
When to use it: Use it when you need to trace a recent change.
What it can change: Changes your Infoblox. The latest job can be removed, after a check you confirm.

## Activity
What it is for: See who did what in Bloxsmith and the Infoblox Portal.
When to use it: Use it to trace an action or check the Bloxsmith log.
What it can change: Look only. Searching or loading older entries changes nothing.

## Reports
What it is for: Pick a check, a result or a chart.
When to use it: Use it when you need something to review or share.
What it can change: Look only.

## Check setup
What it is for: Find problems in your Infoblox setup.
When to use it: Use it before a review or when checking a new setup.
What it can change: Look only. It lists findings and does not fix them.

## Monthly results
What it is for: See security results and completed work over the last 30 days.
When to use it: Use it for a monthly review or a printed report.
What it can change: Look only. Printing saves or prints a copy of the report.

## Compare a site
What it is for: Compare a saved template with what exists in Infoblox.
When to use it: Use it when a site should match a known setup.
What it can change: Look only. It lists differences and does not fix them.

## Build a chart
What it is for: Make a chart from your Infoblox data.
When to use it: Use it when you want to compare counts or see a trend.
What it can change: Look only. Saving a chart changes your Bloxsmith page, not Infoblox.

## Ask AI
What it is for: Ask questions about your network in plain words.
When to use it: Use it when you need help finding or understanding something.
What it can change: Changes your Infoblox. Questions only read; job forms can make changes after Preview.

## Make a change
What it is for: Make, change or remove something in Infoblox.
When to use it: Pick a job when you know what you need to do.
What it can change: Changes your Infoblox. Preview shows the plan before you run it.

## Describe a job
What it is for: Say what you need in one sentence and get matching jobs.
When to use it: Use it when you are not sure which job to pick.
What it can change: Changes your Infoblox. Plan it changes nothing; the job it opens can make changes after Preview.

## Reserve an IP
What it is for: Take a free address from a network.
When to use it: Use it for a device that needs an address or a DNS name.
What it can change: Changes your Infoblox. It can reserve addresses and add DNS names.

## Add a DNS record
What it is for: Give a device or service a DNS name.
When to use it: Use it when a name should point to an address, another name or some text.
What it can change: Changes your Infoblox. It adds one record, and its reverse record if you ask for it.

## Create a network
What it is for: Make one new network from free space.
When to use it: Use it when devices need a network of their own.
What it can change: Changes your Infoblox. It makes one network, and a DNS zone if you ask for one.

## Build a site
What it is for: Set up an office from a saved site template.
When to use it: Use it when a new office should match your other offices.
What it can change: Changes your Infoblox. It can make networks, DNS zones, DHCP ranges and hosts.

## Return an IP
What it is for: Give back an address nobody uses any more.
When to use it: Use it when a device has gone and its address should be free again.
What it can change: Changes your Infoblox. It releases the address you confirm.

## Edit DNS record
What it is for: Change or delete one DNS record.
When to use it: Use it when a name points to the wrong place or is no longer needed.
What it can change: Changes your Infoblox. Preview comes first, then Make this change. Delete has its own confirmation.

## Create or edit an item
What it is for: Find one item by name and change it in five steps.
When to use it: Use it when another job does not cover the change you need.
What it can change: Changes your Infoblox. Preview comes first, then Make this change. Delete has its own confirmation.

## Block or allow websites
What it is for: Add websites to a policy in five steps.
When to use it: Use it to block, allow or record visits to a list of websites.
What it can change: Changes your Infoblox. Preview comes before Apply. Added websites affect every policy that uses the list.

## Undo a job
What it is for: See what Bloxsmith made and remove items you no longer need. Restore deleted items that have a saved copy.
When to use it: Use it to clean up a job or check what it changed.
What it can change: Changes your Infoblox. Delete and Remove permanently delete the items you confirm. Restore creates a replacement with a new ID.

## Demos
What it is for: Pick a way to practise, or prepare an account for a demo.
When to use it: Use it before a customer call, or to try a job with sample items.
What it can change: Look only. The list changes nothing, but every page under Prepare a demo account makes real changes.

## Demo server
What it is for: Set up and build a demo DNS server in five steps.
When to use it: Use it to show a Proxmox server being built and answering a DNS lookup.
What it can change: Changes your Infoblox. It also builds a server on Proxmox after Preview and Build it. Tear down has its own confirmation.

## Regional sites
What it is for: Build sample networks and sites for selected regions or clouds.
When to use it: Use it to fill a demo account before a presentation.
What it can change: Changes your Infoblox. It makes real items in the account you select.

## Build a demo
What it is for: Build a customer demo with a network, sample names and, if you want one, a demo server.
When to use it: Use it when you want one job to prepare a demo.
What it can change: Changes your Infoblox. It creates a network and DNS names, and a Proxmox server only if you tick it.

## Coverage gaps
What it is for: Review missing records, device coverage and other findings.
When to use it: Use it to prepare a visibility assessment.
What it can change: Look only. Downloading the report changes nothing in Infoblox.

## Check risky names
What it is for: Check DNS names that can cause problems on a network.
When to use it: Use it to find risky names and the settings that refer to them.
What it can change: Look only. The results do not prove a name is blocked.

## Practise with a risky name
What it is for: Try the risky-name checks with sample items.
When to use it: Use it to practise the steps before reviewing real findings.
What it can change: Look only. The buttons change sample items only, not your Infoblox account.

## Build a lab
What it is for: Build one lab in a NIOS Grid and one cloud: AWS, Azure or Google Cloud.
When to use it: Use it to show the same network and names in both places.
What it can change: Changes your Infoblox. It also creates or removes items in the selected cloud.

## Grid health report
What it is for: Read a printable report of connected NIOS grids and the problems the Infoblox Portal can show.
When to use it: Review a grid before a health discussion or download its network map.
What it can change: Look only. It reads your Infoblox Portal and changes nothing.`;export{e as default};