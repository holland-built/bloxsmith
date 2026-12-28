import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { faults } from './network-world';
import { dataPayload, FIXED_NOW, installBaselineWorld, quietElsewhere } from './page-fixtures';
import { eachLook } from './wizard-helpers';

// Overview names the problems directly. An incomplete read must never look clear.
test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const main = (page: Page) => page.locator('main');
const table = (page: Page) => page.getByRole('region', { name: 'Needs a look' });
const row = (page: Page, key: string) => table(page).locator(`[data-problem*="${key}"]`);
const expand = (page: Page, key: string) => row(page, key).locator('th button').click();
const failed = (page: Page, id: string) => page.locator(`[data-failed-source="${id}"]`);
const status = (page: Page) => page.locator('[data-verdict]');
const beside = (page: Page) => page.locator('[data-beside]');
const section = (page: Page) => page.locator('.ov-fold > summary', { hasText: /^Charts/ });
const today = (page: Page, name: string) => page.locator('.ov-fact').filter({ has: page.getByText(name, { exact: true }) }).locator('dd');
const NETWORK = 'id=ipam%2Fsubnet%2Fbaseline-3';
const keys = (page: Page) => table(page).locator('[data-problem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-problem')!));
// Half a minute on, because a shared reading is dated by when it really arrived.
const LATER = new Date(FIXED_NOW.getTime() + 30_000);
const nowS = FIXED_NOW.getTime() / 1000;
const UP = ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' }));
const QUIET = { availability: 'ok', complete: true, total: 0, counts: { critical: 0, high: 0, medium: 0, low: 0 }, events: [] };

async function open(page: Page) {
  await page.goto('/#overview');
  await expect(status(page)).toHaveAttribute('data-verdict', /^(need|unsure|clear)$/, SLOW);
}
const requests = (page: Page) => {
  const sent: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) sent.push(`${r.method()} ${u.pathname}`); });
  return sent;
};

// Every reading answered, whole and fresh, with nothing open.
function calmData() {
  const data = structuredClone(dataPayload()) as any;
  data.hosts = data.hosts.map((h: object) => ({ ...h, status: 'ok' }));
  data.subnets = [data.subnets[0], { ...data.subnets[1], used: 145, util: 57 }];
  data.zones = data.zones.slice(0, 1);
  Object.assign(data._totals, { hosts: 3, subnets: 2, subnetsCrit: 0, subnetsWarn: 0 });
  return data;
}
async function calm(page: Page, data: unknown = calmData()) {
  const world = await installBaselineWorld(page);
  await quietElsewhere(page);
  await page.route('**/api/data', (r) => json(r, data));
  await page.route('**/api/hub/security*', (r) => json(r, QUIET));
  await page.route('**/api/hub/health*', (r) => json(r, UP));
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_degraded: false, signals_truncated: false, _meta: { leases: 'ok', subnets: 'ok', zones: 'ok' } }));
  return world;
}
const dataIs = (page: Page, change: (d: any) => void) => { const d = calmData(); change(d); return page.route('**/api/data', (r) => json(r, d)); };
const noAnswers = (page: Page) => page.route('**/api/csp/dns-health', (r) => json(r, { status: 'ok', window: 'last 24 hours', metrics: Object.fromEntries(['answer_time', 'success', 'servfail', 'nxdomain'].map((k) => [k, { metric: 'm', unit: 'percent', status: 'empty', value: null, hosts: [] }])) }));

