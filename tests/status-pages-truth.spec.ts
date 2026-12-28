import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, installBaselineWorld } from './page-fixtures';

// The Status pages (Overview, Daily, Best practices, Value) say only what is
// true, and say a failure once with what to do next. Findings A3-A15 and step
// 12 of the 2026-11-25 screen audit, one test each.

const down = (route: Route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const fact = (page: Page, label: string) => page.locator('.ov-fact', { hasText: label });
const subnets = (page: Page) => page.locator('[data-board-row="IPAM"]');
const SLOW = { timeout: 30_000 };

// Step 0: the pages the test data did not answer now render working.
for (const [id, ready] of [
  ['best-practices', 'Grid Masters with no HA'],
  ['value', 'DNS lookups blocked'],
] as const) {
  test(`the test data answers every request "${id}" makes on load`, async ({ page }) => {
    const fx = await installBaselineWorld(page);
    await page.goto(`/#${id}`);
    await expect(page.getByRole('main').getByText(ready).first()).toBeVisible(SLOW);
    await page.waitForLoadState('networkidle');
    expect(fx.unmatched()).toEqual([]);
    await expect(page.getByRole('main').getByText(/unavailable|did not respond|could not load|failed to fetch/i)).toHaveCount(0);
  });
}

test('A3: the inventory banner says Bloxsmith retries, and offers Try again', async ({ page }) => {
  await installBaselineWorld(page);
  let dead = true;
  await page.route('**/api/data*', (r) => (dead ? down(r) : r.fallback()));
  await page.goto('/#overview');
  const banner = page.locator('[data-failed-source="inventory"]');
  await expect(banner).toContainText('Bloxsmith tries again every 30 seconds', SLOW);
  dead = false;
  await banner.getByRole('button', { name: /^Try again/ }).click(SLOW);
  await expect(banner).toHaveCount(0, SLOW);
});

test('A4: a subnet incident opens networks, and Details labels what it counts', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents', r => json(r, {
    incidents: [{ category: 'subnet-utilization', entity_type: 'subnet', count: 2, severity: 'warn' }], signals: [],
  }));
  await page.goto('/#overview');
  const action = subnets(page).getByRole('link', { name: /^Open:/ });
  await expect(action).toHaveText('Open');
  await expect(action).toHaveAttribute('href', '#network?minUtil=70&links=1');
  await expect(subnets(page)).toContainText('networks 90% full or more');
  await expect(subnets(page)).not.toContainText('≥');
});

test('A14: with the feeds down, New issues says Not checked', async ({ page }) => {
  await installBaselineWorld(page);
  for (const p of ['**/api/data*', '**/api/incidents*', '**/api/hub/health*', '**/api/hub/security*']) await page.route(p, down);
  await page.goto('/#overview');
  await expect(fact(page, 'New issues')).toContainText('Not checked', SLOW);
  await expect(fact(page, 'New issues')).not.toContainText('No dated issues');
});

test('A13: the words are whole, and the squares say they are days', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/data*', (r) => { const d = dataPayload(); return json(r, { ...d, zones: d.zones.map((z) => ({ ...z, issues: [] })) }); });
  await page.goto('/#overview');
  await expect(page.locator('[data-board-row="DNS"]')).toContainText('No open issues', SLOW);
  await expect(page.locator('[data-board]')).not.toContainText('None open');
  await expect(fact(page, 'Changes')).toContainText(/in the last \d+ hours?/);
  const services = page.locator('[data-panel-id="overview-services"]');
  await expect(services.getByText('Last 10 days', { exact: true })).toBeVisible();
  await expect(services.getByText('Today', { exact: true })).toBeVisible();
});

// A5, after review: the panel lists no events, only totals. So the count by
// the title is the server's `counted` (the events those totals cover) or
// nothing, and there is no "Showing the newest" line about rows not shown.
test('A9: a failed Value read is said once per panel, and Print report has nothing to print', async ({ page }) => {
  await installBaselineWorld(page);
  for (const p of ['**/api/csp/value-security', '**/api/csp/value-platform', '**/api/csp/value-daily', '**/api/desk/runs']) await page.route(p, down);
  await page.goto('/#value');
  const grid = page.locator('[data-card-grid]');
  await expect(grid.locator('[data-stat="queries"]')).toContainText('Not checked', SLOW);
  await expect(grid.getByText(/Could not load (security results|platform performance)\./)).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Print report' })).toBeDisabled();
});

// Review of A9: the one failure sentence carries the same Try again as an
// unavailable panel, and a failed daily read is said once, not twice.
test('A9: each Value failure sentence has Try again, and it reads again', async ({ page }) => {
  await installBaselineWorld(page);
  let dead = true;
  for (const p of ['**/api/csp/value-security', '**/api/csp/value-platform', '**/api/csp/value-daily']) await page.route(p, (r) => (dead ? down(r) : r.fallback()));
  await page.goto('/#value');
  const grid = page.locator('[data-card-grid]');
  await expect(grid.getByText(/Could not load (security results|platform performance)\./)).toHaveCount(2, SLOW);
  await expect(grid.getByText('Daily figures could not be read')).toHaveCount(0);
  const retry = page.locator('[data-panel-id="value-security"]').getByRole('button', { name: 'Try again' });
  await expect(page.locator('[data-panel-id="value-platform"]').getByRole('button', { name: 'Try again' })).toBeVisible();
  dead = false;
  await retry.click();
  await expect(page.locator('[data-panel-id="value-security"]').getByText(/Could not load security results\./)).toHaveCount(0, SLOW);
  await expect(grid.locator('[data-stat="blocked"]')).not.toContainText('Not checked');
});

// Review of A9: the server answers 200 with an error status inside when
// Infoblox fails (go/internal/dashboard/value_security.go). Every figure then
// reads Not checked, so there is still nothing to print.
test('A9: Print report is greyed when every figure failed inside a 200 reply', async ({ page }) => {
  await installBaselineWorld(page);
  const failed = (keys: string[]) => ({ status: 'error', metrics: Object.fromEntries(keys.map((k) => [k, { status: 'error', value: null }])) });
  await page.route('**/api/csp/value-security', (r) => json(r, failed(['blocked', 'zero_day', 'sus_to_mal'])));
  await page.route('**/api/csp/value-platform', (r) => json(r, failed(['queries', 'cache_hit', 'uptime', 'dhcp_assigned', 'roaming'])));
  await page.route('**/api/csp/value-daily', (r) => json(r, { status: 'error' }));
  await page.route('**/api/desk/runs', down);
  await page.goto('/#value');
  await expect(page.locator('[data-card-grid] [data-stat="queries"]')).toContainText('Not checked', SLOW);
  await expect(page.getByRole('button', { name: 'Print report' })).toBeDisabled();
});

test('A10: Setup check says it only reads and cannot fix findings in its Help', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#best-practices');
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog')).toContainText('Look only. It lists findings and does not fix them.', SLOW);
});

test('step 12: Passed shows no tick until the checks have answered', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/best-practices', down);
  await page.goto('/#best-practices');
  const passed = page.locator('[data-tile="passed"]');
  await expect(passed).toContainText('Not checked', SLOW);
  await expect(passed.locator('.bp-ring')).not.toHaveClass(/\bok\b/);
  await expect(passed.locator('.bp-ring')).not.toHaveText('✓');
});

test('A15: Overview titles are in sentence case, in plain words', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  for (const t of ['License inventory', 'DNS queries, last 24 hours']) {
    await expect(page.getByRole('heading', { name: t, exact: true })).toBeVisible(SLOW);
  }
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Details', 'open');
    localStorage.setItem('overview.Charts', 'open');
  });
});
