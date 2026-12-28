import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test('the panels on Overview are the six charts, suggested actions and the two licence lists', async ({ page }) => {
  await installBaselineWorld(page);
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-panel-id="dns-hero"]')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.locator('[data-panel-id]').evaluateAll(els => els.map(el => el.getAttribute('data-panel-id')))).toEqual(['dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services', 'incidents-soc-queue', 'incidents-action-volume', 'license-inventory', 'licence-use']);
});
