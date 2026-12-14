import { test, expect } from './fixtures';
import { ASSETS_BY_ADDRESS_NONE, installBaselineWorld } from './page-fixtures';

// The dossier's Assets row asks /api/csp/assets?q=<query>. For an IP or MAC
// that is Infoblox's asset search, which only sees devices synced in the last
// 7 days (go/internal/dashboard/assetsearch.go). So an empty answer there must
// say "not seen in the last 7 days", the same words as the Assets search, not
// "the inventory holds none", which claims more than was asked.

test('an IP no device carries says "not seen in the last 7 days"', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/assets?*', (r) => r.fulfill({ json: ASSETS_BY_ADDRESS_NONE }));
  await page.goto('/#dossier?q=10.9.9.9');

  const row = page.locator('[data-dossier-source="assets"]');
  await expect(row).toHaveAttribute('data-dossier-state', 'none');
  await expect(row).toContainText('No managed device with that address was seen in the last 7 days');
  await expect(row).not.toContainText('inventory holds none');
});

test('a name nothing carries keeps the inventory wording', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/assets?*', (r) => r.fulfill({ json: {
    availability: 'ok', rows: [], total: 0, has_more: false, page: 0, page_size: 50, sort: 'last_seen', dir: 'desc',
  } }));
  await page.goto('/#dossier?q=nothing-here.example');

  const row = page.locator('[data-dossier-source="assets"]');
  await expect(row).toHaveAttribute('data-dossier-state', 'none');
  await expect(row).toContainText('the inventory holds none');
});

test('review: a dossier name lookup explicitly includes unmanaged assets', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/assets?*', r => r.fulfill({ json: {
    availability: 'ok', total: 1, rows: [{ cqid: 'unmanaged', name: 'unmanaged-printer', managed: false }],
  } }));
  const requested = page.waitForRequest(r => r.url().includes('/api/csp/assets?'));
  await page.goto('/#dossier?q=unmanaged-printer');
  expect(new URL((await requested).url()).searchParams.get('managed')).toBe('all');
  await expect(page.locator('[data-dossier-source="assets"]')).toContainText('unmanaged-printer');
});
