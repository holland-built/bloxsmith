import { test, expect } from './fixtures';
import { allPages, range } from './pager';

// Undo all on Made with Bloxsmith (owner, 2026-12-09): one summary from each
// item's own check, one confirmation, then one delete at a time, newest first.
// Every call is faked; nothing reaches Infoblox.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const mk = (id: string, created: string, objects: any[], extra: any = {}) =>
  ({ id, title: 'Job ' + id, created, source: 'address', tenant: HERE, status: 'built', objects, ...extra });
const o = (kind: string, id: string, label: string, state = 'created') => ({ kind, id, label, state });

const RUNS = (empty = false) => ({
  tenant: HERE,
  runs: [
    mk('r-5', '2026-12-07T12:00:00Z', [o('subnet', 'ipam/subnet/s1', '10.250.1.0/24')]),
    mk('r-4', '2026-12-06T12:00:00Z', [o('dns_record', 'dns/record/n1', 'db01.example-lab.test. A'), o('address', 'ipam/address/a9', '10.251.0.9')]),
    mk('r-2', '2026-12-05T12:00:00Z', [o('custom_list', '42', 'lab-list'), o('policy_rule', '7/lab-list/action_log', 'lab-list, log, in policy 7')]),
  ].map((r) => (empty ? { ...r, objects: r.objects.map((x) => ({ ...x, state: 'removed' })) } : r)),
});

const recorded: string[] = [];
const CHECKS: Record<string, any> = {
  'ipam/subnet/s1': { gone: true, label: '10.250.1.0/24' },
  'dns/record/n1': { made: true, label: 'db01.example-lab.test. A' },
  'ipam/address/a9': { made: false, label: '10.251.0.9' },
  '42': { made: true, label: 'lab-list', blocked: 'Policy main still uses this list. Delete its rule first.' },
  '7/lab-list/action_log': { made: true, label: 'lab-list, log, in policy main' },
};

async function stub(page: import('@playwright/test').Page, opts: { writable?: boolean; empty?: boolean; failFirst?: string; runs?: () => any } = {}) {
  const live: string[] = [];
  let failed = false;
  recorded.length = 0;
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: opts.writable !== false })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(opts.runs ? opts.runs() : RUNS(opts.empty))));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, confirm: `code-${b.id}`, ...CHECKS[b.id] }));
    if (opts.failFirst === b.id && !failed) { failed = true; return r.fulfill(json({ ok: false, error: 'the Grid said no' }, 409)); }
    // Like the server: an item the check finds gone is recorded, nothing is deleted.
    if (CHECKS[b.id]?.gone) { recorded.push(b.id); return r.fulfill(json({ ok: true, already_gone: true })); }
    live.push(b.id);
    return r.fulfill(json({ ok: true }));
  });
  return live;
}

test('Undo all: one summary, one confirmation, newest first, focus on Cancel, result announced', async ({ page }) => {
  const live = await stub(page);
  await page.goto('/#made');
  const button = page.getByRole('button', { name: 'Undo all (5)' });
  await button.click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('checked 5 items, newest first');
  await expect(box).toContainText('2 will be deleted. 2 stays. 1 is already gone.');
  await expect(box).toContainText('Deleting cannot be undone in the Grid.');
  await expect(box).toContainText('In the Grid: DNS name db01.example-lab.test. A');
  await expect(box).toContainText('Stays: Policy main still uses this list.');
  await expect(box).toContainText('Stays: Bloxsmith did not make it.');
  await expect(box.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // Already gone items are folded into one line that opens.
  await expect(box.getByText('1 already gone')).toBeVisible();
  await expect(box.getByRole('row', { name: /10\.250\.1\.0\/24/ })).toBeHidden();
  await box.getByText('1 already gone').click();
  await expect(box.getByRole('row', { name: /10\.250\.1\.0\/24.*Already gone/ })).toBeVisible();
  expect(live).toHaveLength(0);
  // Double click: still one run.
  await box.getByRole('button', { name: 'Delete 2 items' }).dblclick();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  expect(live).toEqual(['dns/record/n1', '7/lab-list/action_log']);
});

test('Undo all: a long list comes in pages, and every item can be reached', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const objects = Array.from({ length: 60 }, (_, i) => ({ ...o('address', `ipam/address/t${i}`, `10.252.0.${i + 1}`), made: true }));
  await stub(page, { runs: () => ({ tenant: HERE, runs: [mk('r-many', '2026-12-07T12:00:00Z', objects)] }) });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (60)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('checked 60 items');
  const table = box.locator('table').first();
  await expect(range(box)).toHaveText('1 to 12 of 60 items');
  const all = await allPages(box, table.locator('tbody tr:visible'));
  expect(all).toHaveLength(60);
  for (let i = 1; i <= 60; i++) expect(all.filter((t) => new RegExp(`10\\.252\\.0\\.${i}(?!\\d)`).test(t)), `10.252.0.${i}`).toHaveLength(1);
});

