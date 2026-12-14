import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { dataPayload, FIXED_NOW, HOST_TRIAGE, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// Servers and services leads with the hosts that have trouble (2026-12-13, step
// 22): every host in the shared list beside one host's details, the other panels
// on the page in Advanced and behind their names in Novice. The words, colours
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

const panel = (page: Page) => page.locator('.host-triage');
const rows = (page: Page) => panel(page).locator('[data-ev-row]');
const row = (page: Page, name: string) => rows(page).filter({ has: page.locator('.ev-name', { hasText: name }) });
const detail = (page: Page) => panel(page).getByRole('region', { name: / details$/ });
const heading = (page: Page) => panel(page).locator('.ev-detail-title');
const fold = (page: Page, name: string) => page.locator('.net-fold').filter({ has: page.locator('summary', { hasText: name }) });
const toView = (page: Page, view: 'Novice' | 'Advanced') => page.getByRole('button', { name: view, exact: true }).first().click();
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
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { sent = []; });
// Nothing on this page changes anything in Infoblox.
test.afterEach(() => expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]));

for (const view of ['novice', 'advanced'] as const) {
  test.describe(view, () => {
    test.use({ view });

    test('1 2: trouble first, each state in its own word, with a reason that was read or none', async ({ page }) => {
      await install(page);
      await open(page);
      await expect(rows(page).locator('.ev-name')).toHaveText(['dal-a', 'dal-b', 'new-a', 'aus-a', 'lon-a', 'syd-a', 'den-a']);
      const said = { 'dal-a': ['Not online', 'Reason not known'], 'dal-b': ['Not online', 'A service on it is not running: DNS'], 'new-a': ['Waiting to be set up', null],
        'aus-a': ['Review', 'Reason not known'], 'lon-a': ['Active', 'CPU 94%'], 'syd-a': ['Unknown', 'Status not reported'], 'den-a': ['Active', null] } as const;
      for (const [name, [word, why]] of Object.entries(said)) {
        await expect(row(page, name).locator('.ev-extra .ev-tag')).toHaveText(word);
        if (why) await expect(row(page, name).locator('.ev-note')).toContainText(why);
        else await expect(row(page, name).locator('.ev-note')).toHaveText(/^\w+ · [\d.]+$/);
      }
      await expect(panel(page)).toContainText('6 of 7 hosts need a look');
      // Beside it, the first one, with what its site shares.
      await expect(heading(page)).toHaveText('dal-a');
      await expect(detail(page).getByRole('note')).toContainText('2 of 2 hosts at Dallas are not online.');
      await noSideways(page);
    });

    test('E: opening a host sends nothing; only its settings do, when asked for', async ({ page }) => {
      await install(page);
      await page.clock.install({ time: FIXED_NOW });
      await open(page);
      await expect(panel(page)).toContainText('6 of 7');
      await page.waitForLoadState('networkidle');
      sent = [];
      await row(page, 'lon-a').click();
      await expect(heading(page)).toHaveText('lon-a');
      await detail(page).getByText('Load and settings', { exact: true }).click();
      await expect(detail(page).getByRole('region', { name: 'Load' })).toContainText('94%');
      // The fold stays open for the next host.
      await row(page, 'dal-b').click();
      await expect(detail(page).getByRole('region', { name: 'Load' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(sent).toEqual([]);
    });

    test('3 G: a link to one host opens it, and again after another was picked', async ({ page }) => {
      await install(page);
      await open(page, '#infra?host=infra%2Fhost%2Fh6');
      await expect(heading(page)).toHaveText('lon-a');
      await row(page, 'den-a').click();
      await expect(heading(page)).toHaveText('den-a');
      await page.evaluate(() => { location.hash = 'infra?host=infra%2Fhost%2Fh6'; });
      await expect(heading(page)).toHaveText('lon-a');
      // A name works too, and a host nobody has is said, not swapped for another.
      await page.evaluate(() => { location.hash = 'infra?host=aus-a'; });
      await expect(heading(page)).toHaveText('aus-a');
      await page.evaluate(() => { location.hash = 'infra?host=gone-host'; });
      await expect(panel(page)).toContainText('No longer in this list. Pick another host.');
    });

    test('3: the status=offline link opens the hosts it counted, also the second time and with Back', async ({ page }) => {
      await install(page);
      await open(page, '#infra?status=offline');
      const list = page.locator('[data-panel-id="infra-host-inventory"]');
      await expect(list.locator('[data-host-filter-line]')).toContainText('Showing 2 hosts not online');
      await expect(list).toBeFocused();
      await list.locator('[data-host-filter-line]').getByRole('button', { name: 'Show all' }).click();
      await expect(list.locator('[data-host-filter-line]')).toHaveCount(0);
      if (view === 'novice') await fold(page, 'Host Inventory').locator('summary').click();
      await page.goBack();
      await expect(list.locator('[data-host-filter-line]')).toContainText('Showing 2 hosts not online');
      await expect(list).toBeFocused();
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

    test('3: Back from a host\'s address returns to its row', async ({ page }) => {
      await install(page);
      await open(page);
      await row(page, 'lon-a').click();
      await detail(page).getByRole('link', { name: '10.30.0.10' }).click();
      await expect(page).toHaveURL(/#dossier/);
      await page.goBack();
      await expect(heading(page)).toHaveText('lon-a');
      await expect(row(page, 'lon-a')).toBeFocused();
    });

    test('4 A: a service or load read that failed is said, with its own Try again', async ({ page }) => {
      await install(page, { services: 500, metrics: { availability: 'error', metrics: [] }, triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] } });
      await open(page);
      await expect(panel(page)).toContainText('None found in the readings checked.');
      await expect(panel(page)).toContainText('not a clean bill of health');
      await expect(panel(page)).not.toContainText('No hosts need attention');
      await expect(detail(page)).toContainText('Not checked. Could not read services for this host.');
      const lost = panel(page).locator('.ht-lost').filter({ hasText: 'Services not checked' });
      world.services = SERVICES;
      await page.waitForLoadState('networkidle');
      sent = [];
      await lost.getByRole('button', { name: 'Try again' }).click();
      await expect(lost).toHaveCount(0);
      expect(sent.filter((s) => s.includes('host-triage') || s.includes('host-metrics'))).toEqual([]);
      await expect(panel(page).locator('.ht-lost').filter({ hasText: 'Load not checked' })).toBeVisible();
    });

    test('4: a service list that was cut short is not called clear', async ({ page }) => {
      await install(page, { services: [{ ...SERVICES[0], availability: 'partial', not_running: [] }], triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] } });
      await open(page);
      await expect(panel(page)).toContainText('Only part of the service list was checked.');
      await expect(panel(page)).not.toContainText('No hosts need attention');
      await expect(detail(page)).toContainText('Full service list not checked.');
      if (view === 'novice') await expect(fold(page, 'Service Health').locator('summary')).toContainText("Couldn't read all of it");
    });

    test('H: a refused read says why, points to Settings and offers no Try again', async ({ page }) => {
      await install(page, { services: 403 });
      await open(page);
      const lost = panel(page).locator('.ht-lost');
      await expect(lost).toContainText("You don't have permission to see this. Check the key in Settings.");
      await expect(lost.getByRole('button')).toHaveCount(0);
      world.triage = 403;
      await page.reload();
      await expect(panel(page).getByRole('alert')).toContainText('Check the key in Settings');
      await expect(panel(page).getByRole('alert').getByRole('button')).toHaveCount(0);
    });

    test('C: a refresh never changes the open host; one that has gone says so', async ({ page }) => {
      await install(page);
      await page.clock.install({ time: FIXED_NOW });
      await open(page);
      await expect(heading(page)).toHaveText('dal-a');
      // Nobody clicked it, and now another host ranks first.
      world.triage = { ...HOST_TRIAGE, total: HOSTS.length, rows: HOSTS.map((h) => (h.name === 'dal-a' ? { ...h, status: 'online' } : h)) };
      await page.clock.runFor(31_000);
      await expect(rows(page).first()).toContainText('dal-b');
      await expect(heading(page)).toHaveText('dal-a');
      await expect(detail(page).locator('.ev-tag').first()).toHaveText('Active');
      world.triage = { ...HOST_TRIAGE, total: HOSTS.length - 1, rows: HOSTS.slice(1) };
      await page.clock.runFor(31_000);
      await expect(panel(page)).toContainText('No longer in this list. Pick another host.');
    });

    test('C F: a refresh that fails keeps the hosts and says when they are from', async ({ page }) => {
      await install(page);
      await page.clock.install({ time: FIXED_NOW });
      await open(page);
      const read = await detail(page).locator('[data-item-details] > div').filter({ hasText: 'Last checked' }).locator('dd').innerText();
      expect(read).toMatch(/^Today, \d/);
      // A 200 that says its own read failed, then a plain failure.
      for (const bad of [{ status: 'error', rows: [], reason: 'Host inventory could not be read.' }, 500]) {
        world.triage = bad;
        world.services = 500;
        await page.clock.runFor(61_000);
        await expect(panel(page).locator('[data-ev-stale]')).toContainText("Couldn't refresh. The hosts are from today,");
        await expect(panel(page).locator('[data-ev-stale]')).toContainText('The services are from today,');
        await expect(rows(page)).toHaveCount(7);
        await expect(row(page, 'dal-b').locator('.ev-note')).toContainText('A service on it is not running: DNS');
        await expect(detail(page).locator('[data-item-details] > div').filter({ hasText: 'Last checked' }).locator('dd')).toHaveText(read);
      }
    });

    test('5: settings stay masked on the page, in the clipboard and in the address', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await install(page);
      const text = 'key "bind-key" {\n    secret "(hidden)";\n};\n';
      await page.route('**/api/host-config*', (r) => json(r, { status: 'ok', hidden: 1, files: [{ name: 'named.conf', text }, { name: 'other.conf', withheld: true }] }));
      await open(page);
      await detail(page).getByText('Load and settings', { exact: true }).click();
      await detail(page).getByRole('button', { name: 'View settings for this host' }).click();
      const dialog = page.getByRole('dialog', { name: 'Settings on dal-a' });
      await expect(dialog).toContainText('secret "(hidden)"');
      await expect(dialog).toContainText("in a form Bloxsmith can't safely hide, so it isn't shown");
      await dialog.getByRole('button', { name: 'Copy' }).click();
      await expect(dialog.getByText('Copied.')).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain('secret "(hidden)"');
      expect(copied).not.toContain('other.conf');
      expect(page.url()).not.toMatch(/secret|bind-key|named/);
      expect(await page.evaluate(() => JSON.stringify(window.history.state) + JSON.stringify(localStorage))).not.toMatch(/bind-key/);
    });

    test('fix 2: after a refresh that failed, every number says when it is from', async ({ page }) => {
      await install(page);
      await page.clock.install({ time: FIXED_NOW });
      await open(page);
      Object.assign(world, { data: 500, services: 500, metrics: 500 });
      await page.clock.runFor(61_000);
      const FROM = /Couldn't refresh, from \d+:\d\d [AP]M/;
      if (view === 'advanced') {
        await expect(page.locator('[data-headlines-stale]')).toContainText(FROM);
        await expect(page.getByRole('list', { name: 'Headline numbers' })).toContainText('7');
      }
      for (const [name, id] of [['Service Health', 'infra-service-health'], ['Host Inventory', 'infra-host-inventory'], ['Host Status', 'infra-host-status']]) {
        if (view === 'novice') {
          await expect(fold(page, name).locator('summary')).toContainText(FROM);
          await fold(page, name).locator('summary').click();
        }
        await expect(page.locator(`[data-panel-id="${id}"]`)).toContainText(FROM);
      }
      await expect(page.locator('[data-panel-id="infra-host-inventory"]').getByRole('row', { name: /dal-a/ })).toBeVisible();
    });

    test('fix 4: a filter that is on can always be turned off', async ({ page }) => {
      await install(page, { triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] } });
      await page.goto('/#infra?why=Busy');
      await expect(panel(page)).toContainText('No hosts match this filter.');
      await panel(page).getByRole('button', { name: /^All/ }).click();
      await expect(rows(page).locator('.ev-name')).toHaveText(['den-a']);
    });
  });
}

