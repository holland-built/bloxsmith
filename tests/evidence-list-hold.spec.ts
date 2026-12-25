import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';

// components/EvidenceList.jsx with `hold`: the details stay on the row being
// read while new readings arrive. Seen through the DNS page's zone list.

const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
const list = (page: Page) => page.locator('[data-panel-id="dns-zones"]');
const first = (page: Page) => list(page).locator('.ev-name').first();
const shown = (page: Page) => list(page).locator('.ev-detail').getByRole('heading', { level: 2 });
const row = (page: Page, i: number) => list(page).locator(`[data-ev-row="z${i}"]`);
const zone = (i: number) => `zone${String(i).padStart(2, '0')}.example.`;

// 30 zones. `top` is the one with an issue, so it goes first; `gone` is not there.
async function zones(page: Page, { top = -1, gone = -1 } = {}) {
  const all = Array.from({ length: 30 }, (_, i) => ({ id: `z${i}`, fqdn: zone(i), view: 'v', records: 1, ttl: i === top ? 30 : 3600, neg_ttl: 900, issues: i === top ? ['TTL Too Low'] : [], anomaly: i === top }));
  await page.route('**/api/data*', (r) => json(r, {
    subnets: [], leases: [], hosts: [], zones: all.filter((_, i) => i !== gone), dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: {},
    _meta: { subnets: 'ok', leases: 'ok', dnsViews: 'ok', zones: 'ok', hosts: 'ok', secPolicies: 'ok', feeds: 'ok', auditLogs: 'ok' },
  }));
}
async function refresh(page: Page, change: Parameters<typeof zones>[1]) {
  await zones(page, change);
  const read = page.waitForResponse('**/api/data*');
  await page.clock.runFor(61_000);
  await read;
}
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await zones(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Zone details/ }).click();
  await expect(shown(page)).toContainText(zone(0), SLOW);
  await page.waitForLoadState('networkidle');
});

test('after a search that leaves the same first row, a refresh still does not move the details', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Filter zones' }).fill('zone');
  await refresh(page, { top: 5 });
  await expect(first(page)).toContainText(zone(5), SLOW);
  await expect(shown(page)).toContainText(zone(0));
});

test('a search of their own moves the details to the first match', async ({ page }) => {
  await list(page).getByRole('searchbox', { name: 'Filter zones' }).fill(zone(7));
  await expect(shown(page)).toContainText(zone(7));
});

test('a clicked row that has gone stays open and says so, and the note goes when it is back', async ({ page }) => {
  await row(page, 3).click();
  await expect(shown(page)).toContainText(zone(3));
  await refresh(page, { gone: 3 });
  const note = list(page).locator('[data-row-left]');
  await expect(note).toContainText(`${zone(3)} is no longer in this list.`, SLOW);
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
