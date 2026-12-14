import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// New look, step 15a: Overview leads with the ranked list of what needs action,
// beside what is known about the picked line. The rule behind most of these
// tests: what was not read, or only partly, must never look like "all is well".

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const list = (page: Page) => page.locator('[data-evidence="overview"]');
const row = (page: Page, key: string) => list(page).locator(`[data-problem="${key}"] .ev-row`);
const detail = (page: Page) => list(page).locator('.ev-detail');
const failed = (page: Page, id: string) => list(page).locator(`[data-failed-source="${id}"]`);
const heading = (page: Page) => list(page).locator('[data-verdict]');
const facts = (page: Page) => detail(page).locator('[data-evidence-facts]');
const NETWORK = 'network:ipam/subnet/baseline-3';
const keys = (page: Page) => list(page).locator('[data-problem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-problem')));
const still = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// Half a minute on, because a shared reading is dated by when it really arrived.
const LATER = new Date(FIXED_NOW.getTime() + 30_000);
const nowS = FIXED_NOW.getTime() / 1000;
const UP = ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' }));
const QUIET = { availability: 'ok', complete: true, total: 0, counts: { critical: 0, high: 0, medium: 0, low: 0 }, events: [] };

async function open(page: Page, hash = 'overview') {
  await page.goto(`/#${hash}`);
  await expect(list(page).locator('.ev-title')).toBeVisible(SLOW);
  await expect(heading(page)).not.toHaveText('Checking', SLOW);
}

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
  await page.route('**/api/data', (r) => json(r, data));
  await page.route('**/api/hub/security*', (r) => json(r, QUIET));
  await page.route('**/api/hub/health*', (r) => json(r, UP));
  await page.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_degraded: false, signals_truncated: false, _meta: { leases: 'ok', subnets: 'ok', zones: 'ok' } }));
  return world;
}

test('the first line is picked and its evidence is beside it', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const first = list(page).locator('[data-ev-row]').first();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(list(page).locator('[aria-current]')).toHaveCount(1);
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText(await first.locator('.ev-name').innerText());
  const [a, b] = [await list(page).locator('.ev-list').boundingBox(), await detail(page).boundingBox()];
  expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width - 1);
  await expect(detail(page).locator('.br-btn')).toHaveCount(1);
  // Order down the page: jobs, the list, the day, the services, the panels with the numbers first.
  const tops = await Promise.all([page.getByRole('navigation', { name: 'Start a job' }), list(page), page.locator('#br-also'), page.locator('#ov-board'),
    page.locator('#ov-charts-title'), page.getByRole('region', { name: 'Key numbers' })].map(async (l) => (await l.boundingBox())!.y));
  expect(tops).toEqual([...tops].sort((x, y) => x - y));
});

test('picking, finding and the folds send nothing to Infoblox, and no new reading is asked for', async ({ page }) => {
  const world = await installBaselineWorld(page);
  const sent: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) sent.push(`${r.method()} ${u.pathname}`); });
  await open(page);
  await page.waitForLoadState('networkidle');
  expect(sent.filter((s) => !s.startsWith('GET '))).toEqual([]);
  const before = sent.length;
  for (const key of await keys(page)) if (key !== 'dns-lookups-failed') await row(page, key!).click();
  await page.locator('#br-also button').click();
  await page.locator('#ov-board button').click();
  await page.waitForTimeout(300);
  expect(sent.slice(before)).toEqual([]);
  expect(world.unmatched()).toEqual([]);
});

test('a nearly full network shows its addresses in one pick, and opens that network', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
  await installBaselineWorld(page);
  await page.clock.setFixedTime(LATER);
  await open(page);
  await row(page, NETWORK).click();
  await expect(row(page, NETWORK).locator('.ev-name')).toHaveText('10.30.0.0/24');
  await expect(row(page, NETWORK)).toContainText('98%');
  await expect(row(page, NETWORK).locator('.ev-note')).toHaveText('other-site');
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('10.30.0.0/24');
  await expect(detail(page).locator('.item-left')).toHaveText('5 addresses left');
  await expect(detail(page).locator('.chart-address-key')).toContainText('249 of 254 used');
  await expect(detail(page).locator('.chart-address-key')).toContainText('5 free');
  await expect(facts(page)).toContainText('98% full');
  await expect(facts(page)).toContainText('Today, 12:00 PM');
  await expect(detail(page).getByRole('link', { name: 'All networks 90% full or more' })).toHaveAttribute('href', '#network?minUtil=90&links=1');
  await detail(page).getByRole('link', { name: 'Open network: 10.30.0.0/24' }).click();
  await expect(page).toHaveURL(/#dossier\?.*id=ipam%2Fsubnet%2Fbaseline-3/);
  // One Back, and the same line is still picked.
  await page.goBack();
  await expect(row(page, NETWORK)).toHaveAttribute('aria-current', 'true', SLOW);
});

