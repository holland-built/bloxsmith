import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// DNS opens on failed lookups (2026-12-13, step 17): the names that failed most
// beside the reasons for the whole period, then the zones as a list that opens
// each one by its own id. Counting, order and the words are also pinned without
// a browser in ui/src/lib/dnsRows.test.js. Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const zone = (id: string, fqdn: string, more = {}) => ({ id: `dns/auth_zone/${id}`, fqdn, view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [] as string[] | null, anomaly: false as boolean | null, ...more });
const ZONES = [
  zone('app', 'app.example.'), zone('shop', 'shop.example.', { ttl: 30, issues: ['TTL Too Low'], anomaly: true }),
  zone('in', 'lab.example.'), zone('out', 'lab.example.', { view: 'outside' }),
  zone('never', 'never.example.', { ttl: null, neg_ttl: null, issues: null, anomaly: null }),
  zone('rev', '41.0.10.in-addr.arpa.', { neg_ttl: 7200, issues: ['High Neg-TTL'], anomaly: true }),
];
const NAMES = [['printer.corp.example.', 900], ['db-old.corp.example.', 250], ['mail2.corp.example.', 40]] as const;
// A different total for each period, so an answer in the wrong place shows.
const TOTALS: Record<string, number> = { today: 1290, yesterday: 2290, 'this week': 8290, 'last 30 days': 31290 };
const failures = (w: string, more = {}) => ({
  status: 'ok', window: w, source: 'failure_records', total: TOTALS[w],
  codes: { nxdomain: TOTALS[w] - 90, servfail: 60, refused: 20, other: 10 }, codes_status: 'ok',
  names: NAMES.map(([name, count]) => ({ name, count })), names_status: 'ok', ...more,
});
const BROKEN = { status: 'error', total: null, codes: { nxdomain: null, servfail: null, refused: null, other: null }, codes_status: 'error', names: null, names_status: 'error' };

const failed = (page: Page) => page.locator('[data-panel-id="dns-failed-lookups"]');
const zones = (page: Page) => page.locator('[data-panel-id="dns-zones"]');
const rows = (p: ReturnType<typeof failed>) => p.locator('[data-ev-row]');
const detail = (p: ReturnType<typeof failed>) => p.getByRole('region', { name: / details$/ });
const total = (page: Page) => failed(page).locator('[data-failed-total] dd');
const fold = (page: Page, name: string) => page.locator('.dns-fold > summary', { hasText: name });
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const press = async (page: Page, on: ReturnType<Page['locator']>) => { const b = (await on.boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };

let writes: string[] = [];
let reads: string[] = [];
async function world(page: Page, list: unknown[] = ZONES) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  await page.route('**/api/data*', (r) => r.fulfill(json({ ...structuredClone(dataPayload()), zones: list })));
  await page.route('**/api/csp/dns-failures*', (r) => r.fulfill(json(failures(new URL(r.request().url()).searchParams.get('window')!))));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    reads.push(u.pathname + u.search);
    if (r.method() !== 'GET') writes.push(`${r.method()} ${u.pathname}`);
  });
}
async function open(page: Page, hash = '#dns') {
  await page.goto(`/${hash}`);
  await expect(rows(failed(page)).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { writes = []; reads = []; });
// Reading, opening, filtering and previewing never change anything in Infoblox.
test.afterEach(() => expect(writes.filter((w) => !w.endsWith('/zone-copy/check'))).toEqual([]));

test('1 5: failed lookups lead, and the reasons are for the period, never for one name', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(page.locator('[data-panel-id]').first()).toHaveAttribute('data-panel-id', 'dns-failed-lookups');
  await expect(rows(failed(page)).locator('.ev-name')).toHaveText(NAMES.map(([n]) => n));
  await expect(rows(failed(page)).locator('.ev-number')).toHaveText(['900', '250', '40']);
  await expect(failed(page).locator('[data-failed-summary]')).toHaveText('1,290 failed · 1,200 said “Name not found”');
  await expect(failed(page)).toContainText('Reasons cover all names. Each name has a count only.');
  await expect(failed(page).locator('[data-failed-rest]')).toContainText('1,190 of the 1,290 failures');
  for (const [i, [name, count]] of NAMES.entries()) {
    await rows(failed(page)).nth(i).click();
    await expect(detail(failed(page)).getByRole('heading', { name })).toBeVisible();
    await expect(failed(page).locator('[data-failed-name]')).toHaveText(`${count} failed lookups, today. Infoblox gives no reason for a single name.`);
    // The period's reasons do not change with the name.
    await expect(failed(page).locator('[data-failed-reasons] h3')).toHaveText('Reasons for all names, today');
    await expect(failed(page).locator('[data-failed-code] dd')).toHaveText(['1,200', '60', '20', '10']);
  }
  // No row gives a reason.
  for (const row of await rows(failed(page)).allTextContents()) expect(row).not.toMatch(/not found|refused|server/i);
});

