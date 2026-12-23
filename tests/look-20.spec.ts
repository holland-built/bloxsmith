import { test, expect, openMore, showEveryPanel } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { pickOption } from './pick-option';
import { nextStep, pickNetwork, wizard } from './wizard-helpers';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// All changes opens on who changed something yesterday, and Automation lists
// what was made, each job with its check of what would be removed (2026-12-13, step 20). The number on each
// test is its check in the step's list; letters are the shared list checks. The
// days, counts and words are also pinned in ui/src/lib/yesterday.test.js and
// latestJob.test.js. Every answer is made up.

// Midnight in New York is 05:00 UTC, so a day cut in UTC would fail here. It is
// 7:00 AM there on January 1, 2026.
test.use({ timezoneId: 'America/New_York', locale: 'en-US', view: 'novice' });

const HERE = 'baseline-tenant/-';
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
type Change = { id: string; ts: string; user: string; who_kind: string; resource: string; action: string; result: string; who_role: string };
const change = (id: string, ts: string, more: Partial<Change> = {}): Change =>
  ({ id, ts, user: 'sync.robot', who_kind: 'service', resource: 'addressservice', action: 'UPDATE', result: 'success', who_role: 'ib-admin', ...more });
const SAM = change('sam', '2025-12-31T14:20:00Z', { user: 'sam.rivera', who_kind: 'user', resource: 'auth_zone' });
const DAY = [
  change('late', '2026-01-01T04:59:00Z'),
  change('nobody', '2025-12-31T22:00:00Z', { user: '', who_kind: 'other', resource: 'dnsrecord' }),
  change('refused', '2025-12-31T20:00:00Z', { user: 'lee.moss@example.com', who_kind: 'person', action: 'DELETE', result: 'failure', resource: 'subnetservice' }),
  SAM,
  change('early', '2025-12-31T05:00:00Z'),
  // One second either side of the day: neither is yesterday.
  change('before', '2025-12-31T04:59:59Z', { user: 'too.early' }),
  change('after', '2026-01-01T05:00:00Z', { user: 'too.late' }),
];
const answer = (rows: Change[], more = {}) => ({ status: 'ok', truncated: false, count: rows.length, rows, ...more });
const J1 = { id: 'j1', title: 'Network demo-aws', created: '2025-12-31T12:00:00Z', tenant: HERE, status: 'built',
  objects: [{ kind: 'subnet', id: 's/1', label: '10.251.0.0/24', state: 'created' }, { kind: 'address', id: 'a/1', label: '10.251.0.5', state: 'created' }] };

