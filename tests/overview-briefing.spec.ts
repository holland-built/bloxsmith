import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';

// What the morning briefing may say to a customer. Each test sets up a state
// where a careless summary would overstate the result: a headline that misses
// an open incident, "None" over unknown history, or an unknown outcome called
// a failure.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const nowS = FIXED_NOW.getTime() / 1000;
const DAY = 86400;
const verdict = (page: Page) => page.locator('[data-verdict]');
const fact = (page: Page, label: string) => page.locator('.br-fact', { hasText: label });
const incident = (key: string, severity: string, seen: number | undefined) => ({ key, category: key, severity, count: 2, message: `${key} incident`, first_detected_at: seen });
const HEALTHY = [
  { name: 'DNS', status: 'ok', meta: '2/2 online', availability: 'ok' },
  { name: 'DHCP', status: 'ok', meta: '2/2 online', availability: 'ok' },
  { name: 'Security', status: 'ok', meta: '2/2 online', availability: 'ok' },
];

// Every service healthy and every feed read, with only the given incidents open.
async function healthyWorld(page: Page, incidents: unknown[]) {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0 } }));
  await page.route('**/api/incidents', (r) => json(r, { incidents, signals: [] }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok' },
    _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 0 },
    hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [],
  }));
}

test('a critical incident outside the five services still sets the headline', async ({ page }) => {
  await healthyWorld(page, [incident('capacity', 'crit', nowS - 3 * DAY)]);
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="capacity"]')).toBeVisible({ timeout: 20_000 });
  await expect(verdict(page)).toHaveText('Needs action');
});

test('a warning incident outside the five services asks for review', async ({ page }) => {
  await healthyWorld(page, [incident('capacity', 'warn', nowS - 3 * DAY)]);
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="capacity"]')).toBeVisible({ timeout: 20_000 });
  await expect(verdict(page)).toHaveText('Review recommended');
});

test('no healthy-services fact is shown when every service has an issue above', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY.map((s) => ({ ...s, status: 'crit', statusLabel: 'critical', meta: '0/2 up' }))));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 1, high: 0 } }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok' },
    _totals: { hosts: 1, subnets: 10, subnetsCrit: 1, subnetsWarn: 1 },
    hosts: [{ name: 'host-a', status: 'error' }], subnets: [], leases: [],
  }));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Needs action', { timeout: 20_000 });
  for (const key of ['svc-DNS', 'svc-DHCP', 'svc-Security', 'hosts-offline', 'subnet-full', 'security']) {
    await expect(page.locator(`[data-problem="${key}"]`)).toBeVisible();
  }
  await expect(fact(page, 'Healthy services')).toHaveCount(0);
});

test('"None" is said when every source was read and every open problem has a date', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.goto('/#overview');
  await expect(fact(page, 'New issues')).toContainText('None in the last 24 hours', { timeout: 20_000 });
});

test('an undated health-check problem stops "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], { name: 'DHCP', status: 'crit', statusLabel: 'critical', meta: '1 error · 1/2 up', availability: 'ok' }, HEALTHY[2]]));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="svc-DHCP"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues')).toContainText('dated issues');
  await expect(fact(page, 'New issues')).not.toContainText('None in the last 24 hours');
});

test('a source that failed stops "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY)]);
  await page.route('**/api/hub/security*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues')).toContainText('Not yet available');
  await expect(fact(page, 'New issues')).not.toContainText('None in the last 24 hours');
});

test('a service that could not be read is never listed as healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], { name: 'DHCP', status: 'unknown', availability: 'unavailable' }, HEALTHY[2]]));
  await page.goto('/#overview');
  await expect(fact(page, 'Healthy services')).toContainText('DNS', { timeout: 20_000 });
  await expect(fact(page, 'Healthy services')).not.toContainText('DHCP');
  await expect(fact(page, 'Not fully checked')).toContainText('DHCP');
});

// The Changes line counts the whole 24 hours on the server (/api/csp-audit-count).
const count = (body: Record<string, unknown>) => (r: Route) => json(r, { status: 'ok', failed: 0, no_result: 0, complete: true, ceiling: 50000, ...body });

test('an unknown change outcome is never called failed', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', count({ total: 6, people: 6, failed: 3, no_result: 2 }));
  await page.goto('/#overview');
  await expect(fact(page, 'Changes')).toContainText('6 in the last 24 hours, 6 of them by users, 3 failed, 2 with no result reported', { timeout: 20_000 });
});

test('a count that stopped early says "more than" over the whole day, never a shorter window', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', count({ total: 50000, people: 600, people_complete: false, complete: false, more: true, stopped_by: 'ceiling' }));
  await page.goto('/#overview');
  await expect(fact(page, 'Changes').locator('> span:last-child')).toHaveText('More than 50,000 in the last 24 hours, at least 600 of them by users', { timeout: 20_000 });
  // The label stays "Changes" (no shorter window); its tip says the count stopped early.
  await expect(fact(page, 'Changes').locator('.br-label')).toHaveText(/^Changes(Counting stopped at 50,000 changes.*more changes exist.*)?$/);
});

test('a failed change count is not checked, never 0', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/csp-audit-count', (r) => json(r, { status: 'error', permission_denied: true }));
  await page.goto('/#overview');
  await expect(fact(page, 'Changes').locator('> span:last-child')).toHaveText('Not checked', { timeout: 20_000 });
});

// ---------- the server's own "no answer" values (normAudit, FetchHubHealth) ----------

const partialRow = (name: string, status = 'ok', meta = '2/2 online') => ({ name, status, statusLabel: status === 'ok' ? 'healthy' : 'critical', meta, availability: 'partial', reason: 'service inventory truncated at the 500-row limit' });
const errorRows = () => ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'error', statusLabel: 'unavailable', meta: 'information unavailable', availability: 'error', reason: 'Service inventory information is unavailable' }));
const oldIncident = () => incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY);