test('2: each period shows its own numbers, and a late answer for an old one is never shown', async ({ page }) => {
  await world(page);
  let slow: (() => void) | null = null;
  await page.route('**/api/csp/dns-failures?window=yesterday*', async (r) => { await new Promise<void>((go) => { slow = go; }); await r.fulfill(json(failures('yesterday'))).catch(() => {}); });
  await open(page);
  await expect(total(page)).toHaveText('1,290');
  const time = failed(page).getByLabel('Time window');
  await pickOption(time, 'yesterday');
  await expect(total(page)).toHaveCount(0); // not today's numbers under yesterday's name
  await expect.poll(() => !!slow).toBe(true);
  await pickOption(time, 'this week');
  await expect(total(page)).toHaveText('8,290');
  slow!();
  await page.waitForTimeout(500);
  await expect(total(page)).toHaveText('8,290');
  await expect(failed(page).locator('[data-failed-summary]')).toContainText('8,290 failed');
  await expect(failed(page).locator('[data-failed-reasons] h3')).toHaveText('Reasons for all names, this week');
  await pickOption(time, 'last 30 days');
  await expect(total(page)).toHaveText('31,290');
});

test('A F: a failed read is never a zero, keeps the last numbers with their time, and can be asked again', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let down = false;
  await page.route('**/api/csp/dns-failures*', (r) => (down ? r.fulfill(json({ ...failures('today'), ...BROKEN })) : r.fallback()));
  await open(page);
  await expect(failed(page).locator('[data-failed-checked]')).toHaveText('Last checked: Today, 7:00 AM');
  down = true;
  await page.clock.runFor(61_000);
  await expect(failed(page).locator('[data-panel-failed]')).toContainText("Couldn't refresh. These numbers are from today, 7:00 AM.", { timeout: 20_000 });
  await expect(total(page)).toHaveText('1,290');
  await expect(failed(page).locator('[data-failed-checked]')).toHaveText('Last checked: Today, 7:00 AM');
  down = false;
  await failed(page).getByRole('button', { name: 'Try again' }).click();
  await expect(failed(page).locator('[data-panel-failed]')).toHaveCount(0);
  // Another period that fails says so, with none of today's numbers.
  down = true;
  await pickOption(failed(page).getByLabel('Time window'), 'this week');
  await expect(failed(page).locator('[data-panel-failed]')).toContainText("Couldn't read these numbers from Infoblox.");
  await expect(failed(page).locator('[data-failed-total], [data-failed-code], [data-ev-row]')).toHaveCount(0);
  await expect(failed(page)).not.toContainText(/none|no failed/i);
});

