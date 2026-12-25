import { test, expect } from './fixtures';

// What a first-time visitor to #provision has to download before the tab can
// draw. Provision is the chart-free tab the "+ Provision" header button points
// at, so it is the cheapest route the app has — and before the code split it
// was also the most expensive, because there was only one route: every visitor
// downloaded all 15 tabs plus recharts no matter which tab they opened.
//
// MEASURED, NOT GUESSED. Both numbers come from a cold-cache Chromium load
// against the dev server on :8090, summing the body bytes of every .js
// response, on 2026-08-10:
//
//   before the split   924,726 B  (903.1 KB)  — one index-*.js carrying all 15
//                                               tabs plus recharts
//   after the split    351,440 B  (343.2 KB)  — vendor-react 189,596
//                                               + entry 125,007
//                                               + Provision 18,869
//                                               + SelfService 16,672
//                                               + runtime/authFetch 1,296
//
// SelfService is on that list because tabs/Provision.jsx imports FetchError
// from tabs/SelfService.jsx — a real static import between two tab modules that
// predates this split. It is 16.7 kB and left alone deliberately; if it is ever
// worth removing, that is its own change, not this one.
//
// The budget is the measured figure plus ~10% headroom: loose enough that
// ordinary edits to a tab do not trip it, tight enough that the regression that
// matters cannot hide. That regression is the charts chunk (392,674 B) leaking
// back onto a chart-free route — which is not hypothetical, it is what this
// build did on the first attempt, when the `charts` group was declared before
// `vendor-react` and therefore swallowed React itself, forcing the entry chunk
// to preload all of recharts on every route (#provision measured 744,394 B).
//
// If this fails, do not raise the number until you know WHICH chunk grew: the
// failure message lists every .js file fetched and its size.
//
// RAISED 380 -> 384 KB on 2026-10-02, with the chunk that grew identified. The
// top-bar overhaul took #provision from 387,689 B to 389,175 B: the entry chunk
// +1,435 B (the tenant chip's write-state reads, the update dot, the help text)
// and Provision +51 B. vendor-react (218,840) and the runtime did not move, and
// no charts chunk is on the route, which is the regression this budget exists
// to stop. The old ceiling had 1,431 B of headroom left before this change.
//
// RAISED 384 -> 388 KB on 2026-11-05, with the chunks that grew identified. The
// simpler Provision page took #provision from about 392,281 B to 394,351 B:
// Provision +1,290 B (plain template names, seed region site lists), the new
// spaceOptions chunk +740 B (yours-first IP spaces), the entry chunk +40 B.
// vendor-react did not move and no charts chunk is on the route.
//
// RAISED 388 -> 392 KB on 2026-11-17, with the chunks that grew identified.
// Plain sizes (address counts beside /NN, the devices box) on top of clickable
// names took #provision to 398,996 B: the entry chunk +2,260 B (lib/sizes.js and
// DevicesInput in kit.jsx, which several tabs share), Provision -152 B,
// spaceOptions -156 B. Each change fit alone; together they passed by 1,684 B.
// vendor-react did not move and no charts chunk is on the route.
//
// RAISED 392 -> 396 KB on 2026-11-17, with the chunks that grew identified.
// Right-click menus took #provision to 400,970 B (ItemLink 1,137 -> 3,031 B),
// and the "Checked against" line in previews took it to 401,473 B: Provision
// +458 B (the lazy import and its preload list), the entry chunk +45 B. The
// CheckedAgainst chunk itself (1,261 B) loads only with a preview result.
// vendor-react did not move and no charts chunk is on the route.
//
// RAISED 396 -> 400 KB on 2026-11-21, with the chunk that grew identified. The
// refresh choice and Refresh now took #provision to 409,108 B: the entry chunk
// 153,093 -> 157,409 B (lib/refresh.js, the header control, and the request
// ordering in useApi, which every tab needs). vendor-react did not move and no
// charts chunk is on the route.
//
// RAISED 400 -> 404 KB on 2026-11-24, with the chunk that grew identified.
// Phone layouts (fix 3) took #provision from about 409,466 B to 410,076 B: the
// entry chunk 150,295 -> 150,905 B (the Card header code in ui.jsx that keeps
// a panel's About and menu buttons on the title line, which every tab shares).
// vendor-react did not move and no charts chunk is on the route.
//
// RAISED 408 -> 410 KB on 2026-12-02, with the chunks that grew identified.
// Demo mode took #automate?job=network from about 417,744 B (48 B under) to
// 418,666 B: AutomatePage 9,248 -> 9,607 B (the purpose check and the lazy
// import of the examples), a new purpose chunk of 526 B (lib/purpose.js, shared
// with Settings), and the entry chunk 155,066 -> 155,103 B. The examples
// (DemoExamples, DemoDataRow) load only in demo mode, so they are not counted
// here. vendor-react did not move and no charts chunk is on the route.
// RAISED 410 -> 411 KB on 2026-12-02, with the chunk that grew identified.
// Merging demo mode with the collapsed rail's hover list took the route to
// 419,975 B (135 B over): the entry chunk 155,103 -> 156,183 B, because JobNav's
// hover timers, focus and Escape handling live in the always-loaded rail.
// RAISED 416 -> 526 KB on 2026-12-10, with the chunks that grew identified.
// The Astryx foundation (Theme only; the measurement Button was removed) took
// #automate?job=network from 400,848 B to 538,017 B: vendor-astryx adds 118,352 B,
// the entry grows 159,183 -> 177,870 B (+18,687: the built house theme), and the
// route's other chunks add 130 B. vendor-react stays 218,754 B; charts stays off
// the route. 526 KB is the smallest whole-KB ceiling that fits (607 B spare).
// RAISED 526 -> 530 KB on 2026-12-10 after merging master. The growth is not
// Astryx's: this branch measured 538,017 B before the merge and 539,091 B after,
// the +1,074 B being master's own Lab clouds (#601) and change-reference box
// (#599) code, which master absorbed inside its 416 KB budget's spare room.
// Astryx's own cost is unchanged (+137,102 B over master's 400,915 B route), so
// 530 KB is still well under master's budget plus that cost (550 KB). The extra
// 3.5 KB matches the spare room master keeps, so ordinary merges do not fail it.
// Astryx step 2 (shared buttons) moved Preview, Apply and Try again onto the
// Astryx Button. This form route shows those buttons, so it now also pulls the
// lazily loaded Button file: measured 549,648 B (2026-12-11), +6.9 KB, all of
// it the Button and its tooltip code. The vite rule keeps that file out of the
// shell, so other routes do not pay for it until a button appears. 552,000
// keeps the same ~2.4 KB spare room as before.
// Astryx step 3 (switches) moved the theme, density and on/off switches onto
// Astryx. The switch parts load lazily, but the shared Astryx motion and style
// helpers they need now reach this route: measured 556,155 B (2026-12-11),
// +6.5 KB over master's 549,648 B. 558,500 keeps ~2.3 KB spare as before.
// Astryx step 6 (status parts) moved the loading placeholder onto Astryx
// Skeleton: measured 559,631 B (2026-12-11) with badges merged, +1.1 KB.
// 562,000 keeps ~2.4 KB spare as before.
const BUDGET_BYTES = 562_000;

