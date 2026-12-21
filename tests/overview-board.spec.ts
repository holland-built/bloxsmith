import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, installBaselineWorld } from './page-fixtures';

// Overview as a service board (2026-11-09, plans/ui-audit/AUDIT.md problem 1).
// One row per service, its open issues first with their age, and each measure
// beside the scope it was counted over. The rules carried over from the old
// tiles (overview-wall.spec.ts) hold here too: a feed nobody could read says so,
// and is never "none" or a zero.

const down = (route: Route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const row = (page: Page, name: string) => page.locator(`[data-board] [data-board-row="${name}"]`);
const key = (page: Page, name: string) => page.getByRole('region', { name: 'Key numbers' }).locator(`[data-key="${name}"]`);
const today = (page: Page, name: string) => page.locator('[data-panel-id="overview-services"] .ov-service-row').filter({ has: page.getByText(name, { exact: true }) }).locator('.ov-day').last();

// No zone has anything wrong, so the DNS row has only the dead or silent feeds to go by.
const cleanZones = (page: Page) => page.route('**/api/data*', (route) => { const d = dataPayload(); return json(route, { ...d, zones: d.zones.map((z) => ({ ...z, issues: [] })) }); });

test('the board has a row per service, each linking to its page', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  for (const [name, href] of [['DNS', '#dns'], ['DHCP', '#network?focus=leases'], ['IPAM', '#network?minUtil=90&links=1'], ['Hosts', '#infra?status=offline'], ['Security', '#security']]) {
    await expect(row(page, name).getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }
  // The six number tiles and the folded "Needs a look" are gone.
  await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(0);
  await expect(page.locator('[data-needs-a-look]')).toHaveCount(0);
});

test('an offline host is an open issue on the Hosts row, not "none"', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const hosts = row(page, 'Hosts');
  await expect(hosts).toContainText('1 of 3 hosts is not online', { timeout: 20_000 });
  await expect(hosts).toContainText('Critical');
  await expect(hosts).not.toContainText('No open issues');
  await expect(key(page, 'hosts')).toContainText(/1\s*of 3/);
  await expect(key(page, 'hosts')).toHaveAccessibleDescription(/1 of 3 hosts read are not online/);
  await expect(page.locator('[data-coverage]')).toHaveAccessibleDescription(/hosts: 3 of 3 loaded/);
});

test('an issue first seen today says new; one the board cannot place goes under Other', async ({ page }) => {
  await installBaselineWorld(page);
  // The baseline incident is about subnets, seen 8 hours ago, so it is on the
  // IPAM row (fix 1, 2026-11-24). A kind no service row claims is still shown.
  await page.route('**/api/incidents*', (route) => json(route, { incidents: [
    { category: 'capacity', count: 2, entity_type: 'subnet', first_detected_at: Date.parse('2026-01-01T12:00:00Z') / 1000 - 8 * 3600, key: 'capacity-subnet', message: 'subnets close to full', severity: 'high' },
    { category: 'mystery', count: 1, entity_type: 'widget', key: 'mystery', message: 'widgets out of step', severity: 'high' },
  ], signals: [] }));
  await page.goto('/#overview');
  await expect(row(page, 'IPAM')).toContainText('subnets close to full', { timeout: 20_000 });
  await expect(row(page, 'IPAM')).toContainText('Critical, new');
  await expect(row(page, 'Other')).toContainText('widgets out of step');
});

test('a service failing its health check never says "None open" on its row', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (route) => json(route, [
    { name: 'DNS', status: 'ok', meta: '2/2 online', availability: 'ok' },
    { name: 'DHCP', status: 'crit', statusLabel: 'critical', meta: '1 error · 10/18 up', availability: 'ok' },
    { name: 'Security', status: 'ok', meta: '3/3 online', availability: 'ok' },
  ]));
  await page.goto('/#overview');
  await expect(today(page, 'DHCP')).toHaveClass(/\bcrit\b/, { timeout: 20_000 });
  await expect(row(page, 'DHCP')).toContainText('DHCP services: 10 of 18 up');
  await expect(row(page, 'DHCP')).not.toContainText('No open issues');
  await page.getByRole('button', { name: 'Service details', exact: true, expanded: true }).click();
  await expect(page.locator('[data-board-summary]')).toContainText('DHCP 1 critical');
});

test('a real zero is shown as 0, with the scope it was counted over', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/dns-qps*', (route) => json(route, { count: 2, rows: [{ hour: '2026-01-01T10:00:00.000', avg_value: 3 }, { hour: '2026-01-01T11:00:00.000', avg_value: 0 }] }));
  await page.goto('/#overview');
  await expect(key(page, 'dns')).toContainText(/0\.0\s*a second/, { timeout: 20_000 });
  await expect(key(page, 'dns')).toHaveAccessibleDescription(/latest hourly average/i);
});

