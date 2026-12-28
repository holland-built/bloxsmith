import type { BrowserContext, Page, Route } from '@playwright/test';
import fs from 'node:fs';
import { test, expect, openSideMore } from './fixtures';
import { allPages, range } from './pager';
import { FIXED_NOW, HEALTH_REPORT, installFixtures, VISIBILITY } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// Step 24 of the new look: the four reports. Made-up data only; the numbers in
// the names are the checks this step was given.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const facts = (p: Page) => p.locator('[data-report-facts]');
const go = (p: Page, hash: string) => p.evaluate((h) => { location.hash = h; }, hash);
const target = (account: string, more = {}) => ({ known: true, tenant: `${account}/-`, label: account === 'baseline-tenant' ? 'Baseline Tenant' : `Account ${account}`, writable: false, health_report: true, ...more });

// One world for all four, with the account changeable from the test.
async function world(p: Page, page: string, route: (p: Page) => Promise<unknown> = async () => {}) {
  await p.clock.setFixedTime(FIXED_NOW);
  await installFixtures(p, '*');
  const state = { account: 'baseline-tenant', gate: true, calls: {} as Record<string, number> };
  await p.route('**/api/vault/write-target', (r) => json(r, target(state.account, { health_report: state.gate })));
  await p.route('**/api/health-report', (r) => json(r, HEALTH_REPORT));
  await route(p);
  p.on('request', (r) => { const path = new URL(r.url()).pathname; state.calls[path] = (state.calls[path] ?? 0) + 1; });
  await p.goto(`/#${page}`);
  return state;
}
const PAGES = [
  ['best-practices', 'Setup check', 'Servers, DHCP pairs'],
  ['health-report', 'Grid health', 'Grids, members'],
  ['value', 'Monthly report', '30 days of security'],
  ['visibility', 'Coverage gaps', '19 counts'],
] as const;

for (const [id, name, reads] of PAGES) test(`1 and 8: the old link opens ${name}, which says what it read, for whom, when and how long it took`, async ({ page }) => {
  await world(page, id);
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible(SLOW);
  const row = (term: string) => facts(page).locator('div', { has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) }).locator('dd');
  await expect(row('What it reads')).toContainText(reads);
  await expect(row('Account')).toHaveText('Baseline Tenant');
  await expect(row('How long it takes')).toContainText(/^Took (\d+\.\d|less than 0\.1) seconds\./, SLOW);
  await expect(row('Last read')).toContainText(/2026/);
  if (id === 'value') await expect(page.locator('.vl-range')).toHaveText('Dec 2 to Dec 31, 2025');
});

for (const [id, path, held, shown] of [
  ['visibility', '/api/visibility-counts', VISIBILITY, '[data-visibility-assets]'],
  ['health-report', '/api/health-report', HEALTH_REPORT, '.hr-verdict'],
] as const) test(`2: a running ${id} read shows progress, is found again after leaving, and never starts twice`, async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  const w = await world(page, id, (p) => p.route(`**${path}*`, async (r) => { await gate; await json(r, held).catch(() => {}); }));
  await expect(facts(page)).toContainText('Reading now', SLOW);
  await expect(page.getByRole('main')).toContainText('You can leave this page. It keeps reading.');
  // The seconds count while it reads.
  await expect(facts(page)).toContainText(/· [2-9] s/, SLOW);
  await go(page, '#protected-names');
  await expect(page.getByRole('heading', { level: 1, name: 'Risky names' })).toBeVisible();
  await expect(facts(page)).toHaveCount(0);
  await go(page, `#${id}`);
  // Still the same run: its seconds went on.
  await expect(facts(page)).toContainText(/Reading now · ([2-9]|\d\d) s/, { timeout: 900 });
  await go(page, '#protected-names');
  await expect(facts(page)).toHaveCount(0);
  release();
  await page.waitForTimeout(400);
  // Finished while nobody was looking, and not read again for coming back.
  await go(page, `#${id}`);
  await expect(page.locator(shown)).toBeVisible();
  await page.waitForTimeout(300);
  expect(w.calls[path]).toBe(1);
});