test.describe('with the section closed', () => {

  test('expanding the list reads nothing and each section reads only while open', async ({ page }) => {
    const world = await installBaselineWorld(page);
    // Two more warnings than the baseline, so the list has something to fold: failures always show.
    const data = structuredClone(dataPayload()) as any;
    data.subnets.push(...[4, 5].map((n) => ({ ...data.subnets[1], id: `ipam/subnet/baseline-${n}`, addr: `10.${n}0.0.0` })));
    await page.route('**/api/data', (r) => json(r, data));
    await page.clock.install({ time: FIXED_NOW });
    const sent = requests(page);
    const own = () => sent.filter((s) => /dns-analytics|csp-audit(?!-count)|\/views/.test(s)).length;
    await open(page);
    await page.waitForLoadState('networkidle');
    await page.clock.runFor(1_000);
    expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]);
    expect(own()).toBe(0);
    await expect(section(page).locator('..')).not.toHaveAttribute('open');
    await expect(page.locator('[data-panel-id]')).toHaveCount(0);
    const before = sent.length;
    await table(page).locator('th button').first().dblclick();
    expect(sent.slice(before)).toEqual([]);
    await section(page).click();
    await expect(page.locator('[data-panel-id="dns-hero"]')).toBeVisible();
    await expect.poll(own).toBeGreaterThan(0);
    await page.waitForLoadState('networkidle');
    await section(page).click();
    await expect(page.locator('[data-panel-id]')).toHaveCount(0);
    const details = page.locator('.ov-fold > summary').last();
    await details.click();
    await expect.poll(() => sent.some(s => /csp-audit(?!-count)/.test(s))).toBe(true);
    await page.waitForLoadState('networkidle');
    await details.click();
    await expect(page.locator('[data-panel-id]')).toHaveCount(0);
    const mark = own();
    await page.clock.runFor(125_000);
    await page.waitForTimeout(300);
    expect(own()).toBe(mark);
    expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]);
    expect(world.unmatched()).toEqual([]);
  });

  test('the section opens by keyboard to the day, the services and the panels', async ({ page }) => {
    await installBaselineWorld(page);
    await open(page);
    const details = page.locator('.ov-fold > summary').last();
    await details.focus();
    await page.keyboard.press('Enter');
    await expect(details.locator('..')).toHaveAttribute('open');
    await expect(details).toBeFocused();
    await expect(today(page, 'DHCP leases')).toHaveText(/active/);
    await expect(page.getByRole('region', { name: 'Service details' })).toContainText('DHCP');
    await expect(page.locator('[data-panel-id="license-inventory"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('.ov-facts')).toHaveCount(0);
  });
});

test.beforeEach(async ({ page }, info) => {
  if (info.titlePath.includes('with the section closed')) return;
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
    localStorage.setItem('overview.Details', 'open');
  });
});

test('a nearly full network shows its free count, opens directly, and Back returns to the list', async ({ page }) => {
  await installBaselineWorld(page);
  await page.clock.setFixedTime(LATER);
  await open(page);
  await expand(page, NETWORK);
  await expect(row(page, NETWORK)).toContainText('10.30.0.0/24 is 98% full');
  await expect(row(page, NETWORK)).toContainText('baseline-net-c');
  await expect(row(page, NETWORK)).toContainText('5 addresses left');
  await row(page, NETWORK).locator('a[href*="kind=network"]').click();
  await expect(page).toHaveURL(/#dossier\?.*id=ipam%2Fsubnet%2Fbaseline-3/);
  await page.goBack();
  await expect(row(page, NETWORK)).toBeVisible(SLOW);
});

test('the same network in two IP spaces has distinct links, each opening its own', async ({ page }) => {
  await installBaselineWorld(page);
  const data = structuredClone(dataPayload()) as any;
  data.subnets.push({ ...data.subnets[2], id: 'ipam/subnet/twin', name: 'twin-net', space: 'another-space', site: '–', used: 240, util: 94 });
  Object.assign(data._totals, { subnets: 4, subnetsCrit: 2 });
  await page.route('**/api/data', (r) => json(r, data));
  await open(page);
  await expand(page, 'networks-90');
  const items = row(page, 'networks-90').locator('li');
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: 'baseline-net-c' }).locator('a')).toHaveAttribute('href', /id=ipam%2Fsubnet%2Fbaseline-3/);
  const twin = items.filter({ hasText: 'twin-net' });
  await expect(twin).toContainText('14 addresses left');
  await expect(twin.locator('a')).toHaveAttribute('href', /id=ipam%2Fsubnet%2Ftwin/);
});

