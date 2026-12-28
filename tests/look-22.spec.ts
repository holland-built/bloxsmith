import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { dataPayload, FIXED_NOW, HOST_TRIAGE, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// Servers leads with the hosts that have trouble (2026-12-13, step
// 22). Since 2026-12-23 that is one calm table, each name a link to the
// server's own page (tests/servers-list.spec.ts); the other panels are in Health and Hosts. The words, colours
// and reasons are also pinned without a browser in ui/src/lib/hostTriage.test.js.
// Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const host = (i: number, name: string, status: string, location: string, more = {}) =>
  ({ id: `infra/host/h${i}`, name, status, location, version: '3.12.1', ip: `10.30.0.${i + 4}`, nat_ip: `203.0.113.${i + 4}`, ophid: String(i).padStart(32, '0'), host_type: '3', reasons: [], ...more });
const HOSTS = [
  host(1, 'dal-a', 'offline', 'Dallas'), host(2, 'dal-b', 'offline', 'Dallas'), host(3, 'aus-a', 'degraded', 'Austin'),
  host(4, 'new-a', 'pending', 'Boston'), host(5, 'syd-a', 'unknown', 'Sydney'), host(6, 'lon-a', 'online', 'London'), host(7, 'den-a', 'online', 'Denver'),
];
const SERVICES = [{ name: 'DNS', status: 'crit', statusLabel: 'critical', meta: '1 error', availability: 'ok', not_running: [{ name: 'DNS', state: 'stopped', host: 'dal-b', ip: '10.30.0.6' }] }];
const METRICS = { availability: 'ok', metrics: [{ host: 'h6', host_name: 'lon-a', metric_name: 'host_cpu', avg_value: 94 }] };

const panel = (page: Page) => page.locator('[data-server-list]');
const rows = (page: Page) => panel(page).locator('tbody tr');
const names = (page: Page) => rows(page).locator('td:first-child');
const state = (page: Page, name: string) => panel(page).locator(`tr[data-server-row="${name}"] td:nth-child(2)`);
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

type World = { triage?: unknown; services?: unknown; metrics?: unknown; data?: unknown; active?: string; account?: string };
// Read on every request, so a test can change the next answer.
let world: World = {};
let sent: string[] = [];
async function install(page: Page, start: World = {}) {
  world = { triage: { ...HOST_TRIAGE, total: HOSTS.length, rows: HOSTS }, services: SERVICES, metrics: METRICS, ...start };
  await installBaselineWorld(page);
  const answer = (key: keyof World) => (r: Route) => {
    const v = world[key];
    return typeof v === 'number' ? json(r, { error: 'down' }, v) : json(r, v);
  };
  await page.route('**/api/csp/host-triage*', answer('triage'));
  await page.route('**/api/hub/health*', answer('services'));
  await page.route('**/api/host-metrics*', answer('metrics'));
  await page.route('**/api/data*', (r) => {
    if (typeof world.data === 'number') return json(r, { error: 'down' }, world.data);
    return json(r, { ...structuredClone(dataPayload()), hosts: HOSTS.map(({ id, ip, name, status, ophid }) => ({ id, ip, name, status, ophid, type: 'onprem' })), _totals: { ...dataPayload()._totals, hosts: HOSTS.length } });
  });
  await page.route('**/api/vault/write-target*', (r) => (world.account ? json(r, { known: true, tenant: `baseline-tenant/${world.account}`, label: 'Baseline Tenant', writable: false }) : r.fallback()));
  await page.route('**/api/vault/status*', async (r) => {
    if (!world.active) return r.fallback();
    return json(r, { active: world.active, exists: true, ready: true, unlocked: true, vaultMode: false, tenants: [{ id: world.active, label: world.active }], writeAllowed: [], update: {}, llm: {} });
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) sent.push(`${r.method()} ${u.pathname}`);
  });
}
async function open(page: Page, hash = '#infra') {
  await page.goto(`/${hash}`);
  if (hash === '#infra') await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { sent = []; });
// Nothing on this page changes anything in Infoblox.
test.afterEach(() => expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]));

