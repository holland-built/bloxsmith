import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { expectStep, nextStep, pickNetwork, wizard } from './wizard-helpers';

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
const fold = (page: Page, name: string) => page.locator('.dns-folds > .net-fold > summary', { hasText: name });
// Against the width that was asked for: on a phone innerWidth grows with a page that is too wide.
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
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

// ---- the review of step 17 (2026-12-13) ----

const switched = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
const MANY = Array.from({ length: 60 }, (_, i) => zone(`z${i}`, `zone-${String(i).padStart(2, '0')}.example.`, i < 40 ? { ttl: 30, issues: ['TTL Too Low'] } : {}));

test('R1: after an account switch whose read fails, nothing of the old account is left', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let answer: 'old' | 'down' | 'same' = 'old';
  for (const url of ['**/api/data*', '**/api/csp/dns-failures*', '**/api/csp/dnssec*']) await page.route(url, (r) => (answer === 'down' ? r.fulfill(json({ error: 'x' }, 500)) : r.fallback()));
  await open(page);
  await rows(zones(page)).filter({ hasText: 'shop.example.' }).click();
  const tile = page.getByRole('list', { name: 'Headline numbers' }).getByRole('listitem').filter({ hasText: 'Zones' }).first();
  await expect(tile).toContainText('of 5');
  answer = 'down';
  await switched(page);
  const kpis = page.locator('[data-panel-id="dns-zone-kpis"]');
  const gone = async () => {
    await expect(rows(failed(page))).toHaveCount(0);
    await expect(rows(zones(page))).toHaveCount(0);
    await expect(page.locator('.dns-page')).not.toContainText(/shop\.example|printer\.corp|1,290/);
    await expect(page.getByRole('link', { name: 'Edit its records' })).toHaveCount(0);
    await expect(zones(page).getByRole('button', { name: 'Copy or move', exact: true })).toBeDisabled();
    await expect(tile).not.toContainText('of 5');
    await expect(kpis).not.toContainText('Forward');
    await expect(page.locator('.dns-page')).not.toContainText(/No zones|None found|No DNS zones/);
  };
  await gone(); // before anything has answered
  await page.clock.runFor(61_000);
  await expect(zones(page)).toContainText("Couldn't load DNS zones", { timeout: 20_000 });
  await expect(failed(page)).toContainText("Couldn't read these numbers from Infoblox.");
  await expect(kpis).toContainText("Couldn't load Zone problems");
  await gone();
  // The new account may hold the very same answer: it is still shown.
  answer = 'same';
  await page.clock.runFor(62_000);
  await expect(rows(zones(page))).toHaveCount(ZONES.length, { timeout: 20_000 });
  await expect(rows(failed(page))).toHaveCount(NAMES.length);
});

test('R1: an account whose answer is the same as the last one is not left on Checking', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await switched(page);
  await expect(rows(zones(page))).toHaveCount(0);
  await page.clock.runFor(62_000);
  await expect(rows(zones(page))).toHaveCount(ZONES.length, { timeout: 20_000 });
  await expect(rows(failed(page))).toHaveCount(NAMES.length);
});

// A copy that can be held while it runs.
async function copyWorld(page: Page) {
  const held = { finish: () => {} };
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 'a', writable: true, require_ref: false })));
  await page.route('**/api/dns/zone-copy/targets*', (r) => r.fulfill(json({ tenants: [{ id: 'a', label: 'Source', current: true, writable: true, needs_ref: false }, { id: 'b', label: 'Other', current: false, writable: true, needs_ref: false }], views: [{ id: 'dns/view/x', name: 'x' }] })));
  await page.route('**/api/dns/zone-copy/check', (r) => r.fulfill(json({ ok: true, plan_id: 'plan-1', expires: '2099-01-01T00:00:00Z', rows: [{ type: 'A', copy: 10, already: 2, not_copied: 0 }], clashes: [], not_copied: [], dest: { label: 'Other', view: 'x', zone_exists: true } })));
  await page.route('**/api/dns/zone-copy/stream*', async (r) => {
    await new Promise<void>((go) => { held.finish = go; });
    await r.fulfill({ contentType: 'text/event-stream', body: `event: final\ndata: ${JSON.stringify({ ok: true, run_id: 'run-1', made: 10, already: 2, failed: [], verified: true, differences: [], undo_hint: 'Undo this run in Activity log.' })}\n\n` }).catch(() => {});
  });
  return held;
}
const wizardOf = (page: Page) => page.getByRole('region', { name: 'Copy or move a DNS zone' });
async function startMove(page: Page) {
  await rows(zones(page)).filter({ hasText: 'app.example.' }).click();
  await zones(page).getByRole('button', { name: 'Copy or move this zone' }).click();
  const wizard = wizardOf(page);
  await wizard.getByRole('radio', { name: 'Move', exact: true }).check();
  const next = wizard.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await pickOption(wizard.getByLabel('Account', { exact: true }), 'b');
  return { wizard, next };
}
async function runMove(page: Page) {
  const { wizard, next } = await startMove(page);
  await expect(next).toBeEnabled();
  await next.click();
  await expect(wizard.getByRole('columnheader', { name: 'Already there', exact: true })).toBeVisible();
  await next.click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('Copying the zone and records…')).toBeVisible();
  return wizard;
}