// UX round 1, item 15: Reports opens on the Monthly report, the one a manager comes for.
test('2: More opens the Monthly report, also from the old address, and starts none of the other reports', async ({ page }) => {
  const w = await world(page, 'overview');
  // Overview reads the setup check for its own list; only what Reports starts counts here.
  await expect(page.locator('[data-verdict]')).toBeVisible(SLOW);
  await page.waitForTimeout(300);
  const before = { ...w.calls };
  await openSideMore(page);
  await page.locator('.calm-more').getByRole('link', { name: 'Reports', exact: true }).click();
  for (const again of [false, true]) {
    if (again) await go(page, '#reports');
    await expect(page.getByRole('heading', { level: 1, name: 'Monthly report', exact: true })).toBeVisible(SLOW);
    await page.waitForTimeout(500);
  }
  for (const path of ['/api/health-report', '/api/visibility-counts', '/api/best-practices']) expect(w.calls[path] ?? 0, path).toBe(before[path] ?? 0);
});

test('3: Monthly report names the figures it could not read, on screen and on paper', async ({ page }) => {
  await world(page, 'value', async (p) => {
    await p.route('**/api/csp/value-platform', (r) => json(r, { status: 'ok', metrics: { queries: { status: 'ok', unit: 'queries', value: 1250000 }, cache_hit: { status: 'error', value: null }, uptime: { status: 'error', value: null } } }));
    await p.route('**/api/csp/value-daily', (r) => json(r, { status: 'error' }));
  });
  const said = page.locator('.vl-missed[data-report-missing]');
  await expect(said).toContainText('Could not read:', SLOW);
  await expect(said).toContainText('Lookups blocked each day');
  await expect(said).toContainText('not counted as zero');
  await expect(page.locator('[data-card-grid] [data-stat="cache_hit"] .vl-num')).toHaveText('Not checked');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('[data-value-report] [data-report-missing]').first()).toContainText('Lookups blocked each day');
});

test('3 and A: Coverage gaps lists a count it could not read above the zeros, as Not read', async ({ page }) => {
  await world(page, 'visibility');
  const rows = page.locator('.vis-list [data-ev-row]');
  await expect(range(page.locator('.vis-list'))).toHaveText(/^1 to 12 of 19\b/, SLOW);
  const words = await allPages(page.locator('.vis-list'), rows.locator('.ev-tag'));
  expect(words).toHaveLength(19);
  expect(words.indexOf('Not read')).toBeGreaterThan(words.lastIndexOf('Found'));
  expect(words.indexOf('Not read')).toBeLessThan(words.indexOf('None found'));
  const count = (w: string) => words.filter((x) => x === w).length;
  await expect(page.locator('.vis-list')).toContainText(`${count('Found')} of 19 checks found something · ${count('Not read')} not read · ${count('None found')} found none`);
  await rows.filter({ hasText: 'Stale DNS records' }).click();
  await expect(page.locator('[data-finding-detail="18"] .rp-big')).toHaveText('Not read');
});

test('3 and A: every count unread is never an all-clear', async ({ page }) => {
  await world(page, 'visibility', (p) => p.route('**/api/visibility-counts*', (r) => json(r, { ...VISIBILITY, counts: VISIBILITY.counts.map((c: object) => ({ ...c, count: null, raw: '' })) })));
  await expect(page.locator('.vis-list')).toContainText('None of the 19 counts could be read.', SLOW);
  await expect(page.locator('.vis-list')).not.toContainText('None found');
});

test('3: a folded section of the Grid health report says what was not read without opening it', async ({ page }) => {
  await world(page, 'health-report', (p) => p.route('**/api/health-report', (r) => json(r, { ...HEALTH_REPORT, services: { status: 'error', reason: 'Failed feed' }, members: { status: 'error', reason: 'Members refused' } })));
  await expect(page.getByRole('button', { name: /^More facts/ })).toContainText('1 of 6 not read', SLOW);
  const grid = page.getByRole('button', { name: /^Your Grid/ });
  await expect(grid).toContainText('1 of 2 not read');
  await expect(page.getByText("Couldn't tell: Members refused")).toBeHidden();
  await grid.click();
  await expect(page.getByText("Couldn't tell: Members refused")).toBeVisible();
});