test('the same network in two IP spaces is two lines, each opening its own', async ({ page }) => {
  await installBaselineWorld(page);
  const data = structuredClone(dataPayload()) as any;
  data.subnets.push({ ...data.subnets[2], id: 'ipam/subnet/twin', name: 'twin-net', site: '–', used: 240, util: 94 });
  Object.assign(data._totals, { subnets: 4, subnetsCrit: 2 });
  await page.route('**/api/data', (r) => json(r, data));
  await open(page);
  const twin = 'network:ipam/subnet/twin';
  await expect(row(page, NETWORK).locator('.ev-note')).toHaveText('other-site · baseline-net-c');
  // No office: no office line, and never the dash the server sends.
  await expect(row(page, twin).locator('.ev-note')).toHaveText('twin-net');
  await row(page, twin).click();
  await expect(detail(page).locator('.item-left')).toHaveText('14 addresses left');
  await expect(facts(page)).not.toContainText('Office');
  await expect(detail(page).getByRole('link', { name: /^Open network/ })).toHaveAttribute('href', /id=ipam%2Fsubnet%2Ftwin/);
});

test('failed DNS lookups are on the list and one click from Failed lookups', async ({ page }) => {
  await installBaselineWorld(page);
  const metric = (value: number) => ({ metric: 'm', unit: 'percent', status: 'ok', value, hosts: [] });
  await page.route('**/api/csp/dns-health', (r) => json(r, { status: 'ok', window: 'last 24 hours', metrics: { answer_time: { ...metric(0.06), unit: 'seconds' }, success: metric(82), servfail: metric(8), nxdomain: metric(10) } }));
  await open(page);
  await expect(row(page, 'dns-lookups-failed')).toContainText('of DNS lookups failed');
  await expect(row(page, 'dns-lookups-failed')).toContainText('8.0%');
  await row(page, 'dns-lookups-failed').click();
  await expect(page).toHaveURL(/#dns$/);
  const panel = page.locator('[data-panel-id="dns-failed-lookups"]');
  await expect(panel).toContainText('missing.baseline.example', SLOW);
  await expect(panel).toContainText('1,200');
  await expect(panel).toContainText(/name not found/i);
});

test('with few failed lookups there is no such line, and a zone to fix opens its own list', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents', (r) => json(r, { incidents: [{ key: 'dns-ttl-anomaly', category: 'dns-ttl-anomaly', severity: 'warn', count: 1, message: 'zone with a low TTL', first_detected_at: nowS - 90000 }], signals: [] }));
  await open(page);
  await expect(row(page, 'dns-lookups-failed')).toHaveCount(0);
  await row(page, 'dns-ttl-anomaly').click();
  await expect(detail(page)).toContainText('other.example');
  await expect(detail(page)).toContainText('TTL Too Low');
  await expect(detail(page).locator('.br-btn')).toHaveAttribute('href', /^#dns\?/);
});

test('worst first: outages before full networks, then reviews, then a waiting list change', async ({ page }) => {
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
  await page.route('**/api/lists/proposals', (r) => json(r, { ok: true, proposals: [{ list_id: 7, list_name: 'top-sites', proposal: { add: ['a.example', 'b.example'], drop: ['c.example'] } }] }));
  await open(page);
  const order = (await keys(page)) as string[];
  const at = (k: string) => { const i = order.indexOf(k); expect(i, `${k} in ${order}`).toBeGreaterThanOrEqual(0); return i; };
  const proposal = order.find((k) => k.startsWith('security-sitelist-'))!;
  for (const down of ['svc-DHCP', 'hosts-offline']) expect(at(down)).toBeLessThan(at(NETWORK));
  // All four need action: what is down first, then full networks, then a kind this page does not know.
  expect(at(NETWORK)).toBeLessThan(at('power'));
  expect(at('power')).toBeLessThan(at('dns-ttl-anomaly'));
  expect(at('dns-ttl-anomaly')).toBeLessThan(at(proposal));
  expect(at(proposal)).toBe(order.length - 1);
  await expect(heading(page)).toHaveText('Needs action');
  // A host still joining is not counted as offline.
  await row(page, 'hosts-offline').click();
  await expect(facts(page)).toContainText('1 of 4');
  await expect(detail(page)).toContainText('baseline-host-c');
  await expect(detail(page)).not.toContainText('waiting-host');
  await row(page, proposal).click();
  await expect(facts(page)).toContainText('To add2');
  await expect(detail(page).locator('.br-btn')).toHaveText('Review list');
});

test('nothing open, all read, all fresh: the time it was checked and the fullest network', async ({ page }) => {
  await calm(page);
  await page.clock.setFixedTime(LATER);
  await open(page);
  await expect(heading(page)).toHaveText('Nothing needs action · checked 12:00 PM');
  await expect(list(page).locator('[data-fullest] .ev-name')).toHaveText('10.20.0.0/24');
  await expect(list(page).locator('[data-fullest]')).toContainText('109 free');
  await expect(detail(page).getByRole('link', { name: 'All networks' })).toHaveAttribute('href', '#network');
  await expect(detail(page).locator('.item-left')).toHaveText('109 addresses left');
  await expect(detail(page).getByRole('link', { name: 'Open network: 10.20.0.0/24' })).toBeVisible();
  await expect(list(page).locator('[data-failed-source]')).toHaveCount(0);
  // Time passing, and drawing the page again, do not make the check look newer.
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 20 * 60_000));
  await page.locator('#br-also button').click();
  await expect(heading(page)).toHaveText('Nothing needs action · checked 12:00 PM');
});