test('3: in Advanced a link to a host shows it when its panel is off the page', async ({ page }) => {
  await install(page);
  const name = '__layout_infra';
  const saved = { name, order: ['infra-host-status'], layout: { version: 1, spans: {}, hidden: ['infra-host-triage'] } };
  await page.route('**/api/views', (r) => json(r, { views: [{ name }] }));
  await page.route(`**/api/views/${name}`, (r) => json(r, saved));
  await open(page, '#infra?host=lon-a');
  await expect(page.locator('[data-panel-id="infra-host-triage"]')).toHaveCount(0);
  await expect(page.locator('[data-host-landing]')).toBeVisible();
  await expect(heading(page)).toHaveText('lon-a');
});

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
  await expect(panel(page)).toContainText('6 of 7');
  const held: Route[] = [];
  let hold = true;
  await page.route('**/api/csp/host-triage*', (r) => (hold ? void held.push(r) : r.fallback()));
  Object.assign(world, { active: 'second-account', data: 500, services: 500, metrics: 500 });
  for (const ms of steps) await page.clock.runFor(ms);
  const main = page.getByRole('main');
  await expect(main).not.toContainText('dal-a');
  await expect(heading(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('Checking hosts...');
  // The new account is always asked: once by the switch, and once more at most
  // when the page's own 30-second poll falls just after it.
  for (const path of ['/api/csp/host-triage', '/api/hub/health', '/api/csp/onprem-hosts']) {
    await expect.poll(async () => { await page.clock.runFor(200); return asked(path); }, { message: path }).toBeGreaterThan(0);
    expect(await asked(path), path).toBeLessThanOrEqual(2);
  }
  await expect.poll(() => held.length).toBeGreaterThan(0);
  const own = held.pop()!;
  await json(own, { error: 'down' }, 500);
  await expect(panel(page).getByRole('alert')).toContainText("Couldn't load Hosts to look at first");
  await expect(page.locator('[data-panel-id="infra-host-inventory"]')).toContainText("Couldn't load Host Inventory");
  await expect(main).not.toContainText('dal-a');
  // The new account answers, then the old one does.
  hold = false;
  Object.assign(world, { services: SERVICES, metrics: METRICS, triage: { ...HOST_TRIAGE, total: 1, rows: [host(9, 'osl-a', 'online', 'Oslo')] } });
  await panel(page).getByRole('alert').getByRole('button', { name: /again/i }).click();
  await expect(rows(page).locator('.ev-name')).toHaveText(['osl-a']);
  for (const late of held) await json(late, { ...HOST_TRIAGE, total: HOSTS.length, rows: HOSTS }).catch(() => {});
  await page.waitForTimeout(300);
  await expect(rows(page).locator('.ev-name')).toHaveText(['osl-a']);
  await expect(heading(page)).toHaveText('osl-a');
});

