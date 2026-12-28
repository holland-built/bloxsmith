import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, installBaselineWorld, quietOverview } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// New look, step 23: Morning review counts by Overview's own rules, says what is
// new against a named earlier reading, and copies and prints every line.
// Incidents leads with the suggested action and never hides an open one silently.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const answer = (page: Page) => page.locator('[data-morning-answer]');
const fresh = (page: Page) => page.locator('[data-morning-new]');
const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);
const KEY = 'bx:morning:baseline-tenant/-';
const DAY = 86_400_000;
const QUIET_SEC = { events: [], counts: { critical: 0, high: 0, medium: 0, low: 0 }, blocked: 0, logged: 0, total: 0, availability: 'ok', counted: 0, returned: 0, truncated: false, complete: true };
const quiet = () => {
  const d = dataPayload();
  return { ...d, hosts: d.hosts.slice(0, 1), subnets: d.subnets.slice(0, 1), zones: d.zones.slice(0, 1), _totals: { ...d._totals, hosts: 1, subnets: 1, subnetsCrit: 0, subnetsWarn: 0 } };
};
const yesterday = (read: object) => JSON.stringify({ today: { day: '2025-12-31', read }, before: null });
const at = FIXED_NOW.getTime() - DAY;

test('All clear in the morning follows Overview: only what was read, whole and fresh', async ({ page }) => {
  await installBaselineWorld(page);
  await quietOverview(page);
  let data: unknown = quiet();
  let sec: unknown = QUIET_SEC;
  await page.route('**/api/data*', (r) => json(r, data));
  await page.route('**/api/hub/security*', (r) => json(r, sec));
  await page.goto('/#daily');
  await expect(answer(page)).toHaveText('Nothing found in hosts, networks, DNS zones and the last hour of security events', SLOW);
  await expect(page.locator('.dy-answer').getByText(/all clear/i)).toHaveCount(0);
  await expect(page.locator('.dy-answer').getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '#overview');

  sec = { ...QUIET_SEC, truncated: true, complete: false, counted: 50, returned: 50, total: 900 };
  await page.reload();
  await expect(answer(page)).toHaveText('Nothing found so far, but not everything could be checked', SLOW);
  await expect(page.locator('[data-morning-note]').filter({ hasText: 'Security' }).first()).toBeVisible();

  sec = QUIET_SEC;
  data = { ...quiet(), _meta: { ...quiet()._meta, zones: 'error' } };
  await page.reload();
  await expect(page.locator('[data-morning-note]')).toContainText(['DNS zones could not all be read.'], SLOW);
  await expect(answer(page)).toHaveAttribute('data-morning-answer', 'unsure');
});

const paper = (page: Page) => page.locator('.dy-paper li');
const browserPrint = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); });

test("the browser's own print says only that it is still checking until both readings are in", async ({ page }) => {
  await installBaselineWorld(page);
  await quietOverview(page);
  const release: Record<string, () => void> = {};
  for (const [name, body] of [['data', quiet()], ['hub/security', QUIET_SEC]] as const) {
    const open = new Promise<void>((done) => { release[name] = done; });
    await page.route(`**/api/${name}*`, async (r) => { await open; await json(r, body).catch(() => {}); });
  }
  await page.goto('/#daily');
  await expect(answer(page)).toHaveText('Checking…', SLOW);
  const WAIT = ['Still checking. Print again when the page has loaded.'];
  await browserPrint(page);
  await expect(paper(page)).toHaveText(WAIT);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  release.data();
  await expect(panel(page, 'daily-open-issues').locator('[data-daily-tile]')).toHaveCount(3, SLOW);
  await browserPrint(page);
  await expect(paper(page)).toHaveText(WAIT);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  release['hub/security']();
  await expect(answer(page)).toContainText('Nothing found in hosts', SLOW);
  await browserPrint(page);
  await expect(paper(page).filter({ hasText: 'All hosts online' })).toHaveCount(1);
});