{
  test.describe('page', () => {

    test('1 2: trouble first, each state in its own word', async ({ page }) => {
      await install(page);
      await open(page);
      await expect(names(page)).toHaveText(['dal-a', 'dal-b', 'new-a', 'aus-a', 'lon-a', 'syd-a', 'den-a']);
      const said = { 'dal-a': 'Offline', 'dal-b': 'Offline', 'new-a': 'Waiting to be set up', 'aus-a': 'Review', 'lon-a': 'Active · CPU 94%', 'syd-a': 'Unknown', 'den-a': 'Active' } as const;
      for (const [name, word] of Object.entries(said)) await expect(state(page, name)).toHaveText(word);
      await expect(panel(page).locator('[data-server-count]')).toHaveText('7 servers · 2 offline · 1 Review · 1 waiting to be set up · 1 unknown · 1 with a warning');
      await expect(panel(page).getByRole('note')).toHaveText("2 of 2 hosts at Dallas are not online. Check the site's link first.");
      await noSideways(page);
    });

    test('3: the status=offline link opens the servers it counted, also the second time and with Back', async ({ page }) => {
      await install(page);
      await open(page, '#infra?status=offline');
      const list = page.locator('[data-panel-id="infra-host-inventory"]');
      const line = list.locator('[data-landing-filter]');
      await expect(line).toContainText('2 servers not online.');
      await expect(names(page)).toHaveText(['dal-a', 'dal-b']);
      await expect(list).toBeFocused();
      await line.getByRole('button', { name: 'Clear filter' }).click();
      await expect(line).toHaveCount(0);
      await expect(names(page)).toHaveCount(7);
      await page.goBack();
      await expect(line).toContainText('2 servers not online.');
      // Waiting has its word here too, and is not among those not online.
      await expect(list).not.toContainText('new-a');
      await page.evaluate(() => { location.hash = 'infra'; });
      await expect(list.getByRole('row', { name: /new-a/ })).toContainText('Waiting to be set up');
    });

    test('3: the service-status link opens Service Health', async ({ page }) => {
      await install(page);
      await open(page, '#infra?focus=service-status');
      await expect(page.locator('[data-panel-id="infra-service-health"]')).toBeFocused();
      await expect(page.locator('[data-panel-id="infra-service-health"]')).toBeInViewport();
    });

    test('4 A: a service or load read that failed is said', async ({ page }) => {
      await install(page, { services: 500, metrics: { availability: 'error', metrics: [] }, triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] } });
      await open(page);
      await expect(panel(page)).toContainText('Services not checked, so a stopped service would not show here.');
      await expect(panel(page)).toContainText('CPU and memory not checked.');
    });

    test('4: a service list that was cut short is not called clear', async ({ page }) => {
      await install(page, { services: [{ ...SERVICES[0], availability: 'partial', not_running: [] }], triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] } });
      await open(page);
      await expect(panel(page)).toContainText('Only part of the service list was checked.');
      await expect(page.getByRole('tab', { name: /^Health/ })).toContainText("Couldn't read all of it");
    });

    test('H: a refused read says why and offers no Try again', async ({ page }) => {
      await install(page, { services: 403 });
      await open(page);
      await expect(panel(page)).toContainText("You don't have permission to see this. Check the key in Settings.");
      world.triage = 403;
      await page.reload();
      await expect(panel(page).getByRole('alert')).toContainText('Check the key in Settings');
      await expect(panel(page).getByRole('alert').getByRole('button')).toHaveCount(0);
    });
  });
}

// The header can hear of the new account before or after this page's own poll, so
// the old account has one request on its way, or none. Both orders are run.
for (const [order, steps] of [['with a refresh of the old one on its way', [30_500]], ['heard before the next refresh', Array(62).fill(500)]] as const)
test(`fix 1: another Infoblox account never shows the hosts of the one before, whatever fails or comes late (${order})`, async ({ page }) => {
  await install(page);
  await page.clock.install({ time: FIXED_NOW });
  // Every read the page sends, and whether it went out after the account changed.
  await page.addInitScript(() => {
    const log: { path: string; after: boolean }[] = [];
    let after = false;
    const real = window.fetch;
    window.fetch = (...a) => { log.push({ path: new URL(String(a[0] instanceof Request ? a[0].url : a[0]), location.href).pathname, after }); return real(...a); };
    window.addEventListener('bx:tenant-changed', () => { after = true; });
    Object.assign(window, { __reads: log });
  });
  const asked = (path: string) => page.evaluate((p) => (window as never as { __reads: { path: string; after: boolean }[] }).__reads.filter((x) => x.path === p && x.after).length, path);
  await open(page);
  await expect(names(page)).toHaveCount(7);
  const held: Route[] = [];
  let hold = true;
  await page.route('**/api/csp/host-triage*', (r) => (hold ? void held.push(r) : r.fallback()));
  Object.assign(world, { active: 'second-account', data: 500, services: 500, metrics: 500 });
  for (const ms of steps) await page.clock.runFor(ms);
  const main = page.getByRole('main');
  await expect(main).not.toContainText('dal-a');
  await expect(panel(page).locator('[data-server-count]')).toHaveText('Checking servers…');
  // The new account is always asked: once by the switch, and once more at most
  // when the page's own 30-second poll falls just after it.
  for (const path of ['/api/csp/host-triage', '/api/hub/health', '/api/csp/onprem-hosts']) {
    await expect.poll(async () => { await page.clock.runFor(200); return asked(path); }, { message: path }).toBeGreaterThan(0);
    expect(await asked(path), path).toBeLessThanOrEqual(2);
  }
  await expect.poll(() => held.length).toBeGreaterThan(0);
  const own = held.pop()!;
  await json(own, { error: 'down' }, 500);
  await expect(panel(page).getByRole('alert')).toContainText("Couldn't read servers");
  // The new account answers, then the old one does.
  hold = false;
  Object.assign(world, { services: SERVICES, metrics: METRICS, triage: { ...HOST_TRIAGE, total: 1, rows: [host(9, 'osl-a', 'online', 'Oslo')] } });
  await panel(page).getByRole('alert').getByRole('button', { name: /again/i }).click();
  await expect(names(page)).toHaveText(['osl-a']);
  for (const late of held) await json(late, { ...HOST_TRIAGE, total: HOSTS.length, rows: HOSTS }).catch(() => {});
  await page.waitForTimeout(300);
  await expect(names(page)).toHaveText(['osl-a']);
  await expect(main).not.toContainText('dal-a');
});