test('health rows with availability "error" stop "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [oldIncident()]);
  await page.route('**/api/hub/health*', (r) => json(r, errorRows()));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues').locator('> span:last-child')).toHaveText('Not yet available. Some sources could not be read.');
});

test('a partial service list never reads as all services healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP'), HEALTHY[2]]));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
});

test('a partial source with a warning stays unconfirmed, and a critical problem still wins', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP', 'warn', '1 stopped · 1/2 up'), HEALTHY[2]]));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
  await page.unroute('**/api/hub/health*');
  await page.route('**/api/hub/health*', (r) => json(r, [HEALTHY[0], partialRow('DHCP', 'crit', '1 error · 1/2 up'), HEALTHY[2]]));
  await page.reload();
  await expect(verdict(page)).toHaveText('Needs action', { timeout: 20_000 });
});

test('incidents built from a failed feed do not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_total: 0, signals_truncated: false, _meta: { subnets: 'error', zones: 'ok', leases: 'ok' }, signals_degraded: true, snoozes: {} }));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
});

test('a sampled security feed does not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0, medium: 0, low: 0 }, returned: 500, truncated: true, events: [] }));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
});

test('part of the hosts, or short whole-network counts, do not read as all healthy', async ({ page }) => {
  await healthyWorld(page, []);
  await page.route('**/api/data', (r) => json(r, { _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok' }, _totals: { hosts: 40, subnets: 10, subnetsCrit: 0, subnetsWarn: 0, degraded: false }, hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [] }));
  await page.goto('/#overview');
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
  await page.unroute('**/api/data');
  await page.route('**/api/data', (r) => json(r, { _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok' }, _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 0, degraded: true }, hosts: [{ name: 'host-a', status: 'online' }], subnets: [], leases: [] }));
  await page.reload();
  await expect(verdict(page)).toHaveText('Status unconfirmed', { timeout: 20_000 });
});

test('a failed site-list read stops "None" being claimed', async ({ page }) => {
  await healthyWorld(page, [oldIncident()]);
  await page.route('**/api/lists/proposals*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="dns-ttl-anomaly"]')).toBeVisible({ timeout: 20_000 });
  await expect(fact(page, 'New issues').locator('> span:last-child')).toHaveText('Not yet available. Some sources could not be read.');
});

// On a phone each issue's action was a full button on a line of its own under
// the issue. Now it is a plain link on the issue's line. Sizes are layout sizes
// (offsetHeight), which a press animation's scale cannot shrink.
const LONG = 'Windows Wireless guest network in the Frankfurt head office building at 80% utilization';
for (const w of [390, 320]) {
  test.describe(`touch at ${w}px`, () => {
    test.use({ viewport: { width: w, height: 844 }, hasTouch: true, isMobile: true });
    test('an issue and its action share a line, long issues wrap, and the link opens its issue', async ({ page }) => {
      await healthyWorld(page, []);
      await page.route('**/api/incidents', (r) => json(r, {
        incidents: [incident('dns-ttl-anomaly', 'warn', nowS - 3 * DAY), { ...incident('subnet-utilization', 'warn', nowS - 3 * DAY), count: 1 }],
        signals: [{ category: 'subnet-utilization', message: LONG, severity: 'warn' }],
      }));
      await page.route('**/api/data', (r) => json(r, {
        _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok' }, _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 1 },
        hosts: [{ name: 'host-a', status: 'error' }], subnets: [], leases: [],
      }));
      await page.goto('/#overview');
      const row = (key: string) => page.locator(`[data-problem="${key}"]`);
      await expect(row('hosts-offline')).toBeVisible({ timeout: 20_000 });
      await expect(row('subnet-utilization')).toContainText('Frankfurt');
      for (const key of ['hosts-offline', 'dns-ttl-anomaly', 'subnet-utilization']) {
        const m = await row(key).evaluate((li) => {
          const title = li.querySelector<HTMLElement>('.br-title')!;
          const link = li.querySelector<HTMLElement>('a')!;
          const [t, l] = [title.getBoundingClientRect(), link.getBoundingClientRect()];
          const s = getComputedStyle(link);
          return {
            beside: l.left >= t.right && l.right <= innerWidth,
            offCentre: Math.abs((t.top + t.bottom) / 2 - (l.top + l.bottom) / 2),
            lines: Math.round((title.offsetHeight - 2 * parseFloat(getComputedStyle(title).paddingTop)) / parseFloat(getComputedStyle(title).lineHeight)),
            h: link.offsetHeight, w: link.offsetWidth,
            look: [s.borderTopWidth, s.backgroundColor, s.textDecorationLine],
          };
        });
        expect(m.beside, `${key}: the link is beside its issue`).toBe(true);
        expect(m.offCentre, key).toBeLessThanOrEqual(2);
        expect(m.h, key).toBeGreaterThanOrEqual(44);
        expect(m.w, key).toBeGreaterThanOrEqual(44);
        expect(m.look, key).toEqual(['0px', 'rgba(0, 0, 0, 0)', 'underline']);
        if (key === 'hosts-offline' && w === 390) expect(m.lines, 'a short issue is one line').toBe(1);
        if (key === 'subnet-utilization') expect(m.lines, 'a long issue wraps').toBeGreaterThan(1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const link = row('subnet-utilization').getByRole('link');
      await expect(link).toHaveAccessibleName(/Frankfurt/);
      const href = (await link.getAttribute('href'))!;
      await link.tap();
      await expect(page).toHaveURL((u) => u.hash === href);
    });
  });
}