//
// RAISED 404 -> 405 KB on 2026-11-25 (GUI audit round 2, job r2a), approved by
// the coordinator, with the chunk that grew identified: the entry chunk
// index-*.js +610 B, for failure lines that say whether Bloxsmith or Infoblox
// failed, the header naming which lists did not load, and one shared look for
// a failed panel. Base had 194 B of headroom. No charts chunk is on the route,
// and the shared table code is its own chunk, not loaded by #provision.
//
// RAISED 405 -> 406 KB on 2026-12-01, with the chunk that grew identified: the
// entry chunk 154,382 -> 154,652 B, for one search rule shared by the header and
// Cmd+K, and a reason when a typed network is not valid. vendor-react did not
// move and no charts chunk is on the route.
//
// MOVED, NOT RAISED, on 2026-12-01. Provision became jobs on Automate, and
// #provision now opens Automate's Create a network with its full form. That
// route is the Automate page (9,518 B) on top of the old Provision chunk, about
// 425,700 B by the build's import lists, so it no longer fits. The chart-free
// page this budget watches is now Automate's Create a network as most people
// open it, with the short form: about 413,963 B by the same count (entry
// 155,074, AutomatePage 9,518, Automate 13,567, kit, FilterSelect, ItemLink).
// The made list under the form is fetched once it is in view after the form
// shows. While the IP space suggestions are still loading it can be, so this
// count includes it: about 415,682 B. To fit, Plan it's results, the checked
// list under a preview, a failed Build's wording, the pinned job rows and each
// Delete are fetched only when shown. The budget itself did not change.
//
// RAISED 406 -> 408 KB on 2026-12-01, with the chunks that grew identified,
// when the one-box picker and the rest of the second release joined Automate:
// 415,713 -> 417,466 B. FilterSelect 2,833 -> 5,219 B (+2,386: one box to type
// in or open, with the list narrowing under it and keys to move through it),
// MadeRecent 2,900 -> 3,357 B (+457: the demo server's own Delete, fetched only
// when shown), Automate 14,239 -> 13,295 B (-944: the suggestion buttons gone)
// and the entry chunk 155,162 -> 155,016 B (-146). vendor-react did not move
// and no charts chunk is on the route.
//
// RAISED 411 -> 413 KB on 2026-12-02, when every panel and write button got
// its line saying whether the Infoblox MCP or the API was used (MCP first):
// now 421,767 B. The entry chunk 155,016 -> 157,975 B (+2,959: the
// line itself, the words and sums in lib/via.js, the page-wide store of each
// feed's answer in lib/api.js, Card's and the write button's lines, and Test
// MCP in Settings) and AutomatePage 9,518 -> 9,836 B (+318). vendor-react did
// not move and no charts chunk is on the route.
//
// RAISED 413 -> 415 KB on 2026-12-02, when each panel's line came to say what
// its OWN lists did instead of the whole page's: 424,194 B. The entry chunk
// 157,975 -> 160,402 B (+2,427: the per-list sentence and pickVia in
// lib/via.js, the per-panel scope in lib/api.js and CardGrid, and the list
// replies' header). vendor-react did not move and no charts chunk is on the route.
//
// RAISED 415 -> 416 KB on 2026-12-02, when the Visibility Assessment page was
// added under Status: 425,163 B. The entry chunk 160,836 -> 162,480 B
// (+1,644: the page's nav entry, title and its six panels' help text). The
// page itself is its own lazy chunk and is not on this route.
//
// MOVED, NOT RAISED, after v3.260.0. Create a network left for Proxblox, so the
// chart-free form this budget watches is now Reserve an IP. Both budgets are
// the ones Create a network had.
const ROUTE = '/#automate?job=ip';