type World = { day?: (kind: string, r: Route) => unknown; rolling?: Change[]; runs?: unknown; now?: Date | string };
let reads: URL[] = [];
let writes: { path: string; body: unknown }[] = [];
async function world(page: Page, w: World = {}) {
  reads = []; writes = [];
  await installBaselineWorld(page);
  if (w.now) await page.clock.setFixedTime(w.now);
  await page.route('**/api/csp-audit?*', async (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (!q.get('until')) return json(r, answer(w.rolling ?? [change('now', '2026-01-01T11:00:00Z')]));
    const out = w.day ? await w.day(q.get('kind') ?? '', r) : answer(DAY);
    return out === undefined ? undefined : json(r, out);
  });
  await page.route('**/api/desk/runs*', (r) => json(r, w.runs ?? { tenant: HERE, runs: [J1] }));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    if (r.method() === 'GET') reads.push(u); else writes.push({ path: u.pathname, body: r.postDataJSON() });
  });
}
const dayReads = () => reads.filter((u) => u.searchParams.get('until'));
const day = (page: Page) => page.locator('[data-yesterday]');
const rows = (page: Page) => day(page).locator('[data-ev-row]');
const detail = (page: Page) => day(page).getByRole('region', { name: / details$/ });
const gaps = (page: Page) => day(page).locator('[data-yesterday-gaps]');
const press = (page: Page, name: string) => page.getByRole('group', { name: 'Which changes' }).getByRole('button', { name, exact: true }).click();
// Whole jobs are lines of the Automation table, each with an Undo of its own.
const job = (page: Page, id = 'j1') => page.locator(`[data-made-list] [data-run="${id}"]`);
const single = (page: Page, run: string) => page.locator(`[data-made-list] [data-made-item^="${run}:"]`);
const empty = (page: Page, run: string) => page.locator(`[data-made-list] [data-made-item="job:${run}"]`);
const undo = (page: Page, id = 'j1') => job(page, id).getByRole('button', { name: /^Undo / });
const plan = (page: Page) => page.locator('[data-remove-plan]');
// Overview and DNS list the parts in the header's "…" menu; other pages in the top bar.
const part = async (page: Page, name: string) => {
  await expect(async () => {
    await openMore(page);
    const calm = await page.locator('.calm-top').count();
    await page.getByRole('navigation', { name: calm ? 'All parts' : 'Parts' }).getByRole('link', { name, exact: true }).click({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
};
// "All changes" became History, which now holds the changes and the audit log.
const sub = (page: Page, name: string) => page.locator('.frame-sub').getByRole('link', { name, exact: true }).click();
const again = (page: Page) => page.getByRole('button', { name: 'Refresh now' }).first().click();
const view = (page: Page, name: 'Novice' | 'Advanced') => showEveryPanel(page, name === 'Advanced');
const openYesterday = async (page: Page) => { await page.goto('/#changes?day=yesterday'); await expect(rows(page).first()).toBeVisible({ timeout: 20_000 }); };
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('4: task 8, the person behind 500 newer changes is three presses from Overview', async ({ page }) => {
  const newer = Array.from({ length: 500 }, (_, i) => change(`t${i}`, new Date(FIXED_NOW.getTime() - i * 60_000).toISOString()));
  // Yesterday alone is also past the limit: the newest 500 hold no person.
  const busy = Array.from({ length: 500 }, (_, i) => change(`y${i}`, new Date(Date.parse('2026-01-01T04:59:00Z') - i * 30_000).toISOString()));
  await world(page, { rolling: newer, day: (kind) => (kind === 'people' ? answer([SAM]) : answer(busy, { truncated: true })) });
  await page.goto('/#overview');
  await part(page, 'Automation');
  await sub(page, 'History');
  await press(page, 'Yesterday');
  await expect(rows(page).first()).toContainText('Changed a DNS zone');
  await expect(rows(page).first()).toContainText('sam.rivera · Infoblox Portal');
  await expect(rows(page).first()).toContainText('9:20 AM');
  await expect(detail(page)).toContainText('Dec 31, 2025, 9:20:00 AM EST');
  await expect(detail(page)).toContainText('A change made through Bloxsmith can also be listed here.');
  // What was left out is said, with the count of what is here.
  await expect(gaps(page)).toContainText('Every change by people is here. Automatic changes before');
  await expect(day(page)).toContainText('1 by people · 500 automatic');
});

test('4, 6: task 6, Undo is two presses, sends a dry check only, and nothing is deleted until confirmed once', async ({ page }) => {
  await world(page);
  let gone = false;
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: [gone ? { ...J1, status: 'removed', objects: J1.objects.map((o) => ({ ...o, state: 'removed' })) } : J1] }));
  await page.route('**/api/desk/remove', async (r) => {
    if (r.request().postDataJSON().dry) return json(r, { dry_run: true, would_remove: J1.objects.map(({ id, label }) => ({ id, label, exists: true })) });
    await new Promise((go) => setTimeout(go, 300));
    gone = true;
    return json(r, { ok: true });
  });
  await page.goto('/#overview');
  await part(page, 'Automation');
  await expect(job(page)).toContainText('Network demo-aws');
  await undo(page).click();
  await expect(plan(page)).toContainText('10.251.0.0/24');
  await expect(plan(page)).toContainText('10.251.0.5');
  await expect(plan(page)).toContainText(/Made by Bloxsmith on .+ Safe to delete\./);
  await shoot(page, 'removal-check');
  expect(writes).toEqual([{ path: '/api/desk/remove', body: { run: 'j1', dry: true } }]);
  // Cancel sends nothing, and gives the keyboard back.
  await plan(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(plan(page)).toHaveCount(0);
  await expect(undo(page)).toBeFocused();
  expect(writes).toHaveLength(1);
  // The second stage, double-clicked, goes once and names only what was checked.
  await undo(page).click();
  await plan(page).getByRole('button', { name: 'Make these 2 changes' }).dblclick();
  // Going to another page while it is being sent does not lose the answer.
  await sub(page, 'History');
  await expect(page.getByRole('group', { name: 'Which changes' })).toBeVisible();
  await sub(page, 'Made in Bloxsmith');
  await expect(page.getByText('Nothing made in Bloxsmith is still there.')).toBeVisible();
  await expect(job(page)).toHaveCount(0);
  expect(writes.slice(2)).toEqual([{ path: '/api/desk/remove', body: { run: 'j1', dry: false, ids: ['s/1', 'a/1'] } }]);
});

test('6: a removal Infoblox refused says so and keeps the job', async ({ page }) => {
  await world(page);
  await page.route('**/api/desk/remove', (r) => (r.request().postDataJSON().dry
    ? json(r, { would_remove: [{ id: 's/1', label: '10.251.0.0/24', exists: true }] })
    : json(r, { ok: false, error: 'This was made on another account, so nothing was removed.' }, 409)));
  await page.goto('/#made');
  await undo(page).click();
  await plan(page).getByRole('button', { name: 'Make this change' }).click();
  await expect(job(page)).toContainText('This was made on another account, so nothing was removed.');
  await expect(undo(page)).toBeVisible();
});

test('6: only a job of the account in use can be undone, and look only keeps the last button off', async ({ page }) => {
  await world(page, { runs: { tenant: HERE, runs: [{ ...J1, id: 'other', title: 'Not yours', tenant: 'second/-', created: '2026-01-01T10:00:00Z' }, J1] } });
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: HERE, label: 'Baseline Tenant', writable: false }));
  await page.route('**/api/desk/remove', (r) => json(r, { would_remove: [{ id: 's/1', label: '10.251.0.0/24', exists: true }] }));
  await page.goto('/#made');
  await expect(job(page, 'other')).toContainText('Made on another account');
  await expect(undo(page, 'other')).toHaveCount(0);
  await undo(page).click();
  await expect(plan(page).getByRole('button', { name: 'Make this change' })).toBeDisabled();
});