test('an empty list speaks only for what was loaded, on screen and on paper', async ({ page }) => {
  await installBaselineWorld(page);
  await quietOverview(page);
  let data: any = { ...quiet(), _cut: { zones: 5000 } };
  data._totals = { ...data._totals, hosts: 1200 };
  await page.route('**/api/data*', (r) => json(r, data));
  await page.route('**/api/hub/security*', (r) => json(r, QUIET_SEC));
  await page.goto('/#daily');
  const hosts = panel(page, 'daily-hosts-attention');
  const zones = panel(page, 'daily-dns-zone-issues');
  await expect(hosts).toContainText('None offline among the 1 loaded of 1,200', SLOW);
  await expect(zones).toContainText('None with issues among the first 5,000 zones');
  await expect(page.locator('[data-daily-tile="zones"]')).toContainText('Partly checked');
  await expect(page.locator('[data-morning-note]').filter({ hasText: 'DNS zones: only the first 5,000 were read.' })).toHaveCount(1);
  await expect(answer(page)).toHaveText('Nothing found so far, but not everything could be checked');
  await browserPrint(page);
  await expect(paper(page).filter({ hasText: /^None offline among the 1 loaded of 1,200$/ })).toHaveCount(1);
  await expect(paper(page).filter({ hasText: /All hosts online|No DNS zone issues/ })).toHaveCount(0);

  data = { ...quiet(), hosts: [], zones: [], _totals: { ...quiet()._totals, hosts: 0 } };
  await page.reload();
  await expect(hosts).toContainText('No hosts found', SLOW);
  await expect(zones).toContainText('No DNS zones found');
  await expect(page.getByText('All hosts online')).toHaveCount(0);
});

test('a count that was not read in full is unavailable, never None found', async ({ page }) => {
  await installBaselineWorld(page);
  const { subnetsCrit: _c, ...totals } = quiet()._totals as any;
  await page.route('**/api/data*', (r) => json(r, { ...quiet(), _totals: { ...totals, degraded: true } }));
  await page.goto('/#daily');
  const tile = page.locator('[data-daily-tile="subnets"]');
  await expect(tile).toContainText('unavailable', SLOW);
  await expect(tile).not.toContainText(/None found|0/);
  await expect(page.locator('[data-daily-tile="hosts"]')).not.toContainText('unavailable');
});

test('a failed refresh marks the counts and the security numbers as old too, on screen and on paper', async ({ page }) => {
  await installBaselineWorld(page);
  let down = false;
  await page.route('**/api/data*', (r) => (down ? json(r, {}, 500) : json(r, dataPayload())));
  await page.route('**/api/hub/security*', (r) => (down ? json(r, {}, 500) : json(r, { ...QUIET_SEC, counts: { critical: 1, high: 0, medium: 0, low: 0 } })));
  await page.clock.install({ time: FIXED_NOW });
  await page.goto('/#daily');
  await expect(answer(page)).toContainText('to look at', SLOW);
  await expect(page.getByText('The last refresh failed.')).toHaveCount(0);
  down = true;
  await page.clock.runFor(61_000); // past the next read of each
  for (const id of ['daily-open-issues', 'daily-security-today']) await expect(panel(page, id)).toContainText('The last refresh failed. These numbers are from the previous read.', SLOW);
  await browserPrint(page);
  await expect(paper(page).filter({ hasText: 'From an earlier read: the last refresh failed' })).toHaveCount(5);
});

test('an answer marked ok without its counts is not four zeros', async ({ page }) => {
  await installBaselineWorld(page);
  await quietOverview(page);
  await page.route('**/api/data*', (r) => json(r, quiet()));
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', events: [] }));
  await page.goto('/#daily');
  await expect(panel(page, 'daily-security-today')).toContainText("Couldn't load Threat information", SLOW);
  await expect(answer(page)).toHaveAttribute('data-morning-answer', 'unsure');
});

