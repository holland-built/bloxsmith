import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld, quietElsewhere } from './page-fixtures';

// What the morning briefing may say to a customer. Each test sets up a state
// where a careless summary would overstate the result: a headline that misses
// an open incident, "None" over unknown history, or an unknown outcome called
// a failure.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const nowS = FIXED_NOW.getTime() / 1000;
const DAY = 86400;
const verdict = (page: Page) => page.locator('[data-verdict]');
const beside = (page: Page) => page.locator('[data-beside]');
const fact = (page: Page, label: string) => page.locator('.ov-fact', { hasText: label });
const incident = (key: string, severity: string, seen: number | undefined) => ({ key, category: key, severity, count: 2, message: `${key} incident`, first_detected_at: seen });
const HEALTHY = [
  { name: 'DNS', status: 'ok', meta: '2/2 online', availability: 'ok' },
  { name: 'DHCP', status: 'ok', meta: '2/2 online', availability: 'ok' },
  { name: 'Security', status: 'ok', meta: '2/2 online', availability: 'ok' },
];

// Every service healthy and every feed read, with only the given incidents open.
async function healthyWorld(page: Page, incidents: unknown[]) {
  await installBaselineWorld(page);
  await quietElsewhere(page);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0 } }));
  await page.route('**/api/incidents', (r) => json(r, { incidents, signals: [] }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'empty' },
    _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 0 },
    hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [], zones: [],
  }));
}

test('a critical incident outside the five services still sets the headline', async ({ page }) => {
  await healthyWorld(page, [incident('capacity', 'crit', nowS - 3 * DAY)]);
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="capacity"]')).toBeVisible({ timeout: 20_000 });
  await expect(verdict(page)).toContainText('1 problem');
});

test('a warning incident outside the five services asks for review', async ({ page }) => {
  await healthyWorld(page, [incident('capacity', 'warn', nowS - 3 * DAY)]);
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="capacity"]')).toBeVisible({ timeout: 20_000 });
  await expect(verdict(page)).toContainText('1 problem');
});

test('no healthy-services fact is shown when every service has an issue above', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY.map((s) => ({ ...s, status: 'crit', statusLabel: 'critical', meta: '0/2 up' }))));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 1, high: 0 } }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'empty' },
    _totals: { hosts: 1, subnets: 10, subnetsCrit: 1, subnetsWarn: 1 },
    hosts: [{ name: 'host-a', status: 'error' }], subnets: [], leases: [], zones: [],
  }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(verdict(page)).toContainText('6 problems');
  // Every line here is critical, and a critical line is never folded away (UX round 4).
  await expect(page.locator('[data-problem]')).toHaveCount(6);
  await expect(page.locator('.ov-more')).toHaveCount(0);
  await expect(fact(page, 'Healthy services')).toHaveCount(0);
});

test('"None" is said when every source was read and every open problem has a date', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'New issues')).toContainText('None in the last 24 hours', { timeout: 20_000 });
});

test('an undated health-check problem stops "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], { name: 'DHCP', status: 'crit', statusLabel: 'critical', meta: '1 error · 1/2 up', availability: 'ok' }, HEALTHY[2]]));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="svc-DHCP"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues')).toContainText('dated issues');
  await expect(fact(page, 'New issues')).not.toContainText('None in the last 24 hours');
});

test('a source that failed stops "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.route('**/api/hub/security*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues')).toContainText('Not yet available');
  await expect(fact(page, 'New issues')).not.toContainText('None in the last 24 hours');
});

test('a service that could not be read is never listed as healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], { name: 'DHCP', status: 'unknown', availability: 'unavailable' }, HEALTHY[2]]));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'Healthy services')).toContainText('DNS', { timeout: 20_000 });
  await expect(fact(page, 'Healthy services')).not.toContainText('DHCP');
  await expect(fact(page, 'Not fully checked')).toContainText('DHCP');
});

// The Changes line counts the whole 24 hours on the server (/api/csp-audit-count).
const count = (body: Record<string, unknown>) => (r: Route) => json(r, { status: 'ok', failed: 0, no_result: 0, complete: true, ceiling: 50000, ...body });

test('changes are counted over the whole day, with how many were by people', async ({ page }) => {
  await installBaselineWorld(page);
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'Changes').locator('dd')).toHaveText('3,412 in the last 24 hours, 41 of them by users', { timeout: 20_000 });
});

test('an unknown change outcome is never called failed', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', count({ total: 6, people: 6, failed: 3, no_result: 2 }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'Changes')).toContainText('6 in the last 24 hours, 6 of them by users, 3 failed, 2 with no result reported', { timeout: 20_000 });
});