test('fix 1: switching the account inside the saved one clears the hosts and reads them again once', async ({ page }) => {
  await install(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await expect(names(page)).toHaveCount(7);
  await page.waitForLoadState('networkidle');
  Object.assign(world, { account: 'second', triage: { ...HOST_TRIAGE, total: 1, rows: [host(9, 'osl-a', 'online', 'Oslo')] } });
  sent = [];
  // What Settings sends when it has changed the account: the header asks where a change would land.
  await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await page.clock.runFor(600);
  await expect(names(page)).toHaveText(['osl-a']);
  await page.clock.runFor(2_000);
  expect(sent.filter((u) => u.endsWith('/api/csp/host-triage'))).toHaveLength(1);
});

test('fix 3: a stopped service no host can be named for is said', async ({ page }) => {
  await install(page, { triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] }, services: [{ ...SERVICES[0], not_running: [{ name: 'DNS', state: 'stopped', host: 'ghost', ip: '10.99.0.9' }] }] });
  await open(page);
  await expect(panel(page)).toContainText('1 stopped service could not be matched to a host: DNS');
});

test('fix 5: the service-status link shows Service Health when a saved layout hid it', async ({ page }) => {
  await install(page);
  const name = '__layout_infra';
  await page.route('**/api/views', (r) => json(r, { views: [{ name }] }));
  await page.route(`**/api/views/${name}`, (r) => json(r, { name, order: ['infra-host-status'], layout: { version: 1, spans: {}, hidden: ['infra-service-health'] } }));
  await open(page, '#infra?focus=service-status');
  const landing = page.locator('[data-panel-id="infra-service-health"]');
  await expect(landing).toContainText('DNS');
  await expect(landing).toBeFocused();
  await expect(landing).toBeInViewport();
});

test('fix 6: waiting to be set up is grey and counted by its own name', async ({ page }) => {
  await install(page);
  await open(page);
  await expect(state(page, 'new-a')).toHaveClass(/text-muted/);
  await expect(panel(page).locator('[data-server-count]')).toContainText('1 waiting to be set up');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const parts = page.locator('[data-panel-id="infra-host-status"] .chart-split-item');
  await expect(parts.filter({ hasText: 'Waiting to be set up' })).toHaveText('1Waiting to be set up14%');
  await expect(parts.filter({ hasText: 'Other' })).toHaveCount(0);
});

test('6: every server panel is in Servers or Health', async ({ page }) => {
  await install(page);
  await open(page);
  const PANELS = [['Service Health', 'infra-service-health'], ['Jobs', 'infra-jobs'], ['Servers', 'infra-host-inventory'], ['Host Status', 'infra-host-status'], ['Host Apps', 'infra-onprem-hosts'], ['DNS forwarding proxies', 'infra-dfp-services']];
  await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(0);
  // Health is a tab and Devices is under More, so the list repeats neither.
  await expect(page.getByRole('tabpanel').locator('a[href="#assets"], a[href*="service-status"]')).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveText(['Servers', 'Health']);
  for (const [, id] of PANELS) {
    const name = id === 'infra-host-inventory' ? 'Servers' : 'Health';
    await page.getByRole('tab', { name: new RegExp('^' + name) }).click();
    await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
  }
});