test('A: when only the names failed, the totals stay and the names say not checked', async ({ page }) => {
  await world(page);
  await page.route('**/api/csp/dns-failures*', (r) => r.fulfill(json(failures('today', { names: null, names_status: 'error' }))));
  await page.goto('/#dns');
  await expect(total(page)).toHaveText('1,290');
  await expect(failed(page).locator('[data-failed-names]')).toContainText('not checked');
  await expect(failed(page).getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('H: a refused read says permission is missing and offers no Try again', async ({ page }) => {
  await world(page);
  await page.route('**/api/csp/dns-failures*', (r) => r.fulfill(json({ error: 'Infoblox said no (403)' }, 403)));
  await page.goto('/#dns');
  await expect(failed(page).locator('[data-panel-failed]')).toContainText(/permission/i, { timeout: 20_000 });
  await expect(failed(page).locator('[data-panel-failed]')).toContainText('Settings');
  await expect(failed(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('C: a name that drops out of the top names stays open and says so', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let names = NAMES.map(([name, count]) => ({ name, count }));
  await page.route('**/api/csp/dns-failures*', (r) => r.fulfill(json(failures('today', { names }))));
  await open(page);
  await rows(failed(page)).nth(1).click();
  names = names.filter((n) => n.name !== 'db-old.corp.example.');
  await page.clock.runFor(61_000);
  await expect(failed(page).locator('[data-row-left]')).toContainText('db-old.corp.example. is no longer', { timeout: 20_000 });
  await expect(detail(failed(page)).getByRole('heading', { name: 'db-old.corp.example.' })).toBeVisible();
  await expect(failed(page).locator('[data-failed-name]')).toContainText('250 failed lookups when last listed');
  await rows(failed(page)).first().click();
  await expect(failed(page).locator('[data-row-left]')).toHaveCount(0);
  await expect(rows(failed(page))).toHaveCount(2);
});

test('3 4 DNS-12 DNS-13: the same name in two views is two rows, and each opens its own id', async ({ page }) => {
  await world(page);
  await open(page);
  const lab = rows(zones(page)).filter({ hasText: 'lab.example.' });
  await expect(lab).toHaveCount(2);
  for (const [view, id] of [['outside', 'out'], ['inside', 'in']]) {
    const row = lab.filter({ hasText: view });
    await expect(row).toHaveCount(1);
    await row.click();
    const d = detail(zones(page));
    await expect(d).toContainText(view);
    const href = new URLSearchParams((await d.getByRole('link', { name: 'Edit its records' }).getAttribute('href'))!.split('?')[1]);
    expect([href.get('zone'), href.get('view'), href.get('zone_id')]).toEqual(['lab.example', view, `dns/auth_zone/${id}`]);
    for (const link of await d.locator('a[data-item-link="zone"], .item-actions a').all()) expect(decodeURIComponent((await link.getAttribute('href'))!)).toContain(`dns/auth_zone/${id}`);
  }
  // Copy starts with that zone, not the first with its name.
  await lab.filter({ hasText: 'outside' }).click();
  await zones(page).getByRole('button', { name: 'Copy or move this zone' }).click();
  const wizard = page.getByRole('region', { name: 'Copy or move a DNS zone' });
  await expect(wizard.getByLabel('Zone', { exact: true })).toHaveValue('dns/auth_zone/out');
  await zones(page).getByRole('button', { name: 'Close copy or move' }).click();
  // Comparing from a zone starts with its view on the left.
  await zones(page).getByRole('button', { name: 'Compare its views' }).click();
  await expect(zones(page).getByLabel('First view')).toHaveValue('dns/auth_zone/out');
  await expect(zones(page).getByLabel('Second view')).toHaveValue('dns/auth_zone/in');
  // Find by view, and by name; sort.
  const first = () => rows(zones(page)).first().locator('.ev-name');
  await expect(first()).toHaveText('41.0.10.in-addr.arpa.');
  await pickOption(zones(page).getByLabel('Sort by'), { label: 'Cache time: shortest first' });
  await expect(first()).toHaveText('shop.example.');
  await pickOption(zones(page).getByLabel('All DNS views'), 'outside');
  await expect(rows(zones(page)).locator('.ev-name')).toHaveText(['lab.example.']);
});

test('DNS-12 B: every one of 60 zones can be reached and found by name, and the count follows', async ({ page }) => {
  await world(page, Array.from({ length: 60 }, (_, i) => zone(`z${i}`, `z${String(i).padStart(2, '0')}.example.`, i === 59 ? { view: 'outside' } : {})));
  await open(page);
  await expect(rows(zones(page))).toHaveCount(25);
  await expect(zones(page).locator('[data-ev-count]')).toHaveText('25 of 60');
  for (let i = 0; i < 2; i++) await zones(page).getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows(zones(page))).toHaveCount(60);
  const find = zones(page).getByLabel('Filter zones');
  await find.fill('z41');
  await expect(rows(zones(page)).locator('.ev-name')).toHaveText(['z41.example.']);
  await find.fill('outside');
  await expect(rows(zones(page)).locator('.ev-name')).toHaveText(['z59.example.']);
  await find.fill('nothing like it');
  await expect(rows(zones(page))).toHaveCount(0);
  await expect(zones(page)).not.toContainText('No DNS zones found');
});

test('4: task 10 previews the exact record in six presses from Overview, for the zone that was picked', async ({ page }) => {
  await world(page);
  const asked: string[] = []; const sent: Record<string, unknown>[] = [];
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json({ views: [], zones: ZONES.map((z) => ({ id: z.id, fqdn: z.fqdn, view: z.view })) })));
  await page.route('**/api/dns/records*', (r) => { if (r.request().method() !== 'GET') { sent.push({ ...r.request().postDataJSON(), url: r.request().url() }); return r.fulfill(json({ ok: true, dry_run: true })); } asked.push(new URL(r.request().url()).searchParams.get('zone')!); return r.fulfill(json({ records: [{ id: 'dns/record/www', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' }] })); });
  await page.goto('/#overview');
  let presses = 0;
  const go = async (on: ReturnType<Page['locator']>) => { await on.click(); presses += 1; };
  await go(page.locator('#main a[href="#dns"], main a[href="#dns"]').first());
  await go(rows(zones(page)).filter({ hasText: 'lab.example.' }).filter({ hasText: 'outside' }));
  await go(zones(page).getByRole('link', { name: 'Edit its records' }));
  await go(page.getByRole('button', { name: 'Edit', exact: true }).first());
  const value = page.getByLabel('Value', { exact: true }).first();
  await go(value);
  await value.fill('192.0.2.20');
  await go(page.getByRole('button', { name: 'Preview', exact: true }).first());
  expect(presses).toBeLessThanOrEqual(6);
  await expect.poll(() => sent.length).toBe(1);
  expect(JSON.stringify(sent[0])).toMatch(/dry/); // a preview only
  expect(sent[0]).toMatchObject({ id: 'dns/record/www', value: '192.0.2.20' });
  expect(new Set(asked)).toEqual(new Set(['dns/auth_zone/out']));
  writes = []; // the preview itself, a dry run
});

test('4: a reverse zone opens its own records, picked in the reverse list', async ({ page }) => {
  await world(page);
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json({ views: [], zones: ZONES.map((z) => ({ id: z.id, fqdn: z.fqdn, view: z.view })) })));
  await page.route('**/api/dns/records*', (r) => r.fulfill(json({ records: [] })));
  await open(page);
  await rows(zones(page)).filter({ hasText: '41.0.10.in-addr.arpa.' }).click();
  await zones(page).getByRole('link', { name: 'Edit its records' }).click();
  await expect.poll(() => reads.filter((r) => r.startsWith('/api/dns/records')).map((r) => new URLSearchParams(r.split('?')[1]).get('zone'))).toContain('dns/auth_zone/rev');
  await expect(page.getByRole('radio', { name: 'Reverse zones' })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Zone', exact: true })).toHaveValue('dns/auth_zone/rev');
});

test('6: a copy that is open stays open, with what was typed, through a refresh, a failed read and a view switch', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/dns/zone-copy/targets*', (r) => r.fulfill(json({ tenants: [{ id: 'a', label: 'Source', current: true, writable: true, needs_ref: false }], views: [{ id: 'dns/view/x', name: 'x' }] })));
  let down = false;
  await page.route('**/api/data*', (r) => (down ? r.fulfill(json({ error: 'x' }, 500)) : r.fallback()));
  await open(page);
  await zones(page).getByRole('button', { name: 'Copy or move', exact: true }).click();
  const wizard = page.getByRole('region', { name: 'Copy or move a DNS zone' });
  await pickOption(wizard.getByLabel('Zone', { exact: true }), 'dns/auth_zone/out');
  await wizard.evaluate((el) => { (el as HTMLElement & { was?: boolean }).was = true; });
  const same = async () => {
    await expect(wizard).toBeVisible();
    expect(await wizard.evaluate((el) => (el as HTMLElement & { was?: boolean }).was)).toBe(true);
    await expect(wizard.getByLabel('Zone', { exact: true })).toHaveValue('dns/auth_zone/out');
  };
  await page.clock.runFor(31_000);
  await same();
  down = true;
  await page.clock.runFor(31_000);
  await expect(zones(page).locator('[data-ev-stale]')).toContainText("Couldn't refresh. These numbers are from today, 7:0", { timeout: 20_000 });
  await expect(rows(zones(page))).toHaveCount(ZONES.length);
  await same();
  for (const view of ['Novice', 'Advanced']) {
    await page.getByRole('button', { name: view, exact: true }).first().click();
    await same();
  }
});

test('7 G: a filter link lands every time, also pressed twice, and Show all clears it', async ({ page }) => {
  await world(page);
  await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
  await open(page);
  await expect(zones(page)).toHaveCount(0);
  await fold(page, 'Zone problems').click();
  const kind = page.locator('[data-panel-id="dns-zone-kpis"]').getByRole('button', { name: /^cache time too short/ });
  for (let i = 0; i < 2; i++) {
    await kind.click();
    await expect(page).toHaveURL(/#dns\?issues=TTL%20Too%20Low$/);
    await expect(rows(zones(page)).locator('.ev-name')).toHaveText(['shop.example.']);
    await expect(zones(page)).toBeInViewport();
    // The open zone's name is drawn, not only read out.
    expect((await detail(zones(page)).getByRole('heading', { name: 'shop.example.' }).boundingBox())!.height).toBeGreaterThan(15);
    await fold(page, 'DNS Zones').click(); // closed by hand, then asked for again
    await expect(zones(page)).toBeHidden();
  }
  await kind.click();
  await zones(page).getByRole('button', { name: 'Show all' }).click();
  await expect(page).toHaveURL(/#dns$/);
  await expect(rows(zones(page))).toHaveCount(ZONES.length);
  await page.goBack();
  await expect(rows(zones(page))).toHaveCount(1);
  for (const [hash, names] of [['issues=1', ['41.0.10.in-addr.arpa.', 'shop.example.']], ['issues=High%20Neg-TTL', ['41.0.10.in-addr.arpa.']], ['issues=dnssec', ['other.example.']]] as const) {
    await page.goto('about:blank');
    await page.goto(`/#dns?${hash}`);
    await expect(rows(zones(page)).locator('.ev-name'), hash).toHaveText([...names], { timeout: 20_000 });
  }
});

test('8 B: zone problems keep reverse, unusual and not checked apart, and their counts match the list', async ({ page }) => {
  await world(page);
  await open(page);
  const kpis = page.locator('[data-panel-id="dns-zone-kpis"]');
  for (const words of ['Forward5', 'Reverse1', 'Unusual settings2', 'Not checked1']) await expect(kpis).toContainText(words);
  await expect(rows(zones(page)).filter({ hasText: 'never.example.' })).toContainText('Not checked');
  await rows(zones(page)).filter({ hasText: 'never.example.' }).click();
  await expect(detail(zones(page))).toContainText('Not checked: it publishes no cache time');
  await expect(detail(zones(page))).not.toContainText('No issues');
  await expect(zones(page).locator('[data-ev-count]')).toContainText(String(ZONES.length));
});

test('9: risky names keep their own page, one link away', async ({ page }) => {
  await world(page);
  await open(page);
  await zones(page).getByRole('link', { name: 'Check risky names' }).click();
  await expect(page).toHaveURL(/#protected-names$/);
  await expect(page.locator('h1')).toHaveText(/risky names/i);
});

test('A: zones that could not be read are not known, never none', async ({ page }) => {
  await world(page);
  await page.route('**/api/data*', (r) => r.fulfill(json({ error: 'x' }, 500)));
  await page.goto('/#dns');
  await expect(zones(page)).toContainText("Couldn't load DNS zones", { timeout: 20_000 });
  await expect(zones(page)).toContainText('— zones');
  await expect(zones(page)).not.toContainText(/No DNS zones|\b0 zones/);
  await expect(zones(page).getByRole('button', { name: 'Copy or move', exact: true })).toBeDisabled();
});

test('D E: switching the view keeps the period, the open name, the focus and the place, and sends nothing', async ({ page }) => {
  await world(page);
  await open(page);
  await pickOption(failed(page).getByLabel('Time window'), 'this week');
  await expect(total(page)).toHaveText('8,290');
  await rows(failed(page)).nth(1).click();
  await page.waitForLoadState('networkidle');
  const before = reads.filter((r) => /dns-failures/.test(r)).length;
  for (const view of ['Novice', 'Advanced']) {
    await press(page, page.getByRole('button', { name: view, exact: true }).first());
    await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(view === 'Novice' ? 0 : 1);
    await expect(failed(page).getByLabel('Time window')).toHaveValue('this week');
    await expect(detail(failed(page)).getByRole('heading', { name: 'db-old.corp.example.' })).toBeVisible();
  }
  await page.waitForTimeout(500);
  expect(reads.filter((r) => /dns-failures/.test(r)).length).toBe(before);
});

test.describe('Novice', () => {
  test.use({ view: 'novice' });

  test('I: every other panel is one named press away, and Advanced has them all on the page', async ({ page }) => {
    await world(page);
    await open(page);
    const PANELS = [['DNS Answers — 24h', 'dns-answers'], ['DNS Services', 'dns-services'], ['DNS Query Rate — 24h', 'dns-query-rate'], ['Zone problems', 'dns-zone-kpis'], ['DNS Zones', 'dns-zones'],
      ['Query Volume — 7d', 'dns-query-volume-7d'], ['Zone signing', 'dns-dnssec-health'], ['Blocklist zones', 'dns-rpz'], ['Load-balanced names', 'dns-dtc-lbdn']];
    await expect(page.locator('.dns-fold > summary')).toHaveText(PANELS.map(([n]) => n));
    await expect(page.locator('[data-dns-summary]')).toContainText(/zones/i);
    for (const [name, id] of PANELS) {
      await expect(page.locator(`[data-panel-id="${id}"]`)).toHaveCount(0);
      await fold(page, name).click();
      await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
      await noSideways(page);
    }
    await page.getByRole('button', { name: 'switch to Advanced' }).click();
    for (const [, id] of PANELS) await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Arrange panels' })).toBeVisible();
  });

  test('5: task 1, the top failing name and the total are on screen one press from Overview', async ({ page }) => {
    await world(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const metric = (value: number) => ({ metric: 'm', unit: 'percent', status: 'ok', value, hosts: [] });
    await page.route('**/api/csp/dns-health', (r) => r.fulfill(json({ status: 'ok', window: 'last 24 hours', metrics: { answer_time: { ...metric(0.06), unit: 'seconds' }, success: metric(82), servfail: metric(8), nxdomain: metric(10) } })));
    await page.goto('/#overview');
    await page.locator('[data-problem="dns-lookups-failed"] .ev-row').click();
    await expect(rows(failed(page)).first()).toContainText('printer.corp.example.');
    await expect(rows(failed(page)).first()).toBeInViewport();
    await expect(failed(page).locator('[data-failed-summary]')).toBeInViewport();
    await expect(failed(page).locator('[data-failed-code="nxdomain"]')).toBeInViewport();
  });
});

test('J: the lists work from the keyboard', async ({ page }) => {
  await world(page);
  await open(page);
  await rows(failed(page)).nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(detail(failed(page)).getByRole('heading', { name: 'mail2.corp.example.' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rows(failed(page)).nth(2)).toBeFocused();
  expect(await rows(failed(page)).nth(2).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
});

for (const view of ['novice', 'advanced'] as const) for (const theme of ['light', 'dark'] as const) test(`J: no sideways scroll, 4.5:1 text and 44px targets, ${view} ${theme}`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.addInitScript(([v, t]) => { localStorage.setItem('bloxsmith.view', v); localStorage.setItem('theme', t); }, [view, theme]);
  await world(page);
  await open(page, '#dns?issues=1');
  await expect(rows(zones(page)).first()).toBeVisible();
  for (const width of [320, 390, 720, 1000, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    await noSideways(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await rows(zones(page)).first().click();
  await expect(zones(page).getByRole('link', { name: 'Add a DNS record' })).toBeVisible();
  await rows(failed(page)).first().click();
  await expect(rows(failed(page)).first()).toBeHidden();
  await expect(failed(page).locator('[data-failed-reasons]')).toBeVisible();
  const bad = await page.evaluate(() => {
    const scope = [...document.querySelectorAll('.dns-list, .dns-folds')];
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const px = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
    const lum = (p: number[]) => { const [r, g, b] = p.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const out: string[] = [];
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('*')])) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.offsetHeight || getComputedStyle(el).clipPath !== 'none' || el.closest('.sr-only, :disabled')) continue;
      let up: HTMLElement | null = el; let bg = [0, 0, 0, 0];
      while (up && (bg = px(getComputedStyle(up).backgroundColor))[3] < 255) up = up.parentElement;
      const [a, b] = [lum(px(getComputedStyle(el).color)), lum(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${el.textContent!.trim().slice(0, 30)}`);
    }
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.ev-row, summary, .dns-links > *')])) {
      if (el.offsetHeight && el.offsetHeight < 44) out.push(`${el.offsetHeight}px ${el.textContent!.trim().slice(0, 30)}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
  await ctx.close();
});

// Pictures for the mockup comparison: SHOTS=1 only, never part of a normal run.
if (process.env.SHOTS) for (const view of ['novice', 'advanced']) for (const theme of ['light', 'dark']) for (const width of [1440, 1000, 390]) test(`shot ${view} ${theme} ${width}`, async ({ page }, info) => {
  await page.addInitScript(([v, t]) => { localStorage.setItem('bloxsmith.view', v); localStorage.setItem('theme', t); }, [view, theme]);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await world(page);
  await open(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: info.outputPath(`${view}-${theme}-${width}.png`), fullPage: true });
  await page.goto('/#dns?issues=1');
  await rows(zones(page)).first().click();
  await zones(page).getByRole('button', { name: 'Compare views' }).scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath(`${view}-${theme}-${width}-zone.png`) });
});