test('a refused reading says so and points to Settings, with no second try', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/data*', (r) => json(r, quiet()));
  await page.route('**/api/hub/security*', (r) => json(r, { error: 'forbidden' }, 403));
  await page.goto('/#daily');
  await expect(page.locator('[data-morning-note]')).toContainText(['Security: this account is not allowed to read it.'], SLOW);
  await expect(page.locator('.dy-answer').getByRole('button')).toHaveCount(1);
  await page.locator('.dy-answer').getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByRole('dialog').first()).toBeVisible();
});

test('what was found is listed first, and each line opens its page', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#daily');
  await expect(answer(page)).toHaveText(/^\d things to look at$/, SLOW);
  await expect(page.locator('[data-morning-problem]')).toHaveCount(Number((await answer(page).textContent())!.split(' ')[0]));
  // The lines are Overview's own: the host that is not online opens its page.
  const host = page.locator('[data-morning-problem] a', { hasText: 'baseline-host-c' });
  for (let i = 0; i < 2; i++) {
    await host.click();
    await expect(page).toHaveURL(/#dossier\?kind=server&q=baseline-host-c/);
    await page.goBack();
    await expect(host).toBeVisible(SLOW);
  }
});

test('new since yesterday names the reading it compares with, and the first day says there is none', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#daily');
  await expect(fresh(page)).toContainText('Nothing to compare with yet', SLOW);
  await expect(fresh(page)).not.toContainText(/none new/i);

  // Yesterday only the zone was wrong, so the host and the network are new.
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, yesterday({ hosts: { at, ids: [] }, networks: { at, ids: [] }, zones: { at, ids: ['dns/auth_zone/baseline-2'] } })]);
  await page.reload();
  await expect(fresh(page)).toContainText('New since yesterday', SLOW);
  await expect(fresh(page)).toContainText('Compared with');
  await expect(fresh(page)).toContainText('Dec 31');
  await expect(page.locator('[data-new-kind="hosts"]')).toContainText('1 new');
  await expect(page.locator('[data-new-kind="hosts"]')).toContainText('baseline-host-c');
  await expect(page.locator('[data-new-kind="networks"]')).toContainText('10.30.0.0/24');
  await expect(page.locator('[data-new-kind="zones"]')).toContainText('None new');
});

test('another account has its own yesterday', async ({ page }) => {
  await installBaselineWorld(page);
  await page.addInitScript(([v]) => localStorage.setItem('bx:morning:other-tenant/-', v), [yesterday({ hosts: { at, ids: [] } })]);
  await page.goto('/#daily');
  await expect(fresh(page)).toContainText('Nothing to compare with yet', SLOW);
});

test("rows read for the account before a switch are never compared or kept under the new account's name", async ({ page }) => {
  await installBaselineWorld(page);
  await page.clock.install({ time: FIXED_NOW });
  let held = false;
  let go = () => {};
  const free = new Promise<void>((done) => { go = done; });
  await page.route('**/api/data*', async (r) => { if (held) await free; await json(r, held ? quiet() : dataPayload()).catch(() => {}); });
  let account = 'baseline-tenant/-';
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: account, label: 'An account', writable: true }));
  await page.goto('/#daily');
  await expect(fresh(page)).toContainText('Nothing to compare with yet', SLOW);
  const kept = () => page.evaluate(() => localStorage.getItem('bx:morning:other-tenant/-'));
  held = true;
  account = 'other-tenant/-';
  const named = page.waitForResponse('**/api/vault/write-target*');
  await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: 'other-tenant' })));
  await named;
  await expect(answer(page)).toHaveText('Checking…');
  await expect(fresh(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await kept()).toBeNull();
  // Its own rows are kept once they arrive, at the next read.
  go();
  await page.clock.runFor(31_000);
  await expect.poll(kept, SLOW).not.toBeNull();
  expect(JSON.parse((await kept())!).today.read.hosts.ids).toEqual([]);
});

test('an account that cannot be named gets a line why, and nothing is kept', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: false }));
  await page.goto('/#daily');
  await expect(fresh(page)).toContainText('Not compared: Bloxsmith could not tell which Infoblox account this is.', SLOW);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bx:morning:')))).toEqual([]);
});