const UNPROVEN: [string, (page: Page) => Promise<unknown>][] = [
  ['the hosts are missing from the inventory', (p) => { const d = calmData(); delete d.hosts; delete d._meta.hosts; return p.route('**/api/data', (r) => json(r, d)); }],
  ['the networks failed inside a good reply', (p) => { const d = calmData(); d.subnets = []; d._meta.subnets = 'error'; return p.route('**/api/data', (r) => json(r, d)); }],
  ['only some hosts were read', (p) => { const d = calmData(); d._totals.hosts = 900; return p.route('**/api/data', (r) => json(r, d)); }],
  ['the network totals are short', (p) => { const d = calmData(); d._totals.degraded = true; return p.route('**/api/data', (r) => json(r, d)); }],
  ['incident readings were cut short', (p) => p.route('**/api/incidents', (r) => json(r, { incidents: [], signals: [], signals_degraded: true }))],
  ['the list changes failed', (p) => p.route('**/api/lists/proposals', (r) => json(r, { error: 'boom' }, 400))],
  ['the events are a sample', (p) => p.route('**/api/hub/security*', (r) => json(r, { ...QUIET, complete: false, truncated: true }))],
  ['a service was not fully checked', (p) => p.route('**/api/hub/health*', (r) => json(r, [UP[0], UP[1], { ...UP[2], status: 'unknown', availability: 'partial' }]))],
  ['the server sent an earlier copy', (p) => { const d = calmData(); d._totals.stale = true; return p.route('**/api/data', (r) => json(r, d)); }],
  ['a host is degraded', (p) => { const d = calmData(); d.hosts[1].status = 'degraded'; return p.route('**/api/data', (r) => json(r, d)); }],
  ['a host is in no known state', (p) => { const d = calmData(); d.hosts[1].status = 'unknown'; return p.route('**/api/data', (r) => json(r, d)); }],
  ['the share of failed lookups was not read', (p) => p.route('**/api/csp/dns-health', (r) => json(r, { error: 'boom' }, 400))],
];
for (const [what, change] of UNPROVEN) {
  test(`never "nothing needs action" when ${what}`, async ({ page }) => {
    await calm(page);
    await change(page);
    await open(page);
    await expect(heading(page)).toHaveText('Status unconfirmed');
    await expect(list(page)).not.toContainText('Nothing needs action');
    await expect(list(page).locator('[data-fullest]')).toHaveCount(0);
    expect(await heading(page).evaluate((e) => e.parentElement!.className)).not.toContain(' ok');
  });
}