const inCounts = (n: string) => (n === 'A' ? 111 : 222);
for (const [id, path, body, mark] of [
  ['visibility', '/api/visibility-counts', (n: string) => ({ ...VISIBILITY, counts: VISIBILITY.counts.map((c: { n: number }) => (c.n === 1 ? { ...c, count: inCounts(n), raw: String(inCounts(n)) } : c)) }), (n: string) => String(inCounts(n))],
  ['health-report', '/api/health-report', (n: string) => ({ ...HEALTH_REPORT, summary: { ...HEALTH_REPORT.summary, sentence: `Verdict for ${n}.` } }), (n: string) => `Verdict for ${n}.`],
  ['best-practices', '/api/best-practices', (n: string) => ({ checks: [{ id: 'x', severity: 'high', status: 'problem', title: `1 host of ${n} is offline`, why: 'x', items: [{ name: `host-${n}`, detail: 'offline' }] }] }), (n: string) => `host-${n}`],
] as const) test(`4: an account switch during a ${id} run never mixes two accounts`, async ({ page }) => {
  const held: Route[] = []; let account = 'A';
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, '*');
  await page.route('**/api/vault/write-target', (r) => json(r, target(account)));
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: false, active: account, tenants: ['A', 'B'].map((t) => ({ id: t, label: `Account ${t}` })), groups: { dashboard: true, automation: true, reports: true } }));
  await page.route(`**${path}*`, (r) => (account === 'A' ? void held.push(r) : json(r, body('B'))));
  await page.goto(`/#${id}`);
  await expect.poll(() => held.length, SLOW).toBe(1);
  await expect(facts(page)).toContainText('Account A');
  account = 'B';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(facts(page)).toContainText('Account B');
  await json(held[0], body('A')).catch(() => {});
  await expect(page.getByRole('main')).toContainText(mark('B'), SLOW);
  await page.waitForTimeout(300);
  await expect(page.getByRole('main')).not.toContainText(mark('A'));
});

test('4: an answer that lands after the server changed account is thrown away', async ({ page }) => {
  let account = 'A'; let reads = 0;
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, '*');
  await page.route('**/api/vault/write-target', (r) => json(r, target(account)));
  // The account moves on the server while this read is out, and no page has been told.
  await page.route('**/api/health-report', async (r) => {
    const first = ++reads === 1;
    if (first) { await expect(facts(page)).toContainText('Account A'); account = 'B'; }
    return json(r, { ...HEALTH_REPORT, summary: { ...HEALTH_REPORT.summary, sentence: `Verdict ${first ? 'mixed' : 'for B'}.` } });
  });
  await page.goto('/#health-report');
  await expect(page.locator('.hr-verdict')).toHaveText('Verdict for B.', SLOW);
  await expect(facts(page)).toContainText('Account B');
});

