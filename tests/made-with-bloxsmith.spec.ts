import { recentItems } from './made-helpers';
import { test, expect } from './fixtures';

// Made with Bloxsmith (owner, 2026-11-13): what Bloxsmith made and deleted,
// Delete on each item, and a finder for other items. Every delete asks once,
// and the question says whether Bloxsmith made the item.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const RUNS = {
  tenant: HERE,
  runs: [
    { id: 'r-3', title: 'Deleted web.example.com', created: '2026-11-13T12:00:00Z', source: 'delete', tenant: HERE, status: 'built', note: 'Not made by Bloxsmith',
      objects: [{ id: 'dns/record/x', kind: 'dns_record', label: 'web.example.com', state: 'removed', has_copy: true }] },
    { id: 'r-2', title: 'Site list bloxsmith-test', created: '2026-11-13T11:00:00Z', source: 'lists', tenant: HERE, status: 'built',
      objects: [
        { id: '42', kind: 'custom_list', label: 'bloxsmith-test', state: 'created' },
        { id: '7/bloxsmith-test/action_log', kind: 'policy_rule', label: 'bloxsmith-test, log, in policy 7', state: 'created' },
      ] },
    { id: 'r-1', title: 'Reservation for 02:00:5e:10:00:01', created: '2026-11-13T10:00:00Z', source: 'address', tenant: 'tenant-b/-', status: 'built',
      objects: [{ id: 'dhcp/fixed_address/f1', kind: 'fixed_address', label: '10.99.0.2 for 02:00:5e:10:00:01', state: 'created' }] },
    { id: 'r-0', title: 'IP address', created: '2026-11-12T10:00:00Z', status: 'built',
      objects: [{ id: 'ipam/address/a1', kind: 'address', label: '10.7.0.4', state: 'created' }] },
  ],
};

// Groups open one at a time; the tests that look at every row open them all.
async function openAll(page: import('@playwright/test').Page) {
  const closed = page.locator('[data-made-group]:not([open]) > summary');
  while ((await closed.count()) > 0) await closed.first().click();
}
const show = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('group', { name: 'Show' }).getByRole('button', { name, exact: true }).click();

async function stub(page: import('@playwright/test').Page, checks: Record<string, any>) {
  const live: Record<string, any>[] = [];
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: true })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(RUNS)));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, confirm: `code-${b.id}`, ...checks[b.id] }));
    live.push(b);
    return r.fulfill(json({ ok: true }));
  });
  return live;
}

