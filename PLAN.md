# IP history and licence use

Build the screens on `feat/ip-licence` in this copy. Commit locally without
pushing, starting a dev server, touching 8090/9090, or rebuilding `go/web`.

1. Follow `change-reference/mockups/ip-licence.html`, picks A1/B1: Licence use
   beside License inventory; numbers and labels, never bars or percentages.
2. Past addresses inside Asset Detail and Who has had this address above the
   result list: newest first, device links, dates/durations, honest history footer.
3. Loading, empty, failed/retry and partial states; keep healthy licence pools
   visible, Management breakdown, supplied freshness, 15-minute polling.
4. Existing app tokens/parts, 14px minimum, keyboard access, 390px without
   horizontal scrolling. Keep the five draft metadata/doc files.
5. Pass panel-help and pure tests; mocked remote Playwright state tests;
   screenshots at 1440/390 in both themes; local commit and exact handoff.

Use existing backend routes and pure models unchanged. Servers contains the
three separately named server readings, without inventing a combined entitlement.
Numeric last_updated has an unverified unit: show it honestly without guessing.

## Checks

Before UI changes, panelHelp: 12 tests, 11 passed, 1 failed; missing licence-use.

Completed 2026-12-10: panel help 12/12; full UI unit suite 1341/1341;
focused final checks 34/34; remote Playwright 20/20 (22.7s); Go panel-source
checks passed. UI build, focused lint and diff whitespace checks passed.
Screenshots for all three panels at 1440/390, light/dark, are in `mockups/`;
`mockups/ip-licence-compare.html` shows the mockup beside the built panels.
Independent review found no blocker; numeric-string freshness was covered.

Not checked: live Infoblox data, the full Go suite, or the full browser suite.
The brief prohibits publishing and rebuilding `go/web`; those are left alone.
`DESIGN.md` is absent here, so its existing main-repository copy was read only.
The already-tracked `IPLICENCE-REPORT.md` was not changed or staged.