test('never "nothing needs action" while a reading is still on its way', async ({ page }) => {
  await calm(page);
  let go = () => {};
  const wait = new Promise<void>((done) => { go = done; });
  await page.route('**/api/lists/proposals', async (r) => { await wait; await json(r, { ok: true, proposals: [] }); });
  await page.goto('/#overview');
  await expect(page.locator('[data-panel-id="overview-hosts"]')).toContainText(/\d/, SLOW);
  await expect(list(page)).not.toContainText('Nothing needs action');
  go();
  await expect(heading(page)).toHaveText(/^Nothing needs action/);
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
  await expect(list(page).locator('[data-failed-source]')).toHaveCount(1);
  // What is known stays, under it.
  await expect(row(page, 'security')).toBeVisible();
  expect((await line.boundingBox())!.y).toBeLessThan((await row(page, 'security').boundingBox())!.y);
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
  await expect(row(page, 'security')).toContainText('3');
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

for (const [how, status, body] of [['refused', 403, { error: 'Forbidden' }], ['refused by Infoblox', 502, { status: 403, error: 'Infoblox API error 403' }]] as const) {
  test(`a reading this account may not see says so and offers no retry (${how})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
    await installBaselineWorld(page);
    const writes: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET') writes.push(r.url()); });
    await page.route('**/api/hub/security*', (r) => json(r, body, status));
    await open(page);
    const line = failed(page, 'security');
    await expect(line).toContainText("You don't have permission to see this. Check the key in Settings.");
    await expect(line.getByRole('button')).toHaveCount(0);
    await row(page, NETWORK).click();
    await expect(detail(page).locator('.item-left')).toHaveText('5 addresses left');
    expect(writes).toEqual([]);
  });
}

test.describe('in Novice', () => {
test.use({ view: 'novice' });
test('Also today and Service details are closed, open in one click, and the services stay as left', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page);
  const day = page.getByRole('button', { name: 'Also today' });
  await expect(day).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.br-fact').first()).toBeHidden();
  await day.click();
  await expect(page.locator('.br-fact', { hasText: 'DHCP leases' })).toBeVisible();
  await expect(page.locator('[data-board-summary]')).toContainText('DHCP');
  await page.getByRole('button', { name: 'Service details', expanded: false }).click();
  await expect(page.getByRole('region', { name: 'Service board' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Service board' })).toBeVisible(SLOW);
  await page.getByRole('button', { name: 'Service details', expanded: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Service details', expanded: false })).toBeVisible(SLOW);
  await page.getByRole('link', { name: 'Morning review' }).first().click();
  await expect(page).toHaveURL(/#daily$/);
});
});

test('Ask AI about the picked line opens a question that is not sent', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') asked.push(r.url()); });
  await row(page, 'hosts-offline').click();
  const ask = detail(page).getByRole('link', { name: /^Ask the AI: / });
  const words = decodeURIComponent((await ask.getAttribute('href'))!.split('q=')[1]);
  await ask.click();
  await expect(page.getByRole('textbox').filter({ hasText: words }).or(page.locator(`textarea:has-text("${words}")`)).first()).toBeVisible(SLOW);
  expect(asked).toEqual([]);
});

const LONG = 'incident-at-the-northern-distribution-centre-building-fourteen-equipment-room-two-rack-nine';
const many = (page: Page) => page.route('**/api/incidents', (r) => json(r, { signals: [], incidents: Array.from({ length: 300 }, (_, i) =>
  ({ key: `many-${i}`, category: `many-${i}`, severity: 'medium', count: 1, message: i === 140 ? `${LONG}-${LONG}-needle` : `problem ${i}` })) }));

test('300 problems: find any of them, 25 at a time, by keyboard, and come back to the same place', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await calm(page);
  await many(page);
  await open(page);
  const shown = list(page).locator('[data-ev-row]');
  await expect(shown).toHaveCount(25);
  await expect(list(page).locator('[data-ev-count]')).toHaveText('25 of 300');
  await list(page).getByRole('button', { name: 'Show 25 more' }).click();
  await expect(list(page).locator('[data-ev-count]')).toHaveText('50 of 300');
  const find = list(page).getByRole('searchbox', { name: 'Find a problem' });
  await find.fill('needle');
  await expect(shown).toHaveCount(1);
  await shown.first().hover();
  await expect(shown.first().locator('.ev-full')).toBeVisible();
  await expect(shown.first().locator('.ev-full')).toContainText('needle');
  await find.press('Tab');
  while (!(await shown.first().evaluate((e) => e === document.activeElement))) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(detail(page).getByRole('heading', { level: 2 })).toContainText('needle');
  await page.keyboard.press('Escape');
  await expect(shown.first()).toBeFocused();
  await detail(page).locator('.br-btn').click();
  await expect(page).not.toHaveURL(/#overview/);
  await page.goBack();
  await expect(find).toHaveValue('needle', SLOW);
  await expect(shown).toHaveCount(1);
  await find.fill('');
  await expect(shown).toHaveCount(25);
});

for (const theme of ['light', 'dark'] as const) for (const view of ['novice', 'advanced'] as const) {
  test(`Overview fits and reads at every width, ${theme}, ${view}`, async ({ page }) => {
    const SIZES = [[1440, 900], [1000, 900], [720, 450], [390, 844]] as const;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(([t, v]) => { localStorage.setItem('theme', t); localStorage.setItem('bloxsmith.view', v); }, [theme, view]);
    await installBaselineWorld(page);
    const shot = async (name: string, width: number) => { if (process.env.LOOK15_SHOTS && width !== 720) await page.screenshot({ path: `${process.env.LOOK15_SHOTS}/${name}-${width}-${theme}-${view}.png`, fullPage: true }); };
    await open(page);
    await expect(page.locator('[data-panel-id="overview-hosts"]')).toContainText(/\d/, SLOW);
    await page.waitForTimeout(400);
    // First the page as it opens, at every width; then a line is opened at each.
    for (const [width, height] of SIZES) await test.step(`as it opens, ${width} wide`, async () => {
      await resizeTo(page, width, height);
      expect(await still(page)).toBe(true);
      await shot('problem', width);
      // Small text on what it is drawn on, 4.5:1 or better.
      const dim = await list(page).evaluate((root) => {
        const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const px = (c: string) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data]; };
        const lum = (c: number[]) => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => { const v = c[i] / 255; return sum + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
        return [...root.querySelectorAll<HTMLElement>('b, small, strong, p, dt, dd, a, h2, .ev-count, .ev-tag, .ev-extra, .br-line, [data-verdict]')].filter((e) => e.offsetWidth && e.textContent!.trim()).flatMap((e) => {
          let at: Element | null = e; let back = [0, 0, 0, 0];
          while (at && back[3] === 0) { back = px(getComputedStyle(at).backgroundColor); at = at.parentElement; }
          const [a, b] = [lum(px(getComputedStyle(e).color)), lum(back)].sort((x, y) => y - x);
          const ratio = (a + 0.05) / (b + 0.05);
          return ratio < 4.5 ? [`${e.textContent!.slice(0, 30)} ${ratio.toFixed(2)}`] : [];
        });
      });
      expect(dim).toEqual([]);
    });
    for (const [width, height] of SIZES.toReversed()) await test.step(`a line opened, ${width} wide`, async () => {
      await resizeTo(page, width, height);
      if (width <= 740) {
        // The list is the page: name, one number and the state; the detail opens as a page of its own.
        await expect(detail(page)).toBeHidden();
        await expect(row(page, NETWORK).locator('.ev-state')).toHaveText('Nearly full');
        await expect(row(page, NETWORK).locator('.ev-number')).toHaveText('98%');
        await row(page, NETWORK).click();
        await expect(detail(page)).toBeVisible();
        await expect(list(page).locator('.ev-list')).toBeHidden();
        for (const gone of [page.getByRole('navigation', { name: 'Start a job' }), page.locator('#br-also'), page.locator('#ov-charts-title')]) await expect(gone).toBeHidden();
        await expect(detail(page).locator('.chart-address-key')).toContainText('249 of 254 used');
        expect(await still(page)).toBe(true);
        await shot('detail', width);
        await detail(page).getByRole('button', { name: 'Back to the list' }).click();
        await expect(row(page, NETWORK)).toBeFocused();
      } else {
        await row(page, NETWORK).click();
        await page.mouse.move(0, 0);
        await shot('network', width);
      }
      await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
      expect(ring).not.toBe('none');
    });
  });
}

// Only the fit is checked here, so one theme is enough; the pictures take both.
for (const theme of process.env.LOOK15_SHOTS ? ['light', 'dark'] as const : ['light'] as const) {
  test(`the healthy and the failed page fit, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((t) => { localStorage.setItem('theme', t); localStorage.setItem('bloxsmith.view', 'novice'); }, theme);
    const fits = async (name: string) => {
      for (const width of [1440, 390]) {
        await resizeTo(page, width, 900);
        expect(await still(page), `${name} at ${width}`).toBe(true);
        if (process.env.LOOK15_SHOTS) await page.screenshot({ path: `${process.env.LOOK15_SHOTS}/${name}-${width}-${theme}-novice.png`, fullPage: true });
      }
    };
    await calm(page);
    await open(page);
    await expect(heading(page)).toHaveText(/^Nothing needs action/);
    await page.waitForTimeout(400);
    await fits('healthy');
    await page.route('**/api/hub/security*', (r) => json(r, { error: 'Infoblox did not answer' }, 400));
    await page.route('**/api/data', (r) => json(r, { error: 'Infoblox did not answer' }, 400));
    await page.reload();
    await expect(failed(page, 'security')).toBeVisible(SLOW);
    await expect(failed(page, 'inventory')).toBeVisible();
    await page.waitForTimeout(400);
    await fits('failed');
  });
}

// ---------- round 2 ----------

const dataIs = (page: Page, change: (d: any) => void) => { const d = calmData(); change(d); return page.route('**/api/data', (r) => json(r, d)); };
const under = (page: Page, name: string) => list(page).locator(`[data-${name}]`);

test('an earlier copy from the server says so, and is never given the time of this reply', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d._totals.stale = true; });
  await open(page);
  await expect(failed(page, 'inventory')).toContainText('Inventory could not be refreshed');
  await expect(failed(page, 'inventory')).toContainText('these numbers may be old');
  await expect(failed(page, 'inventory')).not.toContainText('Last read');
});