test('6, 9: a single change is undone with its own check', async ({ page }) => {
  const ip = { id: 'ip1', title: 'IP address for printer', source: 'address', created: '2026-01-01T11:50:00Z', tenant: HERE, status: 'built',
    objects: [{ kind: 'address', id: 'a/7', label: '10.30.1.7', state: 'created' }] };
  await world(page, { runs: { tenant: HERE, runs: [ip, J1] } });
  await page.route('**/api/made/delete', (r) => json(r, { ok: true, dry_run: true, kind: 'address', id: 'a/7', label: '10.30.1.7', gone: false, blocked: '', changed: false, confirm: 'c', made: true, made_on: ip.created }));
  await page.goto('/#made');
  await expect(page.locator('[data-made-list] tbody tr:not(.calm-group)').first()).toContainText('10.30.1.7');
  await single(page, 'ip1').getByRole('button', { name: 'Undo 10.30.1.7' }).click();
  await expect(single(page, 'ip1')).toContainText(/Made by Bloxsmith on .+ Safe to delete\./);
  expect(writes).toEqual([{ path: '/api/made/delete', body: { kind: 'address', id: 'a/7', dry: true } }]);
});

// Reserve an IP needs its own answers; the job it makes is then in the record.
test('9: the real Open history link, after a finished job, shows that job first', async ({ page }) => {
  await world(page, { runs: { tenant: HERE, runs: [J1] } });
  const NET = 'ipam/subnet/printers';
  await page.route('**/api/vault/status*', (r) => json(r, { vaultMode: false, ready: true, active: HERE, tenants: [] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/hq', name: 'Head office', yours: false }, { id: 'ipam/ip_space/branch', name: 'Branch offices', yours: false }] }));
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [{ id: 'ipam/address_block/b', address: '10.0.0.0', cidr: 16, name: 'branches' }] }));
  await page.route('**/api/ipam/subnets*', (r) => json(r, { subnets: [{ id: NET, address: '10.0.42.0', cidr: 24, name: 'printers', utilization: { free: 200 } }] }));
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [], zones: [] }));
  let made = false;
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: made ? [{ id: 'new', title: 'IP address', source: 'address', created: '2026-01-01T11:59:59Z', tenant: HERE, status: 'built',
    objects: [{ kind: 'address', id: 'a/9', label: '10.0.42.7', state: 'created' }] }, J1] : [J1] }));
  await page.route('**/api/selfservice/allocate', (r) => {
    const { dry } = r.request().postDataJSON();
    if (!dry) made = true;
    return json(r, { ok: true, dry_run: dry, addresses: [{ address: '10.0.42.7' }] });
  });
  await page.goto('/#automate?job=ip');
  const box = wizard(page);
  await pickNetwork(box, 'ipam/ip_space/branch', NET);
  await nextStep(box, 4, 'Check what will be made');
  await box.locator('.wizard-nav').getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expect(box.locator('.ip-got')).toHaveText('10.0.42.7');
  await box.getByRole('link', { name: 'Open history' }).click();
  await expect(page.locator('main h1').first()).toHaveText('Automation');
  const first = page.locator('[data-made-item]').first();
  await expect(first).toContainText('10.0.42.7');
  await expect(first).toBeInViewport();
});