test('a failed reading the next day says Not compared and saves nothing over yesterday', async ({ page }) => {
  await installBaselineWorld(page);
  const v = yesterday({ hosts: { at, ids: [] }, networks: { at, ids: [] }, zones: { at, ids: [] } });
  await page.addInitScript(([k, s]) => localStorage.setItem(k, s), [KEY, v]);
  await page.route('**/api/data*', (r) => json(r, {}, 500));
  await page.goto('/#daily');
  await expect(fresh(page)).toContainText('Not compared. The last full reading in this browser is from', SLOW);
  await expect(fresh(page)).toContainText('Dec 31');
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(v);
});

test('Copy and Print keep every line, and opening, copying and printing send nothing', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).copied = t; } } });
    window.print = () => { (window as any).printed = true; window.dispatchEvent(new Event('beforeprint')); };
  });
  await installBaselineWorld(page);
  const d = dataPayload();
  const zones = Array.from({ length: 14 }, (_, i) => ({ id: `z${i}`, fqdn: `zone-${i}.example.`, issues: ['High Neg-TTL'] }));
  const hosts = Array.from({ length: 13 }, (_, i) => ({ id: `h${i}`, name: `host-${i}`, ip: `10.0.0.${i}`, status: 'offline', type: 'onprem' }));
  await page.route('**/api/data*', (r) => json(r, { ...d, zones, hosts, _totals: { ...d._totals, hosts: 13 } }));
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) sent.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.goto('/#daily');
  await expect(answer(page)).toContainText('to look at', SLOW);
  await expect(panel(page, 'daily-dns-zone-issues').locator('tbody tr')).toHaveCount(12);
  expect(sent.filter((s) => !s.startsWith('GET'))).toEqual([]);
  const before = sent.length;

  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied.')).toBeVisible();
  const text: string = await page.evaluate(() => (window as any).copied);
  for (const row of [...zones.map((z) => z.fqdn), ...hosts.map((h) => `${h.name}:`), 'Networks: 1 of 3 90% full or more', 'Hosts: 13 of 13 not online', 'Critical:', 'Logged:', 'Nothing to compare with yet']) expect(text).toContain(row);

  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.dy-paper');
  await expect(paper).toBeVisible();
  await expect(paper.locator('li')).toHaveText(text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)));
  await expect(page.locator('.dy-answer')).toBeHidden();
  expect(sent.slice(before).filter((s) => !s.startsWith('GET'))).toEqual([]);
  // The review now opens inside Overview, whose own board reads these once.
  // The review adds no read of its own, and Copy and Print read none of them.
  // By the paths the app asks for: /api/csp/license-alerts and /api/csp/licence-use.
  const BOARD = /\/api\/(?:incidents|hub\/health|csp\/dns-health|csp\/licen[cs]e)/;
  const board = sent.filter((s) => BOARD.test(s));
  expect(board.some((s) => s.includes('licen')), 'the license read is one of those watched').toBe(true);
  expect(new Set(board).size, board.join(', ')).toBe(board.length);
  expect(sent.slice(before).filter((s) => BOARD.test(s))).toEqual([]);
});