test('a host that is neither online nor offline is named', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d.hosts[1].status = 'degraded'; d.hosts[2].status = 'pending'; });
  await open(page);
  await expect(under(page, 'unsure-hosts')).toContainText('1 host is not confirmed as working: baseline-host-b (Review). 1 host is waiting to be set up: baseline-host-c.');
  await expect(under(page, 'unsure-hosts').getByRole('link', { name: 'View hosts' })).toHaveCSS('text-decoration-line', 'underline');
  await expect(heading(page)).toHaveText('Status unconfirmed');
  await page.locator('#br-also button[aria-expanded="false"]').click({ timeout: 1000 }).catch(() => {});
  await expect(page.locator('.br-fact', { hasText: 'Healthy services' })).not.toContainText('Hosts');
});

test('a nearly full network and a full link network: the count line stays', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => {
    d.subnets[1] = { ...d.subnets[1], cidr: 26, total: 67, used: 60, util: 90 };
    d.subnets.push({ ...d.subnets[0], id: 'ipam/subnet/link', addr: '10.99.0.0', cidr: 30, total: 4, used: 4, util: 100 });
    Object.assign(d._totals, { subnets: 3, subnetsCrit: 1, subnetsWarn: 1 });
  });
  await open(page);
  await expect(row(page, 'subnet-full')).toContainText('1 network is 90% full or more');
  await row(page, 'subnet-full').click();
  await expect(heading(page)).toHaveText('Needs action');
});

