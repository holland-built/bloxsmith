import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { forward, range } from './pager';
import { installBaselineWorld } from './page-fixtures';

// Overview's "needs you" list: ten zones with one warning are one line, each
// zone a link beside its DNS view, and the side menu, the heading and list give one count. Failing device syncs, high setup problems and
// critical threat insights, which other pages show, are on the list too.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const VIEWS = ['Internal DNS', 'Cloud-DNS'];
const ZONES = Array.from({ length: 10 }, (_, i) => ({ id: `dns/auth_zone/g${i}`, fqdn: `zone${i}.example.test.`, view: VIEWS[i % 2], issues: ['High Neg-TTL'] }));
const PASSED = [{ id: 'quiet', severity: 'high', status: 'passed', title: 'Nothing to fix', items: [] }];
const HEALTHY = ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', meta: '2/2 online', availability: 'ok' }));

async function world(page: Page, { others = true, zones = ZONES as unknown[] } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (r) => json(r, HEALTHY));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', counts: { critical: 0, high: 0 }, events: [] }));
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [] }));
  await page.route('**/api/data', (r) => json(r, {
    _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'ok' },
    _totals: { hosts: 1, subnets: 1, subnetsCrit: 0, subnetsWarn: 0 },
    hosts: [{ id: 'infra/host/a', name: 'host-a', status: 'online' }], subnets: [], leases: [], zones,
  }));
  await page.route('**/api/csp/license-alerts', (r) => json(r, { status: 'ok', licenses: [] }));
  await page.route('**/api/csp/asset-connectors*', (r) => json(r, others
    ? { availability: 'ok', counts: { failing: 2 }, connectors: [{ name: 'ad-one', state: 'failing', word: 'Failing' }, { name: 'ad-two', state: 'failing', word: 'Failing' }] }
    : { availability: 'ok', counts: {}, connectors: [] }));
  await page.route('**/api/best-practices*', (r) => json(r, { checks: others
    ? [{ id: 'dhcp-ha', severity: 'high', status: 'problem', title: 'A DHCP pair with no failover', items: [{ name: 'pair-a' }] },
      { id: 'low', severity: 'low', status: 'problem', title: 'A small one on high-site', items: [{ name: 'high-site' }] }, ...PASSED]
    : PASSED }));
  await page.route('**/api/insights-v2*', (r) => json(r, { data: others
    ? [{ insight_id: 'i1', name: 'C2 lookups from lab-a', severity: 'Critical', status: 'Needs Review' }, { insight_id: 'i2', name: 'High one', severity: 'High', status: 'Needs Review' }]
    : [] }));
}

const group = (page: Page) => page.locator('[data-problem="zones:High Neg-TTL"]');

test('ten zones with one warning are one line, each zone one click away beside its view', async ({ page }) => {
  await world(page, { others: false });
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText('1 problem', { timeout: 20_000 });
  await expect(page.locator('[data-problem]')).toHaveCount(1);
  const toggle = group(page).locator('th button');
  await expect(toggle).toContainText('remember "not found" too long');
  await expect(group(page)).toContainText('10 zones');
  await toggle.press('Enter');
  await expect(group(page)).toContainText('High negative TTL on each zone');
  await expect(group(page).getByRole('link', { name: 'Open in DNS' })).toHaveAttribute('href', '#dns?issues=1');
  const links = group(page).locator('li a');
  await expect(links).toHaveCount(3);
  await group(page).getByRole('button', { name: 'and 7 more' }).click();
  await expect(links).toHaveCount(10);
  for (const [i, z] of ZONES.entries()) {
    await expect(links.nth(i)).toHaveText(z.fqdn.slice(0, -1));
    await expect(links.nth(i)).toHaveAttribute('href', new RegExp('kind=zone&q=zone' + i + '[.]example[.]test'));
    await expect(group(page).locator('li small').nth(i)).toHaveText(z.view);
  }
  await links.nth(3).press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await group(page).getByRole('button', { name: 'and 7 more' }).click();
  await links.nth(3).click();
  await expect(page).toHaveURL(/#dossier\?kind=zone&q=zone3\.example\.test/);
});

test('past ten zones the rest are on the next page, each one click away, and a zone with two warnings is on both lines', async ({ page }) => {
  const zones = [...Array.from({ length: 12 }, (_, i) => ({ id: `dns/auth_zone/m${i}`, fqdn: `many${i}.example.test.`, view: 'Internal DNS', issues: ['High Neg-TTL'] })),
    { id: 'dns/auth_zone/two', fqdn: 'two.example.test.', view: 'Cloud-DNS', issues: ['High Neg-TTL', 'TTL Too Low'] },
    { id: 'dns/auth_zone/low', fqdn: 'low.example.test.', view: 'Cloud-DNS', issues: ['TTL Too Low'] }];
  await world(page, { others: false, zones });
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText('2 problems', { timeout: 20_000 });
  await expect(group(page)).toContainText('13 zones');
  await group(page).locator('th button').click();
  await group(page).getByRole('button', { name: 'and 10 more' }).click();
  await page.locator('[data-problem="zones:TTL Too Low"] th button').click();
  await expect(group(page).locator('li a')).toHaveCount(10);
  await forward(group(page), 1);
  await expect(range(group(page))).toHaveText('11 to 13 of 13');
  await expect(group(page).locator('li a')).toHaveCount(3);
  await expect(group(page).getByRole('link', { name: 'two.example.test' })).toHaveAttribute('href', /kind=zone&q=two\.example\.test/);
  await expect(page.locator('[data-problem="zones:TTL Too Low"] li a')).toHaveText(['two.example.test', 'low.example.test']);
  await group(page).getByRole('link', { name: 'many11.example.test' }).click();
  await expect(page).toHaveURL(/#dossier\?kind=zone&q=many11\.example\.test/);
});

test('a page Overview lists from that could not be read keeps it from saying all clear', async ({ page }) => {
  await world(page, { others: false, zones: [] });
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'clear', { timeout: 20_000 });
  await page.route('**/api/best-practices*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
  await page.reload();
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'unsure', { timeout: 20_000 });
  await expect(page.locator('[data-beside]')).toContainText('Setup check not fully checked');
});

test('the side menu, heading and list give the same count', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText('4 problems', { timeout: 20_000 });
  await expect(page.locator('[data-menu-count]').first()).toHaveText('4');
  await expect(page.locator('[data-problem]')).toHaveCount(4);
});

