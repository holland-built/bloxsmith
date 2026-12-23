import { test, expect } from './fixtures';

// Made in Bloxsmith (owner, 2026-11-13): what Bloxsmith made and deleted,
// Undo on each item, and a finder for other items. Every delete asks once,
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

// The items of a job wait behind its "1 item" or "3 items" button.
async function openAll(page: import('@playwright/test').Page) {
  const closed = page.locator('.calm-more[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
}
const showDeleted = (page: import('@playwright/test').Page) =>
  page.locator('.calm-more').getByRole('link', { name: 'Deleted', exact: true }).click();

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
  await expect(page.getByRole('heading', { level: 1, name: 'Automation' })).toBeVisible();

  // One line per thing still there. The delete record for web.example.com
  // matches nothing listed, so it is a line of its own under Deleted.
  const rows = page.locator('[data-made-item]');
  await expect(rows).toHaveCount(4);
  for (const [i, name] of ['bloxsmith-test', 'bloxsmith-test, log, in policy 7', '10.99.0.2 for 02:00:5e:10:00:01', '10.7.0.4'].entries()) {
    await expect(rows.nth(i).locator('th')).toContainText(name);
  }
  // Made on another account: listed, but no Undo, since its id means nothing here.
  const other = rows.filter({ hasText: '10.99.0.2 for 02:00:5e:10:00:01' });
  await expect(other).toContainText('Made on another account');
  await expect(other.getByRole('button')).toHaveCount(0);
  // An older run (no account recorded) could be from any account: no Undo.
  const old = rows.filter({ hasText: '10.7.0.4' });
  await expect(old).toContainText('Account not recorded');
  await expect(old.getByRole('button')).toHaveCount(0);

  const rule = page.locator('[data-delete-check="7/bloxsmith-test/action_log"]');
  await rule.getByRole('button', { name: /^Undo / }).click();
  await expect(rule).toContainText(/Made by Bloxsmith on .+\. Safe to delete\./);
  expect(live).toHaveLength(0);
  await rule.getByRole('button', { name: 'Delete it' }).click();
  await expect.poll(() => live.length).toBe(1);
  expect(live[0]).toEqual({ kind: 'policy_rule', id: '7/bloxsmith-test/action_log', dry: false, confirm: 'code-7/bloxsmith-test/action_log' });

  await showDeleted(page);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('web.example.com');
  await expect(rows).toContainText('Not made by Bloxsmith');
});

test('a list still in use says why and offers no Delete', async ({ page }) => {
  const live = await stub(page, { '42': { label: 'bloxsmith-test', made: true, made_on: '2026-11-13T11:00:00Z', blocked: 'Policy main still uses this list. Delete its rule first.' } });
  await page.goto('/#made');
  const list = page.locator('[data-delete-check="42"]');
  await list.getByRole('button', { name: /^Undo / }).click();
  await expect(list).toContainText('Policy main still uses this list. Delete its rule first.');
  await expect(list.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await list.getByRole('button', { name: 'Cancel' }).click();
  await expect(list.getByRole('button', { name: /^Undo / })).toBeVisible();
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

test('on a read-only tenant the check still runs, and only the final Delete is off', async ({ page }) => {
  await stub(page, { '42': { label: 'bloxsmith-test', made: true, made_on: '2026-11-13T11:00:00Z' } });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: false })));
  await page.goto('/#made');
  const list = page.locator('[data-delete-check="42"]');
  await list.getByRole('button', { name: /^Undo / }).click();
  await expect(list).toContainText('Safe to delete.');
  await expect(list.getByRole('button', { name: 'Delete it' })).toBeDisabled();
});

test('no Undo on anything while the account in use is unknown', async ({ page }) => {
  await stub(page, {});
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ ...RUNS, tenant: '' })));
  await page.goto('/#made');
  const rows = page.locator('[data-made-item]');
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'bloxsmith-test' }).first()).toContainText('Cannot tell which account this is');
  await expect(rows.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Undo all/ })).toHaveCount(0);
  await showDeleted(page);
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole('button')).toHaveCount(0);
});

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

test('a list that cannot be read says so, and is never called empty', async ({ page }) => {
  await stub(page, {});
  let down = true;
  await page.route('**/api/desk/runs', (r) => r.fulfill(down ? json({ error: 'boom' }, 500) : json({ tenant: HERE, runs: [] })));
  await page.goto('/#made');
  const main = page.locator('main');
  await expect(main).toContainText(/what was made here/);
  await expect(main).not.toContainText('Nothing made in Bloxsmith');
  down = false;
  await page.reload();
  await expect(main).toContainText('Nothing made in Bloxsmith yet.');
  await expect(main).not.toContainText(/what was made here/);
});

test('Made in Bloxsmith undoes a whole job and an older demo server, each previewed first', async ({ page }) => {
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
  await page.goto('/#made');

  const older = page.locator('[data-older-demos]');
  await older.getByRole('button', { name: 'Remove' }).click();
  await expect(older.locator('[data-remove-plan]')).toContainText('VM 211 (nios-demo) with its disk and seed');
  await openAll(page);
  const job = page.locator('[data-run="r-4"]');
  await job.getByRole('button', { name: 'Undo Four names' }).click();
  await expect(job.locator('[data-remove-plan]')).toContainText('one');
  expect(posts).toEqual([{ demo_change: 'c-20261101-100000', dry: true }, { run: 'r-4', dry: true }]);
  // Each item of the job still has its own Undo, on its own line.
  await expect(page.locator('[data-made-item]').getByRole('button', { name: 'Undo four' })).toBeVisible();
});

test('a ready demo server is undone with its job, after a list of what goes', async ({ page }) => {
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
  await page.goto('/#made');
  const job = page.locator('[data-run="r-kit"]');
  await expect(job).toContainText('Demo for Example');
  // The job whose server is already gone has nothing to undo, so no line.
  await expect(page.locator('[data-run="r-gone"]')).toHaveCount(0);
  await job.getByRole('button', { name: '1 item in Demo for Example' }).click();
  await expect(page.locator('[data-made-item]').filter({ hasText: 'Demo server 10.99.0.5' })).toContainText('Undo the whole job');
  await job.getByRole('button', { name: 'Undo Demo for Example' }).click();
  await expect(job.locator('[data-remove-plan]')).toContainText('VM 211 (nios-demo) with its disk and seed');
  expect(posts).toEqual([{ run: 'r-kit', dry: true }]);
  await job.getByRole('button', { name: 'Make this change' }).click();
  await expect.poll(() => posts.at(-1)).toEqual({ run: 'r-kit', dry: false, ids: ['c-1'] });
  // Removed, it leaves the list and the other jobs stay.
  await expect(job).toHaveCount(0);
  await expect(page.locator('[data-run="r-4"]')).toBeVisible();
});