test('Undo all: a failed item is shown and retried alone, the rest are not held up', async ({ page }) => {
  const live = await stub(page, { failFirst: 'dns/record/n1' });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 1 deleted, 1 failed' })).toBeVisible();
  // The failed item's own line says why, in the server's words.
  await expect(page.getByRole('row', { name: /db01\.example-lab\.test\. A.*Failed: the Grid said no/ })).toBeVisible();
  expect(live).toEqual(['7/lab-list/action_log']);
  await page.getByRole('button', { name: 'Try the failed one again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  expect(live).toEqual(['7/lab-list/action_log', 'dns/record/n1']);
});

test('Undo all: a read-only account can see the check but cannot delete', async ({ page }) => {
  const live = await stub(page, { writable: false });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('look only');
  await expect(box.getByRole('button', { name: 'Delete 2 items' })).toBeDisabled();
  expect(live).toHaveLength(0);
});

test('Undo all: without a way to stop two tabs it does not run, and says so', async ({ page }) => {
  const live = await stub(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }));
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'cannot stop two tabs' })).toBeVisible();
  expect(live).toHaveLength(0);
});

test('Undo all: a failed lock request keeps the screen usable and says so', async ({ page }) => {
  const live = await stub(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: { request: () => Promise.reject(new Error('boom')) }, configurable: true }));
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Undo all stopped because of an error' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await expect(page.getByRole('group', { name: 'Undo all' })).toContainText('checked 5 items');
  expect(live).toHaveLength(0);
});

// Names, never ids: a gone item's check can only give the id, so the name saved
// on the run is shown; an item with no saved name says so.
test('Undo all: rows show names, never ids, when a name is saved', async ({ page }) => {
  const id = 'dns/record/74e2bd3f-52e4-4c1a-9a0b-111111111111';
  const noName = 'dns/record/9c1d0e22-aaaa-4bbb-8ccc-222222222222';
  await stub(page, { runs: () => ({ tenant: HERE, runs: [
    mk('r-1', '2026-12-07T12:00:00Z', [o('dns_record', id, 'app01.example-lab.test. A'), o('dns_record', noName, ''), o('dns_record', 'dns/record/n1', 'db01.example-lab.test. A')]),
  ] }) });
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const gone = b.id !== 'dns/record/n1';
    if (!b.dry) return r.fulfill(json({ ok: true, already_gone: true }));
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone, made: true, blocked: '', changed: false, confirm: 'c', label: gone ? b.id : 'db01.example-lab.test. A' }));
  });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (3)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('2 already gone');
  await box.getByText('2 already gone').click();
  await expect(box).toContainText('DNS name app01.example-lab.test. A');
  await expect(box).toContainText('DNS name (no name saved)');
  await expect(box).not.toContainText('74e2bd3f');
  await expect(box).not.toContainText('9c1d0e22');
});

// What the open list holds: single items and whole jobs in it, by name.
const line = (page: import('@playwright/test').Page, name: string) => page.locator('[data-made-list] tr').filter({ hasText: name });

// The same runs after the two deletes: the server marks those items removed.
function runsAfter(after: boolean) {
  const r = RUNS();
  if (after) for (const run of r.runs) for (const x of run.objects) if (['dns/record/n1', '7/lab-list/action_log'].includes(x.id)) x.state = 'removed';
  return r;
}

// The finished panel offers Refresh and says the list is not refreshed yet.
// The list's data changes only when the test says, so the 10 second poll cannot
// show the new state before Refresh does.
test('Undo all: Refresh the list reloads it, and the deleted items then show as Deleted', async ({ page }) => {
  let after = false;
  await stub(page, { runs: () => runsAfter(after) });
  await page.goto('/#made');
  await expect(page.locator('[data-made-item]')).toHaveCount(5);
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('The list has not been refreshed yet');
  await expect(page.locator('[data-made-item]')).toHaveCount(5);
  after = true;
  await box.getByRole('button', { name: 'Refresh the list' }).click();
  await expect(box).toContainText('The list is refreshed.');
  await expect(page.locator('[data-made-item]')).toHaveCount(3);
  await page.getByRole('tab', { name: 'Deleted', exact: true }).click();
  await expect(page.locator('[data-made-item][data-status="gone"]')).toHaveCount(2);
  for (const name of ['db01.example-lab.test. A', 'lab-list, log, in policy 7']) await expect(line(page, name)).toHaveCount(1);
});

test('Undo all: Close reloads the list too', async ({ page }) => {
  let after = false;
  await stub(page, { runs: () => runsAfter(after) });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  after = true;
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('[data-made-item]')).toHaveCount(3);
});

// What the check finds gone is recorded, so the list says Deleted without anyone pressing Delete.
function runsRecorded() {
  const r = RUNS();
  if (recorded.includes('ipam/subnet/s1')) for (const run of r.runs) for (const x of run.objects) if (x.id === 'ipam/subnet/s1') x.state = 'gone';
  return r;
}