test('failed DNS lookups are in the list, and their link goes to Failed lookups', async ({ page }) => {
  await installBaselineWorld(page);
  const metric = (value: number) => ({ metric: 'm', unit: 'percent', status: 'ok', value, hosts: [] });
  await page.route('**/api/csp/dns-health', (r) => json(r, { status: 'ok', window: 'last 24 hours', metrics: { answer_time: { ...metric(0.06), unit: 'seconds' }, success: metric(82), servfail: metric(8), nxdomain: metric(10) } }));
  await open(page);
  await expand(page, 'dns-lookups-failed');
  await expect(row(page, 'dns-lookups-failed')).toContainText('of DNS lookups failed');
  await expect(row(page, 'dns-lookups-failed')).toContainText('8.0%');
  await row(page, 'dns-lookups-failed').locator('a[href^="#dns"]').click();
  const panel = page.locator('[data-panel-id="dns-failed-lookups"]');
  await panel.getByRole('button', { name: '2 names under baseline.example' }).click();
  await expect(panel).toContainText('missing.baseline.example', SLOW);
  await expect(panel).toContainText('1,200');
  await expect(panel).toContainText(/name not found/i);
});

test('with few failed lookups there is no such row, and a zone to fix opens its own list', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents', (r) => json(r, { incidents: [{ key: 'dns-ttl-anomaly', category: 'dns-ttl-anomaly', severity: 'warn', count: 1, message: 'zone with a low TTL', first_detected_at: nowS - 90000 }], signals: [] }));
  await open(page);
  await expect(row(page, 'dns-lookups-failed')).toHaveCount(0);
  await expand(page, 'kind=zone');
  await expect(row(page, 'kind=zone').locator('a[href*="kind=zone"]')).toHaveAttribute('href', /#dossier.*kind=zone/);
});

test('worst first: outages before full networks, then zone reviews', async ({ page }) => {
  await installBaselineWorld(page);
  const data = structuredClone(dataPayload()) as any;
  data.hosts.push({ id: 'w', ip: '10.0.0.9', name: 'waiting-host', status: 'pending', type: 'onprem' });
  data._totals.hosts = 4;
  await page.route('**/api/data', (r) => json(r, data));
  await page.route('**/api/hub/health*', (r) => json(r, [{ ...UP[0] }, { ...UP[1], status: 'crit', statusLabel: 'critical', meta: '2 stopped · 0/2 up' }, { ...UP[2] }]));
  await page.route('**/api/incidents', (r) => json(r, { incidents: [
    { key: 'dns-ttl-anomaly', category: 'dns-ttl-anomaly', severity: 'warn', count: 1, message: 'zone with a low TTL' },
    { key: 'power', category: 'power', severity: 'crit', count: 1, message: 'an outside incident' },
  ], signals: [] }));
  await open(page);
  const order = await keys(page);
  const at = (k: string) => { const i = order.findIndex(id => id.includes(k)); expect(i, k + ' in ' + order).toBeGreaterThanOrEqual(0); return i; };
  for (const down of ['svc-DHCP', 'kind=server', 'power']) expect(at(down)).toBeLessThan(at('kind=zone'));
  expect(at(NETWORK)).toBeLessThan(at('kind=zone'));
  await expand(page, 'kind=server');
  await expect(row(page, 'kind=server')).toContainText('baseline-host-c');
  await expect(table(page)).not.toContainText('waiting-host');
  await expect(status(page)).toContainText(order.length + ' problems');
});

test('nothing open, all read, all fresh: it says so, and the fullest network is in the day', async ({ page }) => {
  await calm(page);
  await open(page);
  await expect(status(page)).toContainText('All clear');
  await expect(beside(page)).toHaveCount(0);
  await expect(page.locator('[data-failed-source]')).toHaveCount(0);
  await expect(table(page).locator('[data-problem]')).toHaveCount(0);
  await expect(today(page, 'Fullest network')).toHaveText('10.20.0.0/24, 57% full');
  await expect(today(page, 'Not fully checked')).toHaveCount(0);
});