test('lists every change newest first, and a made item deletes after one check', async ({ page }) => {
  const live = await stub(page, {
    '7/bloxsmith-test/action_log': { label: 'bloxsmith-test, log, in policy main', made: true, made_on: '2026-11-13T11:00:00Z' },
  });
  await page.goto('/#made');
  await expect(page.getByRole('heading', { level: 1, name: 'Made in Bloxsmith' })).toBeVisible();

  // One line per thing. Still there is shown first; the delete record for
  // web.example.com matches nothing listed, so it is a Deleted line of its own.
  await expect(page.locator('[data-made-counts]')).toHaveText('4 still there · 1 deleted · 5 made in all');
  await show(page, 'All');
  await openAll(page);
  const rows = page.locator('[data-made-item]');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText('web.example.com');
  await expect(rows.nth(0)).toContainText('Deleted');
  await expect(rows.nth(0)).toContainText('Not made by Bloxsmith');
  // Made on another account: listed, but no Delete, since its id means nothing here.
  const other = rows.filter({ hasText: '10.99.0.2 for 02:00:5e:10:00:01' });
  await expect(other).toContainText('another account');
  await expect(other.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  // An older run (no account recorded) could be from any account: no Delete.
  const old = page.locator('[data-run="r-0"]');
  await expect(old).toContainText('Account not recorded. Remove it in the Infoblox Portal.');
  await expect(old.getByRole('button', { name: 'Remove' })).toBeDisabled();
  await expect(rows.filter({ hasText: '10.7.0.4' }).getByRole('button', { name: 'Delete' })).toHaveCount(0);

  const rule = page.locator('[data-delete-check="7/bloxsmith-test/action_log"]');
  await rule.getByRole('button', { name: 'Delete' }).click();
  await expect(rule).toContainText(/Made by Bloxsmith on .+\. Safe to delete\./);
  expect(live).toHaveLength(0);
  await rule.getByRole('button', { name: 'Delete it' }).click();
  await expect.poll(() => live.length).toBe(1);
  expect(live[0]).toEqual({ kind: 'policy_rule', id: '7/bloxsmith-test/action_log', dry: false, confirm: 'code-7/bloxsmith-test/action_log' });
});

test('a list still in use says why and offers no Delete', async ({ page }) => {
  const live = await stub(page, { '42': { label: 'bloxsmith-test', made: true, made_on: '2026-11-13T11:00:00Z', blocked: 'Policy main still uses this list. Delete its rule first.' } });
  await page.goto('/#made');
  const list = page.locator('[data-delete-check="42"]');
  await list.getByRole('button', { name: 'Delete' }).click();
  await expect(list).toContainText('Policy main still uses this list. Delete its rule first.');
  await expect(list.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await list.getByRole('button', { name: 'Cancel' }).click();
  await expect(list.getByRole('button', { name: 'Delete' })).toBeVisible();
  expect(live).toHaveLength(0);
});

test('something else is found and its check says it was not made by Bloxsmith', async ({ page }) => {
  const live = await stub(page, { 'dns/record/r9': { label: 'printer.example.com A', made: false } });
  const finds: string[] = [];
  await page.route('**/api/made/find*', (r) => {
    finds.push(new URL(r.request().url()).search);
    return r.fulfill(json({ ok: true, results: [{ id: 'dns/record/r9', label: 'printer.example.com A {"address":"10.1.1.9"}' }] }));
  });
  await page.goto('/#made?other=1');
  await page.getByRole('textbox', { name: 'Name or address' }).fill('printer');
  await page.getByRole('button', { name: 'Find item' }).click();
  await expect(page.locator('[data-found] li')).toHaveCount(1);
  expect(finds).toEqual(['?kind=dns_record&q=printer']);

  const found = page.locator('[data-delete-check="dns/record/r9"]');
  await found.getByRole('button', { name: 'Delete' }).click();
  await expect(found).toContainText('Not made by Bloxsmith. Are you sure?');
  await found.getByRole('button', { name: 'Delete it' }).click();
  await expect.poll(() => live.length).toBe(1);
  await expect(page.locator('[data-found] li')).toHaveCount(0);
});

test('each page lists only what it made', async ({ page }) => {
  await stub(page, {});
  await page.route('**/api/lists/targets', (r) => r.fulfill(json({ ok: true, lists: [], policies: [], redirects: [] })));
  await page.goto('/#lists');
  const made = page.locator('[data-made-recent] li');
  await expect(made).toHaveCount(2);
  await expect(made.nth(0)).toContainText('Custom list: bloxsmith-test');
  await expect(made.nth(1)).toContainText('Policy rule: bloxsmith-test, log, in policy 7');

  // Automate's one item has no account recorded, so it is not listed here.
  await page.goto('/#automate');
  await recentItems(page);
  await expect(page.getByText('Nothing made on this page is still in this account.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See everything made' })).toBeVisible();
  await expect(made).toHaveCount(0);
});

test('on a read-only tenant the check still runs, and only the final Delete is off', async ({ page }) => {
  await stub(page, { '42': { label: 'bloxsmith-test', made: true, made_on: '2026-11-13T11:00:00Z' } });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: false })));
  await page.goto('/#made');
  const list = page.locator('[data-delete-check="42"]');
  await list.getByRole('button', { name: 'Delete' }).click();
  await expect(list).toContainText('Safe to delete.');
  await expect(list.getByRole('button', { name: 'Delete it' })).toBeDisabled();
});

