import { mkdirSync } from 'node:fs';
import { test, expect } from './fixtures';
import { ASSET_CONNECTORS, ASSET_COVERAGE, ASSET_DETAIL, ASSETS_BY_ADDRESS, ASSETS_BY_ADDRESS_NONE, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import type { Locator, Page, Route } from '@playwright/test';
import { resizeTo } from './layout-helpers';

// New look, step 21: Devices and IP history. The numbers and letters in the
// names are the checks in mockups/new-look/checks-21.md and
// checks-list-pages.md, and the ids after KEEP are rows of KEEP.md.
// Made-up data only. The clock stands at 2026-01-01 12:00 UTC.
test.use({ timezoneId: 'UTC', locale: 'en-US' });
const IP = '10.1.2.3';
type Device = { cqid: string; name: string; type: string; provider: string; vendor: string; managed: boolean | null; last_seen: string };
// 130 managed ones, then 2 unmanaged.
const devices = (prefix = 'edge'): Device[] => Array.from({ length: 132 }, (_, i) => ({
  cqid: `cq/${prefix}-${i + 1}`, name: i < 130 ? `${prefix}-gw-${String(i + 1).padStart(3, '0')}` : `${prefix}-cam-${i - 129}`, type: i < 130 ? 'Gateway' : 'Camera',
  provider: 'AWS', vendor: 'baseline-vendor', managed: i < 130, last_seen: '2026-01-01T09:00:00.000',
}));
const period = (cqid: string, name: string, from: string, to: string) => ({ cqid, name, ip: IP, resource_type: 'Server', from_time: from, to_time: to, last_discovered: to });
const HOLDERS = { availability: 'ok', truncated: false, rows: [period('cq/new', 'print-srv-02', '2025-12-01T11:00:00Z', '2026-01-01T11:00:00Z'), period('cq/old', 'scanner-12', '2025-10-01T09:00:00Z', '2025-11-20T09:00:00Z')] };

type Opts = {
  rows?: Device[]; list?: (r: Route, u: URL) => unknown; history?: unknown; coverage?: unknown; connections?: unknown; filters?: unknown;
  preview?: (body: any) => unknown; apply?: (undo: boolean, plan: Device[]) => unknown; readOnly?: boolean; requireRef?: boolean;
};
async function world(page: Page, o: Opts = {}) {
  await installBaselineWorld(page);
  let active = 'tenant-a';
  const rows = { now: o.rows ?? devices() };
  const reads: string[] = [];
  const writes: { path: string; body: any; ref?: string }[] = [];
  let plan: Device[] = [];
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active, tenants: [] } }));
  await page.route('**/api/vault/write-target', (r) => r.fulfill({ json: { known: true, tenant: active, label: active === 'tenant-a' ? 'Example Lab' : 'Second Lab', writable: !o.readOnly, require_ref: !!o.requireRef } }));
  const reply = async (r: Route, json: unknown) => { if (json) await r.fulfill({ json: json as object }).catch(() => {}); };
  await page.route('**/api/csp/asset-filters*', (r) => { reads.push('filters'); return reply(r, o.filters ?? { availability: 'ok', total: 132, types: [{ label: 'Gateway', count: 130 }, { label: 'Camera', count: 2 }] }); });
  await page.route('**/api/csp/asset-coverage*', (r) => { reads.push('coverage'); return reply(r, o.coverage ?? ASSET_COVERAGE); });
  await page.route('**/api/csp/asset-connectors*', (r) => { reads.push('connectors'); return reply(r, o.connections ?? ASSET_CONNECTORS); });
  await page.route('**/api/csp/ip-history?*', (r) => { const u = new URL(r.request().url()); reads.push(`history${u.search}`); return reply(r, o.history ?? HOLDERS); });
  await page.route('**/api/csp/asset-detail?*', (r) => { const u = new URL(r.request().url()); reads.push(`detail${u.search}`); return reply(r, { ...ASSET_DETAIL, detail: { ...ASSET_DETAIL.detail, model: `Model of ${u.searchParams.get('cqid')}` } }); });
  await page.route('**/api/csp/assets**', async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === 'GET') {
      reads.push(`list${u.search}`);
      const own = o.list?.(r, u);
      if (own) return reply(r, await own);
      const [managed, type, at] = [u.searchParams.get('managed') ?? 'true', u.searchParams.get('type'), Number(u.searchParams.get('page') ?? 0)];
      const all = rows.now.filter((x) => (managed === 'all' || String(x.managed) === managed) && (!type || x.type === type));
      if (u.searchParams.get('sort') === 'name') all.sort((a, b) => a.name.localeCompare(b.name) * (u.searchParams.get('dir') === 'asc' ? 1 : -1));
      return reply(r, { availability: 'ok', rows: all.slice(at * 50, at * 50 + 50), total: all.length, has_more: (at + 1) * 50 < all.length, page: at, page_size: 50,
        counts: { managed: rows.now.filter((x) => x.managed).length, unmanaged: rows.now.filter((x) => x.managed === false).length, all: rows.now.length } });
    }
    const body = r.request().postDataJSON();
    writes.push({ path: u.pathname, body, ref: r.request().headers()['x-change-ref'] });
    if (u.pathname.endsWith('/preview')) {
      plan = rows.now.filter((x) => body.cqids.includes(x.cqid));
      return reply(r, o.preview?.(body) ?? { ok: true, plan_id: 'plan-1', action: body.action, assets: plan, change_count: plan.length, left_out: [] });
    }
    const undo = u.pathname.endsWith('/undo');
    return reply(r, await (o.apply?.(undo, plan) ?? { ok: true, plan_id: 'plan-1', outcome: 'verified', changed: plan, changed_count: plan.length, not_confirmed_count: 0, checks: 3, undo_available: !undo, left_out: [] }));
  });
  return { reads, writes, rows, change: () => { active = 'tenant-b'; rows.now = devices('second'); } };
}
const open = (page: Page, hash = '#assets') => page.goto(`/${hash}`);
const list = (page: Page) => page.locator('[data-panel-id="assets-list"]');
const detail = (page: Page) => page.locator('[data-panel-id="assets-detail"]');
const tick = (page: Page, name: string) => list(page).getByRole('checkbox', { name: `Select ${name}`, exact: true });
const bar = (page: Page) => list(page).getByRole('group', { name: 'Selected devices' });
const count = (page: Page) => list(page).locator('[data-ev-count]');
const review = (page: Page) => page.locator('[data-asset-manage-preview]');
const more = (page: Page) => list(page).getByRole('button', { name: /^Show \d+ more$/ });
const row = (page: Page, name: string) => list(page).locator('.ev-row').filter({ hasText: name });
const fold = (page: Page, name: string) => page.locator('.net-fold').filter({ has: page.locator('summary', { hasText: name }) });
const part = (page: Page, name: string) => detail(page).locator('.as-fold').filter({ has: page.locator('summary', { hasText: name }) });
const cell = (page: Page, name: string) => list(page).getByRole('cell', { name, exact: true });
const find = async (page: Page, what: string) => { await page.getByRole('textbox', { name: /^Search devices/ }).fill(what); await page.getByRole('button', { name: 'Search', exact: true }).click(); };
const selectAll = (page: Page) => list(page).getByRole('checkbox', { name: 'Select all shown', exact: true });
/** A real press where the thing is, because Playwright's own click scrolls the page. */
async function press(page: Page, at: Locator) {
  const box = (await at.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
/** Another browser tab switches the account, and this one hears it on its own
 *  30-second read. The clock is moved on instead of waited for. */
const ready = (page: Page) => page.clock.install({ time: FIXED_NOW });
const halfMinute = (page: Page) => page.clock.runFor(31_000);

test('1: ticks, their count and their names stay through Show more, paging, sorting, filtering, searching and a refresh', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(count(page)).toHaveText('25 of 130');
  await tick(page, 'edge-gw-001').check();
  await more(page).click();
  await expect(count(page)).toHaveText('50 of 130');
  await tick(page, 'edge-gw-030').check();
  const kept = async (n: number) => {
    await expect(bar(page)).toContainText(`${n} selected`);
    await expect(bar(page).locator('[data-ticked-names]')).toContainText('edge-gw-001, edge-gw-030');
  };
  await kept(2);
  await list(page).getByRole('button', { name: 'Next', exact: true }).click();
  await expect(count(page)).toHaveText('51–75 of 130');
  await tick(page, 'edge-gw-051').check();
  await kept(3);
  await expect(bar(page)).toContainText('2 of them are not in the rows shown below, and are still selected.');
  await list(page).getByRole('button', { name: 'Name', exact: true }).click();
  await expect(tick(page, 'edge-gw-130')).toBeVisible();
  await kept(3);
  await list(page).getByRole('button', { name: /^Unmanaged 2/ }).click();
  await expect(tick(page, 'edge-cam-1')).toBeVisible();
  await kept(3);
  await list(page).getByRole('button', { name: /^Managed 130/ }).click();
  await page.locator('[data-panel-id="assets-filter-bar"]').getByRole('button', { name: /^Camera/ }).click();
  await expect(list(page)).toContainText('No managed devices match');
  await kept(3);
  await list(page).getByRole('button', { name: 'Show all devices' }).click();
  await find(page, 'anything');
  await kept(3);
  await list(page).getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(list(page).getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  await kept(3);
  await expect(tick(page, 'edge-gw-130')).not.toBeChecked();
});

test('2: the 101st device cannot be sent, and the page says how many to untick', async ({ page }) => {
  const { writes } = await world(page);
  await open(page);
  for (let p = 0; p < 3; p++) {
    await expect(tick(page, `edge-gw-${String(p * 50 + 1).padStart(3, '0')}`)).toBeVisible();
    if (p < 2) { await more(page).click(); await selectAll(page).check(); await list(page).getByRole('button', { name: 'Next', exact: true }).click(); }
  }
  await expect(bar(page)).toContainText('100 selected');
  await expect(bar(page)).not.toContainText('At most 100');
  await tick(page, 'edge-gw-101').check();
  await expect(bar(page)).toContainText('At most 100 devices can be unmanaged in one go. Untick 1 of the 101 to unmanage them.');
  await bar(page).getByRole('button', { name: 'Unmanage 101' }).click();
  await expect(review(page)).toContainText('No more than 100 devices can be unmanaged in one go. 101 are selected.');
  await expect(review(page).getByRole('button', { name: /^Unmanage/ })).toHaveCount(0);
  expect(writes).toEqual([]);
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await tick(page, 'edge-gw-101').uncheck();
  await bar(page).getByRole('button', { name: 'Unmanage 100' }).click();
  await expect(review(page)).toContainText('Will change');
  expect(writes[0].body.cqids).toHaveLength(100);
});

test('3: the licence effect is shown before Apply, and is "Not known" when the preview gives no count', async ({ page }) => {
  let known = true;
  await world(page, { preview: (body) => ({ ok: true, plan_id: 'p', action: body.action, assets: [], ...(known ? { change_count: 1 } : {}), left_out: [] }) });
  await open(page);
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await expect(review(page)).toContainText('1 fewer managed device counts toward your license');
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  known = false;
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await expect(review(page).locator('dl')).toContainText('Not known');
  await expect(review(page)).not.toContainText('toward your license');
});

test('4, 5: confirmed, unconfirmed and left-out devices are listed apart, Undo covers the confirmed ones, one request per press', async ({ page }) => {
  const { writes, reads } = await world(page, {
    preview: (body) => ({ ok: true, plan_id: 'p', action: body.action, change_count: 2, assets: devices().slice(0, 2), left_out: [{ cqid: 'cq/edge-3', name: 'edge-gw-003', reason: 'already unmanaged' }] }),
    apply: (undo) => ({ ok: !undo, plan_id: 'p', outcome: undo ? 'verified' : 'unverified', changed: devices().slice(0, 1), changed_count: 1, not_confirmed_count: undo ? 0 : 1, checks: undo ? 3 : 1, undo_available: !undo, left_out: [] }),
  });
  await open(page);
  for (const n of ['001', '002', '003']) await tick(page, `edge-gw-${n}`).check();
  await bar(page).getByRole('button', { name: 'Unmanage 3' }).click();
  await expect(review(page)).toContainText('edge-gw-003: already unmanaged');
  await review(page).getByRole('button', { name: 'Unmanage 2 devices' }).dblclick();
  const covers = review(page).locator('[data-change-covers]');
  await expect(covers).toContainText('Confirmededge-gw-001');
  await expect(covers).toContainText('Not confirmededge-gw-002');
  await expect(review(page)).toContainText('edge-gw-003: already unmanaged');
  await expect(review(page)).toContainText('Undo covers only the confirmed ones.');
  // Only the confirmed one loses its tick.
  await expect(bar(page)).toContainText('2 selected');
  await expect(bar(page).locator('[data-ticked-names]')).toHaveText('edge-gw-002, edge-gw-003');
  const before = reads.length;
  await review(page).getByRole('button', { name: 'Undo', exact: true }).dblclick();
  await expect(covers).toHaveText('Confirmededge-gw-001');
  // What the first change left out is not the Undo's.
  await expect(review(page)).not.toContainText('already unmanaged');
  expect(writes).toEqual([
    { path: '/api/csp/assets/preview', body: { action: 'unmanage', cqids: ['cq/edge-1', 'cq/edge-2', 'cq/edge-3'] }, ref: undefined },
    { path: '/api/csp/assets/apply', body: { plan_id: 'p' }, ref: undefined },
    { path: '/api/csp/assets/undo', body: { plan_id: 'p' }, ref: undefined },
  ]);
  await expect.poll(() => reads.slice(before).filter((r) => r.startsWith('list')).length).toBe(1);
});

test('4: a refused change keeps the ticks and claims nothing', async ({ page }) => {
  await world(page, { apply: () => ({ ok: false, outcome: 'rejected', message: 'Infoblox refused the change.', changed: [], changed_count: 0, not_confirmed_count: 0, checks: 0, undo_available: false, left_out: [] }) });
  await open(page);
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await review(page).getByRole('button', { name: 'Unmanage 1 device' }).click();
  await expect(review(page)).toContainText('Infoblox refused the change.');
  await expect(review(page).locator('[data-change-covers]')).toHaveCount(0);
  await expect(bar(page)).toContainText('1 selected');
});

test('6: an account switch takes the ticks, the open device and a waiting preview away, and asks each read once', async ({ page }) => {
  const { reads, change, writes } = await world(page);
  await ready(page);
  await open(page);
  await tick(page, 'edge-gw-001').check();
  await cell(page, 'edge-gw-002').click();
  await expect(detail(page)).toContainText('Model of cq/edge-2');
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await expect(review(page)).toContainText('Will change');
  const mark = reads.length;
  change();
  await halfMinute(page);
  await expect(cell(page, 'second-gw-001')).toBeVisible();
  await expect(review(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect(detail(page)).toHaveCount(0);
  await expect(list(page)).not.toContainText('edge-gw');
  await page.waitForTimeout(2000);
  expect(reads.slice(mark).filter((r) => !r.startsWith('detail') && !r.startsWith('history')).toSorted()).toEqual(['connectors', 'coverage', 'filters', 'list?managed=true&sort=last_seen&dir=desc&page=0']);
  expect(writes.map((w) => w.path)).toEqual(['/api/csp/assets/preview']);
});

test('6: a change that was already sent keeps its result after an account switch, and cannot be undone on the new account', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const { change } = await world(page, { apply: async () => { await held; return { ok: true, outcome: 'verified', changed: devices().slice(0, 1), changed_count: 1, not_confirmed_count: 0, checks: 3, undo_available: true, left_out: [] }; } });
  await ready(page);
  await open(page);
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await review(page).getByRole('button', { name: 'Unmanage 1 device' }).click();
  change();
  await halfMinute(page);
  await expect(cell(page, 'second-gw-001')).toBeVisible();
  release();
  await expect(review(page)).toContainText('Verified: 1 device changed.');
  await expect(review(page)).toContainText('This change was made in Example Lab.');
  await expect(review(page).getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('6: look only shows the preview and sends no change; a needed reference holds it and travels with it', async ({ page }) => {
  const look = await world(page, { readOnly: true });
  await open(page);
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await expect(review(page)).toContainText('Example Lab is look only. Changes are off.');
  await expect(review(page).getByRole('button', { name: 'Unmanage 1 device' })).toBeDisabled();
  expect(look.writes).toHaveLength(1);
  const ask = await world(page, { requireRef: true });
  await page.reload();
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  const send = review(page).getByRole('button', { name: 'Unmanage 1 device' });
  await expect(send).toBeDisabled();
  await review(page).getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await send.click();
  await expect(review(page)).toContainText('Verified: 1 device changed.');
  expect(ask.writes.at(-1)).toEqual({ path: '/api/csp/assets/apply', body: { plan_id: 'plan-1' }, ref: 'CHG0012345' });
});

test.describe('in Novice', () => {
  test.use({ view: 'novice' });

  test('7, 8, T5: an address finds its device, every dated holder, and opens the same details as the search result', async ({ page }) => {
    const { reads } = await world(page, { list: (_r, u) => (u.searchParams.get('q') === IP ? { ...ASSETS_BY_ADDRESS, address: IP, rows: [{ ...devices()[0], cqid: 'cq/new', name: 'print-srv-02' }] } : null) });
    await open(page);
    await find(page, IP);
    const who = page.getByRole('region', { name: `Who has had ${IP}` });
    await expect(who.getByRole('row', { name: /print-srv-02/ })).toContainText('still seen');
    await expect(who.getByRole('row', { name: /scanner-12/ })).toContainText('Nov 20, 2025, 9:00 AM UTC');
    await expect(list(page)).toContainText(`Managed devices with ${IP} seen in the last 7 days.`);
    await expect(row(page, 'print-srv-02')).toContainText(`Gateway · ${IP} · seen 3h ago`);
    expect(reads.filter((r) => r.startsWith('detail'))).toEqual([]);
    await row(page, 'print-srv-02').click();
    await expect(detail(page)).toContainText('Model of cq/new');
    await expect(detail(page).getByRole('region', { name: 'Past addresses' })).toBeHidden();
    await part(page, 'Past addresses').locator('summary').click();
    await expect(detail(page).getByRole('region', { name: 'Past addresses' })).toBeVisible();
    await expect(part(page, 'Who had')).toHaveCount(0); // the same holders are above already
    await who.getByRole('button', { name: 'scanner-12' }).click();
    await expect(list(page).getByRole('region', { name: 'Device details' })).toContainText('Earlier holder');
    await expect(detail(page)).toContainText(`Last seen on Nov 20, 2025, 9:00 AM UTC. First seen with ${IP} on Oct 1, 2025, 9:00 AM UTC.`);
    await expect(detail(page)).toContainText('Model of cq/old');
  });

  test('8, A: nobody found is said for managed devices and 7 days only, and history that may be missing says so', async ({ page }) => {
    await world(page, { history: { ...HOLDERS, truncated: true }, list: (_r, u) => (u.searchParams.get('q') === '10.9.9.9' ? ASSETS_BY_ADDRESS_NONE : null) });
    await open(page);
    await find(page, '10.9.9.9');
    await expect(list(page)).toContainText('No managed device with that address was seen in the last 7 days');
    await expect(list(page)).toContainText('Some history may be missing. Showing the newest 200 records.');
    await expect(list(page)).not.toContainText('No device with that address');
  });

  test('9, G: the coverage gap link filters the list, opens its fold again, and works with Back', async ({ page }) => {
    await world(page);
    await open(page);
    const gaps = fold(page, 'Coverage gaps');
    await gaps.locator('summary').click();
    await gaps.getByRole('link', { name: /^Seen on the network, not by the Infoblox agent/ }).click();
    await expect(page).toHaveURL(/gap=Infoblox/);
    await expect(list(page)).toContainText('All devices seen on the network but not in Infoblox Endpoint, last seen first.');
    await gaps.locator('summary').click();
    await expect(gaps).not.toHaveAttribute('open', /.*/);
    await list(page).getByRole('button', { name: 'Show all devices' }).click();
    await expect(list(page)).toContainText('All devices, last seen first.');
    await page.goBack();
    await expect(gaps).toHaveAttribute('open', /.*/);
    await expect(list(page)).toContainText('not in Infoblox Endpoint');
    const links = fold(page, 'Discovery connections');
    await links.locator('summary').click();
    await expect(links).toContainText('1 failing · 1 partly working · 1 working');
    await links.getByRole('button', { name: 'Show 1 working or turned off' }).click();
    await expect(links).toContainText('baseline-gcp');
  });

  test('H: a fold whose numbers could not be read says so on its closed name', async ({ page }) => {
    await world(page, { coverage: { availability: 'error', reason: 'timed out', gaps: [], network: [] }, filters: { availability: 'error', reason: 'timed out', types: [], total: null } });
    await open(page);
    await expect(fold(page, 'Coverage gaps').locator('summary')).toContainText("Couldn't read it");
    await expect(fold(page, 'Device types').locator('summary')).toContainText("Couldn't read it");
    await expect(fold(page, 'Discovery connections').locator('summary')).not.toContainText("Couldn't read it");
    await expect(page.locator('[data-asset-headline]')).toHaveCount(0);
  });

  test('D, KEEP: switching view keeps the open device, the ticks, the rows shown and the search, and asks nothing', async ({ page }) => {
    const { reads } = await world(page);
    await open(page);
    await more(page).click();
    await expect(count(page)).toHaveText('50 of 130');
    await row(page, 'edge-gw-031').click();
    await expect(detail(page)).toContainText('Model of cq/edge-31');
    await expect(page.locator('.net-more')).toContainText('To manage or unmanage devices, list the unmanaged ones, sort the list or arrange the panels, switch to Advanced.');
    const top = (await row(page, 'edge-gw-031').boundingBox())!.y;
    const mark = reads.length;
    await press(page, page.locator('button[data-view="advanced"]'));
    const there = cell(page, 'edge-gw-031');
    await expect(there).toBeInViewport();
    await expect.poll(async () => Math.abs((await there.boundingBox())!.y - top)).toBeLessThan(90);
    await page.waitForTimeout(700); // held for half a second, then let go
    await expect(there).toBeInViewport();
    await tick(page, 'edge-gw-030').check();
    await expect(detail(page)).toContainText('Model of cq/edge-31');
    await press(page, page.locator('button[data-view="novice"]'));
    await expect(row(page, 'edge-gw-031')).toBeInViewport();
    await expect(row(page, 'edge-gw-031')).toHaveAttribute('aria-current', 'true');
    await expect(count(page)).toHaveText('50 of 130');
    await expect(bar(page)).toContainText('1 selected');
    await expect(detail(page)).toContainText('Model of cq/edge-31');
    expect(reads.slice(mark)).toEqual([]);
  });

  test('C: an open device that leaves the list stays open and says so', async ({ page }) => {
    const { rows } = await world(page);
    await open(page);
    await row(page, 'edge-gw-001').click();
    await expect(detail(page)).toContainText('Model of cq/edge-1');
    rows.now = devices().slice(1);
    await list(page).getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(detail(page)).toContainText('No longer in this list as it is shown now.');
    await expect(detail(page).getByRole('heading', { name: 'edge-gw-001' })).toBeVisible();
    await expect(count(page)).toHaveText('25 of 129');
  });

  test('E: opening the page and pressing Show 25 more ask for no device', async ({ page }) => {
    const { reads } = await world(page);
    await open(page);
    await expect(count(page)).toHaveText('25 of 130');
    const first = reads.toSorted();
    expect(first).toEqual(['connectors', 'coverage', 'filters', 'list?managed=true&sort=last_seen&dir=desc&page=0']);
    await more(page).click();
    await expect(count(page)).toHaveText('50 of 130');
    await expect(row(page, 'edge-gw-026')).toBeFocused();
    expect(reads.toSorted()).toEqual(first);
  });

  for (const phone of [true]) {
    test('J: on a phone a device takes the page, and Back or the button returns to its row', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await world(page);
      await open(page);
      await expect(row(page, 'edge-gw-009')).toBeVisible();
      await row(page, 'edge-gw-009').scrollIntoViewIfNeeded();
      await press(page, row(page, 'edge-gw-009'));
      await expect(detail(page)).toBeVisible();
      await expect(detail(page).getByRole('button', { name: 'Back to the list' })).toBeFocused();
      await expect(row(page, 'edge-gw-001')).toBeHidden();
      await page.goBack();
      await expect(detail(page)).toHaveCount(0);
      await expect(row(page, 'edge-gw-009')).toBeFocused();
      await expect(row(page, 'edge-gw-009')).toBeInViewport();
      await press(page, row(page, 'edge-gw-009'));
      await detail(page).getByRole('button', { name: 'Back to the list' }).click();
      await expect(row(page, 'edge-gw-009')).toBeFocused();
      expect(phone && page.url()).toContain('#assets');
    });
  }
});

test('A, F: a failed refresh keeps the rows with their age; a first read that failed says so and never "none"', async ({ page }) => {
  let bad = false;
  await world(page, { list: () => (bad ? { availability: 'error', reason: 'timed out', rows: [], total: null } : null) });
  await open(page);
  await expect(count(page)).toHaveText('25 of 130');
  bad = true;
  await list(page).getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(list(page).locator('[data-ev-stale]')).toContainText(/Couldn't refresh\. This list is from \d+:\d\d [AP]M\./);
  await expect(cell(page, 'edge-gw-001')).toBeVisible();
  await expect(page.locator('[data-updated]')).not.toContainText('Updated');
  bad = false;
  await list(page).locator('[data-ev-stale]').getByRole('button', { name: 'Try again' }).click();
  await expect(list(page).locator('[data-ev-stale]')).toHaveCount(0);
  bad = true;
  await page.reload();
  await expect(list(page).locator('[data-feed-unavailable]')).toContainText("Couldn't load Devices");
  await expect(list(page)).not.toContainText(/No .*devices/);
  await expect(count(page)).toHaveCount(0);
});

test('H: a refused list says no permission and offers no Try again', async ({ page }) => {
  await world(page, { list: (r) => r.fulfill({ status: 403, json: { error: 'no' } }).then(() => null) as never });
  await page.route('**/api/csp/assets?*', (r) => r.fulfill({ status: 403, json: { error: 'no' } }));
  await open(page);
  await expect(list(page)).toContainText('No permission');
  await expect(list(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('C: a late list for the search before never shows under the next one', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const named = (name: string) => ({ availability: 'ok', total: 1, has_more: false, rows: [{ ...devices()[0], name }], counts: {} });
  await world(page, { list: (_r, u) => (u.searchParams.get('q') === 'slow' ? held.then(() => named('slow-one')) : u.searchParams.get('q') === 'quick' ? named('quick-one') : null) });
  await open(page);
  await find(page, 'slow');
  await find(page, 'quick');
  await expect(cell(page, 'quick-one')).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(list(page)).not.toContainText('slow-one');
});

for (const width of [1440, 1000, 390]) {
  test(`10: at ${width} the wide table stays in its box, not the page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const wide = devices().map((d) => ({ ...d, name: `${d.name}.a-very-long-name.branch.example.com`, provider: 'A long provider name, Another provider' }));
    await world(page, { rows: wide });
    await open(page);
    await list(page).locator('tbody tr').first().locator('td').nth(1).click();
    await expect(detail(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (width === 390) return;
    const box = await list(page).locator('table').first().evaluate((t) => { const b = t.parentElement!; return { over: b.scrollWidth - b.clientWidth, tall: b.scrollHeight > b.clientHeight, inside: b.getBoundingClientRect().right <= document.querySelector('[data-panel-id="assets-list"]')!.getBoundingClientRect().right }; });
    expect(box).toEqual({ over: 0, tall: true, inside: true });
  });
}

test('the list keeps the full width, also in a browser that remembers the narrow table from before', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page);
  await open(page);
  await expect(cell(page, 'edge-gw-001')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('panel-needs', JSON.stringify({ 'assets-list': 600 })));
  await page.reload();
  await cell(page, 'edge-gw-001').click();
  await page.waitForTimeout(500);
  const [box, pane, table] = [(await list(page).boundingBox())!, (await detail(page).boundingBox())!, (await list(page).locator('table').first().boundingBox())!];
  expect(box.width).toBeGreaterThan(1100);
  expect(pane.x).toBeGreaterThan(table.x + table.width);
});

test('the table heading and the corner buttons pass under the top bar, at every scroll', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(cell(page, 'edge-gw-001')).toBeVisible();
  const covered = await page.evaluate(async () => {
    const bad: string[] = [];
    const bar = [...document.querySelectorAll('[data-view-switch] button, header input')];
    for (let y = 0; y <= document.documentElement.scrollHeight - innerHeight; y += 15) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(r));
      for (const el of bar) {
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        if (b.width && !el.contains(hit) && !hit?.contains(el)) bad.push(`${y}: ${hit?.textContent?.slice(0, 30)}`);
      }
    }
    return bad;
  });
  expect(covered).toEqual([]);
});

test('J: the keyboard opens a device, closes it back to its row, and reaches the tick beside it', async ({ page }) => {
  await world(page);
  await open(page);
  const opener = list(page).getByRole('button', { name: 'View details for edge-gw-001', exact: true });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(detail(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(tick(page, 'edge-gw-001')).toBeChecked();
});

test.describe('on a touch phone', () => {
  test.use({ view: 'novice', hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('J: every button and link in the list and the device gives a finger 44px', async ({ page }) => {
    await world(page, { filters: { availability: 'ok', total: 132, types: [{ label: 'Unclassified', count: 5 }, { label: 'Gateway', count: 127 }] } });
    await open(page);
    await expect(list(page).getByRole('link', { name: '5 with no known type' })).toBeVisible();
    const small = () => list(page).evaluate((root) => [...root.querySelectorAll('a, button, input')].filter((el) => !el.closest('table'))
      .map((el) => [el.textContent || el.getAttribute('aria-label'), el.getBoundingClientRect()] as const).filter(([, b]) => b.width > 1 && b.height < 43.5).map(([name, b]) => `${name} ${b.height}`));
    expect(await small()).toEqual([]);
    await row(page, 'edge-gw-001').tap();
    await expect(detail(page)).toContainText('Model of cq/edge-1');
    expect(await small()).toEqual([]);
  });
});

// ---------- the second look's findings ----------
for (const [how, next] of [
  ['a second search', (page: Page) => find(page, '10.9.9.9')],
  ['Clear', (page: Page) => page.locator('.as-search').getByRole('button', { name: 'Clear', exact: true }).click()],
] as const) {
  test(`a holder keeps the address it was picked from after ${how}`, async ({ page }) => {
    await world(page);
    await open(page);
    await find(page, IP);
    await page.getByRole('region', { name: `Who has had ${IP}` }).getByRole('button', { name: 'scanner-12' }).click();
    const line = `Last seen on Nov 20, 2025, 9:00 AM UTC. First seen with ${IP} on Oct 1, 2025, 9:00 AM UTC.`;
    await expect(detail(page)).toContainText(line);
    await next(page);
    await expect(page.getByRole('region', { name: `Who has had ${IP}` })).toHaveCount(0);
    await expect(detail(page)).toContainText(line);
    await expect(detail(page).locator('.ev-note').first()).not.toContainText('10.9.9.9');
  });
}

test('Show all devices shows all of them, and clears the search and the type', async ({ page }) => {
  const { reads } = await world(page);
  await open(page, '#assets?type=Gateway&managed=false');
  await find(page, 'nothing-here');
  await expect(list(page)).toContainText('No unmanaged devices match');
  await list(page).getByRole('button', { name: 'Show all devices' }).click();
  await expect(count(page)).toHaveText('25 of 132');
  await expect(page.getByRole('textbox', { name: /^Search devices/ })).toHaveValue('');
  await expect(list(page).getByRole('button', { name: /^All 132/ })).toHaveAttribute('aria-pressed', 'true');
  expect(reads.at(-1)).toBe('list?managed=all&sort=last_seen&dir=desc&page=0');
});

test('a ticked device whose state is not known is named, and a counted but empty list is not "none"', async ({ page }) => {
  const { rows } = await world(page, { list: (_r, u) => (u.searchParams.get('q') === 'gone' ? { availability: 'ok', rows: [], total: 7, has_more: false, counts: {} } : null) });
  await open(page, '#assets?managed=all');
  await tick(page, 'edge-gw-001').check();
  rows.now = devices().map((d, i) => (i ? d : { ...d, managed: null }));
  await list(page).getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(bar(page)).toContainText("1 ticked device can't be sent: Infoblox did not say if it is managed.");
  await find(page, 'gone');
  await expect(list(page)).toContainText("Infoblox's list came back empty but its count says 7 devices.");
  await expect(list(page)).not.toContainText('No devices match');
});

test('an open device: folded past addresses, who had its address without a search, one info button, and Manage devices', async ({ page }) => {
  const { reads, writes } = await world(page);
  await open(page);
  await cell(page, 'edge-gw-002').click();
  await expect(detail(page)).toContainText('Model of cq/edge-2');
  await expect(part(page, 'Past addresses')).not.toHaveAttribute('open', /.*/);
  expect(reads.filter((r) => r.startsWith('history'))).toEqual(['history?cqid=cq%2Fedge-2']);
  await part(page, 'Who had this address?').locator('summary').click();
  await expect(part(page, 'Who had this address?')).toContainText('scanner-12');
  expect(reads.filter((r) => r.startsWith('history'))).toEqual(['history?cqid=cq%2Fedge-2', `history?ip=${IP}`]);
  expect(await list(page).locator('[data-panel-help-toggle]').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().width > 0).length)).toBe(1);
  await detail(page).getByRole('button', { name: 'Manage devices' }).click();
  await expect(tick(page, 'edge-gw-002')).toBeChecked();
  await expect(bar(page).getByRole('button', { name: 'Unmanage 1' })).toBeFocused();
  expect(writes).toEqual([]);
  await part(page, 'Who had this address?').getByRole('button', { name: 'scanner-12' }).click();
  await expect(detail(page)).toContainText(`First seen with ${IP} on Oct 1, 2025`);
});

test('past addresses that could not be read, or were cut short, say so on the closed name', async ({ page }) => {
  await world(page, { history: { availability: 'error', reason: 'timed out', rows: [] } });
  await open(page);
  await cell(page, 'edge-gw-002').click();
  await expect(part(page, 'Past addresses').locator('summary')).toContainText("Couldn't read it");
  await world(page, { history: { ...HOLDERS, truncated: true } });
  await cell(page, 'edge-gw-003').click();
  await expect(part(page, 'Past addresses').locator('summary')).toContainText('Some may be missing');
});

test('the list, a device and a change say device and account, never asset or tenant', async ({ page }) => {
  await world(page, { requireRef: true });
  await open(page);
  await cell(page, 'edge-gw-002').click();
  await tick(page, 'edge-gw-001').check();
  await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
  await expect(review(page).locator('dt').nth(1)).toHaveText('License');
  await expect(review(page)).toContainText('Required for this account.');
  expect(await list(page).evaluate((el) => el.innerText.match(/.*\b(assets?|tenants?|token)\b.*/gi))).toBeNull();
});

test('Manage devices on a phone brings the list back, with its button focused', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await world(page);
  await open(page);
  await list(page).locator('tbody tr').nth(1).locator('td').nth(1).click();
  await detail(page).getByRole('button', { name: 'Manage devices' }).click();
  await expect(detail(page)).toHaveCount(0);
  await expect(bar(page).getByRole('button', { name: 'Unmanage 1' })).toBeFocused();
});

test('an account switch with a device open on a phone leaves no extra Back step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { change } = await world(page);
  await ready(page);
  await open(page);
  await list(page).locator('tbody tr').nth(1).locator('td').nth(1).click();
  await expect.poll(() => page.evaluate(() => !!history.state?.deviceOpen)).toBe(true);
  change();
  await halfMinute(page);
  await expect(tick(page, 'second-gw-001')).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
  expect(await page.evaluate(() => !!history.state?.deviceOpen)).toBe(false);
});

// ---------- pictures, readable text, nothing sideways, room for a finger ----------
const SHOTS = process.env.LOOK21_SHOTS;
for (const view of ['novice', 'advanced'] as const) {
  test.describe(view, () => {
    test.use({ view, hasTouch: true });
    for (const theme of ['light', 'dark']) {
      test(`J: ${view}, ${theme}: readable text, nothing sideways, links a finger can hit, at every width`, async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
        const some = devices().map((d, i) => ({ ...d, name: ['baseline-host-a', 'desk-phone-2', 'guest-laptop-3', 'workstation-4'][i] ?? d.name, type: ['Printer', 'Phone', 'Laptop', 'Computer'][i % 4] }));
        await world(page, { rows: some });
        const measureAt = async (name: string, width: number) => {
          await resizeTo(page, width, width === 390 ? 844 : 900);
          if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}-${view}.png`, fullPage: true }); }
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
          const bad = await page.locator('main').evaluate((root) => {
            const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
            const rgb = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
            const lum = (v: number[]) => v.slice(0, 3).map((x) => x / 255).map((x) => (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [.2126, .7152, .0722][i], 0);
            const out: string[] = [];
            for (const el of root.querySelectorAll('[data-panel-id="assets-list"] *')) {
              const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join('');
              const box = el.getBoundingClientRect();
              if (!text || box.width < 2 || box.height < 2 || (el as HTMLButtonElement).disabled || el.closest('[aria-hidden="true"]')) continue;
              let at: Element | null = el;
              while (at && rgb(getComputedStyle(at).backgroundColor)[3] < 255) at = at.parentElement;
              const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(getComputedStyle(at ?? document.body).backgroundColor))];
              const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
              if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${text.slice(0, 40)}`);
            }
            return out;
          });
          expect(bad, `${name} at ${width}`).toEqual([]);
        };
        // A device opens as a page of its own on a phone, so the phone starts again.
        for (const widths of [[1440, 1000], [390]]) await test.step(`${widths} wide`, async () => {
          const measure = async (name: string) => { for (const width of widths) await measureAt(name, width); };
          await page.setViewportSize({ width: widths[0], height: widths[0] === 390 ? 844 : 900 });
          await page.goto('about:blank');
          await open(page);
          await expect(count(page)).toHaveText('25 of 130');
          await measure('list');
          if (view === 'novice') await row(page, 'baseline-host-a').click();
          else {
            await tick(page, 'desk-phone-2').check();
            await list(page).locator('tbody tr').first().locator('td').nth(1).click();
          }
          await expect(detail(page)).toContainText('Model of cq/edge-1');
          await measure('device');
          for (const name of ['Who had this address?', 'Past addresses']) { await part(page, name).locator('summary').click(); await expect(part(page, name).locator('table')).toBeVisible(); }
          await measure('device-open');
          expect((await detail(page).locator('.as-close').boundingBox())!.height).toBeGreaterThanOrEqual(await page.evaluate(() => matchMedia('(pointer: coarse)').matches) ? 44 : 32);
          if (view === 'advanced' && widths[0] !== 390) {
            await bar(page).getByRole('button', { name: 'Unmanage 1' }).click();
            await expect(review(page)).toContainText('Will change');
            await measure('review');
          }
        });
      });
    }
  });
}