const shoot = async (page: Page, name: string) => { if (process.env.LOOK20_SHOTS) await page.screenshot({ path: `${process.env.LOOK20_SHOTS}/${name}-1440-light-novice.png`, fullPage: true }); };

test('review 1: a change still running says so and offers no Undo, and the finished one below keeps its own', async ({ page }) => {
  const copy = { id: 'copy', title: 'Copy corp.example', source: 'dns', created: '2026-01-01T11:58:00Z', tenant: HERE, status: 'building', note: 'About 300 records.', objects: [{ kind: 'dns_zone', id: 'z/1', label: 'corp.example', state: 'created' }] };
  let now: object = copy;
  await world(page);
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: [now, J1] }));
  await page.goto('/#made');
  await expect(single(page, 'copy')).toContainText('corp.example');
  await expect(single(page, 'copy')).toContainText('About 300 records.');
  await expect(single(page, 'copy')).toContainText('Undo comes when it ends');
  await expect(single(page, 'copy').getByRole('button')).toHaveCount(0);
  await expect(undo(page)).toBeEnabled();
  await shoot(page, 'running-job');
  // It stopped part way: what happened is said, and what it did make can go.
  now = { ...copy, status: 'failed', error: 'The destination stopped answering.' };
  await again(page);
  await expect(single(page, 'copy')).toContainText('The destination stopped answering.');
  await expect(single(page, 'copy')).toContainText('About 300 records.');
  await expect(single(page, 'copy').getByRole('button', { name: 'Undo corp.example' })).toBeVisible();
});

test('review 1: a running job is not undone, whole or by its items, and nothing is called gone', async ({ page }) => {
  await world(page, { runs: { tenant: HERE, runs: [{ ...J1, id: 'bare', status: 'building', objects: [] }, { ...J1, status: 'building' }] } });
  await page.goto('/#made');
  await expect(empty(page, 'bare')).toContainText('Still running');
  await expect(empty(page, 'bare')).toContainText('Undo comes when it ends');
  await expect(job(page)).toContainText('Undo comes when it ends');
  await job(page).getByRole('button', { name: '2 items in Network demo-aws' }).click();
  await expect(single(page, 'j1')).toHaveCount(2);
  await expect(page.locator('[data-made-list]').getByRole('button', { name: /^Undo/ })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/is still there|Bloxsmith yet/);
});

const LOST = 'The record may have been made but Infoblox did not say which, so check the zone by hand.';
test('recheck 1: a job that ended with nothing recorded stays in the list and says what is not known', async ({ page }) => {
  let now: object = { id: 'dns', title: 'DNS name www.corp.example', created: '2026-01-01T11:59:00Z', tenant: HERE, status: 'building', objects: [] };
  await world(page);
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: [now] }));
  await page.goto('/#made');
  const line = empty(page, 'dns');
  await expect(line).toContainText('Still running');
  now = { ...now, status: 'failed', error: 'The answer could not be read.', note: LOST };
  await again(page);
  for (const words of ['DNS name www.corp.example', 'Did not finish', 'The answer could not be read.', LOST]) await expect(line).toContainText(words);
  await expect(page.locator('main')).not.toContainText('Nothing made in Bloxsmith');
  await shoot(page, 'ended-job');
  // Still there after another read, and after a look at another page.
  await again(page);
  await sub(page, 'History');
  await expect(page.getByRole('group', { name: 'Which changes' })).toBeVisible();
  await page.goBack();
  await expect(line).toContainText(LOST);
});