const UNPROVEN: [string, (page: Page) => Promise<unknown>][] = [
  ['the hosts are missing from the inventory', (p) => { const d = calmData(); delete d.hosts; delete d._meta.hosts; return p.route('**/api/data', (r) => json(r, d)); }],
  ['the networks failed inside a good reply', (p) => { const d = calmData(); d.subnets = []; d._meta.subnets = 'error'; return p.route('**/api/data', (r) => json(r, d)); }],
  ['only some hosts were read', (p) => dataIs(p, (d) => { d._totals.hosts = 900; })],
  ['the network totals are short', (p) => dataIs(p, (d) => { d._totals.degraded = true; })],
  ['incident readings were cut short', (p) => p.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_degraded: true }))],
  ['the events are a sample', (p) => p.route('**/api/hub/security*', (r) => json(r, { ...QUIET, complete: false, truncated: true }))],
  ['a service was not fully checked', (p) => p.route('**/api/hub/health*', (r) => json(r, [UP[0], UP[1], { ...UP[2], status: 'unknown', availability: 'partial' }]))],
  ['the server sent an earlier copy', (p) => dataIs(p, (d) => { d._totals.stale = true; })],
  ['a host is degraded', (p) => dataIs(p, (d) => { d.hosts[1].status = 'degraded'; })],
  ['a host is in no known state', (p) => dataIs(p, (d) => { d.hosts[1].status = 'unknown'; })],
  ['the share of failed lookups was not read', (p) => p.route('**/api/csp/dns-health', (r) => json(r, { error: 'boom' }, 400))],
  ['no failure share came beside arriving DNS queries', noAnswers],
];
for (const [what, change] of UNPROVEN) {
  test(`never "All clear" when ${what}`, async ({ page }) => {
    await calm(page);
    await change(page);
    await open(page);
    await expect(status(page)).toContainText('Not fully checked');
    // And it says why, beside the status.
    await expect(beside(page)).toHaveText(/\w/);
    await expect(main(page)).not.toContainText('All clear');
  });
}

test('never "All clear" while a reading is still on its way', async ({ page }) => {
  await calm(page);
  let go = () => {};
  const wait = new Promise<void>((done) => { go = done; });
  await page.route('**/api/hub/security*', async (r) => { await wait; await r.fallback(); });
  await page.goto('/#overview');
  await expect(page.locator('[data-panel-id="overview-hosts"]')).toContainText(/\d/, SLOW);
  await expect(status(page)).toContainText('Checking…');
  await expect(main(page)).not.toContainText('All clear');
  go();
  await expect(status(page)).toContainText('All clear');
});

test('a failed inventory is one line above the problems still known, and one retry reads it again', async ({ page }) => {
  await installBaselineWorld(page);
  let ok = false; let asked = 0;
  let release = () => {};
  await page.route('**/api/data', async (r) => {
    asked += 1;
    if (!ok) return json(r, { error: 'inventory reading refused' }, 400);
    await new Promise<void>((done) => { release = done; });
    return json(r, dataPayload());
  });
  await open(page);
  const line = failed(page, 'inventory');
  await expect(line).toHaveCount(1);
  await expect(line).toContainText('Inventory could not be read');
  await expect(line).toContainText('Hosts, networks and leases cannot be checked');
  await expect(beside(page)).toContainText('Inventory not checked');
  await expect(page.locator('[data-failed-source]')).toHaveCount(1);
  // What is known stays, under it.
  await expect(row(page, 'security')).toBeVisible();
  expect((await beside(page).boundingBox())!.y).toBeLessThan((await row(page, 'security').boundingBox())!.y);
  const others: string[] = [];
  page.on('request', (r) => { if (/\/api\/(hub|incidents|lists)/.test(r.url())) others.push(r.url()); });
  ok = true;
  const before = asked;
  await line.getByRole('button', { name: 'Try again: Inventory' }).click();
  await expect(line).toContainText('Trying again…');
  await expect.poll(() => asked).toBe(before + 1);
  expect(others).toEqual([]);
  release();
  await expect(line).toHaveCount(0);
  await expect(row(page, NETWORK)).toBeVisible();
});

