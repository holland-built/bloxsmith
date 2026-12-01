# Plan

**Built:** "Overlapping ranges" on the Network page and its AI tool `get_overlapping_ranges` (PR #455, PR #456). See the [Network section of TABS.md](TABS.md#network).

**Done when**, still open:

3. The server, run from the branch against the live tenant, answers `/api/ipam/overlaps` with its time, group count and top 3 rows recorded, with screenshots at 1440x900 and 390 wide. (PR #455 records the time, count and top 3. The two screenshots have not been found.)

## Done

- 2026-11-13 Live-test fixes (v3.164.1) checked live: a named address carries its name and made_by tag, the preview refuses a 101st site list, and a site added to an existing list says "Made by Bloxsmith". Scratch items removed.
- 2026-11-13 Live test of the November work on the test tenant: Made with Bloxsmith delete, removing one site and a daily proposal passed. It found three defects, fixed in PR #452.
- 2026-11-13 Site lists, five additions (v3.161.0 to v3.164.0): both top lists compared, never-add list, threat check, remove single sites, daily proposals. Changed on the way: the threat check uses Infoblox's bulk lookup, because one Dossier lookup took 26 s; the daily proposal is worked out when Overview or Site lists asks, with no timer.
- 2026-11-13 Made with Bloxsmith: record what the app made, delete anything with one check (v3.160.0). Live-tested 2026-11-13.
- 2026-11-13 Preview works on read-only tenants and says why it is greyed out (v3.159.1); Site lists name check fixed (v3.159.2).
- 2026-11-12 DHCP reservation on Get an address (v3.158.0) and Site lists (v3.159.0).
- 2026-11-10 Kentik traffic row on the search result page.
- 2026-11-06 Best practices page, batch 1.