test('recheck 1: after an account switch a job of the first account is named as such and cannot be undone', async ({ page }) => {
  let reply: object = { tenant: HERE, runs: [J1] };
  await world(page);
  await page.route('**/api/desk/runs*', (r) => json(r, reply));
  await page.goto('/#made');
  await expect(undo(page)).toBeVisible();
  reply = { ...reply, tenant: 'second/-' };
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await again(page);
  await expect(job(page)).toContainText('Made on another account');
  await expect(undo(page)).toHaveCount(0);
});

test('recheck 1: jobs with no clear record are listed with the way to Activity, and one that was refused is not', async ({ page }) => {
  await world(page, { runs: { tenant: HERE, runs: ['a', 'b', 'c'].map((id) => ({ ...J1, id, status: 'failed', objects: [], ...(id === 'c' ? { error: 'create failed (status 409)' } : { note: LOST }) })) } });
  await page.goto('/#made');
  for (const id of ['a', 'b']) {
    await expect(empty(page, id)).toContainText('It ended without a clear record.');
    await expect(empty(page, id).getByRole('link', { name: 'Look in History' })).toHaveAttribute('href', '#audit');
  }
  await expect(empty(page, 'c')).toHaveCount(0);
});

test('review 2: a demo server still there is not called nothing made', async ({ page }) => {
  await world(page, { runs: { tenant: HERE, runs: [], older_demos: [{ change: 'd1', tenant: HERE, status: 'ready', created: J1.created }] } });
  await page.goto('/#made');
  await expect(page.locator('[data-older-demos]')).toContainText('Still running.');
  await expect(page.locator('main')).not.toContainText('Nothing made');
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: [], older_demos: [] }));
  await page.reload();
  await expect(page.locator('main')).toContainText('Nothing made in Bloxsmith yet.');
});

test('review 7: a Portal change says it may have been made through Bloxsmith', async ({ page }) => {
  await world(page);
  await openYesterday(page);
  await rows(page).filter({ hasText: 'sam.rivera' }).click();
  await expect(detail(page)).toContainText('A change made through Bloxsmith can also be listed here.');
});

for (const [what, reply, words] of [
  ['cut short', { status: 'ok', truncated: true, rows: [] }, 'Older changes by people not checked'],
  ['refused (CHG-07)', { status: 'error', permission_denied: true, rows: [] }, 'No permission to read changes by people'],
] as const) test(`review 5: a people read that was ${what} says so beside the days`, async ({ page }) => {
  await world(page);
  await page.route('**/api/csp-audit?kind=people*', (r) => json(r, reply));
  await page.goto('/#changes');
  await expect(page.locator('[data-changes-worth]')).toHaveText(words);
});

test('C: a newer job does not take the place of a check being read', async ({ page }) => {
  await world(page);
  let newer = false;
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: newer ? [{ ...J1, id: 'j2', title: 'Site second', created: '2026-01-01T11:59:00Z' }, J1] : [J1] }));
  await page.route('**/api/desk/remove', (r) => json(r, { would_remove: [{ id: 's/1', label: '10.251.0.0/24', exists: true }] }));
  await page.goto('/#made');
  await undo(page).click();
  await expect(plan(page)).toBeVisible();
  newer = true;
  await again(page);
  await expect(undo(page, 'j2')).toBeVisible();
  await expect(job(page).locator('[data-remove-plan]')).toContainText('10.251.0.0/24');
});

test('C: a refresh that fails, or comes back cut short, keeps the list being read', async ({ page }) => {
  let next: unknown = null;
  let free = () => {};
  await world(page, { day: async (kind) => (kind === 'people' ? (await new Promise<void>((go) => { free = go; }), answer([SAM])) : next ?? answer(DAY)) });
  await openYesterday(page);
  await rows(page).filter({ hasText: 'sam.rivera' }).click();
  next = { rows: [], count: 0, truncated: false, status: 'error' };
  await page.clock.setFixedTime('2026-01-01T12:30:00Z');
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect(day(page).locator('[data-ev-stale]')).toContainText("Couldn't refresh.");
  await expect(day(page)).toContainText('Read at 7:00 AM');
  await expect(rows(page)).toHaveCount(6);
  next = answer(DAY, { truncated: true });
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect.poll(() => dayReads().some((u) => u.searchParams.get('kind') === 'people')).toBe(true);
  await expect(rows(page)).toHaveCount(6);
  free();
  await expect(gaps(page)).toContainText('Every change by people is here.');
  await expect(detail(page)).toContainText('sam.rivera');
});