test('events and the service check fail apart, each with its own line', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'error', reason: 'Threat event information is unavailable', counts: {}, events: [] }));
  await open(page);
  await expect(failed(page, 'security')).toContainText('Security could not be read');
  await expect(failed(page, 'security')).toContainText('Threat event information is unavailable');
  await expect(failed(page, 'health')).toHaveCount(0);
  await expect(row(page, 'svc-DHCP')).toBeVisible();

  await page.unroute('**/api/hub/security*');
  await page.route('**/api/hub/health*', (r) => json(r, { error: 'boom' }, 400));
  await page.reload();
  await expect(failed(page, 'health')).toContainText('Service health could not be read', SLOW);
  await expect(failed(page, 'security')).toHaveCount(0);
  await expect(row(page, 'security')).toContainText('3 events');
});

test('a reading that fails later keeps its last good value and says how old it is', async ({ page }) => {
  await installBaselineWorld(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await page.route('**/api/data', (r) => json(r, { error: 'boom' }, 400));
  await page.clock.runFor(31_000);
  const line = failed(page, 'inventory');
  await expect(line).toContainText('Inventory could not be refreshed', SLOW);
  await expect(line).toContainText(/Last read today, 12:00 PM: 3 hosts and 3 networks\./);
  await expect(row(page, NETWORK)).toBeVisible();
});

for (const [how, code, body] of [['refused', 403, { error: 'Forbidden' }], ['refused by Infoblox', 502, { status: 403, error: 'Infoblox API error 403' }]] as const) {
  test(`a reading this account may not see says so and offers no retry (${how})`, async ({ page }) => {
    await installBaselineWorld(page);
    const writes: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET') writes.push(r.url()); });
    await page.route('**/api/hub/security*', (r) => json(r, body, code));
    await open(page);
    const line = failed(page, 'security');
    await expect(line).toContainText("You don't have permission to see this. Check the key in Settings.");
    await expect(line.getByRole('button')).toHaveCount(0);
    await expand(page, NETWORK);
    await expect(row(page, NETWORK)).toContainText('5 addresses left');
    expect(writes).toEqual([]);
  });
}

test('Ask AI about a row opens a question that is not sent', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') asked.push(r.url()); });
  const ask = page.locator('[data-inbox-row="hosts-offline"]').getByRole('link', { name: /^Ask AI: / });
  const words = decodeURIComponent((await ask.getAttribute('href'))!.split('q=')[1]);
  await ask.click();
  await expect(page.getByRole('textbox').filter({ hasText: words }).or(page.locator(`textarea:has-text("${words}")`)).first()).toBeVisible(SLOW);
  expect(asked).toEqual([]);
});

const LONG = 'incident-at-the-northern-distribution-centre-building-fourteen-equipment-room-two-rack-nine';
test('5,000 problems are paged, and one opens and closes by keyboard with nothing cut off', async ({ page }) => {
  await calm(page);
  await page.route('**/api/incidents', (r) => json(r, { signals: [], incidents: Array.from({ length: 5000 }, (_, i) =>
    ({ key: `many-${i}`, category: `many-${i}`, severity: 'medium', count: 1, message: i === 12 ? `${LONG}-${LONG}-needle` : `problem ${i}` })) }));
  await open(page);
  await expect(table(page).locator('[data-problem]')).toHaveCount(12);
  await expect(status(page)).toContainText('5,000 problems');
  await table(page).getByRole('button', { name: 'Next' }).click();
  const toggle = row(page, 'many-12').locator('th button');
  await toggle.press('Enter');
  await expect(row(page, 'many-12')).toContainText('needle');
  expect(await faults(page, '.ov-problems')).toEqual([]);
  await row(page, 'many-12').getByRole('link', { name: 'Ask AI' }).press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
});