test('no healthy heading over a network drawn as 90% full that the count leaves out', async ({ page }) => {
  await calm(page);
  await dataIs(page, (d) => { d.subnets[1] = { ...d.subnets[1], cidr: 26, total: 67, used: 60, util: 90 }; });
  await open(page);
  await expect(list(page).locator('[data-problem^="network:"]')).toContainText('90%');
  await expect(heading(page)).toHaveText('Needs action');
  await expect(list(page).locator('.br-line')).toHaveText('1 item across 1 of 5 services');
});

test.describe('what was not checked, in Novice', () => {
  test.use({ view: 'novice' });
  test('with the inventory and the events unread, three services are named outside the folds', async ({ page }) => {
    await calm(page);
    await page.route('**/api/hub/security*', (r) => json(r, { error: 'boom' }, 400));
    await page.route('**/api/data', (r) => json(r, { error: 'boom' }, 400));
    await open(page);
    await expect(heading(page)).toHaveText('Status unconfirmed');
    await expect(list(page).locator('.br-line')).toHaveText('3 of 5 services could not be fully checked');
    await expect(under(page, 'unchecked')).toHaveText('Not fully checked: IPAM, Hosts, Security.');
    await expect(page.locator('[data-board-summary]')).toContainText('not checked');
    await expect(page.locator('[data-board-summary]')).not.toContainText('no open issues');
  });

  test('a service not checked is named beside a problem elsewhere, and the closed line says so', async ({ page }) => {
    await calm(page);
    await dataIs(page, (d) => { d.hosts[2].status = 'offline'; });
    await page.route('**/api/hub/health*', (r) => json(r, [UP[0], { ...UP[1], status: 'unknown', availability: 'partial' }, UP[2]]));
    await open(page);
    await expect(row(page, 'hosts-offline')).toBeVisible();
    await expect(under(page, 'unchecked')).toHaveText('Not fully checked: DHCP.');
    await expect(page.locator('[data-board-summary]')).toContainText('some items not checked');
  });

  test('a service check that did not answer is not "no open issues" on the closed line', async ({ page }) => {
    await calm(page);
    await page.route('**/api/hub/health*', (r) => json(r, [UP[0], { ...UP[1], status: 'unknown', availability: 'partial' }, UP[2]]));
    await open(page);
    await expect(page.locator('[data-board-summary]')).toHaveText('none found yet, some items not checked');
  });
});

const noAnswers = (page: Page) => page.route('**/api/csp/dns-health', (r) => json(r, { status: 'ok', window: 'last 24 hours', metrics: Object.fromEntries(['answer_time', 'success', 'servfail', 'nxdomain'].map((k) => [k, { metric: 'm', unit: 'percent', status: 'empty', value: null, hosts: [] }])) }));