test('1, 2, 3: yesterday is midnight to midnight here, read only when pressed, and says who in words', async ({ page }) => {
  await world(page);
  await page.goto('/#changes');
  await expect(page.locator('[data-changes-group]').first()).toBeVisible();
  // The rolling list is its own thing, named for what it is.
  await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForLoadState('networkidle');
  expect(dayReads()).toEqual([]);
  expect(reads.filter((u) => u.pathname === '/api/csp-audit').map((u) => u.searchParams.get('kind'))).toEqual([null, 'people']);
  // Bloxsmith's own record belongs to yesterday's list, so it is read with that.
  expect(reads.filter((u) => u.pathname === '/api/desk/runs')).toHaveLength(0);
  await press(page, 'Yesterday');
  await expect(day(page).getByRole('heading', { name: 'Wednesday, December 31, 2025' })).toBeVisible();
  await expect(rows(page)).toHaveCount(6);
  // The whole day came in one answer, so people are not asked for again.
  expect(dayReads().map((u) => [u.searchParams.get('kind'), u.searchParams.get('since'), u.searchParams.get('until')])).toEqual([[null, '2025-12-31T05:00:00.000Z', '2026-01-01T05:00:00.000Z']]);
  await expect(day(page)).not.toContainText('too.early');
  await expect(day(page)).not.toContainText('too.late');
  // B: the line counts exactly the rows below it.
  await expect(day(page)).toContainText('2 by people · 2 automatic · 1 by someone not known · 1 Bloxsmith job started');
  await expect(rows(page).nth(0)).toContainText('Tried to delete a network');
  await expect(rows(page).nth(0)).toContainText('Failed');
  await expect(rows(page).nth(1)).toContainText('sam.rivera · Infoblox Portal');
  await expect(rows(page).nth(2)).toContainText('Bloxsmith job');
  await expect(rows(page).nth(3)).toContainText('Name not recorded · Infoblox Portal');
  const kinds = ['Person', 'Person', null, 'Not known', 'Automated account'];
  for (const [i, kind] of kinds.entries()) {
    await rows(page).nth(i).click();
    if (kind) {
      await expect(detail(page).locator('dl > div', { hasText: 'Kind of account' })).toContainText(kind);
      await expect(detail(page)).toContainText('A change made through Bloxsmith can also be listed here.');
    }
    else {
      await expect(detail(page)).toContainText('A Bloxsmith job');
      await expect(detail(page)).toContainText('This record does not name the person.');
    }
  }
  await pickOption(day(page).getByRole('combobox', { name: 'Everyone' }), { label: 'Automatic' });
  await expect(rows(page)).toHaveCount(2);
  expect(dayReads()).toHaveLength(1);
  expect(writes).toEqual([]);
});