test('Overview fits and reads at both widths, light and dark, with problems, all well and unread', async ({ page }) => {
  test.setTimeout(90_000);
  const SIZES = [[1440, 900], [1024, 900]] as const;
  const look = (name: string) => eachLook(page, SIZES, async (width, _height, theme) => {
    expect(await faults(page, 'main'), `${name} at ${width} in ${theme}`).toEqual([]);
    if (process.env.LOOK15_SHOTS) await page.screenshot({ path: `${process.env.LOOK15_SHOTS}/${name}-${width}-${theme}.png`, fullPage: true });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installBaselineWorld(page);
  await open(page);
  await row(page, NETWORK).locator('th button').focus();
  await expect(page.locator('[data-panel-id="overview-hosts"]')).toContainText(/\d/, SLOW);
  await look('problems');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none');
  await page.unrouteAll();
  await calm(page);
  await page.reload();
  await expect(status(page)).toContainText('All clear', SLOW);
  await look('healthy');
  for (const path of ['**/api/hub/security*', '**/api/data']) await page.route(path, (r) => json(r, { error: 'Infoblox did not answer' }, 400));
  await page.reload();
  await expect(failed(page, 'security')).toBeVisible(SLOW);
  await expect(failed(page, 'inventory')).toBeVisible();
  await look('failed');
});

test('an earlier copy from the server says so, and is dated nowhere as new', async ({ page }) => {
  await installBaselineWorld(page);
  const data = structuredClone(dataPayload()) as any;
  data._totals.stale = true;
  await page.route('**/api/data', (r) => json(r, data));
  await open(page);
  await expect(failed(page, 'inventory')).toContainText('Inventory could not be refreshed');
  await expect(failed(page, 'inventory')).toContainText('these numbers may be old');
  await expect(failed(page, 'inventory')).not.toContainText('Last read');
  await expand(page, NETWORK);
  await expect(row(page, NETWORK)).toContainText('98% full');
  await expect(status(page)).toContainText('Earlier inventory');
});

test('a host that is neither online nor offline is named, and Hosts is not called healthy', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d.hosts[1].status = 'degraded'; d.hosts[2].status = 'pending'; });
  await open(page);
  await expect(status(page)).toContainText('Not fully checked');
  await expect(beside(page)).toContainText('Hosts');
  await expect(today(page, 'Healthy services')).not.toContainText('Hosts');
});

test('expired licenses need attention, future licenses and pending hosts do not', async ({ page }) => {
  await calm(page);
  await page.route('**/api/csp/license-alerts', (r) => json(r, { status: 'ok', licenses: [{ name: 'DDI', expiry: '2025-11-01T00:00:00Z' }, { name: 'TD', expiry: '2027-11-01T00:00:00Z' }] }));
  await dataIs(page, (d) => { d.hosts[2].status = 'pending'; });
  await open(page);
  await expect(status(page)).toContainText('1 problem');
  await expand(page, 'license-');
  await expect(row(page, 'license-')).toContainText('DDI');
  await expect(table(page)).not.toContainText('TD');
  await expect(page.locator('.ov-problem-detail')).toContainText('2025-11-01');
});

test('a nearly full network and a full link network: the count row stays', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => {
    d.subnets[1] = { ...d.subnets[1], cidr: 26, total: 67, used: 60, util: 90 };
    d.subnets.push({ ...d.subnets[0], id: 'ipam/subnet/link', addr: '10.99.0.0', cidr: 30, total: 4, used: 4, util: 100 });
    Object.assign(d._totals, { subnets: 3, subnetsCrit: 1, subnetsWarn: 1 });
  });
  await open(page);
  await expand(page, 'kind=network');
  await expect(networks(page).filter({ hasText: '90% full' })).toHaveCount(1);
  await expect(status(page)).toHaveAttribute('data-verdict', 'need');
});

test('a network drawn as 90% full that the count leaves out still needs a look', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d.subnets[1] = { ...d.subnets[1], cidr: 26, total: 67, used: 60, util: 90 }; });
  await open(page);
  await expand(page, 'kind=network');
  await expect(table(page).locator('[data-problem*="kind=network"]')).toContainText('90%');
  await expect(status(page)).toContainText('1 problem');
});