test('no failure share beside arriving DNS queries leaves the status unconfirmed', async ({ page }) => {
  await calm(page);
  await noAnswers(page);
  await open(page);
  await expect(heading(page)).toHaveText('Status unconfirmed');
  await expect(failed(page, 'lookups')).toContainText('Not read: the share of failed lookups.');
});

test('the all-clear names what was checked, all six readings', async ({ page }) => {
  await calm(page);
  await open(page);
  await expect(list(page).locator('.ev-count')).toHaveText('6 readings checked');
  await expect(under(page, 'checked')).toHaveText('Checked: Inventory, Security, Service health, Incidents, Website list changes, DNS answers.');
});

test('with no DNS lookups at all, an empty reading is not counted or listed as checked', async ({ page }) => {
  await calm(page);
  await noAnswers(page);
  await page.route('**/api/csp/dns-qps', (r) => json(r, { status: 'ok', count: 0, rows: [] }));
  await open(page);
  await expect(heading(page)).toHaveText(/^Nothing needs action/);
  await expect(list(page)).not.toContainText('Everything was checked');
  await expect(under(page, 'checked')).toHaveText('Checked: Inventory, Security, Service health, Incidents, Website list changes. Nothing to check for DNS answers: no readings.');
  await expect(list(page).locator('.ev-count')).toHaveText('5 readings checked');
});

test('expired licenses and a host waiting to be set up show outside the fold, and do not stop the all-clear', async ({ page }) => {
  await calm(page);
  await page.route('**/api/csp/license-alerts', (r) => json(r, { status: 'ok', licenses: [{ name: 'DDI', expiry: '2025-11-01T00:00:00Z' }, { name: 'TD', expiry: '2027-11-01T00:00:00Z' }] }));
  await dataIs(page, (d) => { d.hosts[2].status = 'pending'; });
  await open(page);
  await expect(under(page, 'expired-licenses')).toHaveText('1 license has expired.');
  await expect(under(page, 'unsure-hosts')).toContainText('1 host is waiting to be set up: baseline-host-c.');
  await expect(heading(page)).toHaveText(/^Nothing needs action/);
});

for (const [how, status, body] of [['403', 403, { error: 'Forbidden' }], ['200 with a refusal', 200, { availability: 'error', reason: 'HTTP 403: 403 Forbidden', counts: {}, events: [] }]] as const) {
  test(`events refused after a good read say why, with their own reading time and no retry (${how})`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.clock.install({ time: FIXED_NOW });
    await open(page);
    await expect(row(page, 'security')).toBeVisible();
    await page.route('**/api/hub/security*', (r) => json(r, body, status));
    await page.clock.runFor(31_000);
    const line = failed(page, 'security');
    await expect(line).toContainText('Security could not be refreshed', SLOW);
    await expect(line).toContainText("You don't have permission to see this.");
    await expect(line).toContainText(/Events last read at \d{1,2}:\d{2} [AP]M\./);
    await expect(list(page).getByRole('button', { name: /^Try again/ })).toHaveCount(0);
    await expect(row(page, 'security')).toBeVisible();
  });
}

// Six nearly full networks, the fullest first, in the order asked for.
const sixFull = (order: number[]) => (d: any) => {
  d.subnets = order.map((n, i) => ({ ...d.subnets[1], id: `ipam/subnet/six-${n}`, addr: `10.60.${n}.0`, name: `six-${n}`, used: 250 - i, util: Math.round((250 - i) / 2.54) }));
  Object.assign(d._totals, { subnets: 6, subnetsCrit: 6, subnetsWarn: 6 });
};
async function refreshed(page: Page, change: (d: any) => void) {
  await dataIs(page, change);
  const read = page.waitForResponse('**/api/data');
  await page.clock.runFor(31_000);
  await read;
}

test('the details stay on the row being read when a refresh moves it, though nobody clicked', async ({ page }) => {
  await calm(page);
  await page.clock.install({ time: FIXED_NOW });
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await page.waitForLoadState('networkidle');
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('10.60.1.0/24');
  await refreshed(page, sixFull([2, 3, 1, 4, 5, 6]));
  await expect(list(page).locator('.ev-name').first()).toHaveText('10.60.2.0/24', SLOW);
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('10.60.1.0/24');
});