for (const [name, now, since, until, hours] of [
  ['spring', '2026-03-09T16:00:00Z', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z', 23],
  ['autumn', '2026-11-02T17:00:00Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z', 25],
] as const) test(`1: the day the clocks change in ${name} has ${hours} hours`, async ({ page }) => {
  await world(page, { now, day: () => answer([change('x', since)]) });
  await openYesterday(page);
  expect([dayReads()[0].searchParams.get('since'), dayReads()[0].searchParams.get('until')]).toEqual([since, until]);
  await expect(day(page)).toContainText(`the clocks changed, so this day had ${hours} hours`);
  await expect(rows(page)).toHaveCount(1);
});

test('1, C: midnight passing keeps the day being read and offers the new one', async ({ page }) => {
  await world(page, { day: (_k, r) => answer([change('x', new URL(r.request().url()).searchParams.get('since')!)]) });
  await page.clock.install({ time: '2026-01-01T04:59:40Z' });
  await openYesterday(page);
  await expect(day(page).getByRole('heading', { name: 'Tuesday, December 30, 2025' })).toBeVisible();
  await page.clock.runFor(61_000);
  await expect(gaps(page)).toContainText('It is past midnight, so this is no longer yesterday.');
  await expect(day(page).getByRole('heading', { name: 'Tuesday, December 30, 2025' })).toBeVisible();
  expect(dayReads()).toHaveLength(1);
  await gaps(page).getByRole('button', { name: 'Show Wednesday, December 31, 2025' }).click();
  await expect(day(page).getByRole('heading', { name: 'Wednesday, December 31, 2025' })).toBeVisible();
  expect(dayReads()).toHaveLength(2);
  await expect(gaps(page)).toHaveCount(0);
});

test('5, A: nothing changed is said only after a whole answer', async ({ page }) => {
  await world(page, { day: () => answer([]), runs: { tenant: HERE, runs: [] } });
  await page.goto('/#changes?day=yesterday');
  await expect(day(page)).toContainText('No changes in the Infoblox Portal and no Bloxsmith jobs started yesterday.');
  await expect(day(page)).toContainText('Removing a whole Bloxsmith job is not listed by day.');
  await expect(day(page)).not.toContainText('Nothing changed yesterday');
  await expect(gaps(page)).toHaveCount(0);
  // Bloxsmith's own record could not be read: the sentence covers only the Portal.
  await page.route('**/api/desk/runs*', (r) => json(r, { error: 'x' }, 400));
  await page.reload();
  await expect(day(page)).toContainText('No changes in the Infoblox Portal yesterday.');
  await expect(gaps(page)).toContainText("Bloxsmith's own jobs could not be read.");
  await expect(day(page)).not.toContainText('Nothing changed yesterday.');
});

test('5, H: a failed read says so, and Try again asks for that read only', async ({ page }) => {
  let down = true;
  await world(page, { day: () => (down ? { rows: [], count: 0, truncated: false, status: 'error' } : answer(DAY)), runs: { tenant: HERE, runs: [] } });
  await page.goto('/#changes?day=yesterday');
  await expect(day(page)).toContainText('it is not known what changed');
  await expect(day(page)).not.toContainText(/nothing changed|no changes/i);
  const before = reads.length;
  down = false;
  await day(page).getByRole('button', { name: 'Try again' }).first().click();
  await expect(rows(page)).toHaveCount(5);
  expect(new Set(reads.slice(before).map((u) => u.pathname))).toEqual(new Set(['/api/csp-audit']));
  expect(reads.slice(before).every((u) => u.searchParams.get('until'))).toBe(true);
});

test('5: the people read failing is said beside what was read', async ({ page }) => {
  let down = true;
  await world(page, { day: (kind) => (kind === 'people' ? (down ? { rows: [], status: 'error' } : answer([SAM])) : answer([change('late', '2026-01-01T03:00:00Z')], { truncated: true })) });
  await openYesterday(page);
  await expect(gaps(page)).toContainText('Anything before 10:00 PM is missing, changes by people too.');
  down = false;
  await gaps(page).getByRole('button', { name: 'Try again' }).click();
  await expect(gaps(page)).toContainText('Every change by people is here.');
  await expect(day(page)).toContainText('sam.rivera');
});

test('5, H: a refused read says why, points to Settings and offers no Try again', async ({ page }) => {
  await world(page, { day: () => ({ rows: [], status: 'error', permission_denied: true }), runs: { tenant: HERE, runs: [] } });
  await page.goto('/#changes?day=yesterday');
  await expect(day(page)).toContainText('No permission');
  await expect(day(page)).toContainText('Check the key in Settings.');
  await expect(day(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(day(page)).not.toContainText(/nothing changed|no changes/i);
  // With a job of its own to list, it lists that and still says what is missing.
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: HERE, runs: [J1] }));
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(gaps(page)).toContainText('no permission to see changes in the Infoblox Portal, so they are missing here. Check the key in Settings.');
});

test('C, D, F: a refresh and a switch of view keep the row, the search and the page, and the read time is true', async ({ page }) => {
  let more = false;
  await world(page, { day: () => answer(more ? [change('new', '2026-01-01T04:59:59Z', { user: 'new.person', who_kind: 'user' }), ...DAY] : DAY) });
  await openYesterday(page);
  await expect(day(page)).toContainText('Read at 7:00 AM');
  await rows(page).filter({ hasText: 'sam.rivera' }).click();
  await day(page).getByRole('searchbox').fill('r');
  const before = reads.length;
  await view(page, 'Advanced');
  await expect(day(page).locator('[aria-current]')).toContainText('sam.rivera');
  await expect(day(page).getByRole('searchbox')).toHaveValue('r');
  await page.waitForTimeout(500);
  expect(reads.length).toBe(before);
  await page.clock.setFixedTime('2026-01-01T12:30:00Z');
  more = true;
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect(day(page)).toContainText('Read at 7:30 AM');
  await expect(day(page)).toContainText('3 by people');
  await expect(detail(page)).toContainText('sam.rivera');
});