test('with the inventory and the events unread, both are named and no service reads as clear', async ({ page }) => {
  await calm(page);
  for (const path of ['**/api/hub/security*', '**/api/data']) await page.route(path, (r) => json(r, { error: 'boom' }, 400));
  await open(page);
  await expect(status(page)).toContainText('Not fully checked');
  await expect(beside(page)).toContainText('Inventory and Security not checked');
  await expect(today(page, 'Not fully checked')).toHaveText('IPAM, Hosts, Security');
  for (const name of ['Hosts', 'Security']) await expect(page.locator(`[data-board-row="${name}"] td`)).toHaveText('Not checked');
});

test('a service not checked is named beside a problem elsewhere', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d.hosts[2].status = 'offline'; });
  await page.route('**/api/hub/health*', (r) => json(r, [UP[0], { ...UP[1], status: 'unknown', availability: 'partial' }, UP[2]]));
  await open(page);
  await expect(status(page)).toContainText('1 problem');
  await expect(row(page, 'kind=server')).toBeVisible();
  await expect(beside(page)).toHaveText('DHCP not fully checked');
});

test('no failure share beside arriving DNS queries names what was not read', async ({ page }) => {
  await calm(page);
  await noAnswers(page);
  await open(page);
  await expect(failed(page, 'lookups')).toContainText('Not read: the share of failed lookups.');
});

test('with no DNS lookups at all, an empty reading is not a failure', async ({ page }) => {
  await calm(page);
  await noAnswers(page);
  await page.route('**/api/csp/dns-qps', (r) => json(r, { status: 'ok', count: 0, rows: [] }));
  await open(page);
  await expect(status(page)).toContainText('All clear');
  await expect(page.locator('[data-failed-source]')).toHaveCount(0);
});

for (const [how, code, body] of [['403', 403, { error: 'Forbidden' }], ['200 with a refusal', 200, { availability: 'error', reason: 'HTTP 403: 403 Forbidden', counts: {}, events: [] }]] as const) {
  test(`events refused after a good read say why, with their own reading time and no retry (${how})`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.clock.install({ time: FIXED_NOW });
    await open(page);
    await expect(row(page, 'security')).toBeVisible();
    await page.route('**/api/hub/security*', (r) => json(r, body, code));
    await page.clock.runFor(31_000);
    const line = failed(page, 'security');
    await expect(line).toContainText('Security could not be refreshed', SLOW);
    await expect(line).toContainText("You don't have permission to see this.");
    await expect(line).toContainText(/Events last read at \d{1,2}:\d{2} [AP]M\./);
    await expect(main(page).getByRole('button', { name: /^Try again/ })).toHaveCount(0);
    await expect(row(page, 'security')).toBeVisible();
  });
}

// Six nearly full networks, the fullest first, in the order asked for.
const sixFull = (order: number[]) => (d: any) => {
  d.subnets = order.map((n, i) => ({ ...d.subnets[1], id: `ipam/subnet/six-${n}`, addr: `10.60.${n}.0`, name: `six-${n}`, used: 250 - i, util: Math.round((250 - i) / 2.54) }));
  Object.assign(d._totals, { subnets: 6, subnetsCrit: 6, subnetsWarn: 6 });
};
const six = (n: number) => `id=ipam%2Fsubnet%2Fsix-${n}`;
const networks = (page: Page) => table(page).locator('[data-problem*="kind=network"]');
async function refreshed(page: Page, change: (d: any) => void) {
  await dataIs(page, change);
  const read = page.waitForResponse('**/api/data');
  await page.clock.runFor(31_000);
  await read;
}

async function showNetworks(page: Page) {
  await expand(page, 'networks-90');
  await row(page, 'networks-90').getByRole('button', { name: 'and 3 more' }).click();
}
const networkLinks = (page: Page) => row(page, 'networks-90').locator('li a');
const member = (page: Page, n: number) => row(page, 'networks-90').locator('a[href*="' + six(n) + '"]');

test('six nearly full networks share one row and all six links', async ({ page }) => {
  await calm(page);
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await expect(status(page)).toContainText('1 problem');
  await expect(row(page, 'networks-90')).toContainText('6 networks');
  await showNetworks(page);
  await expect(networkLinks(page)).toHaveCount(6);
});