test('5: paper holds every folded section of the Grid health report, in light', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await world(page, 'health-report');
  await expect(page.locator('.hr-verdict')).toBeVisible(SLOW);
  const part = (name: string) => page.locator(`section[aria-label="${name}"]`);
  await expect(part('Fullest networks')).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  for (const name of ['Service summary', 'Portal licenses', 'Fullest networks']) await expect(part(name)).toBeVisible();
  const paper = await page.locator('[data-health-report]').innerText();
  for (const words of ['Your Grid', 'Grid Master', 'What this report could not see', 'Baseline Tenant']) expect(paper).toContain(words);
  expect(paper).not.toContain('show every panel');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

const JOBS = [1, 2, 3].map(() => ({ source: 'address', status: 'built', tenant: 't', created: '2025-12-15T12:00:00Z', objects: [{}, {}] }));
test('5: the Monthly report paper holds each server, the sum behind the hours and when it was read', async ({ page }) => {
  await world(page, 'value', (p) => p.route('**/api/desk/runs', (r) => json(r, { tenant: 't', runs: JOBS })));
  await expect(page.locator('[data-value-work] [data-stat="jobs"] .vl-num')).toHaveText('3', SLOW);
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('[data-value-report]');
  await expect(paper.locator('[data-report-servers]')).toContainText('baseline-host-a 99.9%');
  await expect(paper.locator('[data-report-servers]')).toContainText('baseline-host-b 99.8%');
  await expect(paper).toContainText('3 jobs × 10 minutes each');
  await expect(paper.locator('[data-report-read]')).toContainText('2026');
});

test('5: the Coverage gaps files are the whole assessment, whatever the list is narrowed to', async ({ page }) => {
  await world(page, 'visibility');
  await expect(range(page.locator('.vis-list'))).toHaveText(/^1 to 12 of 19\b/, SLOW);
  await page.locator('.vis-list input').first().fill('orphan');
  await expect(page.locator('.vis-list [data-ev-row]')).toHaveCount(3);
  await expect(range(page.locator('.vis-list'))).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Counts (CSV)' })).toHaveAttribute('href', '/api/visibility-counts?format=csv');
  await expect(page.getByRole('link', { name: 'Glean report file' })).toHaveAttribute('href', '/api/visibility-counts');
});

// Two tabs of one browser, each with the world of its own account reads.
async function secondTab(context: BrowserContext, state: { account: string; gate: boolean }) {
  const other = await context.newPage();
  await installFixtures(other, '*');
  await other.route('**/api/vault/write-target', (r) => json(r, target(state.account, { health_report: state.gate })));
  return other;
}
test('6: turning the report off or switching account in another tab is right here within seconds', async ({ page, context, baseURL }) => {
  const state = await world(page, 'health-report');
  await expect(page.locator('.hr-verdict')).toBeVisible(SLOW);
  const other = await secondTab(context, state);
  await other.goto(`${baseURL}/#protected-names`);
  await expect(other.locator('.calm-top h1')).toBeVisible(SLOW);
  // Settings in the other tab turns the report off.
  state.gate = false;
  await other.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await expect(page.locator('[data-health-report]')).toContainText('The Grid health report is off for Baseline Tenant.', { timeout: 5000 });
  await expect(page.locator('.hr-verdict')).toHaveCount(0);
  // The other tab moves to an account that has it on; a switch reloads that tab.
  Object.assign(state, { account: 'B', gate: true });
  await other.reload();
  await expect(page.locator('.hr-verdict')).toBeVisible({ timeout: 8000 });
  await expect(facts(page)).toContainText('Account B');
});

test('7: time saved shows the sum it came from, and which jobs it leaves out', async ({ page }) => {
  await world(page, 'value', (p) => p.route('**/api/desk/runs', (r) => json(r, { tenant: 't', runs: [...JOBS, { ...JOBS[0], tenant: 'other' }] })));
  const hours = page.locator('[data-value-work] [data-stat="hours"]');
  await expect(hours.locator('.vl-num')).toHaveText('0.5 hours', SLOW);
  await expect(hours).toContainText('3 jobs × 10 minutes each, if done by hand in the Infoblox Portal.');
});

test('B, D and E: picking and folding send nothing and keep the pick', async ({ page }) => {
  const w = await world(page, 'visibility');
  const row = page.locator('.vis-list [data-ev-row="5"]');
  await expect(row).toBeVisible(SLOW);
  await expect(range(page.locator('.vis-list'))).toHaveText(/^1 to 12 of 19\b/);
  const before = { ...w.calls };
  await row.click();
  await expect(page.locator('[data-finding-detail="5"]')).toBeVisible();
  await expect(page.locator('.vis-catrow')).toHaveCount(0);
  await expect(page.locator('[data-finding-detail="5"]')).toBeVisible();
  const fold = page.locator('.rp-section').getByRole('button', { name: /^Security risk/ });
  await expect(fold).toContainText('1 not read');
  await expect(page.locator('[data-panel-id="vis-dns-risk"]')).toBeHidden();
  await fold.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('[data-panel-id="vis-dns-risk"]')).toBeVisible();
  // A tile opens its group too, not only jumps to its name.
  await expect(page.locator('[data-panel-id="vis-zombie"]')).toBeHidden();
  await page.locator('[data-tile="Cost"]').click();
  await expect(page.locator('[data-panel-id="vis-zombie"]')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'show every panel' })).toHaveCount(0);
  await expect(page.locator('.rp-section')).toHaveCount(4);
  await expect(page.locator('[data-panel-id]')).toHaveCount(6);
  await expect(page.locator('[data-finding-detail="5"]')).toBeVisible();
  for (const path of ['/api/visibility-counts', '/api/health-report', '/api/best-practices']) expect(w.calls[path], path).toBe(before[path]);
});