test('fix 1: switching the account inside the saved one clears the hosts and reads them again once', async ({ page }) => {
  await install(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await expect(panel(page)).toContainText('6 of 7');
  await page.waitForLoadState('networkidle');
  Object.assign(world, { account: 'second', triage: { ...HOST_TRIAGE, total: 1, rows: [host(9, 'osl-a', 'online', 'Oslo')] } });
  sent = [];
  // What Settings sends when it has changed the account: the header asks where a change would land.
  await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await expect(heading(page)).toHaveCount(0);
  await expect(panel(page)).not.toContainText('dal-a');
  await page.clock.runFor(600);
  await expect(rows(page).locator('.ev-name')).toHaveText(['osl-a']);
  await page.clock.runFor(2_000);
  expect(sent.filter((u) => u.endsWith('/api/csp/host-triage'))).toHaveLength(1);
});

test('fix 3: a stopped service no host can be named for is said, and nothing is called clear', async ({ page }) => {
  await install(page, { triage: { ...HOST_TRIAGE, total: 1, rows: [HOSTS[6]] }, services: [{ ...SERVICES[0], not_running: [{ name: 'DNS', state: 'stopped', host: 'ghost', ip: '10.99.0.9' }] }] });
  await open(page);
  await expect(panel(page)).toContainText('1 stopped service could not be matched to a host: DNS');
  await expect(panel(page)).not.toContainText('No hosts need attention');
});

test('fix 5: the service-status link shows Service Health when a saved layout hid it', async ({ page }) => {
  await install(page);
  const name = '__layout_infra';
  await page.route('**/api/views', (r) => json(r, { views: [{ name }] }));
  await page.route(`**/api/views/${name}`, (r) => json(r, { name, order: ['infra-host-triage'], layout: { version: 1, spans: {}, hidden: ['infra-service-health'] } }));
  await open(page, '#infra?focus=service-status');
  await expect(page.locator('[data-panel-id="infra-service-health"]')).toHaveCount(0);
  const landing = page.locator('[data-services-landing]');
  await expect(landing).toContainText('DNS');
  await expect(landing).toBeFocused();
  await expect(landing).toBeInViewport();
});

test('fix 6: waiting to be set up is grey and counted by its own name', async ({ page }) => {
  await install(page);
  await open(page);
  const badge = (name: string, word: string) => page.locator('[data-panel-id="infra-host-inventory"]').getByRole('row', { name: new RegExp(name) }).getByText(word, { exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await badge('new-a', 'Waiting to be set up')).toBe(await badge('syd-a', 'Unknown'));
  const parts = page.locator('[data-panel-id="infra-host-status"] .chart-split-item');
  await expect(parts.filter({ hasText: 'Waiting to be set up' })).toHaveText('1Waiting to be set up14%');
  await expect(parts.filter({ hasText: 'Other' })).toHaveCount(0);
  await toView(page, 'Novice');
  await expect(fold(page, 'Host Inventory').locator('summary')).toContainText('1 waiting to be set up');
});

test('fix 7: the site warning is over the rows, and the open host says what it has no report of', async ({ page }) => {
  await install(page, { metrics: { availability: 'ok', metrics: [] }, triage: { ...HOST_TRIAGE, total: 3, rows: [...HOSTS.slice(0, 2), host(8, 'zed-a', 'online', '-')] } });
  await page.route('**/api/csp/dns-health*', (r) => json(r, { status: 'error', metrics: {} }));
  await open(page);
  const note = panel(page).locator('.ev-list').getByRole('note');
  await expect(note).toHaveText("2 of 2 hosts at Dallas are not online. Check the site's link first.");
  expect((await note.boundingBox())!.y).toBeLessThan((await rows(page).first().boundingBox())!.y);
  await expect(detail(page).getByRole('note')).toBeVisible();
  await row(page, 'zed-a').click();
  await expect(detail(page).getByRole('note')).toHaveCount(0);
  await expect(detail(page).locator('[data-item-details] > div').filter({ hasText: 'Location' }).locator('dd')).toHaveText('Not reported');
  await detail(page).getByText('Load and settings', { exact: true }).click();
  await expect(detail(page).getByRole('region', { name: 'Load' })).toContainText('no recent report');
});

test('6: every panel is on the page in Advanced, and one click away in Novice', async ({ page }) => {
  await install(page);
  await open(page);
  const PANELS = [['Service Health', 'infra-service-health'], ['Jobs', 'infra-jobs'], ['Host Inventory', 'infra-host-inventory'], ['Host Status', 'infra-host-status'], ['Host Apps', 'infra-onprem-hosts'], ['DNS forwarding proxies', 'infra-dfp-services']];
  for (const [, id] of PANELS) await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Headline numbers' })).toBeVisible();
  await toView(page, 'Novice');
  await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(0);
  await expect(fold(page, 'Host Inventory').locator('summary')).toContainText('7 hosts · 2 not online · 1 Review · 1 waiting to be set up · 1 unknown');
  await expect(page.locator('.net-more').getByRole('link', { name: 'Discovered devices' })).toHaveAttribute('href', '#assets');
  for (const [name, id] of PANELS) {
    await expect(page.locator(`[data-panel-id="${id}"]`)).toHaveCount(0);
    await fold(page, name).locator('summary').click();
    await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
  }
});

test('K: Host Inventory still searches, filters by type and sorts, and a headline number jumps to it', async ({ page }) => {
  await install(page);
  await page.route('**/api/data*', (r) => json(r, { ...structuredClone(dataPayload()), hosts: HOSTS.map(({ id, ip, name, status, ophid }, i) => ({ id, ip, name, status, ophid, type: i % 2 ? 'VM' : 'onprem' })), _totals: { ...dataPayload()._totals, hosts: HOSTS.length } }));
  await open(page);
  const list = page.locator('[data-panel-id="infra-host-inventory"]');
  await page.getByRole('list', { name: 'Headline numbers' }).getByRole('button', { name: /^Hosts/ }).click();
  await expect(list).toBeFocused();
  const names = () => list.locator('tbody tr');
  await expect(names()).toHaveCount(7);
  await list.getByRole('columnheader', { name: 'Status' }).getByRole('button').click();
  await expect(names().first()).toContainText(/dal-[ab]/);
  await list.getByRole('columnheader', { name: 'Name' }).getByRole('button').click();
  await expect(names().first()).toContainText('aus-a');
  await list.getByRole('columnheader', { name: 'IP' }).getByRole('button').click();
  await expect(names().first()).toContainText('dal-a');
  await list.getByRole('textbox', { name: 'Search name or IP' }).fill('10.30.0.1');
  await expect(names()).toHaveCount(2);
  await list.getByRole('textbox', { name: 'Search name or IP' }).fill('');
  await pickOption(list.getByRole('combobox', { name: 'Filter by type' }), 'VM');
  await expect(names()).toHaveCount(3);
});

test('D: switching views keeps the host, the search, the filter and the host list\'s own search, and sends nothing', async ({ page }) => {
  await install(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await panel(page).getByRole('button', { name: /^Needs a look/ }).click();
  await panel(page).getByRole('searchbox').fill('a');
  await row(page, 'aus-a').click();
  await page.locator('[data-panel-id="infra-host-inventory"]').getByRole('textbox', { name: 'Search name or IP' }).fill('den');
  await page.waitForLoadState('networkidle');
  sent = [];
  const same = async () => {
    await expect(heading(page)).toHaveText('aus-a');
    await expect(panel(page).getByRole('searchbox')).toHaveValue('a');
    await expect(panel(page).getByRole('button', { name: /^Needs a look/ })).toHaveAttribute('aria-pressed', 'true');
  };
  await toView(page, 'Novice');
  await same();
  await fold(page, 'Host Inventory').locator('summary').click();
  await expect(page.locator('[data-panel-id="infra-host-inventory"]').getByRole('textbox', { name: 'Search name or IP' })).toHaveValue('den');
  await toView(page, 'Advanced');
  await same();
  expect(sent).toEqual([]);
});

test('D: a filter in the address does not pull the page again after a view switch', async ({ page }) => {
  await install(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '#infra?status=offline');
  await expect(page.locator('[data-panel-id="infra-host-inventory"]')).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  await toView(page, 'Novice');
  await expect(fold(page, 'Host Inventory')).toHaveAttribute('open', '');
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, view: 'novice' });

  test('J: the list is the page; a host opens as its own page with Back to its row', async ({ page }) => {
    await install(page);
    await open(page);
    await expect(heading(page)).toBeHidden();
    await expect(row(page, 'dal-a').locator('.ev-extra .ev-tag')).toBeVisible();
    await expect(row(page, 'dal-a').locator('.ev-note')).toContainText('Dallas · 10.30.0.5 · Reason not known');
    await noSideways(page);
    await row(page, 'aus-a').click();
    await expect(heading(page)).toBeFocused();
    await expect(rows(page).first()).toBeHidden();
    await noSideways(page);
    await panel(page).getByRole('button', { name: 'Back to the list' }).click();
    await expect(row(page, 'aus-a')).toBeFocused();
  });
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
for (const width of [1440, 1000, 390]) for (const theme of ['light', 'dark']) for (const view of ['novice', 'advanced'] as const) {
  test.describe(`picture ${width} ${theme} ${view}`, () => {
    test.skip(!SHOTS, 'pictures are taken only when LOOK_SHOTS names a folder');
    test.use({ viewport: { width, height: 900 }, view });
    test('whole page', async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
      await page.clock.setFixedTime(FIXED_NOW);
      await install(page);
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      if (view === 'advanced') await expect(page.locator('[data-panel-id="infra-host-status"]').getByText('Loading...')).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/servers-${width}-${theme}-${view}.png`, fullPage: true });
      if (width === 390 && view === 'novice') {
        await row(page, 'dal-b').click();
        await page.screenshot({ path: `${SHOTS}/servers-detail-390-${theme}.png`, fullPage: true });
      }
    });
  });
}
