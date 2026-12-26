import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Overview's "needs you" list: ten zones with one warning are one line, each
// zone a link beside its DNS view, and the side menu, the heading and Morning
// review give one count. Failing device syncs, high setup problems and
// critical threat insights, which other pages show, are on the list too.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const VIEWS = ['Internal DNS', 'Cloud-DNS'];
const ZONES = Array.from({ length: 10 }, (_, i) => ({ id: `dns/auth_zone/g${i}`, fqdn: `zone${i}.example.test.`, view: VIEWS[i % 2], issues: ['High Neg-TTL'] }));
const HEALTHY = ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', meta: '2/2 online', availability: 'ok' }));

async function world(page: Page, { others = true } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0 }, events: [] }));
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [] }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'ok' },
    _totals: { hosts: 1, subnets: 1, subnetsCrit: 0, subnetsWarn: 0 },
    hosts: [{ id: 'infra/host/a', name: 'host-a', status: 'online' }], subnets: [], leases: [], zones: ZONES,
  }));
  await page.route('**/api/csp/license-alerts', (r) => json(r, { status: 'ok', licenses: [] }));
  await page.route('**/api/csp/asset-connectors', (r) => json(r, others
    ? { availability: 'ok', counts: { failing: 2 }, connectors: [{ name: 'ad-one', state: 'failing', word: 'Failing' }, { name: 'ad-two', state: 'failing', word: 'Failing' }] }
    : { availability: 'ok', counts: {}, connectors: [] }));
  await page.route('**/api/best-practices', (r) => json(r, { checks: others
    ? [{ id: 'hosts-down', severity: 'high', status: 'problem', title: '1 on-prem host is offline or in error', items: [{ name: 'host-c' }] }, { id: 'low', severity: 'low', status: 'problem', title: 'A small one', items: [] }]
    : [] }));
  await page.route('**/api/insights-v2', (r) => json(r, { data: others
    ? [{ insight_id: 'i1', name: 'C2 lookups from lab-a', severity: 'Critical', status: 'Needs Review' }, { insight_id: 'i2', name: 'High one', severity: 'High', status: 'Needs Review' }]
    : [] }));
}

const group = (page: Page) => page.locator('[data-problem="zones:High Neg-TTL"]');

test('ten zones with one warning are one line, each zone one click away beside its view', async ({ page }) => {
  await world(page, { others: false });
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText('1 thing needs you', { timeout: 20_000 });
  await expect(page.locator('[data-problem]')).toHaveCount(1);
  await expect(group(page)).toContainText('10 DNS zones remember "not found" too long');
  await expect(group(page)).toContainText('High negative TTL on each zone');
  await expect(group(page).getByRole('link', { name: 'Open in DNS' })).toHaveAttribute('href', '#dns?issues=1');
  const links = group(page).locator('li a');
  await expect(links).toHaveCount(10);
  for (const [i, z] of ZONES.entries()) {
    const li = group(page).locator('li').nth(i);
    await expect(li.locator('a')).toHaveText(z.fqdn.slice(0, -1));
    await expect(li.locator('a')).toHaveAttribute('href', new RegExp(`kind=zone&q=zone${i}\\.example\\.test`));
    await expect(li.locator('small')).toHaveText(z.view);
  }
  // Two columns, five rows each.
  const [a, f] = await Promise.all([links.nth(0).boundingBox(), links.nth(5).boundingBox()]);
  expect(f!.x).toBeGreaterThan(a!.x + 100);
  expect(Math.abs(f!.y - a!.y)).toBeLessThan(2);
  await links.nth(3).click();
  await expect(page).toHaveURL(/#dossier\?kind=zone&q=zone3\.example\.test/);
});

test('the side menu, the heading and Morning review give the same count', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText('4 things need you', { timeout: 20_000 });
  await expect(page.locator('[data-menu-count]').first()).toHaveText('4');
  await expect(page.locator('.ov-fold summary', { hasText: 'Morning review' })).toContainText('4 things to look at');
  await page.goto('/#daily');
  await expect(page.locator('[data-morning-answer]')).toHaveText('4 things to look at', { timeout: 20_000 });
  await expect(page.locator('[data-morning-problem]')).toHaveCount(4);
  await expect(page.locator('[data-morning-problem="zones:High Neg-TTL"] a')).toHaveText('10 DNS zones remember "not found" too long');
});

test('failing device syncs, high setup problems and critical threat insights each open their list', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  const row = (key: string) => page.locator(`[data-problem="${key}"] a.ov-line`);
  await expect(row('insights-critical')).toContainText('1 critical threat insight', { timeout: 20_000 });
  await expect(row('insights-critical')).toContainText('C2 lookups from lab-a');
  await expect(row('device-syncs')).toContainText('2 device syncs failing');
  await expect(row('device-syncs')).toContainText('ad-one, ad-two');
  await expect(row('setup-high')).toContainText('1 high setup problem');
  // The critical one is beside security, ahead of the warnings.
  await expect(page.locator('[data-problem]').first()).toHaveAttribute('data-problem', 'insights-critical');

  await row('device-syncs').click();
  await expect(page.getByRole('tab', { name: 'Connections' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByText('ad-one')).toBeVisible();

  await page.goto('/#overview');
  await row('setup-high').click();
  await expect(page.getByRole('searchbox').or(page.getByRole('textbox', { name: /Find/ })).first()).toHaveValue('high', { timeout: 20_000 });
  await expect(page.locator('[data-check-row]')).toHaveCount(1);

  await page.goto('/#overview');
  await row('insights-critical').click();
  await expect(page.getByRole('tab', { name: 'Threats' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByText('C2 lookups from lab-a')).toBeVisible();
});
