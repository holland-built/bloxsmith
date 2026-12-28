import { test, expect } from './fixtures';
import { openOverviewDetails } from './overview-details';
import { installBaselineWorld } from './page-fixtures';
import { gridShape, narrowTo } from './layout-helpers';

// Every /api/ response is faked from tests/page-fixtures.ts, which is what
// took this file off playwright.config.ts's LIVE_TENANT_SPECS list on
// 2026-08-13. It was excluded from CI because it asserts on data only a live
// Infoblox tenant serves; the fixtures are that data, identical on every
// machine, so it now runs on the ubuntu runner too.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});


// Locks in the panel-sizing model: DataTable.jsx's measured column widths plus
// ui.jsx's content-driven grid span. Three invariants, checked for every <table>
// on every tab, at four viewport widths:
//
//  1. No table overflows its scroll wrapper (overflow-x-hidden means overflow
//     is invisibly clipped data, not just an ugly scrollbar).
//  2. A cell may only be visually clipped if its column opted into a ceiling
//     via an explicit inline max-width on the <th> (the maxCh mechanism).
//     A clipped cell in a column with NO max-width is the original bug:
//     truncated text while other columns waste space.
//  3. A panel is no wider than its own content needs, plus the tracks its row
//     had left over. This one used to be computed and only console.logged. It
//     is now asserted — see below.
//
//     THE SECOND HALF IS NEW (2026-10-04) AND DELIBERATE. Rows end flush now:
//     the owner chose that after seeing it on the real pages, so a table alone
//     in its row is handed the rest of the row and IS wider than its content.
//     The invariant keeps its teeth because the allowance is not a number this
//     spec picks. applyLayout publishes on each grid item how many tracks it
//     was handed (`data-grown`), tests/flush-rows.spec.ts proves those tracks
//     are exactly what the row had spare, and anything a panel holds beyond
//     them is still the old defect: a span that stopped following its content.
//
// WHY THIS RUNS AT FOUR WIDTHS. Before the content-driven span landed, `span={4}`
// meant 4-of-4 tracks below the xl breakpoint and 4-of-6 above it, so the Audit
// Log panel got NARROWER (976px -> 817px) when the window was widened from 1024
// to 1280, and started clipping. A single-width run cannot see that.

// Overview left this list on 2026-11-09: its only DataTable is License
// Inventory, which the test server leaves empty.
const TABS = ['network', 'dns', 'security', 'infra', 'incidents', 'audit'];

// The four widths the sizing model was measured against. 1024 is the md
// breakpoint (4 tracks), the rest are xl (6 tracks) with very different track
// widths, which is the unit invariant 3's budget is denominated in.
const WIDTHS = [1024, 1280, 1600, 1920];

// Every tab in TABS renders at least one <DataTable> (verified against
// ui/src/tabs/*.jsx). If a tab is ever found to legitimately have no tables
// under any conditions, name it here with a comment explaining why — do not
// let the whole suite pass on emptiness by default.
//
// NOT covered, stated rather than silently skipped: provision, selfservice,
// editor and drift render no <table> at all (zero DataTable references, zero
// raw tables), and ai has one that exists only after a user query. There is
// nothing on those tabs for these invariants to be true or false about.
const TABS_WITH_NO_TABLES = new Set<string>();

// Tolerance on invariant 3, and the honest reason there is one.
//
// This spec and DataTable.jsx compute "how much width does this content need"
// with two independent estimators. They are deliberately reconciled below (the
// per-column sort/badge/buffer allowances), and after that the tightest panel
// across a 94-panel sweep sat 12px inside its budget. The two will never agree
// exactly: this spec infers per-column padding from CSS classes while DataTable
// reads it from its own constants, and both round sub-pixel text metrics.
//
// 20px is CELL_PAD — one cell's horizontal padding, DataTable's own smallest
// unit of column width. Below that granularity a disagreement is measurement
// noise; above it, it is a layout change. It is not a cushion sized to make the
// check pass: a real regression here is hundreds of pixels. Confirmed by running
// this assertion against the pre-fix code, where Daily's "DNS Zone Issues"
// exceeded its budget by ~1,128px at 1920.
const ESTIMATOR_TOLERANCE = 20;