test('R2: an account switch closes an open copy and Compare views', async ({ page }) => {
  await world(page);
  await copyWorld(page);
  await open(page);
  await startMove(page);
  await switched(page);
  await expect(wizardOf(page)).toHaveCount(0);
  await expect(page.getByText('Close copy or move')).toHaveCount(0);
  await page.reload();
  await expect(rows(zones(page)).first()).toBeVisible({ timeout: 20_000 });
  await zones(page).getByRole('button', { name: 'Compare views', exact: true }).click();
  await expect(page.locator('.dns-tool')).not.toBeEmpty();
  await expect(page.locator('.dns-tool').getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  await switched(page);
  await expect(page.locator('.dns-tool').getByRole('button', { name: 'Compare', exact: true })).toHaveCount(0);
});

test('R2: a copy that is running keeps running through an account switch, shows its result, and then can only be closed', async ({ page }) => {
  await world(page);
  const held = await copyWorld(page);
  await open(page);
  const wizard = await runMove(page);
  await switched(page);
  await expect(wizard.getByText('Copying the zone and records…')).toBeVisible();
  held.finish();
  const left = page.locator('.dns-tool');
  await expect(left.getByText('Copy verified.', { exact: true })).toBeVisible();
  await expect(left).toContainText('app.example.');
  await expect(left).toContainText('10 copied. 2 already there. 0 failed.');
  await expect(left).toContainText('The Infoblox account was switched');
  await expect(left.getByRole('button')).toHaveText(['Close copy or move']);
  await expect(left.getByRole('combobox')).toHaveCount(0);
  await left.getByRole('button', { name: 'Close copy or move' }).click();
  await expect(left.getByText('Copy verified.')).toHaveCount(0);
});

test('R2: a copy that is running goes on through a view switch and shows its result', async ({ page }) => {
  await world(page);
  const held = await copyWorld(page);
  await open(page);
  const wizard = await runMove(page);
  await press(page, page.getByRole('button', { name: 'Novice', exact: true }).first());
  await expect(wizard.getByText('Copying the zone and records…')).toBeVisible();
  held.finish();
  await expect(wizard.getByText('Copy verified.', { exact: true })).toBeVisible();
  await press(page, page.getByRole('button', { name: 'Advanced', exact: true }).first());
  await expect(wizard.getByText('Copy verified.', { exact: true })).toBeVisible();
});

for (const hash of ['#dns', '#dns?issues=1']) for (const width of [1440, 390]) test(`R3: switching the view keeps the open zone, the place and the focus, ${hash} at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await world(page, MANY);
  await open(page, hash);
  const row = rows(zones(page)).filter({ hasText: 'zone-07.example.' });
  await expect(row).toBeVisible();
  await page.waitForTimeout(600); // the landing has come into view
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await press(page, row);
  const opened = detail(zones(page)).getByRole('heading', { name: 'zone-07.example.' });
  await expect(opened).toBeVisible();
  const at = width > 740 ? row : opened;
  if (width <= 740) await opened.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 300));
  await expect(at).toBeInViewport();
  for (const view of ['Novice', 'Advanced']) {
    const button = page.getByRole('button', { name: view, exact: true }).first();
    if (!(await button.isVisible())) break;
    await button.evaluate((el) => el.focus({ preventScroll: true }));
    const before = (await at.boundingBox())!.y;
    await page.keyboard.press('Enter');
    await expect(page.locator('.dns-folds')).toHaveCount(view === 'Novice' ? 1 : 0);
    await page.waitForTimeout(600);
    await expect(opened).toBeVisible();
    expect(Math.abs((await at.boundingBox())!.y - before), view).toBeLessThanOrEqual(2);
    await expect(button).toBeFocused();
  }
});

test('R3: coming Back to a zone in Novice opens its panel again', async ({ page }) => {
  await world(page);
  await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
  await open(page);
  await fold(page, 'DNS Zones').click();
  await rows(zones(page)).filter({ hasText: 'shop.example.' }).click();
  await zones(page).getByRole('link', { name: 'Open shop.example.' }).click();
  await expect(failed(page)).toHaveCount(0);
  await page.goBack();
  await expect(detail(zones(page)).getByRole('heading', { name: 'shop.example.' })).toBeVisible({ timeout: 20_000 });
});

test('R4: zones cut at the limit are never read as the whole list', async ({ page }) => {
  await world(page);
  let list: unknown[] = ZONES;
  await page.route('**/api/data*', (r) => r.fulfill(json({ ...structuredClone(dataPayload()), zones: list, _cut: { zones: 5000 } })));
  await open(page, '#dns?issues=1');
  const kpis = page.locator('[data-panel-id="dns-zone-kpis"]');
  await expect(zones(page).locator('[data-ev-count]')).toContainText('may be more');
  await expect(zones(page).locator('[data-landing-filter]')).toContainText('Only the first 5,000 zones were read. There may be more.');
  await expect(kpis).toContainText('There may be more.');
  list = [zone('app', 'app.example.')];
  await page.reload();
  await expect(zones(page).locator('[data-landing-filter]')).toContainText('There may be more.', { timeout: 20_000 });
  await expect(zones(page)).not.toContainText(/No zones with/);
  await expect(kpis).toContainText('None found in the first 5,000 zones');
  const strip = page.getByRole('list', { name: 'Headline numbers' });
  await expect(strip.getByRole('listitem').filter({ hasText: 'with issues' })).toContainText('may be more');
  await expect(strip.getByRole('listitem').filter({ hasText: 'with issues' })).not.toContainText('Healthy');
  await page.getByRole('button', { name: 'Novice', exact: true }).first().click();
  await expect(page.locator('[data-dns-summary]')).toContainText('0 with issues in the first 5,000, may be more');
});

test('R5: a failed refresh is said on Zone problems, Zone signing and the zones not signed', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let down = false;
  for (const url of ['**/api/data*', '**/api/csp/dnssec*']) await page.route(url, (r) => (down ? r.fulfill(json({ error: 'x' }, 500)) : r.fallback()));
  await open(page, '#dns?issues=dnssec');
  await expect(rows(zones(page)).locator('.ev-name')).toHaveText(['other.example.']);
  const said = "Couldn't refresh. These numbers are from today, 7:0";
  const panels = [zones(page), page.locator('[data-panel-id="dns-zone-kpis"]'), page.locator('[data-panel-id="dns-dnssec-health"]')];
  for (const p of panels) await expect(p).not.toContainText("Couldn't refresh");
  down = true;
  await page.clock.runFor(31_000);
  for (const p of panels) await expect(p).toContainText(said, { timeout: 20_000 });
  await expect(panels[1]).toContainText('Forward5'); // the last counts stay
  await expect(panels[2]).toContainText('Not signed');
  await expect(rows(zones(page))).toHaveCount(1);
  down = false;
  await page.clock.runFor(31_000);
  for (const p of panels) await expect(p).not.toContainText("Couldn't refresh", { timeout: 20_000 });
});

test('R7: the same zone name in two views says its view in Edit DNS record', async ({ page }) => {
  await world(page);
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json({ views: [{ id: 'dns/view/o', name: 'outside' }], zones: ZONES.map((z) => ({ id: z.id, fqdn: z.fqdn, view: z.view === 'outside' ? 'dns/view/o' : z.view })) })));
  await page.route('**/api/dns/records*', (r) => r.fulfill(json({ records: [] })));
  await open(page);
  await rows(zones(page)).filter({ hasText: 'lab.example.' }).filter({ hasText: 'outside' }).click();
  await zones(page).getByRole('link', { name: 'Edit its records' }).click();
  const box = page.getByRole('combobox', { name: 'Zone', exact: true });
  await expect(box).toHaveValue('dns/auth_zone/out');
  const labels = await box.evaluate((el) => [...(el as HTMLSelectElement).options ?? []].map((o) => o.textContent));
  expect(labels).toContain('lab.example. (inside)');
  expect(labels).toContain('lab.example. (outside)');
  expect(labels).toContain('app.example.');
});

test('R8: Novice lists the names that failed most first, whatever order Advanced was left in', async ({ page }) => {
  await world(page);
  await open(page);
  await pickOption(failed(page).getByLabel('Sort by'), 'name:asc');
  await expect(rows(failed(page)).locator('.ev-name')).toHaveText(['db-old.corp.example.', 'mail2.corp.example.', 'printer.corp.example.']);
  await page.getByRole('button', { name: 'Novice', exact: true }).first().click();
  await expect(rows(failed(page)).locator('.ev-name')).toHaveText(NAMES.map(([n]) => n));
  await page.getByRole('button', { name: 'Advanced', exact: true }).first().click();
  await expect(failed(page).getByLabel('Sort by')).toHaveValue('name:asc');
});

test('R: a zone that leaves the list during a refresh stays open and says so', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let list = ZONES;
  await page.route('**/api/data*', (r) => r.fulfill(json({ ...structuredClone(dataPayload()), zones: list })));
  await open(page);
  await rows(zones(page)).filter({ hasText: 'app.example.' }).click();
  list = ZONES.filter((z) => z.fqdn !== 'app.example.');
  await page.clock.runFor(31_000);
  await expect(zones(page).locator('[data-row-left]')).toContainText('app.example. is no longer in this list', { timeout: 20_000 });
  await expect(detail(zones(page)).getByRole('heading', { name: 'app.example.' })).toBeVisible();
  await expect(detail(zones(page)).getByRole('link', { name: 'Edit its records' })).toHaveCount(0);
  await rows(zones(page)).filter({ hasText: 'shop.example.' }).click();
  await expect(rows(zones(page))).toHaveCount(ZONES.length - 1);
});

test('S2: a finished copy keeps its failed records on screen through an account switch', async ({ page }) => {
  await world(page);
  await copyWorld(page);
  await page.route('**/api/dns/zone-copy/stream*', (r) => r.fulfill({ contentType: 'text/event-stream', body: `event: final\ndata: ${JSON.stringify({ ok: true, run_id: 'run-1', made: 9, already: 2, failed: ['www A refused'], verified: false, differences: [], undo_hint: '' })}\n\n` }));
  await open(page);
  const { wizard, next } = await startMove(page);
  await expect(next).toBeEnabled();
  await next.click();
  await expect(wizard.getByRole('columnheader', { name: 'Already there', exact: true })).toBeVisible();
  await next.click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('www A refused')).toBeVisible();
  await switched(page);
  const left = page.locator('.dns-tool');
  await expect(left).toContainText('The Infoblox account was switched');
  await expect(left.getByText('www A refused')).toBeVisible();
  await expect(left).toContainText('9 copied. 2 already there. 1 failed.');
  await expect(left.getByRole('button')).toHaveText(['Close copy or move']);
  await left.getByRole('button', { name: 'Close copy or move' }).click();
  await expect(left.getByText('www A refused')).toHaveCount(0);
});

// The same zone name in two DNS views, as the jobs' zone list sends it.
const TWO_VIEWS = { views: [{ id: 'dns/view/i', name: 'inside' }, { id: 'dns/view/o', name: 'outside' }], zones: [
  { id: 'dns/auth_zone/in', fqdn: 'lab.example.', view: 'dns/view/i' }, { id: 'dns/auth_zone/out', fqdn: 'lab.example.', view: 'dns/view/o' }, { id: 'dns/auth_zone/app', fqdn: 'app.example.', view: 'dns/view/i' }] };
const zoneBox = (page: Page) => page.locator('[data-wizard]:visible').getByRole('combobox', { name: 'Zone', exact: true });
const zoneLabels = (page: Page) => zoneBox(page).evaluate((el) => [...(el as HTMLSelectElement).options ?? []].map((o) => o.textContent));

test('S3: Add a DNS record tells two zones of one name apart, and a link with only the name picks neither', async ({ page }) => {
  await world(page);
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(TWO_VIEWS)));
  await page.route('**/api/dns/records*', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill(json({ ok: true, dry_run: true, reverse_zone: 'none' })); });
  const box = page.locator('[data-wizard]:visible');
  const next = box.locator('.wizard-next').getByRole('button', { name: /^(Next|Preview)$/ });
  const toWhere = async () => { if (!(await zoneBox(page).isVisible())) await next.click(); await expect(zoneBox(page)).toBeVisible(); };
  // One zone of that name: picked, as before.
  await page.goto('/#automate?job=dns&zone=app.example');
  await expect(box).toBeVisible({ timeout: 20_000 });
  await toWhere();
  await expect(zoneBox(page)).toHaveValue('dns/auth_zone/app');
  await expect(box).not.toContainText('more than one DNS view');
  // Two: the person picks.
  await page.goto('about:blank');
  await page.goto('/#automate?job=dns&zone=lab.example');
  await expect(box).toBeVisible({ timeout: 20_000 });
  await toWhere();
  await expect(box).toContainText('lab.example is in more than one DNS view. Pick the one you want.');
  await expect(zoneBox(page)).toHaveValue('');
  expect(await zoneLabels(page)).toEqual(expect.arrayContaining(['lab.example. (inside)', 'lab.example. (outside)', 'app.example.']));
  await pickOption(zoneBox(page), 'dns/auth_zone/out');
  await expect(box).not.toContainText('more than one DNS view');
  await next.click();
  await box.getByLabel('Name', { exact: true }).fill('www');
  await box.getByLabel('Value', { exact: true }).fill('192.0.2.10');
  await next.click();
  await expect(box).toContainText('An A record in lab.example, DNS view outside.');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ zone_id: 'dns/auth_zone/out', name_in_zone: 'www', type: 'A', value: '192.0.2.10', dry: true });
  expect(JSON.stringify(sent[0])).not.toContain('outside');
  writes = []; // the preview itself, a dry run
});

test('S3: the long Add a DNS record form picks neither of two zones of one name', async ({ page }) => {
  await world(page);
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(TWO_VIEWS)));
  const form = page.locator('[data-automate-job="dns"]');
  const zone = form.getByRole('combobox', { name: 'Zone' }).filter({ visible: true }).first();
  await page.goto('/#automate?job=dns&more=1&zone=lab.example');
  await expect(form).toContainText('lab.example is in more than one DNS view. Pick the one you want.', { timeout: 20_000 });
  await expect(zone).toHaveValue('');
  await page.goto('about:blank');
  await page.goto('/#automate?job=dns&more=1&zone=app.example');
  await expect(zone).toHaveValue('dns/auth_zone/app', { timeout: 20_000 });
  await expect(form).not.toContainText('more than one DNS view');
});

test('S3: Reserve an IP tells two zones of one name apart', async ({ page }) => {
  await world(page);
  const sent: Record<string, unknown>[] = [];
  const net = { id: 'ipam/subnet/desks', address: '10.0.41.0', cidr: 24, name: 'desks', utilization: { free: 90 } };
  await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/hq', name: 'Head office', yours: false, reason: '900 addresses free' }, { id: 'ipam/ip_space/br', name: 'Branch offices', yours: false, reason: '700 addresses free' }] })));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets: [net, { ...net, id: 'ipam/subnet/printers', address: '10.0.42.0', name: 'printers' }] })));
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(TWO_VIEWS)));
  await page.route('**/api/selfservice/allocate', (r) => { const b = r.request().postDataJSON(); sent.push(b); return r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.0.41.7' }], record: { dry_run: true } })); });
  await page.goto('/#automate?job=ip');
  const box = wizard(page);
  await expectStep(box, 1, 'Choose a network');
  await pickNetwork(box, 'ipam/ip_space/hq', net.id);
  await box.getByRole('textbox', { name: 'Name (optional)' }).fill('printer-3');
  await box.getByRole('checkbox', { name: /DNS name/ }).check();
  await expect.poll(() => zoneLabels(page)).toEqual(expect.arrayContaining(['lab.example. (inside)', 'lab.example. (outside)', 'app.example.']));
  await pickOption(zoneBox(page), 'dns/auth_zone/out');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box).toContainText('An A record in lab.example, DNS view outside.');
  expect(sent).toHaveLength(1);
  expect(sent[0].dns).toEqual({ zone_id: 'dns/auth_zone/out', name: 'printer-3', type: 'A' });
  writes = []; // the preview itself, a dry run
});

test.describe('Novice', () => {
  test.use({ view: 'novice' });

  test('I: every other panel is one named press away, and Advanced has them all on the page', async ({ page }) => {
    await world(page);
    await open(page);
    const PANELS = [['DNS Answers — 24h', 'dns-answers'], ['DNS Services', 'dns-services'], ['DNS Query Rate — 24h', 'dns-query-rate'], ['Zone problems', 'dns-zone-kpis'], ['DNS Zones', 'dns-zones'],
      ['Query Volume — 7d', 'dns-query-volume-7d'], ['Zone signing', 'dns-dnssec-health'], ['Blocklist zones', 'dns-rpz'], ['Load-balanced names', 'dns-dtc-lbdn']];
    await expect(page.locator('.dns-folds > .net-fold > summary')).toHaveText(PANELS.map(([n]) => n));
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