test('a dead inventory feed says unavailable and not checked, never a number or "none"', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/data*', down);
  await page.goto('/#overview');
  for (const name of ['subnets', 'hosts']) {
    await expect(key(page, name)).toContainText('Not checked', { timeout: 20_000 });
    await expect(key(page, name)).not.toContainText(/0\s*of/);
  }
  await expect(page.getByRole('region', { name: 'Also today' }).locator('.br-fact', { hasText: 'DHCP leases' })).toContainText('Not checked');
  await expect(row(page, 'Hosts')).toContainText('Not checked');
  await expect(row(page, 'Hosts')).not.toContainText('No open issues');
  await expect(page.locator('[data-coverage]')).toContainText('Information is unavailable');
});

test('a dead incidents feed leaves the service rows "not checked", not "None open"', async ({ page }) => {
  await installBaselineWorld(page);
  await cleanZones(page);
  await page.route('**/api/incidents*', down);
  await page.goto('/#overview');
  await expect(row(page, 'DNS')).toContainText('Not checked', { timeout: 20_000 });
  await expect(row(page, 'IPAM')).not.toContainText('No open issues');
});

test('the board scrolls inside its own box at 390px, and the page does not', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const box = page.getByRole('region', { name: 'Service board' });
  await expect(box).toBeVisible({ timeout: 20_000 });
  await expect(box).toHaveAttribute('tabindex', '0');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'the document scrolls sideways').toBeLessThanOrEqual(0);
});

test('a clear Security row over a truncated sample says it is only clear for that sample', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/hub/security*', (route) => json(route, { availability: 'ok', counts: { critical: 0, high: 0 }, truncated: true, returned: 50, rows: [] }));
  await page.goto('/#overview');
  await expect(row(page, 'Security')).toContainText('none in the latest 50 events', { timeout: 20_000 });
  await expect(row(page, 'Security')).not.toContainText('No open issues');
});

// Health is only shown when all sources answered; a dead feed is never a green day.

test('with the incidents and health feeds dead, no service count or row says Healthy and no day is green', async ({ page }) => {
  await installBaselineWorld(page);
  await cleanZones(page);
  await page.route('**/api/incidents*', down);
  await page.route('**/api/hub/health*', down);
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText('Not checked', { timeout: 20_000 });
  await expect(today(page, 'DNS')).toHaveClass(/\bnone\b/);
  for (const name of ['DNS', 'DHCP', 'Security']) await expect(today(page, name)).not.toHaveClass(/\bok\b/);
  await expect(page.locator('[data-board]')).not.toContainText('Healthy');
  await expect(page.locator('[data-panel-id="overview-services"] .ov-strip')).toHaveCount(5);
  await expect(page.locator('.ov-strip .ov-day.ok')).toHaveCount(0);
});

test('with the incidents feed dead, a zone with an issue is still on the DNS row, and no day is green', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents*', down);
  await page.goto('/#overview');
  await expect(row(page, 'DNS')).toContainText('1 DNS zone with issues', { timeout: 20_000 });
  await expect(row(page, 'DNS')).not.toContainText('No open issues');
  await expect(today(page, 'DNS')).toHaveClass(/\bwarn\b/);
});

test('a service whose health check answers unknown is not Healthy', async ({ page }) => {
  await installBaselineWorld(page);
  await cleanZones(page);
  await page.route('**/api/incidents*', (route) => json(route, { incidents: [] }));
  await page.route('**/api/hub/health*', (route) => json(route, ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'unknown', meta: '' }))));
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText('Not checked', { timeout: 20_000 });
  await expect(today(page, 'DNS')).toHaveClass(/\bnone\b/);
  await expect(row(page, 'DNS')).not.toContainText('Healthy');
});

test('a past day with no issue on record is an outline, never green', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents*', (route) => json(route, { incidents: [] }));
  await page.goto('/#overview');
  const days = page.locator('[data-panel-id="overview-services"] .ov-service-row', { hasText: 'DNS' }).locator('.ov-day');
  await expect(days).toHaveCount(10, { timeout: 20_000 });
  for (let i = 0; i < 9; i++) await expect(days.nth(i)).toHaveClass(/\bnone\b/);
});

test("a service whose own check says healthy still shows Needs action when a critical issue is open on it", async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (route) => json(route, [{ name: 'Security', status: 'ok', statusLabel: 'healthy', meta: '' }]));
  await page.goto('/#overview');
  await expect(row(page, 'Security')).toContainText('3 critical or high security events', { timeout: 20_000 });
  await expect(today(page, 'Security')).toHaveClass(/\bcrit\b/);
});
