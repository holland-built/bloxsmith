import type { Page } from '@playwright/test';

export const domOrder = (page: Page) =>
  page.$$eval('[data-panel-id]', (els) => els.map((e) => e.getAttribute('data-panel-id')));

const SETTLE_MS = 800;

// Changes the viewport and waits for the grid to finish reacting to it.
export async function narrowTo(page: Page, width: number, height?: number) {
  await page.setViewportSize({ width, height: height ?? page.viewportSize()?.height ?? 2400 });
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await page.waitForTimeout(SETTLE_MS);
}

// Everything about the grid that a breakpoint change is allowed to move, in one
// read, so "and it is identical a second later" can be a single toEqual.
//
// `rendered` is the track count the BROWSER produced (implicit columns and all);
// `declared` is the --grid-tracks the CSS set at this breakpoint, which is the
// same number readGeometry works from. The two disagreeing is the bug, stated
// directly: anything above `declared` is a column no rule ever asked for.
export const gridShape = (page: Page) =>
  page.evaluate(() => {
    const grid = document.querySelector('[data-card-grid]') as HTMLElement;
    if (!grid) return null;
    const cs = getComputedStyle(grid);
    const tracks = cs.gridTemplateColumns.split(' ').filter(Boolean);
    // A page's own list (DNS, Addresses, Servers) sits above the grid, not in it.
    const cards = [...document.querySelectorAll('[data-card-grid] [data-panel-id]')].map((el) => ({
      id: el.getAttribute('data-panel-id')!,
      // Rounded to whole pixels: sub-pixel jitter between two reads of a
      // stationary card is the browser's rounding, not an oscillation.
      width: Math.round((el as HTMLElement).getBoundingClientRect().width),
      span: (el as HTMLElement).style.gridColumn || '',
    }));
    return {
      rendered: tracks.length,
      declared: Number(cs.getPropertyValue('--grid-tracks').trim()),
      trackPx: tracks.join(' '),
      gridWidth: grid.clientWidth,
      gap: parseFloat(cs.columnGap) || 0,
      cards,
    };
  });

/** The window at another size, with two frames for the page to follow. For a check
 *  that walks one open page through several widths. */
export async function resizeTo(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}