test('G: a link to yesterday works, again after leaving it, and with Back', async ({ page }) => {
  await world(page);
  await openYesterday(page);
  await press(page, 'Last 24 hours');
  await expect(page).toHaveURL(/#history$/);
  await expect(page.locator('[data-changes-group]').first()).toBeVisible();
  await page.goBack();
  await expect(rows(page).first()).toBeVisible();
  await sub(page, 'History');
  await expect(day(page)).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#changes?day=yesterday'; });
  await expect(rows(page).first()).toBeVisible();
});

test('8, I: what people deleted is said beside the days, and Show every panel adds the four counts without a new read', async ({ page }) => {
  const rolling = [change('d', '2026-01-01T10:00:00Z', { user: 'sam.rivera', who_kind: 'user', action: 'DELETE' })];
  await world(page, { rolling });
  await page.goto('/#changes');
  await expect(page.locator('[data-changes-worth]')).toHaveText('1 deleted by people');
  await expect(page.locator('[data-changes-band]')).toHaveCount(0);
  const before = reads.length;
  await view(page, 'Advanced');
  await expect(page.locator('[data-changes-band]')).toBeVisible();
  expect(reads.length).toBe(before);
});

test('7, 8, D: Activity keeps its log first, its searches through a switch, and lists a change with no clear result', async ({ page }) => {
  await world(page);
  const verdict = { chain_valid: true, broken_index: null, chain_verify_error: null, append_failures: 0 };
  const entries = [{ seq: 0, ts: 1767261600, actor: 'sam', event: 'dns-record-create-unreadable', detail: { name_in_zone: 'lost-record' }, hash: 'h', prev_hash: '' }];
  await page.route('**/api/audit/log*', (r) => json(r, { ...verdict, entries, total: 1, truncated: false }));
  await page.goto('/#changes');
  await page.getByRole('link', { name: 'History in Bloxsmith' }).click();
  await expect(page.locator('[data-panel-id="audit-log"]')).toContainText('lost-record');
  await expect(page.locator('[data-verdict="ok"]')).toContainText('Intact');
  await expect(page.locator('[data-panel-id="audit-csp-portal"]')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Filter audit entries' }).fill('lost');
  await page.locator('.net-fold > summary', { hasText: 'Infoblox Portal audit' }).click();
  await page.getByRole('textbox', { name: 'Search user or resource' }).fill('sam');
  const before = reads.length;
  await view(page, 'Advanced');
  await expect(page.getByRole('textbox', { name: 'Search user or resource' })).toHaveValue('sam');
  await expect(page.getByRole('textbox', { name: 'Filter audit entries' })).toHaveValue('lost');
  await expect(page.locator('[data-panel-id="audit-activity-summary"]')).toBeVisible();
  await page.waitForTimeout(300);
  expect(reads.slice(before).filter((u) => u.pathname === '/api/csp-audit')).toEqual([]);
});

for (const theme of ['light', 'dark']) test(`J: every page of changes fits at every width, ${theme}, both views`, async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await world(page);
  for (const mode of ['Novice', 'Advanced'] as const) await test.step(mode, async () => {
    const fits = async (name: string) => {
      for (const width of [1440, 1000]) {
        await resizeTo(page, width, 900);
        await noSideways(page);
        if (process.env.LOOK20_SHOTS) await page.screenshot({ path: `${process.env.LOOK20_SHOTS}/${name}-${width}-${theme}-${mode.toLowerCase()}.png`, fullPage: true });
      }
      await resizeTo(page, 1440, 900);
    };
    await page.goto('/#changes');
    await view(page, mode);
    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await fits('history');
    await press(page, 'Yesterday');
    await expect(rows(page)).toHaveCount(6);
    await fits('yesterday');
    for (const hash of ['audit', 'made']) {
      await page.goto(`/#${hash}`);
      await expect(page.locator(hash === 'audit' ? '[data-panel-id]' : '[data-made-list]').first()).toBeVisible();
      await fits(hash);
    }
  });
});

test('J: by keyboard, from the day buttons to a change and back', async ({ page }) => {
  await world(page);
  await page.goto('/#changes');
  await page.getByRole('button', { name: 'Yesterday', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Yesterday', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Yesterday', exact: true })).toBeFocused();
  await rows(page).nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('heading', { name: 'Changed a DNS zone' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(1)).toBeFocused();
});
