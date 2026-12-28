import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';

// components/EvidenceList.jsx with `hold`: the details stay on the row being
// read while new readings arrive. Seen through the DNS page's failed lookups.

const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
const list = (page: Page) => page.locator('[data-panel-id="dns-failed-lookups"]');
const first = (page: Page) => list(page).locator('.ev-name').first();
const shown = (page: Page) => list(page).locator('.ev-detail').getByRole('heading', { level: 2 });
const row = (page: Page, i: number) => list(page).locator(`[data-ev-row="${zone(i)}"]`);
const zone = (i: number) => `zone${String(i).padStart(2, '0')}.example.`;

// Eight names, most failed first. `top` is put above them all; `gone` is not there.
async function zones(page: Page, { top = -1, gone = -1 } = {}) {
  const names = Array.from({ length: 8 }, (_, i) => ({ name: zone(i), count: i === top ? 900 : 100 - i })).filter((_, i) => i !== gone);
  await page.route('**/api/csp/dns-failures*', (r) => json(r, {
    status: 'ok', window: new URL(r.request().url()).searchParams.get('window'), source: 'failure_records', total: 5000,
    codes: { nxdomain: 4000, servfail: 500, refused: 300, other: 200 }, codes_status: 'ok', names, names_status: 'ok',
  }));
}
async function refresh(page: Page, change: Parameters<typeof zones>[1]) {
  await zones(page, change);
  const read = page.waitForResponse('**/api/csp/dns-failures*');
  await page.clock.runFor(61_000);
  await read;
}
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await zones(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#dns?failed=1');
  await expect(shown(page)).toContainText(zone(0), SLOW);
  await page.waitForLoadState('networkidle');
});

test('after a search that leaves the same first row, a refresh still does not move the details', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Filter names' }).fill('zone');
  await refresh(page, { top: 5 });
  await expect(first(page)).toContainText(zone(5), SLOW);
  await expect(shown(page)).toContainText(zone(0));
});

test('a search of their own moves the details to the first match', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Filter names' }).fill(zone(7));
  await expect(shown(page)).toContainText(zone(7));
});

test('a clicked row that has gone stays open and says so, and the note goes when it is back', async ({ page }) => {
  await row(page, 3).click();
  await expect(shown(page)).toContainText(zone(3));
  await refresh(page, { gone: 3 });
  const note = list(page).locator('[data-row-left]');
  await expect(note).toContainText(`${zone(3)} is no longer among the names that failed most.`, SLOW);
  await expect(shown(page)).toContainText(zone(3));
  await refresh(page, {});
  await expect(note).toHaveCount(0, SLOW);
  await expect(shown(page)).toContainText(zone(3));
});

test('a clicked row is forgotten when the Infoblox account changes', async ({ page }) => {
  await row(page, 3).click();
  await expect(shown(page)).toContainText(zone(3));
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  // Nothing of the old account stays, and the next read fills the list again.
  await expect(shown(page)).toHaveCount(0);
  await page.clock.runFor(61_000);
  await expect(shown(page)).toContainText(zone(0), SLOW);
});
