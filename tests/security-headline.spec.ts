import { test, expect } from './fixtures';
import { installSecurityHours, installFixtures, FIXED_NOW } from './page-fixtures';
import { openEvent } from './block-helpers';

// Security leads with one line and one table of names (the calm look of DNS,
// 2026-12-23), and Block is a quiet action in the opened row. The numbers
// that have no page of their own are one quiet line under the table. The
// fixture's /api/hub/security counts 1 critical and 2 high; /api/lookalikes
// has 1 suspicious of 1; /api/axur has 9 credentials from 2 suppliers.

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, 'security');
});

const list = (page: import('@playwright/test').Page) => page.locator('[data-sec-list]');
const other = (page: import('@playwright/test').Page) => page.locator('[data-sec-other]');

test('the top line and the quiet line answer "am I under attack" from the feeds the page loads', async ({ page }) => {
  await page.goto('/#security');
  await expect(page.getByRole('region', { name: 'Headline numbers' })).toHaveCount(0);
  await expect(list(page).locator('[data-sec-summary]')).toHaveText('Last hour: 20 requests · 3 critical or high');
  await expect(other(page)).toHaveText('1 suspicious lookalike · No exposures reported · 9 exposed credentials from 2 suppliers');
  // Critical or high is in red, and says so in words.
  await list(page).getByLabel('Filter requests').fill('bad.baseline.example');
  await expect(list(page).locator('tr[data-list-row] .sec-risk-crit')).toHaveText('High');
  // A number is a jump to the panel it came from.
  await other(page).getByRole('button', { name: '1 suspicious lookalike' }).click();
  await expect(page.locator('[data-panel-id="security-lookalike-domains"]')).toBeFocused();
});

test('Block is in the details of a logged event, absent on one already blocked, and shows at rest', async ({ page }) => {
  await page.goto('/#security');
  // Every name is listed, with the total it comes from.
  await list(page).getByLabel('Filter requests').fill('baseline');
  await expect(list(page).locator('tr[data-list-row]')).toHaveCount(2);
  await expect(list(page)).toContainText('Showing the newest 2 of 20 events.');
  // The high event's lookup was already blocked by policy (GUI audit R2-C1).
  await expect(list(page).locator('tr[data-list-row]', { hasText: 'bad.baseline.example' })).toContainText('Blocked');
  const high = await openEvent(page, 'bad.baseline.example');
  await expect(high.getByRole('button', { name: /^Block/ })).toHaveCount(0);
  const medium = await openEvent(page, 'watch.baseline.example');
  await page.mouse.move(0, 0);
  // Shown without hovering (GUI audit R2-C1, round 3).
  await expect(medium.getByRole('button', { name: 'Block watch.baseline.example', exact: true })).toHaveCSS('opacity', '1');
});

test('a feed that answers without its counts says not known, not 0', async ({ page }) => {
  // Registered after the fixtures, so these win for the two routes.
  const json = (body: unknown) => (route: import('@playwright/test').Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/hub/security*', json({ availability: 'ok', events: [] }));
  await page.route('**/api/axur*', json({ configured: true, vendors: [] }));
  await page.goto('/#security');
  await expect(list(page).locator('[data-sec-summary]')).toHaveText('Request count not known · critical or high not known');
  await expect(other(page)).toContainText('Exposed credentials not known');
  await expect(other(page)).not.toContainText(/\b0\b/);
});

test('request totals and severity counts can be missing independently', async ({ page }) => {
  let data: object = { events: [], counted: 0, total: 0, complete: true };
  await page.route('**/api/hub/security*', route => route.fulfill({ json: { availability: 'ok', ...data } }));
  await page.goto('/#security');
  const line = list(page).locator('[data-sec-summary]');
  await expect(line).toHaveText('Last hour: 0 requests · critical or high not known');
  data = { counts: { critical: 0, high: 0 } };
  await page.reload();
  await expect(line).toHaveText('Request count not known · 0 critical or high');
});

test('an empty exposures answer reads No exposures reported, matching the panel', async ({ page }) => {
  // The fixture's /api/csp/exposures is ok with data: {}.
  await page.goto('/#security');
  await other(page).getByRole('button', { name: 'No exposures reported' }).click();
  await expect(page.locator('[data-panel-id="security-exposures"]')).toBeFocused();
  await expect(page.locator('[data-panel-id="security-exposures"]')).toContainText('No exposures found');
});

for (const theme of ['light', 'dark']) {
  test(`the risk words keep their colours in ${theme}`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#security');
    for (const [name, light, dark] of [
      ['bad.baseline.example', 'rgb(197, 0, 0)', 'rgb(255, 97, 102)'],
      ['watch.baseline.example', 'rgb(163, 83, 9)', 'rgb(245, 166, 35)'],
    ]) {
      await list(page).getByLabel('Filter requests').fill(name);
      await expect(list(page).locator('tr[data-list-row] [class*="sec-risk-"]')).toHaveCSS('color', theme === 'light' ? light : dark);
    }
  });
}

test('a replacement stays in Charts until Restore original, even across tab changes', async ({ page }) => {
  const name = '__chart_testsecurity';
  const chart = { v: 1, title: 'Saved activity', tab: 'security', replaces: 'security-threat-feed-activity',
    picks: { count: 'dns', split: 'qtype', window: '7d', over: 'none', top: 10 } };
  let saved = true;
  await page.route('**/api/views', r => r.fulfill({ json: { views: saved ? [{ name }] : [] } }));
  await page.route('**/api/views/' + name, r => {
    if (r.request().method() === 'DELETE') saved = false;
    return r.fulfill({ json: { name, chart } });
  });
  await page.route('**/api/chart?*', r => r.fulfill({ json: { status: 'empty' } }));
  await page.goto('/#security');
  const charts = page.getByRole('tab', { name: 'Charts' });
  await expect(charts).toBeVisible();
  const threats = page.getByRole('tab', { name: /^Threats/ });
  await threats.click();
  const original = page.locator('[data-panel-id="security-threat-feed-activity"]');
  await expect(original).toHaveCount(0);
  await charts.click();
  await page.getByRole('button', { name: 'About: Saved activity' }).click();
  await page.getByRole('button', { name: 'Restore original' }).click();
  await expect(charts).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Requests' })).toHaveAttribute('aria-selected', 'true');
  await threats.click();
  await expect(original).toBeVisible();
});

test('the hourly chart fills the whole row at desktop width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installSecurityHours(page);
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const hero = page.locator('[data-panel-id="security-threat-events"]');
  await expect(hero.getByRole('heading')).toBeVisible();
  await expect.poll(() => hero.evaluate(el => el.getBoundingClientRect().width === el.closest('[data-card-grid]')!.getBoundingClientRect().width)).toBe(true);
});