test('a focused link keeps focus when a refresh moves it', async ({ page }) => {
  await calm(page);
  await page.clock.install({ time: FIXED_NOW });
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await showNetworks(page);
  const link = member(page, 1);
  await link.focus();
  await refreshed(page, sixFull([2, 3, 1, 4, 5, 6]));
  await expect(networkLinks(page).first()).toContainText('10.60.2.0/24', SLOW);
  await expect(link).toBeFocused();
  await expect(link).toContainText('10.60.1.0/24');
});

test('a network in the expanded list stays listed as the sixth while it is 90% full, and goes when it is not', async ({ page }) => {
  await calm(page);
  await page.clock.install({ time: FIXED_NOW });
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await showNetworks(page);
  await refreshed(page, sixFull([1, 3, 4, 5, 6, 2]));
  await expect(networkLinks(page)).toHaveCount(6, SLOW);
  await expect(member(page, 2)).toContainText('10.60.2.0/24');
  await refreshed(page, (d) => { sixFull([1, 3, 4, 5, 6, 2])(d); Object.assign(d.subnets[5], { used: 100, util: 39 }); d._totals.subnetsCrit = 5; });
  await expect(member(page, 2)).toHaveCount(0, SLOW);
});

test('a license expanded on one account is closed on another', async ({ page }) => {
  await calm(page);
  await page.route('**/api/csp/license-alerts', r => json(r, { status: 'ok', licenses: [{ id: '1', name: 'DDI', expiry: '2025-11-01' }] }));
  await open(page);
  const license = row(page, 'license-1').locator('th button');
  await license.click();
  await expect(license).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(license).toHaveAttribute('aria-expanded', 'false');
});

test('Try again keeps the keyboard where it is, and its result is said', async ({ page }) => {
  await installBaselineWorld(page);
  let ok = false; let held = false;
  let release = () => {};
  await page.route('**/api/data', async (r) => {
    if (held) await new Promise<void>((done) => { release = done; });
    return ok ? json(r, dataPayload()) : json(r, { error: 'no' }, 400);
  });
  await open(page);
  const again = failed(page, 'inventory').getByRole('button');
  const said = page.locator('[data-retry-said]');
  held = true;
  for (const works of [false, true]) {
    ok = works;
    await again.focus();
    await page.keyboard.press('Enter');
    await expect(again).toHaveText('Trying again…');
    await expect(again).toBeFocused();
    await expect(again).toHaveAttribute('aria-disabled', 'true');
    release();
    await expect(said).toHaveText(works ? 'Inventory was read.' : 'Inventory still could not be read.');
    if (!works) await expect(again).toBeFocused();
  }
  await expect(failed(page, 'inventory')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement!.matches('.ov-fold summary'))).toBe(true);
});

test('after a failed Try again, a later automatic check moves neither the keyboard nor the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await installBaselineWorld(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/data', (r) => json(r, { error: 'no' }, 400));
  await open(page);
  await page.waitForLoadState('networkidle');
  await failed(page, 'inventory').getByRole('button').click();
  await expect(page.locator('[data-retry-said]')).toHaveText('Inventory still could not be read.');
  // On to the charts, reading.
  const y = await page.evaluate(() => { (document.activeElement as HTMLElement).blur(); window.scrollTo(0, document.body.scrollHeight); return window.scrollY; });
  expect(y).toBeGreaterThan(300);
  await page.route('**/api/data', (r) => json(r, dataPayload()));
  await page.clock.runFor(31_000);
  await expect(failed(page, 'inventory')).toHaveCount(0, SLOW);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
});

test('an account that may only look opens the rows and their pages, and nothing is sent', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target', (r) => json(r, { known: true, tenant: 'baseline/-', label: 'Baseline', writable: false }));
  const sent = requests(page);
  await open(page);
  await expand(page, NETWORK);
  await row(page, NETWORK).locator('a[href*="kind=network"]').click();
  await expect(page).toHaveURL(/#dossier\?/);
  await page.goBack();
  await page.locator('[data-board-row="Security"] th a[href="#security"]').click();
  await expect(page).toHaveURL(/#security$/);
  await page.waitForLoadState('networkidle');
  expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]);
});