test('HCK-04: more than 50 affected items come in pages, and every one can be reached', async ({ page }) => {
  const items = Array.from({ length: 63 }, (_, i) => ({ name: `host-${i + 1}`, detail: 'offline' }));
  await world(page, 'best-practices', (p) => p.route('**/api/best-practices', (r) => json(r, { checks: [{ id: 'a', severity: 'high', status: 'problem', title: '63 hosts are offline', why: 'x', items }] })));
  const detail = page.locator('[data-panel-id="bp-checks"] .ev-detail');
  await expect(range(detail)).toHaveText('1 to 12 of 63 affected items', SLOW);
  expect(await allPages(detail, detail.locator('.bp-item-name'))).toEqual(items.map((i) => i.name));
  await expect(detail.locator('.rp-big')).toContainText('63');
});

test('C: a picked check that leaves on a refresh says so, and the next one does not take its place', async ({ page }) => {
  const problem = (id: string, name: string) => ({ id, severity: 'high', status: 'problem', title: `1 ${name} is offline`, why: 'x', items: [{ name, detail: 'offline' }] });
  let checks = [problem('a', 'alpha'), problem('b', 'bravo')];
  await world(page, 'best-practices', (p) => p.route('**/api/best-practices', (r) => json(r, { checks })));
  const rows = page.locator('[data-panel-id="bp-checks"] [data-ev-row]');
  await expect(rows).toHaveCount(2, SLOW);
  await rows.nth(0).click();
  checks = [problem('b', 'bravo')];
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(rows).toHaveCount(1, SLOW);
  await expect(page.locator('[data-panel-id="bp-checks"] .ev-detail')).toContainText('No longer in this list.');
});

test('H: a refused assessment says why and points to Settings; any other failure retries its own read only', async ({ page }) => {
  let status = 403;
  const w = await world(page, 'visibility', (p) => p.route('**/api/visibility-counts*', (r) => (status === 200 ? json(r, VISIBILITY) : json(r, { error: 'refused by Infoblox' }, status))));
  const alert = page.getByRole('main').getByRole('alert');
  await expect(alert).toContainText("You don't have permission to see this.", SLOW);
  await expect(alert.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(alert.getByRole('button', { name: 'Open Settings' })).toBeVisible();
  status = 502;
  await page.reload();
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible(SLOW);
  status = 200;
  const before = { ...w.calls };
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-finding]')).toHaveCount(19, SLOW);
  expect(w.calls['/api/visibility-counts']).toBe(before['/api/visibility-counts'] + 1);
  expect(w.calls['/api/best-practices']).toBe(before['/api/best-practices']);
});

test('F: coming back shows the time it was read, not the time it was drawn', async ({ page }) => {
  await world(page, 'visibility');
  await expect(page.locator('[data-finding]')).toHaveCount(19, SLOW);
  const at = await facts(page).textContent();
  await go(page, '#protected-names');
  await expect(facts(page)).toHaveCount(0);
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 3 * 60_000));
  await page.goBack();
  await expect(page.locator('[data-finding]')).toHaveCount(19);
  expect(await facts(page).textContent()).toBe(at);
});

// ---------- what the review of this step found ----------

const named = (n: string) => ({ ...HEALTH_REPORT, summary: { ...HEALTH_REPORT.summary, sentence: `Verdict for ${n}.` } });
const blocked = (n: string) => ({ status: 'ok', metrics: { blocked: { status: 'ok', value: inCounts(n), covered: true, previous: null, previous_status: 'partial', window_range: ['2025-12-02', '2025-12-31'] }, zero_day: { status: 'ok', value: 1 }, sus_to_mal: { status: 'ok', value: 1 } } });
const counted = (n: string) => ({ ...VISIBILITY, counts: VISIBILITY.counts.map((c: { n: number }) => (c.n === 1 ? { ...c, count: inCounts(n), raw: String(inCounts(n)) } : c)) });
const oneCheck = (n: string) => ({ checks: [{ id: 'x', severity: 'high', status: 'problem', title: `1 host of ${n} is offline`, why: 'x', items: [{ name: `host-${n}`, detail: 'offline' }] }] });