test('K: the one server list searches, filters by type, sorts by every heading and keeps it all in its address', async ({ page }) => {
  await install(page);
  await page.route('**/api/data*', (r) => json(r, { ...structuredClone(dataPayload()), hosts: HOSTS.map(({ id, ip, name, status, ophid }, i) => ({ id, ip, name, status, ophid, type: i % 2 ? 'VM' : 'onprem' })), _totals: { ...dataPayload()._totals, hosts: HOSTS.length } }));
  await open(page);
  await expect(panel(page).locator('thead th')).toHaveText(['Server', 'State', /^Offline for/, 'Site', 'IP', 'Type']);
  await expect(rows(page).first().locator('td')).toHaveText(['dal-a', 'Offline', 'Not knownInfoblox gave no time', 'Dallas', '10.30.0.5', 'On site']);
  // An IP address opens what is known about it.
  await expect(rows(page).first().getByRole('link', { name: '10.30.0.5' })).toHaveAttribute('href', /kind=address&q=10\.30\.0\.5/);
  const head = (name: string) => panel(page).getByRole('columnheader', { name, exact: true });
  for (const [name, one, two] of [['State', /^dal-a$/, /^den-a$/], ['Server', /^aus-a$/, /^syd-a$/], ['Site', /^aus-a$/, /^syd-a$/], ['IP', /^dal-a$/, /^den-a$/], ['Type', /^(dal-a|aus-a|syd-a|den-a)$/, /^(dal-b|new-a|lon-a)$/]] as const) {
    await head(name).getByRole('button').click();
    await expect(names(page).first(), name).toHaveText(one);
    await head(name).getByRole('button').click();
    await expect(names(page).first(), `${name}, the other way`).toHaveText(two);
    await expect(head(name)).toHaveAttribute('aria-sort', /./);
  }
  const box = panel(page).getByRole('textbox', { name: 'Filter servers' });
  await box.fill('10.30.0.1');
  await expect(rows(page)).toHaveCount(2);
  // What is on screen, how many there are, and the states of the ones that match.
  await box.fill('review');
  await expect(rows(page)).toHaveCount(1);
  await expect(panel(page).locator('[data-server-count]')).toHaveText('1 matching · 7 servers · 1 Review');
  await box.fill('');
  await pickOption(panel(page).getByLabel('Filter by type'), 'type:VM');
  await expect(rows(page)).toHaveCount(3);
  await expect(panel(page).locator('[data-server-count]')).toContainText('3 matching · 7 servers');
  await expect(page).toHaveURL(/#infra\?sort=type%3Adesc&type=VM$/);
  await page.reload();
  await expect(rows(page)).toHaveCount(3, { timeout: 20_000 });
  await expect(head('Type')).toHaveAttribute('aria-sort', 'descending');
});

test('a refresh that fails keeps the servers and says when they are from', async ({ page }) => {
  await install(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  world.triage = 500;
  await page.clock.runFor(31_000);
  await expect(panel(page).locator('[data-list-old]')).toContainText("Couldn't refresh, from ", { timeout: 20_000 });
  await expect(names(page)).toHaveCount(7);
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
});

// UX round 5, item 8: blank sites sat between a server's name and its warning.
test('state sits beside the server, and a site column no server fills is not drawn', async ({ page }) => {
  await install(page, { triage: { ...HOST_TRIAGE, total: HOSTS.length, rows: HOSTS.map((h) => ({ ...h, location: '-' })) } });
  await page.route('**/api/data*', (r) => json(r, { ...structuredClone(dataPayload()), hosts: [] }));
  await open(page);
  await expect(panel(page).locator('thead th')).toHaveText(['Server', 'State', /^Offline for/, 'IP']);
  await expect(state(page, 'lon-a')).toHaveText('Active · CPU 94%');
});

test('7: Overview\'s ten-day service history tells a day nobody read from a day with no problem', async ({ page }) => {
  await install(page, { services: [{ name: 'DNS', status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' }, { name: 'DHCP', status: 'error', statusLabel: 'unavailable', meta: '', availability: 'error' }] });
  // No zone has anything wrong, so DNS is clear.
  const d = dataPayload();
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...d, zones: d.zones.map((z) => ({ ...z, issues: [] })) } }));
  await page.goto('/#overview');
  const line = (name: string) => page.locator('[data-panel-id="overview-services"] .ov-service-row').filter({ has: page.getByText(name, { exact: true }) });
  await expect(line('DNS').locator('.ov-day').last()).toHaveClass(/\bok\b/, { timeout: 20_000 });
  await expect(line('DHCP').locator('.ov-day').last()).toHaveClass(/\bnone\b/);
  await expect(page.locator('.ov-service-key')).toContainText('No record');
});

const SHOTS = process.env.LOOK_SHOTS;
for (const width of [1440, 1000]) for (const theme of ['light', 'dark']) {
  test.describe(`picture ${width} ${theme}`, () => {
    test.skip(!SHOTS, 'pictures are taken only when LOOK_SHOTS names a folder');
    test.use({ viewport: { width, height: 900 } });
    test('whole page', async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
      await page.clock.setFixedTime(FIXED_NOW);
      await install(page);
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('[data-panel-id="infra-host-status"]').getByText('Loading...')).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/servers-${width}-${theme}.png`, fullPage: true });
    });
  });
}

// Exercise the panels with their sections already open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
  });
});