test('no Delete on anything while the account in use is unknown', async ({ page }) => {
  await stub(page, {});
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ ...RUNS, tenant: '' })));
  await page.goto('/#made');
  await show(page, 'All');
  await openAll(page);
  const rows = page.locator('[data-made-item]');
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: 'bloxsmith-test' }).first()).toContainText('cannot tell which account this is');
  await expect(rows.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

// Owner's pick D 1: each page shows the newest three items that still exist,
// counted one by one, then a link to everything.
const PAGES = [
  { hash: 'selfservice', source: 'address' }, { hash: 'automate?job=edit', source: 'editor' },
  { hash: 'lists', source: 'lists' }, { hash: 'automate', source: undefined },
];
const item = (id: string, state = 'created') => ({ id: `dns/record/${id}`, kind: 'dns_record', label: id, state });
const four = (source?: string) => ({
  tenant: HERE,
  runs: [
    { id: 'r-9', title: 'Deleted x', created: '2026-11-25T12:00:00Z', source: 'delete', tenant: HERE, status: 'built', objects: [item('x', 'removed')] },
    { id: 'r-8', title: 'Other account', created: '2026-11-24T12:00:00Z', source, tenant: 'tenant-b/-', status: 'built', objects: [item('other')] },
    { id: 'r-7', title: 'Not recorded', created: '2026-11-23T12:00:00Z', source, status: 'built', objects: [item('unrecorded')] },
    { id: 'r-6', title: 'Already deleted', created: '2026-11-22T12:00:00Z', source, tenant: HERE, status: 'built', objects: [item('was-deleted', 'removed'), item('was-gone', 'gone')] },
    { id: 'r-5', title: 'Another page', created: '2026-11-21T12:00:00Z', source: source === 'lists' ? 'editor' : 'lists', tenant: HERE, status: 'built', objects: [item('elsewhere')] },
    { id: 'r-4', title: 'Four names', created: '2026-11-20T12:00:00Z', source, tenant: HERE, status: 'built', objects: [item('one'), item('two'), item('three'), item('four')] },
  ],
});

for (const { hash, source } of PAGES) {
  test(`${hash} lists the newest three items still there, with a link to everything`, async ({ page }) => {
    const live = await stub(page, { 'dns/record/two': { label: 'two', made: true } });
    await page.route('**/api/lists/targets', (r) => r.fulfill(json({ ok: true, lists: [], policies: [], redirects: [] })));
    await page.route('**/api/desk/runs', (r) => r.fulfill(json(four(source))));
    await page.goto(`/#${hash}`);
    await page.locator('h1').first().waitFor();
    // As below: keep scrolling, because the form can grow after the first scroll.
    await expect.poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      return page.locator('[data-made-recent] li').count();
    }).toBe(3);
    await expect(page.getByRole('heading', { name: 'Made with Bloxsmith on this page' })).toBeVisible();
    const items = page.locator('[data-made-recent] li');
    await expect(items).toHaveCount(3);
    for (const [i, name] of ['one', 'two', 'three'].entries()) {
      await expect(items.nth(i)).toContainText(`DNS name: ${name}`);
      await expect(items.nth(i)).toContainText('Nov 20, 2026');
    }
    const two = items.nth(1);
    await two.getByRole('button', { name: 'Delete two' }).click();
    await expect(two).toContainText('Safe to delete.');
    await two.getByRole('button', { name: 'Delete it' }).click();
    await expect.poll(() => live.length).toBe(1);
    expect(live[0].id).toBe('dns/record/two');

    await page.getByRole('link', { name: 'See everything made' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Made in Bloxsmith' })).toBeVisible();
    // Every record is still a line: the 6 jobs hold 10 things in all.
    await show(page, 'All');
    await openAll(page);
    await expect(page.locator('[data-made-item]')).toHaveCount(10);
  });

  test(`${hash} with nothing still there shows one line and the link`, async ({ page }) => {
    await stub(page, {});
    await page.route('**/api/lists/targets', (r) => r.fulfill(json({ ok: true, lists: [], policies: [], redirects: [] })));
    await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: four(source).runs.slice(0, 5) })));
    await page.goto(`/#${hash}`);
    await page.locator('h1').first().waitFor();
    // The list loads when it scrolls into view, and a job's form can grow after
    // the first scroll (Edit's DNS views arrive late), so keep scrolling.
    const none = page.getByText('Nothing made on this page is still in this account.');
    await expect.poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      return none.isVisible();
    }).toBe(true);
    await expect(page.getByRole('link', { name: 'See everything made' })).toBeVisible();
    await expect(page.locator('[data-made-recent]')).toHaveCount(0);
  });
}