// Two saved accounts; `to` switches the server and brings the tab back to the front.
async function accounts(page: Page) {
  const state = { account: 'A', calls: {} as Record<string, number> };
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, '*');
  await page.route('**/api/vault/write-target', (r) => json(r, target(state.account)));
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: false, active: state.account, tenants: ['A', 'B'].map((t) => ({ id: t, label: `Account ${t}` })), groups: { dashboard: true, automation: true, reports: true } }));
  page.on('request', (r) => { const path = new URL(r.url()).pathname; if (path.startsWith('/api/')) state.calls[path] = (state.calls[path] ?? 0) + 1; });
  const to = async (account: string) => { state.account = account; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); };
  return { state, to };
}

for (const [id, path, body, mark] of [
  ['visibility', '/api/visibility-counts', counted, (n: string) => String(inCounts(n))],
  ['health-report', '/api/health-report', named, (n: string) => `Verdict for ${n}.`],
] as const) test(`review 1: the account goes A, B, A with ${id} left, and it still reads on coming back`, async ({ page }) => {
  const { state, to } = await accounts(page);
  await page.route(`**${path}*`, (r) => json(r, body(state.account)));
  await page.goto(`/#${id}`);
  await expect(page.getByRole('main')).toContainText(mark('A'), SLOW);
  await go(page, '#protected-names');
  await expect(facts(page)).toHaveCount(0);
  const header = page.locator('.frame-conn-body').first();
  await to('B'); await expect(header).toContainText('Account B', SLOW);
  await to('A'); await expect(header).toContainText('Account A', SLOW);
  await go(page, `#${id}`);
  await expect(page.getByRole('main')).toContainText(mark('A'));
  await expect(facts(page)).toContainText('Took');
});

for (const [id, path, body, mark] of [
  ['best-practices', '/api/best-practices', oneCheck, (n: string) => `host-${n}`],
  ['visibility', '/api/visibility-counts', counted, (n: string) => String(inCounts(n))],
  ['health-report', '/api/health-report', named, (n: string) => `Verdict for ${n}.`],
  ['value', '/api/csp/value-security', blocked, (n: string) => String(inCounts(n))],
] as const) test(`review 6: an account switch reads each address of ${id} once, and a late answer is dropped`, async ({ page }) => {
  const { state } = await accounts(page);
  const held: Route[] = [];
  await page.route(`**${path}*`, (r) => (state.account === 'A' ? void held.push(r) : json(r, body('B'))));
  await page.goto(`/#${id}`);
  await expect.poll(() => held.length, SLOW).toBe(1);
  await expect(facts(page)).toContainText('Account A');
  await page.waitForTimeout(800); // the rest of the page has finished asking
  state.calls = {};
  // Another browser tab says it found account B. (Bringing this tab to the front
  // would also read a feed that has not answered yet again.)
  state.account = 'B';
  await page.evaluate(() => new BroadcastChannel('bloxsmith.write-target').postMessage({ account: 'B/-' }));
  await expect(page.getByRole('main')).toContainText(mark('B'), SLOW);
  await json(held[0], body('A')).catch(() => {});
  await page.waitForTimeout(1500);
  await expect(page.getByRole('main')).not.toContainText(mark('A'));
  await expect(facts(page)).toContainText('Account B');
  const { '/api/vault/write-target': asked, ...reads } = state.calls;
  expect(asked).toBeGreaterThan(0);
  expect(reads[path]).toBe(1);
  expect(Object.entries(reads).filter(([, n]) => n > 1)).toEqual([]);
});

test("review 2: the server's own \"off\" answer shows that the report is off, not that the key is refused", async ({ page }) => {
  let gate = true;
  await world(page, 'protected-names', async (p) => {
    await p.route('**/api/vault/write-target', (r) => json(r, target('baseline-tenant', { health_report: gate })));
    // healthReportGate in go/internal/server/health_report.go.
    await p.route('**/api/health-report', (r) => { gate = false; return json(r, { ok: false, error: 'off' }, 403); });
  });
  await expect(page.getByRole('heading', { level: 1, name: 'Risky names' })).toBeVisible(SLOW);
  await go(page, '#health-report');
  const report = page.locator('[data-health-report]');
  await expect(report).toContainText('The Grid health report is off for Baseline Tenant.', SLOW);
  await expect(report).not.toContainText('not allowed');
  await expect(report.getByRole('button', { name: 'Open Settings' })).toBeVisible();
});