test('a count that stopped early says "more than" over the whole day, never a shorter window', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', count({ total: 50000, people: 600, people_complete: false, complete: false, more: true, stopped_by: 'ceiling' }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'Changes').locator('dd')).toHaveText('More than 50,000 in the last 24 hours, at least 600 of them by users', { timeout: 20_000 });
  // The label stays "Changes" (no shorter window); its tip says the count stopped early.
  await expect(fact(page, 'Changes').locator('dt')).toHaveText(/^Changes(Counting stopped at 50,000 changes.*more changes exist.*)?$/);
});

test('a failed change count is not checked, never 0', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', (r) => json(r, { status: 'error', permission_denied: true }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(fact(page, 'Changes').locator('dd')).toHaveText('Not checked', { timeout: 20_000 });
});

// ---------- the server's own "no answer" values (normAudit, FetchHubHealth) ----------

const partialRow = (name: string, status = 'ok', meta = '2/2 online') => ({ name, status, statusLabel: status === 'ok' ? 'healthy' : 'critical', meta, availability: 'partial', reason: 'service inventory truncated at the 500-row limit' });
const errorRows = () => ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'error', statusLabel: 'unavailable', meta: 'information unavailable', availability: 'error', reason: 'Service inventory information is unavailable' }));
const oldIncident = () => incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY);

test('health rows with availability "error" stop "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [oldIncident()]);
  await page.route('**/api/hub/health*', (r) => json(r, errorRows()));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues').locator('dd')).toHaveText('Not yet available. Some sources could not be read.');
});

test('a partial service list never reads as all services healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP'), HEALTHY[2]]));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(beside(page)).toHaveText('DHCP not fully checked', { timeout: 20_000 });
  await expect(verdict(page)).toContainText('Not fully checked');
});

test('a partial source with a problem says both: what needs a look, and that it was not fully checked', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP', 'warn', '1 stopped · 1/2 up'), HEALTHY[2]]));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(verdict(page)).toContainText('1 problem', { timeout: 20_000 });
  await expect(beside(page)).toHaveText('DHCP not fully checked');
  await page.unroute('**/api/hub/health*');
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP', 'crit', '1 error · 1/2 up'), HEALTHY[2]]));
  await page.reload();
  await expect(verdict(page)).toContainText('1 problem', { timeout: 20_000 });
  await expect(beside(page)).toHaveText('DHCP not fully checked');
});

test('incidents built from a failed feed do not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_total: 0, signals_truncated: false, _meta: { subnets: 'error', zones: 'ok', leases: 'ok' }, signals_degraded: true, snoozes: {} }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(beside(page)).toHaveText('DNS, DHCP, IPAM, and Problem checks not fully checked · Could not read subnets.', { timeout: 20_000 });
  await expect(verdict(page)).toContainText('Not fully checked');
});

test('a sampled security feed does not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0, medium: 0, low: 0 }, returned: 500, truncated: true, events: [] }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(beside(page)).toHaveText('Security not fully checked', { timeout: 20_000 });
  await expect(verdict(page)).toContainText('Not fully checked');
});

test('part of the hosts, or short whole-network counts, do not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/data', (r) => json(r, { _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'empty' }, _totals: { hosts: 40, subnets: 10, subnetsCrit: 0, subnetsWarn: 0, degraded: false }, hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [], zones: [] }));
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(beside(page)).toHaveText('Hosts not fully checked', { timeout: 20_000 });
  await expect(verdict(page)).toContainText('Not fully checked');
  await page.unroute('**/api/data');
  await page.route('**/api/data', (r) => json(r, { _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'empty' }, _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 0, degraded: true }, hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [], zones: [] }));
  await page.reload();
  await expect(beside(page)).toHaveText('IPAM not fully checked', { timeout: 20_000 });
  await expect(verdict(page)).toContainText('Not fully checked');
});

test('Overview links to pending website suggestions', async ({ page }) => {
  await healthyWorld(page, [oldIncident()]);
  await page.route('**/api/lists/proposals', r => r.fulfill({ json: { ok: true, proposals: [{ list_id: 42 }] } }));
  const proposals: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/lists/proposals')) proposals.push(r.url()); });
  await page.addInitScript(() => { localStorage.setItem('overview.Charts', 'open'); localStorage.setItem('overview.Details', 'open'); });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues')).toContainText('None in the last 24 hours');
  await expect(page.getByRole('link', { name: 'Website suggestions · 1 list to review' })).toHaveAttribute('href', '#security?tab=suggestions');
  expect(proposals).toHaveLength(1);
});
