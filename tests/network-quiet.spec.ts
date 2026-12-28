import { test, expect } from './fixtures';
import { installFixtures, ALL_PAGES, FIXED_NOW } from './page-fixtures';

// Network in the dashboard look (2026-11-10): healthy is quiet and only
// problems carry colour, and a lease reads the way a person says it.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, ALL_PAGES);
});

test('the full band is coloured, healthy is not', async ({ page }) => {
  await page.goto('/#network');
  await expect(page.locator('.quick-nets tr[data-list-row] [data-state="crit"]')).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(0);
  // In the list, a healthy bar is the quiet mark and a full one is the critical colour.
  await page.getByLabel('Filter networks').fill('10.');
  const rows = page.locator('[data-panel-id="network-exhaustion"] tr[data-list-row]');
  const bar = (addr: string) => rows.filter({ hasText: addr }).first().locator('.net-use-bar > span').evaluate((el) => getComputedStyle(el).backgroundColor);
  const token = (value: string) => page.evaluate((v) => {
    const el = document.createElement('span'); el.style.backgroundColor = v; document.body.appendChild(el);
    const c = getComputedStyle(el).backgroundColor; el.remove(); return c;
  }, value);
  expect(await bar('10.10.0.0')).toBe(await token('var(--color-series)'));
  expect(await bar('10.30.0.0')).toBe(await token('var(--color-crit)'));
  await rows.filter({ hasText: '10.30.0.0' }).first().click();
  await expect(page.locator('.group-details')).toContainText('5 addresses');
  await expect(rows.filter({ hasText: '10.30.0.0' }).first().locator('[data-state]')).toHaveAttribute('data-state', 'crit');
  await expect(rows.filter({ hasText: '10.10.0.0' }).locator('[data-state]')).toHaveAttribute('data-state', 'ok');
});

test('a lease that never ends says never, and names lose their quote marks', async ({ page }) => {
  await page.route('**/api/csp/dhcp-leases*', (route) => route.fulfill(json({
    status: 'ok', count: 1,
    rows: [{ address: '10.10.10.55', hostname: '"Mac"', ends: '9999-12-31T23:59:59Z', hardware: 'de:ad:be:ef:d0:0d', state: 'used' }],
  })));
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^Leases/ }).click();
  const row = page.locator('[data-panel-id="network-dhcp-leases"] tbody tr').first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.getByRole('cell').nth(1)).toHaveText('Mac');
  await expect(row.getByRole('cell').nth(2)).toHaveText('never');
});