// CSS gets its own budget: Astryx's complete component stylesheet grew the
// entry CSS from 73,586 B to 488,646 B, outside the JavaScript-only guard.
// After removing its duplicate reset and preserving the app's root tokens,
// the entry is 485,972 B; the wizard adds 2,883 B. Keep the full Astryx CSS
// in this foundation PR and cap this cold-route download at the measured
// 488,855 B (2026-12-10), with no extra headroom. Splitting it is separate work.
// After merging master the route measured 489,418 B: +563 B from master's #599
// and #601 styles, none from Astryx. 492,000 keeps about 2.5 KB spare for that.
// Astryx steps 2 and 3 add the shared button and switch styles (stand-ins,
// off-track contrast, label size): measured 492,609 B (2026-12-11). 495,000
// keeps ~2.4 KB spare.
// Astryx step 9 (dialogs) adds the dialog and drawer shell styles: measured
// 496,003 B (2026-12-11) with badges and menus merged. 498,500 keeps ~2.5 KB spare.
// LOWERED 498,500 -> 368,000 on 2026-12-13: the build now leaves out the rules of
// Astryx parts the app does not use (ui/trimAstryx.js), 493,815 -> 354,459 B for
// the entry file. The rest is room for the new look's remaining screens.
const CSS_BUDGET_BYTES = 368_000;

for (const [kind, extension, budget] of [
  ['JavaScript', '.js', BUDGET_BYTES],
  ['CSS', '.css', CSS_BUDGET_BYTES],
] as const) {
  test(`Reserve an IP on Automate downloads less ${kind} than the committed budget`, async ({ page }) => {
    const bytes = new Map<string, number>();
    const pending: Promise<unknown>[] = [];
    const unreadable: string[] = [];

    page.on('response', (res) => {
      const path = new URL(res.url()).pathname;
      if (!path.endsWith(extension)) return;
      // Keyed by path so a redirect or a repeat request cannot double-count.
      pending.push(
        res
          .body()
          .then((b) => bytes.set(path, b.length))
          .catch(() => {
            unreadable.push(path);
          }),
      );
    });

    await page.goto(ROUTE);
    // The tab's own chunk is fetched after the entry chunk parses, so waiting for
    // the heading is what makes this a measurement of "everything the route
    // needed", not "everything that happened to arrive first".
    await expect(page.locator('h1')).toBeVisible();
    // The job's form is a lazy chunk of its own.
    // Wait for that lazy chunk too, not merely the page title above it.
    await expect(page.locator('[data-wizard="job-ip"] .wizard-count strong')).toHaveText('1 of 4');
    await page.waitForLoadState('networkidle');
    await Promise.all(pending);

    expect(unreadable, `${kind} response bodies could not be measured`).toEqual([]);
    expect(bytes.size, `No ${kind} responses were measured`).toBeGreaterThan(0);
    const total = [...bytes.values()].reduce((a, b) => a + b, 0);
    const breakdown = [...bytes.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([p, n]) => `  ${String(n).padStart(8)} B  ${p}`)
      .join('\n');

    expect(
      total,
      `${ROUTE} pulled ${total} B of ${kind}, over the ${budget} B budget.\n` +
        `Chunks fetched:\n${breakdown}`,
    ).toBeLessThanOrEqual(budget);
  });
}