type Violation = {
  kind: 'overflow' | 'unbounded-clip' | 'panel-too-wide' | 'row-not-filled' | 'grid-not-found';
  panel: string;
  detail: string;
};

type TableReport = {
  panel: string;
  violations: Violation[];
  wastedWidth: number;
  budget: number;
};

// Runs inside the page. Measures every <table> reachable at call time and
// returns structured findings — never throws, never asserts (that happens
// in the test body so failures name tab + panel + numbers).
function measureTables(tolerance: number): TableReport[] {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  function measureText(text: string, font: string, spacing = 0): number {
    ctx.font = font;
    ctx.letterSpacing = `${spacing}px`;
    return ctx.measureText(text || '').width;
  }

  function cardFor(table: Element): HTMLElement | null {
    let el: Element | null = table;
    while (el) {
      if (el.className && typeof el.className === 'string' && el.className.includes('bg-card')) return el as HTMLElement;
      el = el.parentElement;
    }
    return null;
  }

  const tables = Array.from(document.querySelectorAll('table'));
  const reports: TableReport[] = [];

  for (const table of tables) {
    // Visited tabs stay mounted. Only the active group has measurable cells.
    if (table.closest('[role="tabpanel"][hidden]')) continue;
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    if (rows.length === 0) continue; // no data loaded yet — skip, don't fail

    const wrapper = table.parentElement;
    if (!wrapper) continue;

    // The zone list, Addresses' network table (.quick-nets) and Security's list fill
    // the page, outside CardGrid. They have no spare tracks. Check their actual width
    // as well as overflow and clipping.
    const nets = !!table.closest('.quick-nets');
    const sec = !!table.closest('[data-sec-list]');
    const native = nets || sec || table.closest('.quick-zones, .ov-problems, [aria-labelledby=ov-yesterday]');
    const card = cardFor(table);
    const h2 = card?.querySelector('h2') as HTMLElement | null;
    const panel = nets ? 'Network list' : sec ? 'Security list' : table.closest('.quick-zones') ? 'Zone list' : h2?.textContent?.trim() || '(untitled panel)';
    const violations: Violation[] = [];

    // Invariant 1: wrapper never x-scrolls.
    const overflowPx = wrapper.scrollWidth - wrapper.clientWidth;
    if (overflowPx > 1) {
      violations.push({
        kind: 'overflow',
        panel,
        detail: `wrapper.scrollWidth=${wrapper.scrollWidth}px > clientWidth=${wrapper.clientWidth}px (overflow ${overflowPx}px)`,
      });
    }

    // --- the terms invariant 3's budget is built from -------------------------

    // (a) What the panel's HEADER demands, measured the same way ui.jsx's Card
    //     does: the title on one line plus the controls in `right`. A panel
    //     whose header is wider than its table is legitimately wider than its
    //     table — Overview's "Top Subnets by Utilization" carries a filter box,
    //     a site select and an Export button, and those set its width.
    let headFloor = 0;
    if (h2) {
      const headRow = h2.parentElement as HTMLElement;
      const gapH = parseFloat(getComputedStyle(headRow).columnGap) || 0;
      headFloor = Math.ceil(measureText(h2.textContent || '', getComputedStyle(h2).font));
      const kids = Array.from(headRow.children) as HTMLElement[];
      // Everything after the spacer: the panel's controls, then its buttons.
      const spacer = kids.findIndex((k) => k.classList.contains('flex-1'));
      for (const el of kids.slice(spacer + 1)) headFloor += gapH + el.scrollWidth;
    }

    // (b) One grid track plus one gap: the span is the FEWEST whole tracks that
    //     cover the panel's need, so it can overshoot by strictly less than one
    //     track. Read from the live grid, never hardcoded — the track width is
    //     completely different at 1024 (4 tracks) and 1920 (6 tracks).
    let trackPlusGap = 0;
    // (c) The tracks this panel was handed because its row had them spare.
    let grownTracks = 0;
    if (card) {
      let item: HTMLElement | null = card;
      while (item && !item.parentElement?.hasAttribute('data-card-grid')) item = item.parentElement;
      const gridEl = item?.parentElement as HTMLElement | null;
      if (gridEl) {
        const ggs = getComputedStyle(gridEl);
        const tracks = ggs.gridTemplateColumns.split(' ').filter(Boolean);
        trackPlusGap = Math.ceil(parseFloat(tracks[0]) + (parseFloat(ggs.columnGap) || 0));
        grownTracks = Number(item?.dataset.grown || 0);
      }
    }
    // A missing grid makes the budget below STRICTER, so it can never turn a
    // real violation into a pass — but it would report a made-up 0px track and
    // blame the span logic for a measurement that never happened. Say which it
    // was instead. (Observed for real: running this spec against the pre-fix
    // ui.jsx, which has no data-card-grid marker, printed "one track+gap 0px".)
    if (!native && trackPlusGap === 0) {
      violations.push({
        kind: 'grid-not-found',
        panel,
        detail:
          'could not find the enclosing [data-card-grid] to read a track width from, so the width budget below is ' +
          'missing its one-track term and any panel-too-wide result for this panel is unproven',
      });
    }

    // Per-column analysis (invariant 2 + the width accounting).
    const headCells = Array.from(table.querySelectorAll('thead th'));
    let wastedWidth = 0;
    let shortfall = 0;
    let needTotal = 0;

    headCells.forEach((th, colIndex) => {
      const label = (th.textContent || '').trim();
      const hasMaxWidth = !!(th as HTMLElement).style.maxWidth;
      const allotted = (th as HTMLElement).getBoundingClientRect().width;

      // Measure the header the way DataTable paints it: uppercase and with its
      // letter-spacing, and without the aria-hidden sort glyph (the 17px
      // allowance below covers that). Measuring the bare label under-counted,
      // which the system font's wider glyphs used to hide inside the tolerance.
      const header = (th.querySelector('button') as HTMLElement) || (th as HTMLElement);
      const hs = getComputedStyle(header);
      const clone = header.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
      const raw = (clone.textContent || '').trim();
      const painted = hs.textTransform === 'uppercase' ? raw.toUpperCase() : raw;
      let neededWidth = measureText(painted, hs.font, parseFloat(hs.letterSpacing) || 0);

      // The cell font is a property of the column, not the row — read it once.
      // Reading it per cell forces a style recalc per cell and made this sweep
      // roughly 50x slower for the same answer.
      const probe = rows[0]?.children[colIndex] as HTMLElement | undefined;
      const probeInner = (probe?.firstElementChild as HTMLElement) || probe;
      const cellFont = probeInner ? getComputedStyle(probeInner).font : '';

      let anyClipped = false;
      let maxCellClipDetail = '';

      for (const tr of rows) {
        const td = tr.children[colIndex] as HTMLElement | undefined;
        if (!td) continue;
        const inner = td.firstElementChild?.classList.contains('sr-only') ? td : (td.firstElementChild as HTMLElement) || td;
        const clientW = inner.clientWidth;
        const scrollW = inner.scrollWidth;
        if (scrollW > clientW + 1) {
          anyClipped = true;
          if (!hasMaxWidth) {
            maxCellClipDetail = `cell text="${(inner.textContent || '').trim().slice(0, 40)}" scrollWidth=${scrollW}px > clientWidth=${clientW}px`;
          }
        }
        const w = measureText((inner.textContent || '').trim(), cellFont);
        if (w > neededWidth) neededWidth = w;
      }

      // Reconcile with DataTable.jsx's own constants so "needed" here is the
      // same quantity it sizes the panel from, not a near-miss:
      //   CELL_PAD 20            px-2.5 on both sides of every th/td
      //   MEASURE_BUFFER 3       its sub-pixel rounding allowance
      //   SORT_AFFORDANCE_PAD 17 the ▲/▼ room on a sortable header (a <button>)
      //   BADGE_PAD 20           a status pill's own px-2.5
      neededWidth += 20 + 3;
      if (th.querySelector('button')) neededWidth += 17;
      neededWidth = Math.ceil(neededWidth);
      if (rows.some((tr) => (tr.children[colIndex]?.firstElementChild as HTMLElement)?.className?.includes?.('rounded-full'))) {
        neededWidth += 20;
      }

      if (anyClipped && !hasMaxWidth) {
        violations.push({
          kind: 'unbounded-clip',
          panel,
          detail: `column "${label}" clipped with no explicit max-width opt-in (th has no inline max-width) — ${maxCellClipDetail}`,
        });
      }

      needTotal += neededWidth;
      wastedWidth += Math.max(0, allotted - neededWidth);
      shortfall += Math.max(0, neededWidth - allotted);
    });

    // Invariant 3. wastedWidth sums only the POSITIVE slack per column, so a
    // table with one squeezed column and one roomy one reports more slack than
    // the panel actually has spare — `shortfall` is that squeeze, added back so
    // both sides of the comparison are the same quantity.
    const budget = Math.max(0, headFloor - needTotal) + trackPlusGap + grownTracks * trackPlusGap + shortfall + tolerance;
    // A tab owns the whole row. Check that exact width instead of budgeting
    // spare tracks as if another card could sit alongside it.
    const fullRow = table.closest('.page-panels > [data-panel-id]');
    if (native) {
      const gap = wrapper.clientWidth - table.getBoundingClientRect().width;
      if (Math.abs(gap) > 1) violations.push({ kind: 'row-not-filled', panel, detail: 'table width gap ' + gap });
    } else if (fullRow) {
      const gap = fullRow.parentElement!.getBoundingClientRect().width - fullRow.getBoundingClientRect().width;
      if (Math.abs(gap) > 1) violations.push({ kind: 'row-not-filled', panel, detail: `row and card widths differ by ${gap}px` });
    } else if (wastedWidth > budget) {
      violations.push({
        kind: 'panel-too-wide',
        panel,
        detail:
          `panel holds ${Math.round(wastedWidth)}px more width than its content needs, budget ${Math.round(budget)}px ` +
          `(header floor ${Math.round(headFloor)}px, content needs ${Math.round(needTotal)}px, ` +
          `one track+gap ${trackPlusGap}px, ${grownTracks} spare track(s) from its row, ` +
          `squeezed columns ${Math.round(shortfall)}px, tolerance ${tolerance}px). ` +
          `The panel's grid span is not following its content — see the CONTENT-DRIVEN PANEL WIDTH block in ui/src/components/ui.jsx`,
      });
    }

    reports.push({ panel, violations, wastedWidth: Math.round(wastedWidth), budget: Math.round(budget) });
  }

  return reports;
}

