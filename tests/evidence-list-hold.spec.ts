import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';

// components/EvidenceList.jsx with `hold`: the details stay on the row being
// read while new readings arrive. Seen through Overview, its first user.

const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
const list = (page: Page) => page.locator('[data-evidence="overview"]');
const first = (page: Page) => list(page).locator('.ev-name').first();
const shown = (page: Page) => list(page).locator('.ev-detail').getByRole('heading', { level: 2 });
const row = (page: Page, i: number) => list(page).locator(`[data-problem="many-${i}"] .ev-row`);

// 30 problems and nothing else. `top` is the worst one, `gone` is not there.
async function problems(page: Page, { top = -1, gone = -1 } = {}) {
  await page.route('**/api/incidents', (r) => json(r, { signals: [], incidents: Array.from({ length: 30 }, (_, i) =>
    ({ key: `many-${i}`, category: `many-${i}`, severity: i === top ? 'crit' : 'medium', count: 1, message: `problem ${i}.` })).filter((_, i) => i !== gone) }));
}
async function refresh(page: Page, change: Parameters<typeof problems>[1]) {
  await problems(page, change);
  const read = page.waitForResponse('**/api/incidents');
  await page.clock.runFor(61_000);
  await read;
}
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/data', (r) => json(r, { hosts: [], subnets: [], leases: [], zones: [], _meta: { hosts: 'empty', subnets: 'empty', leases: 'empty', zones: 'empty' }, _totals: { hosts: 0, subnets: 0, subnetsCrit: 0, subnetsWarn: 0 } }));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', complete: true, total: 0, counts: { critical: 0, high: 0 }, events: [] }));
  await page.route('**/api/hub/health*', (r) => json(r, ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' }))));
  await problems(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  await expect(shown(page)).toContainText('problem 0.', SLOW);
  await page.waitForLoadState('networkidle');
});

test('after a search that leaves the same first row, a refresh still does not move the details', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Find a problem' }).fill('problem');
  await refresh(page, { top: 5 });
  await expect(first(page)).toContainText('problem 5.', SLOW);
  await expect(shown(page)).toContainText('problem 0.');
});

test('a search of their own moves the details to the first match', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Find a problem' }).fill('problem 7.');
  await expect(shown(page)).toContainText('problem 7.');
});

test('a clicked row that has gone is forgotten: coming back, it does not take the details again', async ({ page }) => {
  await row(page, 3).click();
  await expect(shown(page)).toContainText('problem 3.');
  await refresh(page, { gone: 3 });
  await expect(shown(page)).toContainText('problem 0.', SLOW);
  await refresh(page, {});
  await expect(row(page, 3)).toBeVisible(SLOW);
  await expect(shown(page)).toContainText('problem 0.');
});

test('a clicked row is forgotten when the Infoblox account changes', async ({ page }) => {
  await row(page, 3).click();
  await expect(shown(page)).toContainText('problem 3.');
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(shown(page)).toContainText('problem 0.');
});
