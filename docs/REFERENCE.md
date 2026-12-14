# Technical reference

## Running a change from Ansible or Terraform

**Run it from Ansible.** After Preview, Reserve an IP (one address, nothing under More options), Add a DNS record (no TTL or reverse record) and Create a network show **Run this from Ansible instead**. It holds the same change as a playbook for Infoblox's `infoblox.universal_ddi` collection, with a button to copy it and a **Download ready to run** button. The download is one file, `run-ansible.sh`. In Terminal, go to the folder it was saved in and type `sh run-ansible.sh`. It makes a new folder named after the job and the time, puts `playbook.yml` in it, installs the Infoblox collection if it is missing, and asks for your API key without showing it (or uses `INFOBLOX_PORTAL_KEY` if you set it). The key is never saved in a file. It runs the playbook in check mode first, which changes nothing, then asks you to type yes before making the change. It uses the Infoblox Portal this Bloxsmith is connected to, unless `INFOBLOX_PORTAL_URL` is set. If Ansible is not installed, it says how to install it and stops. A change made from the playbook is not listed in Undo and history. The branch office and demo jobs have no playbook, because they are many steps and a demo server uses Terraform.

**Run it from Terraform.** The same three jobs also show **Run this from Terraform instead**, with a **Copy as Terraform** button. It holds the change as a `main.tf` for Infoblox's `infobloxopen/bloxone` Terraform provider. **Download ready to run** saves one file, `run-terraform.sh`; run it with `sh run-terraform.sh`. It makes a new folder, puts `main.tf` in it, asks for your API key the same way, and runs `terraform init` and `terraform plan`, which only shows what would change. Then `terraform apply` shows the plan again and changes nothing until you type yes. It uses OpenTofu (`tofu`) if Terraform is not installed, and says how to install Terraform if neither is. Terraform keeps the one address or network it made: running apply again does not take another. A change made this way is not listed in Undo and history. The branch office and demo jobs have no Terraform file either.

## Infoblox AI connection (MCP)

Bloxsmith reads through Infoblox's AI connection, called MCP, first. It uses Infoblox's normal API only when it has to, and then says why. A small line under each panel says which way its data came:

- **From the Infoblox MCP**: the MCP answered.
- **Used the Infoblox API: this account doesn't have MCP permission**: Infoblox refused the MCP (HTTP 403). Your Infoblox account admin can add your Portal user to the `ib-mcp-server-user` group. Bloxsmith remembers the refusal for an hour, so pages do not slow down asking again.
- **Used the Infoblox API: the MCP didn't answer**: the MCP took longer than 4 seconds or failed. After three in a row, Bloxsmith goes straight to the API for 2 minutes.
- **Used the Infoblox API:** followed by what the MCP can't do yet, for example a list longer than 300 rows, a filter on a field inside another field, a date range that starts more than 30 days back, or a list whose MCP answer has not yet been checked against the API's.

A panel that reads several lists, some each way, says **Partly from the Infoblox MCP** and gives the reason for the rest. Nothing is switched off when the MCP is refused: the same data comes from the API.

A single change (one network or address in Make a change, a DNS record or an object in Create or edit an item or Reserve an IP, Block this website) goes to the MCP first, after Bloxsmith's own preview and your press of the button. The MCP answers with an approval form. Bloxsmith checks the form says exactly what the preview showed, approves it, and then reads the item back; only then is the change called done. If the form says anything else, Bloxsmith turns it down and changes nothing.

- **Through the Infoblox MCP** beside the button: the change will go to the MCP. Afterwards the line says **Made through the Infoblox MCP**.
- **Used the Infoblox API: Infoblox refused MCP writes for this key. MCP writes may not be switched on yet, or the key lacks MCP Server Write.**: Infoblox refused the approval, so nothing was written through the MCP, and the API made the change instead. Bloxsmith remembers this for an hour, so the line beside the button says **Through the Infoblox API** before you press it.
- **Used the Infoblox API: Infoblox refused MCP writes for this key, although it has MCP Server Write. MCP writes may not be switched on yet.**: the same refusal, for a key whose Portal user is in the `ib-mcp-server-admin` group, which has MCP Server Write. So the missing permission is ruled out.
- If Bloxsmith cannot tell whether an approved change was made, it says so and does not send it again through the API, because that could make it twice. Check the item before trying again.

Jobs that make many changes (site builds, teardowns, Block or allow sites) go through the API, and the line says why: **Through the Infoblox API: this makes many changes, and the MCP needs an approval for each one**. Suggested actions change things through the MCP, as before.

**Test MCP** in **Settings** > **Connections** forgets what Bloxsmith remembered about the MCP for this account, asks it once with a call that reads and changes nothing, and says how that went. It also reads which Infoblox groups the key's Portal user is in, which only reads, and says what the key can do through the MCP:

