import { test, expect } from './fixtures';
import { HOST_TRIAGE, installBaselineWorld, installFixtures } from './page-fixtures';
import type { Page, Route } from '@playwright/test';

// The Servers page in the calm look (2026-12-23): one table, problems first,
// each name a link to the server's own page, which holds the details.
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const list = (page: Page) => page.locator('[data-server-list]');
const rows = (page: Page) => list(page).locator('[data-server-row]');
const SERVICES = [{ name: 'DNS', availability: 'ok', not_running: [
  { name: 'DNS', state: 'stopped', host: 'bloxone-sj-01', ip: '10.20.4.20' },
] }];
const METRICS = { availability: 'ok', metrics: [{ host: 'triage-5', host_name: 'bloxone-lon-02', metric_name: 'host_cpu', avg_value: 94 }] };

test.describe('list', () => {
  test.beforeEach(async ({ page }) => {
    await installFixtures(page, 'infra');
    await page.route('**/api/views*', (r) => json(r, { views: [] }));
    await page.route('**/api/csp/host-triage*', (r) => json(r, HOST_TRIAGE));
    await page.route('**/api/hub/health*', (r) => json(r, SERVICES));
    await page.route('**/api/host-metrics*', (r) => json(r, METRICS));
  });

  test('one table, problems first, each state in its word and colour, and no tiles or chips', async ({ page }) => {
    await page.goto('/#infra');
    await expect(page.locator('.calm-top h1')).toHaveText('Servers');
    await expect(list(page).locator('[data-server-count]')).toHaveText('8 servers · 3 offline · 1 unknown · 2 with a warning');
    await expect(list(page).locator('thead th')).toHaveText(['Server', 'State', /^Offline for/, 'Site', 'IP']);
    await expect(rows(page)).toHaveCount(8);
    await expect(rows(page).nth(0)).toContainText('nios-x-dal-2');
    await expect(rows(page).nth(0).locator('td').nth(1)).toHaveText('Offline');
    await expect(rows(page).nth(0).locator('td').nth(1)).toHaveClass(/text-crit/);
    // A working server says it is working and what to check (UX round 4).
    await expect(rows(page).nth(3).locator('td').nth(1)).toHaveText('Active · DNS not running');
    await expect(list(page).locator('tr', { hasText: 'bloxone-lon-02' }).locator('td').nth(1)).toHaveText('Active · CPU 94%');
    await expect(list(page).locator('tr', { hasText: 'bloxone-syd-01' }).locator('td').nth(1)).toHaveText('Unknown');
    await expect(list(page).locator('tr', { hasText: 'bloxone-syd-01' }).locator('td').nth(1)).toHaveClass(/text-warn/);
    await expect(list(page).locator('tr', { hasText: 'nios-x-dal-4' }).locator('td').nth(1)).toHaveClass(/text-muted/);
    // The site-wide hint, once, over the table.
    await expect(list(page).getByRole('note')).toHaveText("3 of 4 hosts at Dallas are not online. Check the site's link first.");
    await expect(page.getByText('Arrange panels')).toHaveCount(0);
    await expect(page.locator('.kpi-strip, .ht-filters, [data-panel-id="infra-host-triage"]')).toHaveCount(0);
    await expect(rows(page).first().getByRole('link').first()).toHaveAttribute('href', /#dossier\?kind=server&q=nios-x-dal-2&id=infra%2Fhost%2Ftriage-1/);
    await list(page).getByRole('textbox', { name: 'Filter servers' }).fill('london');
    await expect(rows(page)).toHaveCount(1);
    await list(page).getByRole('textbox', { name: 'Filter servers' }).fill('zzz');
    await expect(list(page)).toContainText('No servers match this filter.');
  });

  test('a failed read says so and never looks empty', async ({ page }) => {
    await page.route('**/api/csp/host-triage*', (r) => json(r, { status: 'error', rows: [], reason: 'Infoblox timed out.' }));
    await page.goto('/#infra');
    await expect(list(page).getByRole('alert')).toContainText("Couldn't read servers");
    await expect(list(page)).toContainText('Infoblox timed out.');
    await expect(list(page)).not.toContainText('Infoblox listed no servers.');
  });

  test('one header and an open problem group reach all servers', async ({ page }) => {
    const base = HOST_TRIAGE.rows[0];
    const hosts = Array.from({ length: 30 }, (_, i) => ({ ...base, id: `infra/host/long-${i}`, name: `long-host-${String(i).padStart(3, '0')}` }));
    await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: hosts.length, rows: hosts }));
    await page.goto('/#infra');
    await expect(list(page).locator('thead')).toHaveCount(1)
    await expect(list(page).getByRole('button',{name:/Needs a look/})).toHaveAttribute('aria-expanded','true')
    await expect(list(page).locator('[data-server-count]')).toHaveText('30 servers · 30 offline')
    while (await rows(page).count() < 30) await list(page).getByRole('button',{name:/Show .* more/}).click()
    await expect(rows(page)).toHaveCount(30)
    expect(new Set(await rows(page).evaluateAll(rs=>rs.map(r=>r.getAttribute('data-server-row')))).size).toBe(30)
    await expect(rows(page).last()).toContainText('long-host-029');
  });
});