// Overview reads the inventory; the review inside it can be opened much later.
// What it prints and keeps is the time of that reading, not of the opening.
test('a reading from before midnight, opened after it, keeps its own time and day', async ({ page }) => {
  await page.addInitScript(() => {
    // Automatic refresh off, so Overview's only reading is the one from before
    // midnight. (The header's own connection check still reads; it is not this page's.)
    localStorage.setItem('refreshEvery', 'off');
    (window as any).copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).copied = t; } } });
  });
  await installBaselineWorld(page);
  const READ = Date.parse('2026-01-01T23:59:00Z');
  await page.clock.install({ time: READ });
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toContainText(/Checked .*3 servers/, SLOW);
  await page.clock.runFor(120_000); // 12:01 AM the next day
  expect(new Date(await page.evaluate(() => Date.now())).toISOString().slice(0, 16)).toBe('2026-01-02T00:01');

  await page.locator('.ov-fold summary', { hasText: /^Morning review/ }).click();
  await expect(fresh(page)).toContainText('Nothing to compare with yet', SLOW);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied.')).toBeVisible();
  const text: string = await page.evaluate(() => (window as any).copied);
  // Soft, so a wrong time on the page and a wrong day in what is kept are both reported.
  expect.soft(text).toMatch(/Inventory read Jan 1, .*11:59\sPM/);
  expect.soft(text).not.toMatch(/12:0\d\sAM/);

  const kept = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY))!);
  expect(kept.today.day).toBe('2026-01-01');
  for (const kind of ['hosts', 'networks', 'zones']) {
    expect(kept.today.read[kind].at, kind).toBeGreaterThanOrEqual(READ);
    expect(kept.today.read[kind].at, kind).toBeLessThan(READ + 60_000);
  }
});

const SIG = (n: number, over: object = {}) => ({ category: 'dns-ttl-anomaly', entity_id: `dns/auth_zone/s${n}`, entity_type: 'zone', severity: 'warn', message: `zone-${n}.example: TTL too low`, detected_at: FIXED_NOW.getTime() / 1000 - n * 3600, ...over });

test('a filter on Incidents says how many open ones it hides, and Show all brings them back', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents*', (r) => json(r, { incidents: [], signals: [SIG(1), SIG(2), SIG(3, { severity: 'crit' })], signals_total: 3, signals_truncated: false, signals_degraded: false, _meta: {} }));
  await page.goto('/#incidents');
  const triage = panel(page, 'incidents-triage');
  await expect(triage.locator('tbody tr')).toHaveCount(3, SLOW);
  await expect(page.locator('[data-hidden-incidents]')).toHaveCount(0);
  await panel(page, 'incidents-severity').getByRole('button', { name: /^Critical/ }).click();
  await expect(triage.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('[data-hidden-incidents]')).toContainText('2 open incidents are hidden by the filter.');
  await triage.getByLabel('Filter incidents').fill('nothing like this');
  await expect(page.locator('[data-hidden-incidents]')).toContainText('No incidents match. 3 open incidents are hidden by the filter.');
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(triage.locator('tbody tr')).toHaveCount(3);
  await expect(triage.getByLabel('Filter incidents')).toHaveValue('');
});

test('a check that could not finish shows no zero for a severity, and says the counts are not known', async ({ page }) => {
  await installBaselineWorld(page);
  let signals: object[] = [];
  await page.route('**/api/incidents*', (r) => json(r, { incidents: [], signals, signals_total: signals.length, signals_truncated: false, signals_degraded: true, _meta: { subnets: 'error' } }));
  await page.goto('/#incidents');
  const tiles = panel(page, 'incidents-severity');
  await expect(tiles).toContainText('Counts not known: a check could not finish.', SLOW);
  await expect(tiles.locator('.inc-num')).toHaveText(['—', '—', '—', '—']);
  signals = [SIG(1)];
  await page.reload();
  await expect(tiles.locator('.inc-num')).toHaveText(['—', '—', '1', '—'], SLOW);
  await expect(tiles).toContainText('Counts not known in full: a check could not finish.');
  await expect(panel(page, 'incidents-triage')).toContainText('Not everything could be checked: could not read subnets. Some incidents may be missing.');
});