- **Read and write (MCP Server Admin group)**: the user is in `ib-mcp-server-admin`, which has MCP Server Write.
- **Read only (MCP Server User group)**: the user is in `ib-mcp-server-user`, which has MCP Server Read only.
- **Can't tell: no MCP group found; access may come from a custom role**: neither group, but a custom role in the Portal can grant the same permissions.
- **Couldn't check whether this key can read or write through the MCP:** followed by why, when Infoblox did not hand over the group list.

The MCP uses the same Infoblox API key as everything else, so it works with no AI key.

Infoblox offers 32 actions through the MCP; the table below lists the ones Bloxsmith uses. Which lists go through the MCP is a checked list in Bloxsmith (`go/internal/mcp/mcp_paths.json`). A list joins it only after `scripts/mcp-parity.py` has read it both ways on a live account and the rows matched.

| You want to | Go to | Infoblox action it uses |
|---|---|---|
| Read lists such as subnets, zones and hosts | Every page, first, for lists on the checked list | `infoblox-portal_make_get_request`, then `infoblox-portal_query_stored_data` for the rows |
| Count and chart activity and assets | **Devices and IP history**, **Security events**, **Build a chart** and other charts, for the last 30 days | `infoblox-portal_query_cube` |
| See Infoblox IQ's suggested actions | **Incidents** > **Suggested actions** | `iq-actions_list_actions` |
| Read one action in full | Click its row in **Suggested actions** | `iq-actions_get_action` |
| Close an action, or open it again | **Resolve** or **Reopen** in **Suggested actions**. This changes it in Infoblox | `iq-actions_update_action` |
| See the DNS or DHCP settings an on-prem host loaded | **Servers** > **Host Inventory**, click the host | `infoblox-hosts_get_host_config` |
| Look up a domain, IP or host in threat records | The search box at the top of any page. **Ask AI** uses the same search | `infoblox-portal_entity_search` |
| Make one change: a network, an address, a DNS record, an object | **Make a change**, **Reserve an IP**, **Create or edit an item**. The MCP first, the API if Infoblox refuses the approval | `infoblox-portal_make_post_request`, `infoblox-portal_make_patch_request`, `infoblox-portal_make_put_request` or `infoblox-portal_make_delete_request`, then `infoblox-portal_submit_approval` |
| Check an approval went through, or turn down a form that does not match the preview | After each change above | `infoblox-portal_get_approval_form`, `infoblox-portal_deny_approval` |
| Block a bad domain, or unblock it | **Block this website** or **Unblock this website** on that search result. This changes your block list, the same way as one change above | `infoblox-portal_make_patch_request`, then `infoblox-portal_submit_approval` |
| Ask a question in plain words | **Ask AI** page, which uses this to pick which Infoblox data to read | `infoblox-portal_search_available_services` |
| Test the connection | **Test MCP** in **Settings**. It reads the key's groups through the API (`/v2/current_user/groups`) | `infoblox-portal_app_ping` |

The rest are not used:

- **Approve every change from now on:** `infoblox-portal_always_allow_approval`. Bloxsmith never calls it: each change is checked and approved on its own.
- **Describe Infoblox's catalog:** `infoblox-portal_list_all_available_services`, `infoblox-portal_get_service_info`, `infoblox-portal_get_method_info`, `infoblox-portal_search_available_cubes`, `infoblox-portal_list_all_cubes`, `infoblox-portal_get_cube_info`, `infoblox-portal_read_resource`. Bloxsmith keeps its own copy, and a nightly check compares it with Infoblox's.
- **Action states:** `iq-actions_list_action_states`, `iq-actions_list_allowed_transitions`. Bloxsmith only moves an action between open and resolved.
- **For Infoblox's own chat app:** `infoblox-portal_show_table`, `infoblox-portal_get_table_page`, `infoblox-portal_export_table_data`, `infoblox-portal_get_dashboard`, `infoblox-portal_user_action`. They drive its tables and dashboards.


## How each panel is built

Every panel's About (ⓘ) ends with a line saying where its numbers come from and whether Build a chart can draw it again. Here are the same facts for every panel:

- **Yes** means Build a chart draws the same chart from the same Infoblox records.
- **As a copy** means it draws the chart, but not something extra the panel adds, such as a headline figure.
- **No** means the panel isn't built from the activity records Build a chart reads, or the app works out something a chart of plain counts can't show.