test('the server page shows what the side panel did, and only reads', async ({ page }) => {
  await installBaselineWorld(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() !== 'GET') sent.push(r.url()); });
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{
    id: 'infra/host/triage-1', display_name: 'nios-x-dal-2', ip_address: '10.20.4.18', composite_status: 'offline',
    host_version: '9.6.2', nat_ip: '203.0.113.41', location: 'Dallas', ophid: '1'.padStart(32, '0'), host_type: 3,
  }] }));
  await page.route('**/api/hub/health*', (r) => json(r, [{ name: 'DNS', availability: 'ok', not_running: [{ name: 'DNS', state: 'stopped', host: 'nios-x-dal-2', ip: '10.20.4.18' }] }]));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  const facts = page.locator('[data-server-facts]');
  for (const [k, v] of [['Status', 'Offline'], ['Location', 'Dallas'], ['IP address', '10.20.4.18'], ['NAT IP', '203.0.113.41'], ['Version', '9.6.2'], ['Services not running', 'DNS']]) {
    await expect(facts.locator('div', { has: page.locator('dt', { hasText: new RegExp(`^${k}$`) }) }).locator('dd')).toContainText(v);
  }
  await expect(facts.locator('dt', { hasText: 'Last checked' })).toBeVisible();
  await expect(facts.getByRole('button', { name: 'View settings for this server' })).toBeVisible();
  expect(sent).toEqual([]);
});

const SERVER = { id: 'infra/host/triage-1', display_name: 'nios-x-dal-2', ip_address: '10.20.4.18', composite_status: 'offline',
  host_version: '9.6.2', nat_ip: '203.0.113.41', location: 'Dallas', ophid: '1'.padStart(32, '0'), host_type: 3 };

test('a server Infoblox knows only by its connectivity is Offline on its own page too', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ ...SERVER, composite_status: '', connectivity_monitor: { status: 'offline' } }] }));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  const status = page.locator('[data-server-facts] div', { has: page.locator('dt', { hasText: /^Status$/ }) });
  await expect(status.locator('dd')).toContainText('Offline');
});

test('the server page opens its settings masked, copies them masked and keeps them out of the address', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await installBaselineWorld(page);
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [SERVER] }));
  const text = 'key "bind-key" {\n    secret "(hidden)";\n};\n';
  await page.route('**/api/host-config*', (r) => json(r, { status: 'ok', hidden: 1, files: [{ name: 'named.conf', text }, { name: 'other.conf', withheld: true }] }));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  const opener = page.locator('[data-server-facts]').getByRole('button', { name: 'View settings for this server' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Settings on nios-x-dal-2' });
  await expect(dialog).toContainText('secret "(hidden)"');
  await expect(dialog).toContainText("in a form Bloxsmith can't safely hide, so it isn't shown");
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog.getByText('Copied.')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('secret "(hidden)"');
  expect(copied).not.toContain('other.conf');
  expect(page.url()).not.toMatch(/secret|bind-key|named/);
  expect(await page.evaluate(() => JSON.stringify(window.history.state) + JSON.stringify(localStorage))).not.toMatch(/bind-key/);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('two servers with one name: a stopped service named only by host shows on neither page', async ({ page }) => {
  await installBaselineWorld(page);
  const twin = (i: number, ip: string) => ({ ...HOST_TRIAGE.rows[0], id: `infra/host/twin-${i}`, name: 'twin-host', ip });
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: 2, rows: [twin(1, '10.20.4.50'), twin(2, '10.20.4.51')] }));
  await page.route('**/api/hub/health*', (r) => json(r, [{ name: 'DNS', availability: 'ok', not_running: [{ name: 'DNS', state: 'stopped', host: 'twin-host', ip: '' }] }]));
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ ...SERVER, id: 'infra/host/twin-2', display_name: 'twin-host', ip_address: '10.20.4.51' }] }));
  await page.goto('/#dossier?kind=server&q=twin-host&id=infra%2Fhost%2Ftwin-2');
  const services = page.locator('[data-server-facts] div', { has: page.locator('dt', { hasText: /^Services not running$/ }) }).locator('dd');
  await expect(services).toHaveText('None reported');
});

test.use({ viewport: { width: 1440, height: 900 } });
test('picture of the Servers page', async ({ page }) => {
  await installBaselineWorld(page);
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await page.goto('/#infra');
  await expect(rows(page)).toHaveCount(8);
  await expect(page.locator('#calm-time')).toContainText('Updated');
  await page.evaluate(() => document.fonts.ready);
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPservers=' + (await page.screenshot()).toString('base64'));
});