test('over a capped list the hidden count says it counts the loaded incidents, in everyday words', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/incidents*', (r) => json(r, { incidents: [{ category: 'dns-ttl-anomaly', count: 40, severity: 'warn' }], signals: [SIG(1), SIG(2), SIG(3, { severity: 'crit' })], signals_total: 40, signals_truncated: true, signals_degraded: false, _meta: {} }));
  await page.goto('/#incidents');
  await panel(page, 'incidents-severity').getByRole('button', { name: /^Critical/ }).click(SLOW);
  await expect(page.locator('[data-hidden-incidents]')).toContainText('2 of the 3 loaded incidents are hidden by the filter.');
  const list = panel(page, 'incidents-triage');
  await expect(list).toContainText('Showing 3 of 40 incidents. Filter to narrow.');
  await expect(list.getByRole('heading', { name: 'Open incidents' })).toBeVisible();
  await expect(panel(page, 'incidents-severity')).toContainText('Counted from the incidents listed below. There are more.');
  for (const id of ['incidents-triage', 'incidents-severity']) await expect(panel(page, id)).not.toContainText(/triage|signals/i);
});

test('status, priority and owner are words, and what Infoblox did not say is not made up', async ({ page }) => {
  await installBaselineWorld(page);
  const action = { id: 'a1', title: 'Odd one', status: 'active', type: 'investigation', last_activity: FIXED_NOW.toISOString() };
  await page.route('**/api/actions', (r) => json(r, { success: true, availability: 'ok', actions: [action] }));
  await page.route('**/api/actions/a1', (r) => json(r, { action }));
  await page.goto('/#incidents');
  const queue = panel(page, 'incidents-soc-queue');
  await expect(queue.getByRole('columnheader', { name: 'Priority' })).toBeVisible(SLOW);
  await expect(queue.locator('tbody tr')).toContainText('Not recorded');
  await expect(queue.locator('tbody tr')).toContainText('Open');
  await queue.getByRole('button', { name: 'Odd one' }).click();
  const facts = page.locator('[data-action-facts]');
  await expect(facts).toContainText(/Status\s*Open/);
  await expect(facts).toContainText(/Priority\s*Not recorded/);
  await expect(facts).toContainText(/Owner\s*Not recorded by Infoblox/);
});

test('Resolve and Reopen still ask first and send nothing on Cancel', async ({ page }) => {
  await installBaselineWorld(page);
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/api/actions/')) posts.push(r.url()); });
  await page.goto('/#incidents');
  for (const [id, verb] of [['baseline-action-1', 'Resolve'], ['baseline-action-2', 'Reopen']]) {
    await expect(page.locator(`[data-action-status="${id}"]`)).toBeEnabled(SLOW);
    await page.locator(`[data-action-status="${id}"]`).click();
    const ask = page.getByRole('dialog', { name: `${verb} this incident?` });
    await expect(ask).toBeVisible();
    await expect(ask.getByRole('button', { name: `${verb} this incident` })).toBeVisible();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
  }
  expect(posts).toEqual([]);
});


for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    const WIDTHS = [1440, 1024];
    const height = 900;
    test.use({ viewport: { width: WIDTHS[0], height } });
    test('both pages fit at every width', async ({ page }) => {
      await page.addInitScript(([t, k, v]) => { localStorage.setItem('theme', t); localStorage.setItem(k, v); }, [theme, KEY, yesterday({ hosts: { at, ids: [] }, networks: { at, ids: [] }, zones: { at, ids: [] } })]);
      await installBaselineWorld(page);
      for (const hash of ['incidents', 'daily']) await test.step(hash, async () => {
        await page.goto(`/#${hash}`);
        await expect(page.locator('[data-panel-id] tbody tr').first()).toBeVisible(SLOW);
        if (hash === 'daily') await expect(page.locator('.dy-answer')).toBeVisible(SLOW);
        for (const width of WIDTHS) {
          await resizeTo(page, width, height);
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} wide`).toBeLessThanOrEqual(width);
        }
      });
      if (!process.env.LOOK23_SHOTS) return;
      for (const width of WIDTHS) for (const hash of ['daily', 'incidents']) {
        await resizeTo(page, width, height);
        await page.goto(`/#${hash}`);
        await expect(page.locator('[data-panel-id] tbody tr').first()).toBeVisible(SLOW);
        await page.screenshot({ path: `${process.env.LOOK23_SHOTS}/${hash === 'daily' ? 'morning' : hash}-${width}-${theme}.png`, fullPage: true });
      }
    });
  });
}
