import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Every /api/ response is faked from tests/page-fixtures.ts.
//
// EVERY ROW OF PANELS ENDS AT THE GRID'S RIGHT EDGE.
//
// Until 2026-10-04 a panel holding a table took the fewest tracks that covered
// its content and never one more, so a table that needed four of six tracks
// left two empty beside it. Measured on the live estate at 1580px wide: 20 rows
// ended short across Overview, Security, Infra, Incidents, Network and DNS. The
// owner was shown three live variants and chose flush rows, tables included.
//
// The rule for who is handed a row's spare tracks is a pure function with its
// own unit tests (fillRows, ui/src/lib/gridFit.test.js). This file is the other
// half: that the browser's grid ends up where that function says, on the real
// pages, at every breakpoint. tests/table-sizing.spec.ts leans on it — its
// width budget trusts each panel's `data-grown`, and what makes that number
// trustworthy is asserted here.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
    localStorage.setItem('overview.Details', 'open');
  });
  await installBaselineWorld(page);
});

// Every tab that lays its panels out in a CardGrid and holds a table.
const TABS = ['overview', 'daily', 'network', 'dns', 'security', 'infra', 'incidents', 'audit', 'assets'];

// 390 is the two-track grid, 1024 the four-track one, the rest six tracks at
// three different track widths.
const WIDTHS = [1024, 1280, 1600, 1920];

type Row = { panels: string[]; spans: number; shortBy: number };
type GridReport = { tracks: number; rows: Row[] };

// Runs in the page. Rows are read from where the browser PUT the panels (their
// top edge), never recomputed from spans, so this cannot agree with the layout
// code by sharing its arithmetic.
function readRows(): GridReport[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-card-grid]')).map((grid) => {
    const gr = grid.getBoundingClientRect();
    const tracks = parseInt(getComputedStyle(grid).getPropertyValue('--grid-tracks'), 10);
    const byTop = new Map<number, HTMLElement[]>();
    for (const el of Array.from(grid.children) as HTMLElement[]) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const top = Math.round(r.top);
      byTop.set(top, [...(byTop.get(top) ?? []), el]);
    }
    const rows = Array.from(byTop.values()).map((els) => ({
      panels: els.map(
        (el) => el.getAttribute('data-panel-id') || el.querySelector('[data-panel-id]')?.getAttribute('data-panel-id') || '(unnamed)',
      ),
      spans: els.reduce((n, el) => n + (parseInt(/span (\d+)/.exec(getComputedStyle(el).gridColumnEnd)?.[1] ?? '1', 10) || 1), 0),
      shortBy: Math.round(gr.right - Math.max(...els.map((el) => el.getBoundingClientRect().right))),
    }));
    return { tracks, rows };
  });
}

for (const tab of TABS) {
  test(`#${tab}: every row of panels ends flush with the grid`, async ({ page }) => {
    test.setTimeout(150_000);
    const short: string[] = [];
    let measured = 0;

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/#${tab}`);
      if (tab === 'security') await page.getByRole('tab', { name: /^Threats/ }).click();
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.locator('[data-card-grid] [data-panel-id]').first()).toBeVisible({ timeout: 20_000 });
      // Tables measure themselves once their rows arrive, and the grid applies
      // spans on the frame after that. Same settle as table-sizing.spec.ts.
      await page
        .waitForFunction(() => Array.from(document.querySelectorAll('table')).some((t) => t.querySelectorAll('tbody tr').length > 0), {
          timeout: 15_000,
        })
        .catch(() => {});
      await page.waitForTimeout(500);

      for (const grid of await page.evaluate(readRows)) {
        for (const row of grid.rows) {
          measured++;
          // Two ways to say the same thing, and both are checked: the pixels
          // (the last panel's right edge is the grid's) and the tracks (the
          // row's spans add up to the grid's track count, never more, which is
          // what an implicit column would look like).
          if (row.shortBy > 1 || row.spans !== grid.tracks) {
            short.push(
              `at ${width}px: row [${row.panels.join(', ')}] ends ${row.shortBy}px short, ` +
                `spans add up to ${row.spans} of ${grid.tracks} tracks`,
            );
          }
        }
      }
    }

    // A tab whose grid never rendered would pass on emptiness.
    expect(measured, `#${tab}: no rows of panels were measured at any width`).toBeGreaterThan(0);
    expect(short, short.join('\n') || undefined).toEqual([]);
  });
}

// The row of number tiles above the panels follows the same rule, by a
// different mechanism: a column count chosen from how many tiles there are
// (TILE_COLS, ui/src/components/kit.jsx). Assets has two tiles and two had no
// entry, so they sat in a four-column row at 1024 and a six-column row at 1920
// with the rest of the row empty. The other four pages are here so the rule is
// asserted for every tile row, not only the one that was broken.
for (const tab of ['network', 'dns', 'infra', 'assets']) {
  test(`#${tab}: every row of number tiles is a full row`, async ({ page }) => {
    const short: string[] = [];
    for (const width of [1024, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`/#${tab}`);
      const strip = page.getByRole('list', { name: 'Headline numbers' });
      await expect(strip).toBeVisible({ timeout: 20_000 });
      const rows = await strip.evaluate((ul) => {
        const edge = ul.getBoundingClientRect().right;
        const byTop = new Map<number, number>();
        for (const li of Array.from(ul.children)) {
          const r = li.getBoundingClientRect();
          const top = Math.round(r.top);
          byTop.set(top, Math.max(byTop.get(top) ?? 0, r.right));
        }
        return Array.from(byTop.values()).map((right) => Math.round(edge - right));
      });
      expect(rows.length, `#${tab} at ${width}px: no tiles were measured`).toBeGreaterThan(0);
      rows.forEach((shortBy, i) => {
        if (shortBy > 1) short.push(`at ${width}px: tile row ${i + 1} ends ${shortBy}px short`);
      });
    }
    expect(short, short.join('\n') || undefined).toEqual([]);
  });
}