test('a picked network stays listed as the sixth while it is 90% full, and goes when it is not', async ({ page }) => {
  await calm(page);
  await page.clock.install({ time: FIXED_NOW });
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await row(page, 'network:ipam/subnet/six-2').click();
  await refreshed(page, sixFull([1, 3, 4, 5, 6, 2]));
  await expect(list(page).locator('[data-problem^="network:"]')).toHaveCount(6, SLOW);
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('10.60.2.0/24');
  await refreshed(page, (d) => { sixFull([1, 3, 4, 5, 6, 2])(d); Object.assign(d.subnets[5], { used: 100, util: 39 }); d._totals.subnetsCrit = 5; });
  await expect(row(page, 'network:ipam/subnet/six-2')).toHaveCount(0, SLOW);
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
  const button = failed(page, 'inventory').getByRole('button');
  const said = list(page).locator('[data-retry-said]');
  held = true;
  for (const works of [false, true]) {
    ok = works;
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveText('Trying again…');
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    release();
    await expect(said).toHaveText(works ? 'Inventory was read.' : 'Inventory still could not be read.');
    if (!works) await expect(button).toBeFocused();
  }
  await expect(failed(page, 'inventory')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement!.closest('[data-evidence="overview"]') !== null)).toBe(true);
});

test('an account that may only look sees the evidence, opens the jobs and the pages, and nothing is sent', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target', (r) => json(r, { known: true, tenant: 'baseline/-', label: 'Baseline', writable: false }));
  await page.route('**/api/lists/proposals', (r) => json(r, { ok: true, proposals: [{ list_id: 7, list_name: 'top-sites', proposal: { add: ['a.example'], drop: [] } }] }));
  const writes: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`); });
  await open(page);
  await row(page, NETWORK).click();
  await expect(detail(page).locator('.item-left')).toHaveText('5 addresses left');
  await detail(page).getByRole('link', { name: /^Open network/ }).click();
  await expect(page).toHaveURL(/#dossier\?/);
  await page.goBack();
  await row(page, 'security-sitelist-7').click();
  await expect(facts(page)).toContainText('To add1');
  await detail(page).getByRole('link', { name: /^Review list/ }).click();
  await expect(page).not.toHaveURL(/#overview$/);
  await page.goto('/#overview');
  await page.getByRole('navigation', { name: 'Start a job' }).getByRole('link', { name: 'Reserve an IP' }).click();
  await expect(page).toHaveURL(/#automate\?job=ip/);
  await page.waitForLoadState('networkidle');
  expect(writes).toEqual([]);
});

// ---------- round 3 ----------

test('six nearly full networks are six items, though five are listed', async ({ page }) => {
  await calm(page);
  await dataIs(page, sixFull([1, 2, 3, 4, 5, 6]));
  await open(page);
  await expect(list(page).locator('[data-problem^="network:"]')).toHaveCount(5);
  await expect(list(page).locator('.br-line')).toHaveText('6 items across 1 of 5 services');
});

test('after a failed Try again, a later automatic check moves neither the keyboard nor the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await installBaselineWorld(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/data', (r) => json(r, { error: 'no' }, 400));
  await open(page);
  await page.waitForLoadState('networkidle');
  await failed(page, 'inventory').getByRole('button').click();
  await expect(list(page).locator('[data-retry-said]')).toHaveText('Inventory still could not be read.');
  // On to the charts, reading.
  const y = await page.evaluate(() => { (document.activeElement as HTMLElement).blur(); window.scrollTo(0, document.body.scrollHeight); return window.scrollY; });
  expect(y).toBeGreaterThan(300);
  await page.route('**/api/data', (r) => json(r, dataPayload()));
  await page.clock.runFor(31_000);
  await expect(failed(page, 'inventory')).toHaveCount(0, SLOW);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
});

test('an earlier copy is dated nowhere as new: not in Updated, its tip, or the details', async ({ page }) => {
  await installBaselineWorld(page);
  const data = structuredClone(dataPayload()) as any;
  data._totals.stale = true;
  await page.route('**/api/data', (r) => json(r, data));
  await open(page);
  const updated = page.locator('[data-updated]');
  await expect(updated).toContainText('Showing an earlier copy');
  await expect(updated).not.toContainText(/\d{1,2}:\d{2}/);
  await row(page, NETWORK).click();
  await expect(facts(page)).toContainText('98% full');
  await expect(facts(page)).not.toContainText('Last checked');
  await expect(updated).toHaveAccessibleDescription(/Inventory is an earlier copy/);
});

test.describe('a network rounded up to 90%, in Novice', () => {
  test.use({ view: 'novice' });
  test('the closed Service details line says what the list says', async ({ page }) => {
    await calm(page);
    await dataIs(page, (d) => { d.subnets[1] = { ...d.subnets[1], cidr: 26, total: 67, used: 60, util: 90 }; });
    await open(page);
    await expect(heading(page)).toHaveText('Needs action');
    await expect(list(page).locator('[data-problem]')).toHaveCount(1);
    await expect(page.locator('[data-board-summary]')).toHaveText('IPAM 1 critical');
  });
});