test('Made with Bloxsmith removes a whole Automate job and an older demo server, each previewed first', async ({ page }) => {
  await stub(page, {});
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: four().runs, older_demos: [
    { change: 'c-20261101-100000', status: 'ready', ip: '10.99.0.5', created: '2026-11-01T10:00:00Z', tenant: '' }] })));
  await page.route('**/api/desk/remove', (r) => {
    const b = r.request().postDataJSON();
    posts.push(b);
    return r.fulfill(json({ dry_run: true, would_remove: b.demo_change
      ? [{ id: 'c-20261101-100000', label: 'demo server 10.99.0.5', exists: true, parts: ['VM 211 (nios-demo) with its disk and seed', 'Reserved address 10.99.0.5'] }]
      : [{ id: 'dns/record/one', label: 'one', exists: true }] }));
  });
  await page.goto('/#automate');
  await recentItems(page);
  await page.getByRole('link', { name: 'See everything made' }).click();

  const older = page.locator('[data-older-demos]');
  await older.getByRole('button', { name: 'Remove' }).click();
  await expect(older.locator('[data-remove-plan]')).toContainText('VM 211 (nios-demo) with its disk and seed');
  await openAll(page);
  const job = page.locator('[data-run="r-4"]');
  await job.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(job.locator('[data-remove-plan]')).toContainText('one');
  expect(posts).toEqual([{ demo_change: 'c-20261101-100000', dry: true }, { run: 'r-4', dry: true }]);
  // Each item of the job still has its own Delete, on its own line.
  await expect(page.locator('[data-made-item]').getByRole('button', { name: 'Delete four' })).toBeVisible();
});

test('a ready demo server counts as one of the newest three, with its removal preview', async ({ page }) => {
  await stub(page, {});
  const posts: Record<string, unknown>[] = [];
  const server = (id: string) => ({ id, kind: 'demo_server', label: 'demo server', state: 'created' });
  const row = (id: string, status: string) => ({ change: id, status, ip: '10.99.0.5', created: '2026-11-22T10:00:00Z', tenant: HERE });
  let status = 'ready';
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [
    { id: 'r-gone', title: 'Old demo', created: '2026-11-23T10:00:00Z', tenant: HERE, status: 'built', objects: [server('c-gone')] },
    { id: 'r-kit', title: 'Demo for Example', created: '2026-11-22T10:00:00Z', tenant: HERE, status: 'built', objects: [server('c-1')] },
    ...four().runs,
  ], demo: { 'c-gone': row('c-gone', 'removed'), 'c-1': row('c-1', status) } })));
  await page.route('**/api/desk/remove', (r) => {
    const b = r.request().postDataJSON();
    posts.push(b);
    if (b.dry === false) { status = 'removed'; return r.fulfill(json({ ok: true })); }
    return r.fulfill(json({ dry_run: true, would_remove: [{ id: 'c-1', label: 'demo server 10.99.0.5', exists: true, parts: ['VM 211 (nios-demo) with its disk and seed', 'Reserved address 10.99.0.5'] }] }));
  });
  await page.goto('/#automate');
  await recentItems(page);
  const items = page.locator('[data-made-recent] > li');
  await expect(items).toHaveCount(3);
  const demo = items.first();
  await expect(demo).toContainText('Demo server 10.99.0.5');
  await expect(demo).toContainText('Nov 22, 2026');
  await demo.getByRole('button', { name: 'Delete Demo server 10.99.0.5' }).click();
  await expect(demo.locator('[data-remove-plan]')).toContainText('VM 211 (nios-demo) with its disk and seed');
  expect(posts).toEqual([{ demo_change: 'c-1', dry: true }]);
  await demo.getByRole('button', { name: 'Make this change' }).click();
  await expect.poll(() => posts.at(-1)).toEqual({ demo_change: 'c-1', dry: false });
  // Removed, it leaves the list and the next item takes its place.
  await expect(items.first()).toContainText('DNS name: one');
  await expect(items).toHaveCount(3);
});