test('failing device syncs, high setup problems and critical threat insights each open their list', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  const row = (key: string) => page.locator(`[data-problem="${key}"]`);
  const follow = async (key: string, label: string) => {
    await row(key).locator('th button').click();
    await row(key).getByRole('link', { name: label }).click();
  };
  await expect(row('insights-critical')).toContainText('1 threat', { timeout: 20_000 });
  await expect(row('device-syncs')).toContainText('2 connections');
  await expect(row('setup-high')).toContainText('1 check');
  for (const [key, names] of [['insights-critical', ['C2 lookups from lab-a']], ['device-syncs', ['ad-one', 'ad-two']], ['setup-high', ['A DHCP pair with no failover']]] as const) {
    await row(key).locator('th button').click();
    for (const name of names) await expect(row(key)).toContainText(name);
    await row(key).locator('th button').click();
  }
  // The critical one is beside security, ahead of the warnings.
  await expect(page.locator('[data-problem]').first()).toHaveAttribute('data-problem', 'insights-critical');

  await follow('device-syncs', 'Open connections');
  await expect(page.getByRole('tab', { name: 'Connections' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByText('ad-one')).toBeVisible();

  // A search left on the whole list earlier is not brought back by "Show every check".
  await page.goto('/#best-practices');
  await page.getByRole('searchbox', { name: 'Find a check or an affected item' }).fill('nothing-matches-this');
  await page.goto('/#overview');
  await follow('setup-high', 'Open setup check');
  // By severity, not by the word: the low check on high-site is not listed.
  await expect(page.locator('[data-check-row]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('[data-check-row]')).toContainText('A DHCP pair with no failover');
  await expect(page.getByRole('link', { name: 'Show every check' })).toHaveAttribute('href', '#best-practices?all=1');
  await page.getByRole('link', { name: 'Show every check' }).click();
  await expect(page.getByRole('searchbox', { name: 'Find a check or an affected item' })).toHaveValue('');
  await expect(page.locator('[data-check-row]')).not.toHaveCount(1);

  await page.goto('/#overview');
  await follow('insights-critical', 'Open insights');
  await expect(page.getByRole('tab', { name: 'Threats' })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'C2 lookups from lab-a' })).toBeVisible();
});

test('marking a problem updates both counts and can be undone', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  const badge = page.locator('[data-menu-count]').first();
  await expect(badge).toHaveText('4');
  await group(page).locator('th button').click();
  await group(page).getByRole('button', { name: 'Mark as seen' }).click();
  await expect(badge).toHaveText('3');
  await expect(page.getByRole('table', { name: 'Needs a look' }).locator('[data-problem]')).toHaveCount(3);
  await page.getByRole('button', { name: '1 seen' }).click();
  await group(page).locator('th button').click();
  await group(page).getByRole('button', { name: 'Mark as unseen' }).click();
  await expect(badge).toHaveText('4');
  await expect(page.getByRole('button', { name: '1 seen' })).toHaveCount(0);
});

test('5,000 affected zones render only the current page', async ({ page }) => {
  const zones = Array.from({ length: 5000 }, (_, i) => ({
    id: 'dns/auth_zone/m' + i, fqdn: 'z' + i + '.example.test.', issues: ['High Neg-TTL'],
  }));
  await world(page, { others: false, zones });
  await page.goto('/#overview');
  const row = group(page);
  await expect(row).toContainText('5,000 zones');
  await row.locator('th button').press('Enter');
  await expect(row.locator('li')).toHaveCount(3);
  await row.getByRole('button', { name: 'and 4,997 more' }).click();
  await expect(row.locator('li')).toHaveCount(10);
  await forward(row, 1);
  await expect(range(row)).toHaveText('11 to 20 of 5,000');
  await expect(row.locator('li')).toHaveCount(10);
});