// UX round 1, item 3: every server name on Servers opened "that is not the id
// of a server" when its row carried an id the server page cannot read. The
// link now names the server alone, and the page opens it.
test('a server whose id the page cannot read still opens by its name', async ({ page }) => {
  await installBaselineWorld(page);
  const odd = { ...HOST_TRIAGE.rows[0], id: 'Demo-Grid_ns2.example.com_11A447', name: 'ns2.example.com' };
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: 1, rows: [odd] }));
  const asked: string[] = [];
  await page.route('**/api/item/server?*', (r) => {
    asked.push(r.request().url());
    return json(r, { availability: 'ok', rows: [{ ...SERVER, display_name: 'ns2.example.com' }] });
  });
  await page.goto('/#infra');
  const link = rows(page).first().getByRole('link', { name: 'ns2.example.com' });
  await expect(link).toHaveAttribute('href', `#dossier?kind=server&q=ns2.example.com&ip=${odd.ip}`);
  await link.click();
  await expect(page.locator('[data-server-facts]')).toBeVisible();
  await expect(page.getByText('that is not the id of a server')).toHaveCount(0);
  expect(asked.every((u) => !new URL(u).searchParams.has('id'))).toBe(true);
});

// Codex review of UX round 1: two servers with one name and ids the page
// cannot read had the same link, so picking either reopened the chooser. Each
// link carries its server's address, and the pick opens that server.
test('two servers with one name and unusable ids each open their own page', async ({ page }) => {
  await installBaselineWorld(page);
  const twin = (ip: string) => ({ ...SERVER, id: `odd-${ip}`, display_name: 'twin-host', ip_address: ip });
  const asked: string[] = [];
  await page.route('**/api/item/server?*', (r) => {
    const ip = new URL(r.request().url()).searchParams.get('ip');
    asked.push(ip ?? '');
    return json(r, { availability: 'ok', rows: ip ? [twin(ip)] : [twin('10.20.4.50'), twin('10.20.4.51')] });
  });
  await page.goto('/#dossier?kind=server&q=twin-host');
  const chooser = page.locator('[data-item-chooser]');
  const links = chooser.getByRole('link');
  await expect(links).toHaveCount(2);
  const hrefs = await links.evaluateAll((els) => els.map((el) => el.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(2);
  await chooser.getByRole('link').filter({ hasText: '10.20.4.51' }).click();
  await expect(page.locator('[data-server-facts]')).toBeVisible();
  await expect(page.locator('[data-server-facts]')).toContainText('10.20.4.51');
  await expect(chooser).toHaveCount(0);
  expect(asked.at(-1)).toBe('10.20.4.51');
});

// UX round 2: two servers of one name with no address, by an unusable id or
// none at all, still each open their own page (ui/src/lib/itemHref.js).
for (const [what, ids] of [['unusable ids', ['odd-a', 'odd-b']], ['no ids', [undefined, undefined]]] as const) {
  test(`two servers with one name, no address and ${what} each open their own page`, async ({ page }) => {
    await installBaselineWorld(page);
    const twin = (id: string | undefined, loc: string) => ({ ...SERVER, id, display_name: 'twin-host', ip_address: '', location: loc });
    // The second read comes back in the other order: the choice must still hold.
    let reads = 0;
    await page.route('**/api/item/server?*', (r) => {
      const rows = [twin(ids[0], 'Dallas'), twin(ids[1], 'Austin')];
      return json(r, { availability: 'ok', rows: reads++ ? rows.reverse() : rows });
    });
    await page.goto('/#dossier?kind=server&q=twin-host');
    const chooser = page.locator('[data-item-chooser]');
    const links = chooser.getByRole('link');
    await expect(links).toHaveCount(2);
    const hrefs = await links.evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    expect(new Set(hrefs).size).toBe(2);
    expect(hrefs).not.toContain('#dossier?kind=server&q=twin-host');
    await links.nth(1).click();
    await expect(page.locator('[data-server-facts]')).toBeVisible();
    await expect(page.locator('[data-server-facts]')).toContainText('Austin');
    await expect(chooser).toHaveCount(0);
  });
}

// UX round 3, item 4: the list said Memory 85%, the server's page only Active.
test("the server's page keeps the memory warning the list shows", async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ ...SERVER, composite_status: 'online' }] }));
  await page.route('**/api/csp/host-triage*', (r) => json(r, HOST_TRIAGE));
  await page.route('**/api/host-metrics*', (r) => json(r, { availability: 'ok', metrics: [
    { host: 'infra/host/triage-1', host_name: 'nios-x-dal-2', metric_name: 'host_memory', avg_value: 85 },
    { host: 'infra/host/triage-1', host_name: 'nios-x-dal-2', metric_name: 'host_cpu', avg_value: 12 },
  ] }));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  const facts = page.locator('[data-server-facts]');
  const fact = (k: string) => facts.locator('div', { has: page.locator('dt', { hasText: new RegExp(`^${k}$`) }) }).locator('dd');
  await expect(fact('Status')).toHaveText('Active · Memory 85%');
  await expect(fact('Status').locator('[data-server-warning]')).toHaveClass(/text-warn/);
  await expect(fact('Memory')).toHaveText('85%');
  await expect(fact('CPU')).toHaveText('12%');
});