const SAID = [
  { id: 'a', severity: 'high', status: 'unknown', title: 'Grid Masters with no candidate', why: 'x', items: [], reason: '2 grids could not be checked.' },
  { id: 'b', severity: 'low', status: 'passed', title: 'Every zone has a secondary', why: 'x', items: [], note: '3 parked zones were left out.' },
];
test('review 4: the reason and the note stay on the row, on screen and on paper, at every width', async ({ page }) => {
  await world(page, 'best-practices', (p) => p.route('**/api/best-practices', (r) => json(r, { checks: SAID })));
  const rows = page.locator('[data-panel-id="bp-checks"] [data-check-row]');
  await expect(rows).toHaveCount(2, SLOW);
  for (const [width, media] of [[1440, 'screen'], [1024, 'screen'], [1000, 'print'], [700, 'print']] as const) await test.step(`${width} on ${media}`, async () => {
    await page.emulateMedia({ media });
    await resizeTo(page, width, 900);
    await expect(rows.nth(0).getByText('2 grids could not be checked.')).toBeVisible();
    await expect(rows.nth(1).getByText('3 parked zones were left out.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test('review 5: a health report that never answers stops at its limit and can be tried again', async ({ page }) => {
  await page.clock.install({ time: FIXED_NOW });
  await installFixtures(page, '*');
  await page.route('**/api/vault/write-target', (r) => json(r, target('baseline-tenant')));
  let reads = 0;
  await page.route('**/api/health-report', (r) => (++reads === 1 ? undefined : json(r, HEALTH_REPORT)));
  await page.goto('/#health-report');
  await expect(facts(page)).toContainText('It stops after 10 minutes.', SLOW);
  await expect(facts(page)).toContainText('Reading now');
  await page.clock.fastForward('09:30');
  await expect(facts(page)).toContainText('Reading now');
  await page.clock.fastForward('00:40');
  const again = page.locator('[data-health-report]').getByRole('button', { name: 'Try again' });
  await expect(page.locator('[data-health-report]').getByRole('alert')).toContainText('Infoblox took too long to answer.');
  await again.click();
  await expect(page.locator('.hr-verdict')).toBeVisible();
  expect(reads).toBe(2);
});

test('review 7: a failed reply gives no time of reading, and jobs with no period are named as not read', async ({ page }) => {
  await world(page, 'value', async (p) => {
    for (const path of ['csp/value-security', 'csp/value-platform', 'csp/value-daily']) await p.route(`**/api/${path}`, (r) => json(r, { status: 'error' }));
    await p.route('**/api/desk/runs', (r) => json(r, { tenant: 't', runs: JOBS }));
  });
  await expect(page.locator('.vl-missed[data-report-missing]')).toContainText('Bloxsmith jobs completed', SLOW);
  await expect(facts(page).locator('dd', { hasText: /^Not read$/ })).toHaveCount(1);
  await expect(facts(page)).not.toContainText('2026');
});

test('review 8: the Monthly report paper lists asset jobs beside the others', async ({ page }) => {
  await world(page, 'value', async (p) => {
    await p.route('**/api/desk/runs', (r) => json(r, { tenant: 't', runs: JOBS }));
    await p.route('**/api/audit/log*', (r) => json(r, { entries: ['asset-manage', 'asset-undo'].map((event, i) => ({ event, ts: '2025-12-15T12:00:00Z', detail: { tenant: 't', plan_id: `plan-${i}`, count: i + 1, outcome: 'verified' } })), truncated: false }));
  });
  await expect(page.locator('[data-value-work] [data-stat="jobs"] .vl-num')).toHaveText('5', SLOW);
  await page.emulateMedia({ media: 'print' });
  const work = page.locator('[data-value-report] [data-stat="work"]');
  for (const line of ['Reserve an IP: 3 jobs, 6 items created', 'Devices managed: 1 job, 1 device', 'Device changes undone: 1 job, 2 devices']) await expect(work.getByText(line, { exact: true })).toBeVisible();
});

// This tab holds an open report; the other one shows the permission in two places.
async function twoTabs(page: Page, context: BrowserContext, baseURL: string | undefined) {
  const state = { account: 'baseline-tenant', gate: true, writable: true, broken: false, here: 0, there: 0 };
  const answer = (r: Route) => (state.broken ? r.fulfill({ status: 500, body: '' }) : json(r, target(state.account, { health_report: state.gate, writable: state.writable })));
  await world(page, 'health-report', (p) => p.route('**/api/vault/write-target', (r) => { state.here += 1; return answer(r); }));
  await expect(page.locator('.hr-verdict')).toBeVisible(SLOW);
  const other = await context.newPage();
  await installFixtures(other, '*');
  await other.route('**/api/vault/write-target', (r) => { state.there += 1; return answer(r); });
  await other.goto(`${baseURL}/#made?other=1`);
  await expect(other.getByRole('heading', { level: 1, name: 'Delete any item' })).toBeVisible(SLOW);
  await other.waitForTimeout(600);
  Object.assign(state, { here: 0, there: 0 });
  return { state, other, change: () => other.evaluate(() => window.dispatchEvent(new Event('bx:write-target'))) };
}

test('review 9: a message from another tab is read once here, answers nobody there, and leaves an open report alone', async ({ page, context, baseURL }) => {
  const { state, change } = await twoTabs(page, context, baseURL);
  await page.evaluate(() => {
    const w = window as unknown as { gone: boolean }; w.gone = false;
    new MutationObserver(() => { if (!document.querySelector('.hr-verdict')) w.gone = true; }).observe(document.body, { childList: true, subtree: true });
  });
  await change();
  await page.waitForTimeout(1500);
  expect(state.here).toBe(1);
  // One read for the header and the page together.
  expect(state.there).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { gone: boolean }).gone)).toBe(false);
  await expect(page.locator('.hr-verdict')).toBeVisible();
});

test('review 9: a permission taken away in another tab, or one that cannot be read, stops showing as allowed here at once', async ({ page, context, baseURL }) => {
  const { state, change } = await twoTabs(page, context, baseURL);
  const header = page.locator('[data-write]');
  await expect(header).toContainText('Changes allowed');
  state.writable = false;
  await change();
  await expect(header).toContainText('Look only', { timeout: 3000 });
  state.writable = true;
  await change();
  await expect(header).toContainText('Changes allowed', { timeout: 3000 });
  state.broken = true;
  await change();
  await expect(header).toContainText("Can't tell", { timeout: 3000 });
  await expect(page.locator('.hr-verdict')).toHaveCount(0);
});

// Pictures go where LOOK24_SHOTS says; the fit is checked either way.
// 720x450 is a 1440x900 window at 200% zoom.
for (const theme of ['light', 'dark']) {
  test(`J: the four reports fit at every width and at 200% zoom, ${theme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await world(page, 'protected-names');
    for (const [id] of PAGES) await test.step(id, async () => {
      await go(page, `#${id}`);
      await expect(facts(page)).toContainText('Took', SLOW);
      await page.waitForTimeout(1500); // the chart has finished growing
      for (const [width, height] of [[1440, 900], [1000, 900]]) {
        await resizeTo(page, width, height);
        await page.waitForTimeout(150); // and has followed the new width
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} at ${width}`).toBe(true);
        if (process.env.LOOK24_SHOTS && width !== 720) await page.screenshot({ path: `${process.env.LOOK24_SHOTS}/${id}-${width}-${theme}.png`, fullPage: true });
      }
    });
  });
}

// The mockup beside the built pages: Results and the health report have
// a screen of their own; Networks is the nearest one for a list with its detail.
test('J: the mockup screens are photographed beside the pages', async ({ page }) => {
  const file = process.env.LOOK24_MOCKUP ?? '';
  test.skip(!process.env.LOOK24_SHOTS || !fs.existsSync(file), 'The approved mockup is not shipped.');
  test.setTimeout(90_000);
  await page.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(file, 'utf8') }));
  for (const width of [1440, 1000]) for (const [screen, name] of [['results', 'value'], ['Grid health', 'health-report'], ['network', 'lists']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://mockup.test/?screen=${encodeURIComponent(screen)}&mode=novice&theme=light`);
    await page.screenshot({ path: `${process.env.LOOK24_SHOTS}/${name}-${width}-light-mockup.png`, fullPage: true });
  }
});
