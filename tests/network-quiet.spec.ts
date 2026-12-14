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
  const strip = page.getByRole('list', { name: 'Headline numbers' });
  const full = strip.getByRole('button', { name: /^≥90% 1$/ });
  await expect(full).toBeVisible({ timeout: 20_000 });
  // The Apple-Linear headline strip has neutral tiles; the problem number
  // and warning icon carry the status colour.
  const cardColor = await page.evaluate(() => {
    const el = document.createElement('span');
    el.style.backgroundColor = 'var(--color-card)';
    document.body.appendChild(el);
    const c = getComputedStyle(el).backgroundColor;
    el.remove();
    return c;
  });
  expect(await full.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(cardColor);
  const num = full.locator('.kpi-num');
  const numColor = await num.evaluate((el) => getComputedStyle(el).color);
  const subnetsColor = await strip.getByRole('button', { name: /^Networks/ }).locator('.kpi-num').evaluate((el) => getComputedStyle(el).color);
  expect(numColor).not.toBe(subnetsColor);
  await expect(num.locator('svg')).toBeVisible();
  // The explanation is the tile's description, not part of its name.
  await expect(full).toHaveAccessibleDescription(/90% full or more/);

  // In the list, a healthy bar is the quiet mark and a full one is the critical colour.
  const rows = page.locator('[data-panel-id="network-exhaustion"] [data-ev-row]');
  const bar = (addr: string) => rows.filter({ hasText: addr }).locator('.h-full').evaluate((el) => getComputedStyle(el).backgroundColor);
  const token = (value: string) => page.evaluate((v) => {
    const el = document.createElement('span'); el.style.backgroundColor = v; document.body.appendChild(el);
    const c = getComputedStyle(el).backgroundColor; el.remove(); return c;
  }, value);
  expect(await bar('10.10.0.0')).toBe(await token('var(--color-status-success-quiet)'));
  expect(await bar('10.30.0.0')).toBe(await token('var(--color-crit)'));
  // The short row says the count; the status word is beside the open one.
  await expect(rows.filter({ hasText: '10.30.0.0' })).toContainText('5 free');
  const tag = page.locator('[data-panel-id="network-exhaustion"] .ev-tag');
  await expect(tag).toHaveText('Nearly full');
  await rows.filter({ hasText: '10.10.0.0' }).click();
  await expect(tag).toHaveText('Room available');
});

test('a lease that never ends says never, and names lose their quote marks', async ({ page }) => {
  await page.route('**/api/csp/dhcp-leases*', (route) => route.fulfill(json({
    status: 'ok', count: 1,
    rows: [{ address: '10.10.10.55', hostname: '"Mac"', ends: '9999-12-31T23:59:59Z', hardware: 'de:ad:be:ef:d0:0d', state: 'used' }],
  })));
  await page.goto('/#network');
  const row = page.locator('[data-panel-id="network-dhcp-leases"] tbody tr').first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.getByRole('cell').nth(1)).toHaveText('Mac');
  await expect(row.getByRole('cell').nth(2)).toHaveText('never');
});
