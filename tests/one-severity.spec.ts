import { test, expect } from './fixtures';
import { installSecurityHours, installBaselineWorld } from './page-fixtures';

// The full menu.

// Fix 2 (2026-11-24), "one problem, one severity, on every page". Each test
// here failed on the code before it.

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test('zones with issues get the same word and colour on Daily and DNS', async ({ page }) => {
  await page.goto('/#daily');
  const daily = page.locator('[data-daily-tile="zones"] .dy-verdict');
  await expect(daily).toHaveText('Review');
  await expect(daily).toHaveClass(/\bwarn\b/);
  const dailyColour = await daily.evaluate(el => getComputedStyle(el).color);
  await page.goto('/#dns');
  await expect(page.locator('[data-dns-summary]')).toContainText('Review');
  await page.getByRole('tab', { name: /^Other lists/ }).click();
  const count = page.locator('.dns-kind-n').first();
  await expect(count).toBeVisible();
  await expect(count).toHaveCSS('color', dailyColour);
});

test('a subnet 90% full or more is red on Daily, as on Network', async ({ page }) => {
  await page.goto('/#daily');
  const daily = page.locator('[data-daily-tile="subnets"] .dy-verdict');
  await expect(daily).toHaveText('Needs action');
  await expect(daily).toHaveClass(/\bcrit\b/);
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await expect(page.locator('.chart-split-part[data-state="crit"]')).toHaveCount(1);
});

test('Changes says the red word for its red tiles', async ({ page }) => {
  await page.goto('/#changes');
  const v = page.locator('[data-changes-cell="deletions"] .ov-verdict');
  await expect(v).toHaveText('Needs action');
  await expect(v).toHaveClass(/\bcrit\b/);
});

test('a host whose status is ok is online: not on Daily\'s list, not Other on Infra', async ({ page }) => {
  await page.goto('/#daily');
  const card = page.locator('[data-panel-id="daily-hosts-attention"]');
  await expect(card).toContainText('baseline-host-c');
  await expect(card).not.toContainText('baseline-host-a');
  await expect(card).toContainText('2 listed');
  await page.goto('/#infra?status=not-online');
  const list = page.locator('[data-panel-id="infra-host-inventory"]');
  await expect(list.getByText('baseline-nios-x-east')).toBeVisible();
  await expect(list.getByText('baseline-bloxone-sj-01')).toHaveCount(0);
});

test('the category chips match the rows Triage lists', async ({ page }) => {
  await page.goto('/#incidents');
  const chips = page.locator('[data-panel-id="incidents-categories"] .inc-chip');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toContainText('1');
  await expect(chips.nth(0)).toContainText('1 critical');
  await expect(chips.nth(1)).toContainText('1 medium');
});

test('Threat Events by hour says its bars come from fewer rows than its legend counts', async ({ page }) => {
  await installSecurityHours(page);
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const card = page.locator('[data-panel-id="security-threat-events"]');
  await expect(card).toContainText('Showing the newest 3 of 20 events.');
  // Daily lists no events, only totals, so it has no rows to say this about
  // (review of screen audit A5, 2026-11-25).
  await page.goto('/#daily');
  await expect(page.locator('[data-panel-id="daily-security-today"]').getByText('Critical')).toBeVisible();
  await expect(page.locator('[data-panel-id="daily-security-today"] [data-legend-note]')).toHaveCount(0);
});

test('a network is labelled with the count Infoblox reports, which Used plus Free add up to', async ({ page }) => {
  await page.goto('/#network');
  // The row gives the server's count, never one worked out from the prefix.
  const row = page.locator('.quick-nets tbody tr').filter({ hasText: '10.30.0.0/24' });
  await row.click();
  await expect(page.locator('.group-details')).toContainText('249 of 254');
  await expect(page.locator('.group-details')).toContainText('5 addresses');
  await expect(page.getByText(/\b256\b/)).toHaveCount(0);
});