test.describe('table column sizing', () => {
  for (const tab of TABS) {
    test(`tab "#${tab}": tables fit their wrapper, clip only where opted in, and are no wider than their content and their row's spare tracks`, async ({ page }) => {
      test.setTimeout(150_000);
      const allViolations: Violation[] = [];

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(`/#${tab}`);
        await expect(page.locator('h1').first()).toBeVisible();

        // Data loads async and some panels take several seconds; poll until at
        // least one table has rows (or time out, in which case we simply have
        // nothing to measure on this tab — not a failure).
        await page
          .waitForFunction(() => Array.from(document.querySelectorAll('table')).some((t) => t.querySelectorAll('tbody tr').length > 0), {
            timeout: 15000,
          })
          .catch(() => {});

        // Let layout settle (fonts, async row updates, and the rAF the grid
        // schedules before it applies spans) after the poll succeeds.
        await page.waitForTimeout(500);

        const reports = await page.evaluate(measureTables, ESTIMATOR_TOLERANCE);
        if (tab === 'dns') {
          expect(reports.some(r => r.panel === 'Zone list')).toBe(true);
          for (const [group, id] of [['Traffic', 'dns-services'], ['Other lists', 'dns-dnssec-health'], ['Other lists', 'dns-rpz']]) {
            await page.getByRole('tab', { name: new RegExp('^' + group) }).click();
            await expect(page.locator(`[data-panel-id="${id}"] tbody tr`).first()).toBeVisible();
            await page.waitForTimeout(500); // the tab was hidden: its table is sized once it shows, as after a load
            const more = await page.evaluate(measureTables, ESTIMATOR_TOLERANCE);
            expect(more.some(r => r.panel !== 'Zone list')).toBe(true);
            reports.push(...more);
          }
          await page.getByRole('tab', { name: /^Zones/ }).click();
          const gap = await page.locator('.quick-zones table').evaluate(table =>
            Math.abs(table.getBoundingClientRect().width - table.parentElement!.clientWidth));
          expect(gap).toBeLessThanOrEqual(1);
        }

        // measureTables() only returns entries for tables that actually had
        // `tbody tr` rows at measurement time. If every panel on this tab
        // failed to load (dead feed, slow server, broken render), reports is
        // empty and the loop below iterates zero times — silently "passing"
        // without ever exercising the sizing invariants. Fail loudly instead.
        if (!TABS_WITH_NO_TABLES.has(tab)) {
          expect(
            reports.length,
            `#${tab} at ${width}px: expected at least one table with rows to be measured, found none — panels likely failed to load`,
          ).toBeGreaterThan(0);
        }

        for (const r of reports) {
          for (const v of r.violations) allViolations.push({ ...v, detail: `at ${width}px viewport: ${v.detail}` });
          // eslint-disable-next-line no-console
          console.log(`[table-sizing] ${width}px #${tab} :: "${r.panel}" spare width ${r.wastedWidth}px (budget ${r.budget}px)`);
        }
      }

      const message = allViolations
        .map((v) => `#${tab} :: panel "${v.panel}" :: [${v.kind}] ${v.detail}`)
        .join('\n');

      expect(allViolations, message || undefined).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// THE WIDTHS ABOVE ARE ALL FRESH LOADS, AND THAT IS WHY THEY PASSED.
//
// The sweep at the top of this file visits four widths by navigating at each
// one. A grid that has only ever been laid out at 390px carries no inline span
// written for six tracks, so there is nothing stale in it and the sizing
// invariants hold. The failure people actually hit is a grid laid out WIDE and
// then narrowed with those spans still on the elements — and it was invisible
// to every spec in this repo for exactly that reason.
//
// Measured at commit b41767a by loading at 1920 and narrowing to 390:
//
//   #security   gridTemplateColumns "0px 0px 110.3px 110.3px 73.4px"  5 tracks
//   #network    gridTemplateColumns "0px 0px 153px 153px"             4 tracks
//   #incidents  gridTemplateColumns "23.6px 23.6px 129.4px 129.4px"   4 tracks
//
// on a `grid-cols-2` grid, with the widest inline span reading `span 5 / span 5`
// and security-threat-events rendering 38px wide. Re-read a second later it was
// byte-identical — a fixpoint, not a frame of transient churn, which is why the
// third assertion below is "and it is the same one second later" rather than a
// longer wait.
//
// 1024 is the narrowest window the app draws for, and the md grid (4 tracks):
// where the arithmetic readGeometry does, (clientWidth - (N-1)*gap) / N, could
// disagree with the browser's own rounding.
const TRANSITION_STEPS = [
  { width: 1920, tracks: 6 },
  { width: 1024, tracks: 4 },
];

test.describe('breakpoint transitions', () => {
  for (const tab of TABS) {
    test(`tab "#${tab}": narrowing from 1920 keeps the grid the shape the CSS declares`, async ({ page }) => {
      test.setTimeout(150_000);

      await page.setViewportSize({ width: TRANSITION_STEPS[0].width, height: 2400 });
      await page.goto(`/#${tab}`);
      if (tab === 'dns') await page.getByRole('tab', { name: /^Traffic/ }).click();
      if (tab === 'incidents') await openOverviewDetails(page);
      if (tab === 'network') await page.getByRole('tab', { name: /^IP spaces/ }).click();
      if (tab === 'infra') await page.getByRole('tab', { name: /^Health/ }).click();
      if (tab === 'security') await page.getByRole('tab', { name: /^Threats/ }).click();
      await expect(page.locator('h1').first()).toBeVisible();
      await page
        .waitForFunction(
          () => Array.from(document.querySelectorAll('table')).some((t) => t.querySelectorAll('tbody tr').length > 0),
          { timeout: 15000 },
        )
        .catch(() => {});
      await page.waitForTimeout(800);

      let shape = await gridShape(page);
      expect(shape, `#${tab} renders no [data-card-grid]`).not.toBeNull();

      for (const step of TRANSITION_STEPS) {
        if (step.width !== TRANSITION_STEPS[0].width) await narrowTo(page, step.width);
        shape = (await gridShape(page))!;

        // The CSS and the class string agree about this number — that is what
        // ui/src/lib/gridTracks.test.js checks statically. Pinned to a literal
        // here as well so this spec fails if BOTH sides move together.
        expect(shape.declared, `#${tab} at ${step.width}px: --grid-tracks`).toBe(step.tracks);

        // THE ASSERTION THE BUG WOULD HAVE FAILED. Anything above `declared` is
        // an implicit column, which only exists because some card asked for more
        // tracks than this breakpoint has.
        expect(
          shape.rendered,
          `#${tab} at ${step.width}px: the browser laid out ${shape.rendered} columns where the CSS declares ` +
            `${shape.declared} — gridTemplateColumns "${shape.trackPx}". The extra ones are implicit columns ` +
            `created by a card carrying a stale inline span; see readGeometry in ui/src/components/ui.jsx.`,
        ).toBe(shape.declared);

        // No card may ask for more tracks than exist. The inline span is the
        // offender in this bug — the starved card is only its victim.
        for (const card of shape.cards) {
          const n = Number((/span (\d+)/.exec(card.span) || ['', '0'])[1]);
          expect(n, `#${tab} at ${step.width}px: ${card.id} carries "${card.span}"`).toBeLessThanOrEqual(shape.declared);
        }

        // And nothing may be starved below a single track. 38px on a grid whose
        // narrowest legal card is one track wide is the symptom that gets
        // reported, so it is asserted directly rather than inferred.
        const oneTrack = (shape.gridWidth - (shape.declared - 1) * shape.gap) / shape.declared;
        for (const card of shape.cards) {
          expect(
            card.width,
            `#${tab} at ${step.width}px: ${card.id} is ${card.width}px, under one ${Math.round(oneTrack)}px track`,
          ).toBeGreaterThanOrEqual(Math.floor(oneTrack) - 1);
        }
      }

      // NO OSCILLATION. The 2026-08-10 failure was self-sustaining — the stale
      // span kept the implicit columns alive, which kept the clamp from firing,
      // which kept the stale span — so it read identically a second later and a
      // "wait longer" fix would never have arrived. The mirror-image regression
      // is a layout that repairs itself by ratcheting a track off per pass, and
      // this catches that too. (The one legitimate way these two reads can
      // differ is the 30s data poll landing inside the window and changing a
      // table's measured need; if that is ever seen, widen this to compare only
      // `rendered`/`declared`/`trackPx` — do not delete it.)
      const again = await gridShape(page);
      expect(again, `#${tab}: the grid changed shape one second after settling at 1024px`).toEqual(shape);
    });
  }
});

// ---------------------------------------------------------------------------
// THE PROBES AND THE CELLS THEY STAND IN FOR MUST RENDER THE SAME FONT.
//
// DataTable sizes its columns with canvas measureText against three hidden
// probe spans, and each probe is only a valid stand-in while it carries the
// same type as the element it measures: sansProbeRef against the body cells,
// monoProbeRef against the mono ones, headProbeRef against the <th>. If a probe
// and its element ever get different sizes, every column width is computed for
// a table that is not on screen — and nothing throws, nothing looks obviously
// broken, and the numbers are simply wrong.
//
// That is not a hypothetical. Moving 441 call sites onto the type-scale role
// tokens had to move `text-sm` on the table, on sansProbeRef and on monoProbeRef
// in one step, and had to leave the 10.5px header pair alone on BOTH sides.
// This test is what makes the next such move safe: it reads the rendered font,
// not the class string, so it holds however the classes are spelled.
//
// It compares the four properties canvas measureText actually reads — style,
// weight, size, family — and deliberately not line-height; the comment in the
// probe below records the measurement behind that.
//
// CELL_PAD = 20 is checked here too, for the same reason. It is a hard-coded
// constant in DataTable.jsx standing for px-2.5 on each side of a cell, and
// index.css's density comment says the horizontal padding is deliberately NOT
// density-driven so the measurer cannot go stale.
test('DataTable probes render the same font as the cells they measure', async ({ page }) => {
  await page.goto('/#assets');
  const table = page.locator('table').first();
  await expect(table).toBeVisible({ timeout: 20_000 });

  const r = await page.evaluate(() => {
    // WHAT measureText ACTUALLY READS, and what it ignores.
    //
    // The first version of this compared the whole `font` shorthand and failed
    // on a difference that has always been there and never mattered:
    // headProbeRef is rendered as a SIBLING of the scroll wrapper, outside the
    // <table>, so it inherits the page's leading while the <th> inherits the
    // table's. Measured: 10.5px/15.75px on the probe against 10.5px/15px on the
    // th. Canvas measureText computes glyph advances and does not read
    // line-height at all, so that difference cannot move a column by one pixel.
    //
    // Size, weight, style and family are the four that DO change the advances,
    // and those are what this compares.
    const font = (el: Element | null) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    };
    const padding = (el: Element | null) =>
      el ? [getComputedStyle(el).paddingLeft, getComputedStyle(el).paddingRight] : null;

    // The probes are the three hidden absolutely-positioned spans DataTable
    // renders as siblings of the scroll wrapper, in source order.
    const probes = [...document.querySelectorAll<HTMLElement>('span[style*="visibility: hidden"]')]
      .filter((s) => s.style.position === 'absolute');
    const table = document.querySelector('table');
    const th = table?.querySelector('th') ?? null;
    const td = table?.querySelector('tbody td') ?? null;

    return {
      probeCount: probes.length,
      // sans probe: no font-mono, not the smaller header probe
      sansProbe: font(probes.find((p) => !p.className.includes('mono') && !p.className.includes('text-note')) ?? null),
      monoProbe: font(probes.find((p) => p.className.includes('mono')) ?? null),
      headProbe: font(probes.find((p) => p.className.includes('tracking-wide')) ?? null),
      tableFont: font(table),
      thFont: font(th),
      tdPad: padding(td),
      thPad: padding(th),
    };
  });

  expect(r.probeCount, 'DataTable should render its measurement probes').toBeGreaterThanOrEqual(3);

  // The body probe stands in for cells that inherit the table's own font.
  expect(r.sansProbe, 'sansProbeRef must render the same font as the table body').toBe(r.tableFont);
  // The header probe stands in for the <th>, which carries its own size.
  expect(r.headProbe, 'headProbeRef must render the same font as a <th>').toBe(r.thFont);
  // The mono probe differs only in family, so its SIZE must still match.
  const sizeOf = (f: string | null) => f?.match(/(\d+(?:\.\d+)?)px/)?.[1];
  expect(sizeOf(r.monoProbe), 'monoProbeRef must be the body size, differing only in family').toBe(sizeOf(r.tableFont));
  expect(r.monoProbe, 'monoProbeRef must actually be a mono family').toMatch(/mono|Menlo|Consolas|ui-monospace/i);

  // CELL_PAD = 20 means 10px each side, on both th and td.
  expect(r.tdPad, 'td horizontal padding must stay at CELL_PAD/2 each side').toEqual(['10px', '10px']);
  expect(r.thPad, 'th horizontal padding must stay at CELL_PAD/2 each side').toEqual(['10px', '10px']);
});