<!-- panel-sources:start -->
| Page | Panel | Built from | Can Build a chart redraw it? | Why not |
|---|---|---|---|---|
| Overview | Five key numbers | the service checks, the host and network lists, Infoblox's DNS server metrics and its security hit records | No | the five numbers are worked out in the app |
| Overview | DNS queries, last 24 hours | Infoblox's DNS server metrics | As a copy | the latest-hour figure and the comparison beside it are worked out in the app |
| Overview | Hosts | the host list | No | the hosts are counted by status in the app |
| Overview | Networks | the network list | No | how full each network is, and its colour band, is worked out in the app |
| Overview | Threat lookups | Infoblox's security hit records | As a copy | the blocked and allowed totals above the bars are worked out in the app |
| Overview | DNS queries by day | Infoblox's DNS activity records | As a copy | the seven-day total above the bars is worked out in the app |
| Overview | Services | the incident history and current service checks | No | the service history is worked out in the app |
| Overview | License Inventory | the license list | No | it is a list, not a chart |
| Overview | License use | Infoblox's V1 token use records | No | it reads the newest value per group in each pool; purchased amounts are unavailable |
| Morning review | Open Issues | the network, host and zone lists | No | the issues are worked out in the app |
| Morning review | Security, Last Hour | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Morning review | Networks With the Least Room | the network list | No | how full each network is, and its colour band, is worked out in the app |
| Morning review | Hosts Needing Attention | the host list | No | it is a list, not a chart |
| Morning review | DNS Zone Issues | the DNS zone list | No | the zone problems are worked out in the app |
| Networks and DHCP | Utilization Distribution | the network list | No | how full each network is, and its colour band, is worked out in the app |
| Networks and DHCP | IPAM Spaces — Top Used | the IP space tree | No | it ranks spaces by addresses used, worked out in the app |
| Networks and DHCP | Overlapping ranges | the address block list and the networks not inside a block | No | it groups ranges that touch across IP spaces, worked out in the app |
| Networks and DHCP | Cloud: planned vs built | the network list and the IP space list | No | it matches planned networks to discovered cloud networks, worked out in the app |
| Networks and DHCP | DHCP Leases | the DHCP lease list | No | it is a searchable list, not a chart |
| Networks and DHCP | DHCP Requests | Infoblox's DHCP server metrics | No | it adds up two DHCP server measures for two windows, one read each |
| Networks and DHCP | Which Networks Run Out First? | the network list | No | how full each network is, and its colour band, is worked out in the app |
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
| Security events | Threat Events by hour | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Security events | Response Summary | a sample of the last hour's DNS security events | No | it reads a sample of the last hour's events, not a full count |
| Security events | Events to check | a sample of the last hour's DNS security events | No | it is a list to work through, not a chart |
| Security events | Security Inventory | the security policy, threat list and service lists | No | it counts several lists in the app |
| Security events | Lookalike Domains | Infoblox's lookalike domain service | No | it is a list, not a chart |
| Security events | Axur Supplier Risk | Axur's supplier risk service | No | it comes from Axur, not Infoblox |
| Security events | Exposure by severity | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security events | Threat List Activity | Infoblox's security hit records | As a copy | the blocked and allowed totals above the bars are worked out in the app |
| Security events | Threat insights | Infoblox IQ for Threat Defense insights | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security events | Device Insights | Infoblox's device insight records | No | it counts a different set of device records from the ones Build a chart reads |
| Security events | Exposures | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security events | Device Risk | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security events | Exposed Surface | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Security events | Devices checked for exposure | Infoblox's attack surface service | No | it comes from the ordinary Infoblox API, not the activity records Build a chart reads |
| Servers and services | Host Inventory | the host list | No | it is a list, not a chart |
| Servers and services | Host Status | the host list | No | the hosts are counted by status in the app |
| Servers and services | Hosts to look at first | the host list, service list and host metrics | No | fixed rules rank hosts by status, stopped services and CPU or memory thresholds |
| Servers and services | Service Health | the service list | No | each group's health is rolled up in the app |
| Servers and services | Host Apps | the on-prem host list | No | it is a list, not a chart |
| Servers and services | Jobs | the job list | No | it is a list, not a chart |
| Servers and services | DFP Services | the DNS forwarding proxy list | No | it is a list, not a chart |
| Devices and IP history | Coverage gaps | Infoblox's device records | No | the gaps are worked out in the app from which sources reported each device |
| Devices and IP history | Discovery connections | the discovery connection list | No | it is a list, not a chart |
| Devices and IP history | Device Inventory | Infoblox's device records | No | it is the search and filter controls, with a total and a count for each type |
| Devices and IP history | Devices | Infoblox's device records | No | it is a searchable, paged table, not a chart |
| Devices and IP history | Device detail | Infoblox's device records | No | it shows one device's details, not a chart |
| Incidents | Categories | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Severity Counts | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Open Incidents | the app's incident checks over the Infoblox API | No | the incidents are worked out in the app |
| Incidents | Suggested actions | Infoblox IQ actions | No | it is a list of actions to work through, not a chart |
| Incidents | Action volume | Infoblox IQ actions | No | the actions are counted by day in the app, not read from activity records |
| Activity | Activity Summary | this app's own audit log | No | it is this app's own record, not Infoblox's |
| Activity | Audit Log | this app's own audit log | No | it is a list, not a chart |
| Activity | Infoblox Portal Audit | the Infoblox audit log | No | it is a list, not a chart |
| Changes by item | Worth a look | the Infoblox audit log | No | how notable each change is, is worked out in the app |
| Changes by item | Changed objects | the Infoblox audit log | No | it is a list, not a chart |
| Make a change | Create a network: Request | the Infoblox API | No | it is a form, not a chart |
| Make a change | Create a network: Live log | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Create a network: Result | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Build a site: Request | the Infoblox API | No | it is a form, not a chart |
| Make a change | Build a site: Live log | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a site: DHCP ranges not created | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Build a site: Result | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Build a site: Tear down this site | the Infoblox API | No | it is a form, not a chart |
| Make a change | Build a site: Teardown log | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a site: Teardown result | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Build a demo: Request | the Infoblox API | No | it is a form, not a chart |
| Make a change | Build a demo: Progress | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a demo: Log | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a demo: Summary | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Build a demo: Tear down demo | the Infoblox API | No | it is a form, not a chart |
| Make a change | Build a demo: Teardown progress | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a demo: Teardown log | the Infoblox API | No | it is a live log, not a chart |
| Make a change | Build a demo: Teardown summary | the Infoblox API | No | it reports what a change did, not a chart |
| Make a change | Made with Bloxsmith on this page | the app's own run records | No | it is a list, not a chart |
| Undo a job | What Bloxsmith made and deleted | the app's own run records | No | it is a list, not a chart |
| Undo a job | Delete another item | the Infoblox API | No | it is a form, not a chart |
| Check setup | Checks | the Infoblox API | No | it checks design rules against what is there, worked out in the app |
| Monthly results | Security results — 30 days | Infoblox security activity: blocked lookups, zero-day DNS and suspicious-to-malicious records | No | it adds up 30 days into a few totals, worked out in the app |
| Monthly results | Platform performance — 30 days | Infoblox host metrics and endpoint records | No | it adds up 30 days into a few totals, worked out in the app |
| Monthly results | Bloxsmith activity — 30 days | Bloxsmith's own record of what it made | No | it counts the app's own records, not a chart |
| Coverage gaps | High-risk DNS records | Infoblox's DNS record classifications and DNS zones | No | it counts the Visibility Assessment's findings, worked out in the app |
| Coverage gaps | Non-compliant assets | Infoblox's device records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Coverage gaps | Zombie cloud assets | Infoblox's device records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Coverage gaps | CMDB gaps | Infoblox's device records and discovery connections | No | it counts the Visibility Assessment's findings, worked out in the app |
| Coverage gaps | Subnet use | the network list | No | it counts the Visibility Assessment's findings, worked out in the app |
| Coverage gaps | Missing DNS records | Infoblox's device records | No | it counts the Visibility Assessment's findings, worked out in the app |
| Demo server | The Infoblox code | the app's own files | No | it is code, not a chart |
| Demo server | Runs | the app's own run records | No | it is a list, not a chart |
| Ask AI | Ask AI | the AI model, reading the Infoblox API | No | the AI writes the answer, and Build a chart uses no AI |
<!-- panel-sources:end -->

---

## Security posture

The five build and teardown streams (the subnet, site and seed runs under **More options** on Make a change, and their teardowns) are `EventSource` GET requests. A browser's `EventSource` can't send any other method or custom headers, but a GET is also what a hostile web page could send without seeing the answer. So those five routes are checked more strictly than the other write routes. A request must carry `Sec-Fetch-Site: same-origin` (or `none`), or an Origin or Referer that matches. A request from this computer with no fetch headers at all is refused, although the ordinary write routes still accept it. Setting `DASHBOARD_TOKEN` replaces this check. Because `EventSource` can't set the `X-Auth-Token` header, the dashboard passes the token on the stream address as `?token=` instead.

The server also checks the `Host` header of every request against an allowed list (`localhost`, `127.0.0.1`, `[::1]`, and whatever address it listens on). A `Host` it doesn't recognise gets `421 Misdirected Request`, which stops DNS rebinding attacks. When it listens on every address (`HOST=0.0.0.0`, the Docker default) it can't know its own name, so this check is off until you set `ALLOWED_HOSTS`. The full list of settings and the rest of the security notes are in the installation folder's docs/DEPLOYMENT.md file. This section only says what exists, not how to set it up.