test('Undo all: an item found gone is recorded, and the list then shows it as Deleted', async ({ page }) => {
  const live = await stub(page, { runs: runsRecorded });
  await page.goto('/#made');
  await expect(page.locator('[data-made-item]')).toHaveCount(5);
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box.locator('[data-undo-record]')).toContainText('1 item was already gone from Infoblox. The list is updated.');
  // The list matches without Refresh or a reload; nothing was deleted by recording.
  await expect(page.locator('[data-made-item]')).toHaveCount(4);
  expect(recorded).toEqual(['ipam/subnet/s1']);
  expect(live).toHaveLength(0);
  await box.getByText('1 already gone').click();
  await expect(box.getByRole('row', { name: /10\.250\.1\.0\/24.*The list is updated/ })).toBeVisible();
});

test('Undo all: with nothing to delete the button is Close, not Cancel', async ({ page }) => {
  await stub(page, { runs: () => ({ tenant: HERE, runs: [mk('r-5', '2026-12-07T12:00:00Z', [o('subnet', 'ipam/subnet/s1', '10.250.1.0/24')])] }) });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (1)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('0 will be deleted. 0 stays. 1 is already gone.');
  await expect(box.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await expect(box.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Close' })).toBeFocused();
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(box).toHaveCount(0);
});

test('Undo all: when recording is refused, the item says why and the list is called out of date', async ({ page }) => {
  await stub(page);
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fallback();
    return r.fulfill(json({ ok: false, error: 'Made on another account' }, 409));
  });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box.locator('[data-undo-record]')).toContainText('could not be updated: Made on another account');
  await expect(box.locator('[data-undo-record]')).toContainText('The list is out of date.');
  await expect(page.locator('[data-made-item]')).toHaveCount(5);
  await box.getByText('1 already gone').click();
  await expect(box.getByRole('row', { name: /10\.250\.1\.0\/24.*list was not updated: Made on another account/ })).toBeVisible();
});

test('Undo all: a read-only account records nothing and says the list is out of date', async ({ page }) => {
  await stub(page, { writable: false });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box.locator('[data-undo-record]')).toContainText('This account is look only, so the list cannot be updated.');
  expect(recorded).toHaveLength(0);
});

test('Undo all: a check that fails says why on that item, with the server\'s words', async ({ page }) => {
  await stub(page);
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry && b.id === 'dns/record/n1') return r.fulfill(json({ ok: false, error: 'Infoblox said no' }, 502));
    return r.fallback();
  });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await expect(page.getByRole('row', { name: /db01\.example-lab\.test\. A.*Stays: Could not check it: Infoblox said no\. It stays\./ })).toBeVisible();
});

test('Undo all: an address block that still holds networks stays, with what to do', async ({ page }) => {
  await stub(page, { runs: () => ({ tenant: HERE, runs: [mk('r-5', '2026-12-07T12:00:00Z', [o('address_block', 'ipam/address_block/b1', '10.251.0.0/16'), o('subnet', 'ipam/subnet/s2', '10.251.1.0/24')])] }) });
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const blocked = b.id === 'ipam/address_block/b1' ? 'This address block still holds 1 network(s), so it was not deleted. Delete the networks and other things inside it first, then try again.' : '';
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, changed: false, made: true, confirm: `c-${b.id}`, label: b.id === 'ipam/subnet/s2' ? '10.251.1.0/24' : '10.251.0.0/16' }));
  });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (2)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('1 will be deleted. 1 stays.');
  await expect(box.getByRole('row', { name: /Address block 10\.251\.0\.0\/16.*Stays: This address block still holds 1 network\(s\).*Then run Undo all again\./ })).toBeVisible();
  await expect(box.getByRole('row', { name: /Network 10\.251\.1\.0\/24.*Will be deleted/ })).toBeVisible();
});

test('Undo all: an IP space and a DNS view that still hold things stay, with what to do', async ({ page }) => {
  await stub(page, { runs: () => ({ tenant: HERE, runs: [mk('r-6', '2026-12-07T12:00:00Z', [o('ip_space', 'ipam/ip_space/sp1', 'bloxsmith-demo-jsmith'), o('dns_view', 'dns/view/v1', 'bloxsmith-demo-jsmith')])] }) });
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const blocked = b.kind === 'ip_space' ? 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.' : '';
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, changed: false, made: true, confirm: `c-${b.id}`, label: 'bloxsmith-demo-jsmith' }));
  });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (2)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('1 will be deleted. 1 stays.');
  await expect(box.getByRole('row', { name: /IP space bloxsmith-demo-jsmith.*Stays: This IP space still holds 1 address block\(s\).*Then run Undo all again\./ })).toBeVisible();
  await expect(box.getByRole('row', { name: /DNS view bloxsmith-demo-jsmith.*Will be deleted/ })).toBeVisible();
});

test('Undo all: hidden when nothing is left', async ({ page }) => {
  await stub(page, { empty: true });
  await page.goto('/#made');
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await expect(page.getByText('Nothing made in Bloxsmith is still there.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Undo all/ })).toHaveCount(0);
});
