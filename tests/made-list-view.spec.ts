import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { everyPage, range } from './pager';

// Made in Bloxsmith (owner, 2026-12-09): "all over the place, no sorting, no
// filtering, no collapsing". One line per thing or job under its day, a search,
// a kind filter, a sort, jobs that open, and Deleted on a tab of its own. Every call is faked; nothing reaches Infoblox.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const o = (kind: string, id: string, label: string, state = 'created') => ({ kind, id, label, state });

const RUNS = {
  tenant: HERE,
  demo: { 'c-1': { change: 'c-1', status: 'ready', ip: '10.99.0.5', created: '2026-12-07T12:00:00Z', tenant: HERE } },
  older_demos: [{ change: 'c-older', status: 'ready', ip: '10.99.0.9', created: '2026-11-01T10:00:00Z', tenant: '' }],
  runs: [
    { id: 'd1', title: 'Deleted 10.250.0.1', created: '2026-12-08T10:00:00Z', source: 'delete', tenant: HERE, status: 'built',
      objects: [o('address', 'a/2', '10.250.0.1', 'removed'), { ...o('dns_record', 'orphan', 'printer.example.com', 'removed'), has_copy: true }] },
    { id: 'j1', title: 'Network spg-demo-aws', created: '2026-12-07T12:00:00Z', tenant: HERE, status: 'built',
      objects: [o('subnet', 's/1', '10.251.0.0/24'), o('address', 'a/1', '10.250.1.1'), o('address', 'a/2', '10.250.0.1'), o('demo_server', 'c-1', 'demo server')] },
    { id: 'j2', title: 'DNS names for the lab', created: '2026-12-02T09:00:00Z', tenant: HERE, status: 'built',
      objects: [o('dns_record', 'n/1', 'db01.example-lab.test. A'), o('dns_zone', 'z1', 'lab.example.test.', 'removed')] },
    { id: 'l1', title: 'Site list custom-list', created: '2026-11-13T09:00:00Z', source: 'lists', tenant: HERE, status: 'built',
      objects: [o('custom_list', '42', 'custom-list', 'removed')] },
  ],
};

async function stub(page: import('@playwright/test').Page) {
  const removes: Record<string, unknown>[] = [];
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: true })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(RUNS)));
  await page.route('**/api/desk/remove', (r) => {
    const b = r.request().postDataJSON();
    removes.push(b);
    return r.fulfill(json({ dry_run: true, would_remove: [{ id: 's/1', label: '10.251.0.0/24', exists: true }] }));
  });
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, made: true, confirm: 'c', label: RUNS.runs.flatMap((x) => x.objects).find((x) => x.id === b.id)?.label ?? b.id }));
  });
  return removes;
}

const rows = (page: import('@playwright/test').Page, status?: string) =>
  page.locator(`[data-made-item]${status ? `[data-status="${status}"]` : ''}`);
const days = (page: import('@playwright/test').Page) => page.locator('[data-made-group]');
const more = (page: import('@playwright/test').Page, id: string) => page.locator(`[data-run="${id}"] .calm-more`);
// The items of a job wait behind its "1 item" or "3 items" button.
async function openAll(page: import('@playwright/test').Page) {
  const closed = page.locator('.calm-more[aria-expanded="false"]');
  await expect(closed.first()).toBeVisible();
  while ((await closed.count()) > 0) await closed.first().click();
}

test('what is still there comes first, one line for each job under its day', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await expect(page.getByRole('button', { name: 'Undo all (3)' })).toBeVisible();
  await expect(days(page)).toHaveCount(2);
  await expect(days(page).nth(0)).toHaveAttribute('data-made-group', 'Dec 7, 2026');
  await expect(days(page).nth(1)).toHaveAttribute('data-made-group', 'Dec 2, 2026');
  await expect(page.locator('[data-job-line]')).toHaveCount(2);
  await expect(more(page, 'j1')).toHaveText('3 items');
  await expect(more(page, 'j2')).toHaveText('1 item');
  await openAll(page);
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page, 'gone')).toHaveCount(0);
});

test('a job opens and closes to show its items', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await expect(more(page, 'j1')).toHaveAttribute('aria-expanded', 'false');
  await expect(rows(page)).toHaveCount(0);
  await more(page, 'j1').click();
  await expect(more(page, 'j1')).toHaveAttribute('aria-expanded', 'true');
  await expect(rows(page)).toHaveCount(3);
  await more(page, 'j1').click();
  await expect(rows(page)).toHaveCount(0);
});

test('nothing is hidden: Deleted shows every deleted thing', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await page.getByRole('tab', { name: 'Deleted', exact: true }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page, 'gone')).toHaveCount(4);
  for (const name of ['10.250.0.1', 'lab.example.test.', 'custom-list', 'printer.example.com']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
});

const BLOCK_RUNS = (kind: string) => ({ ...RUNS, runs: [
  { id: 'blk', title: 'Address block', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address', objects: [o(kind, 'ipam/address_block/b1', '10.251.0.0/16')] },
  ...RUNS.runs] });

test('an address block has a plain word and Undo, and its check says Bloxsmith made it', async ({ page }) => {
  await stub(page);
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(BLOCK_RUNS('address_block'))));
  await page.goto('/#made');
  const row = rows(page).filter({ hasText: '10.251.0.0/16' }).first();
  await expect(row).toContainText('Address block');
  await expect(row).not.toContainText('Address_block');
  await row.getByRole('button', { name: 'Undo 10.251.0.0/16' }).click();
  await expect(row.locator('[data-delete-check]')).toContainText('Safe to delete.');
  expect(await page.getByRole('combobox', { name: 'Kind' }).locator('option').allTextContents()).toContain('Address block');
});

test('an address block that still holds things shows the reason and offers no Delete it', async ({ page }) => {
  await stub(page);
  const why = 'This address block still holds 2 network(s), so it was not deleted. Delete the networks and other things inside it first, then try again.';
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(BLOCK_RUNS('address_block'))));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.id !== 'ipam/address_block/b1') return r.fallback();
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: why, changed: false, made: true, confirm: 'c', label: '10.251.0.0/16' }));
  });
  await page.goto('/#made');
  const row = rows(page).filter({ hasText: '10.251.0.0/16' }).first();
  await row.getByRole('button', { name: 'Undo 10.251.0.0/16' }).click();
  await expect(row.locator('[data-delete-check]')).toContainText('2 network(s)');
  await expect(row.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
});

test('an IP space and a DNS view each have Undo and no note, and a refused one shows the reason', async ({ page }) => {
  await stub(page);
  const why = 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.';
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ ...RUNS, runs: [
    { id: 'sp', title: 'Demo data', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address', objects: [o('ip_space', 'ipam/ip_space/sp1', 'bloxsmith-demo-jsmith'), o('dns_view', 'dns/view/v1', 'bloxsmith-demo-jsmith')] },
    ...RUNS.runs] })));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const blocked = b.kind === 'ip_space' ? why : '';
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, changed: false, made: true, confirm: 'c', label: 'bloxsmith-demo-jsmith' }));
  });
  await page.goto('/#made');
  const space = page.locator('[data-made-id="ipam/ip_space/sp1"]');
  const view = page.locator('[data-made-id="dns/view/v1"]');
  await expect(space).toContainText('IP space');
  await expect(view).toContainText('DNS view');
  for (const row of [space, view]) {
    await expect(row.locator('[data-no-delete]')).toHaveCount(0);
  }
  await space.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  await expect(space.locator('[data-delete-check]')).toContainText('1 address block(s)');
  await expect(space.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await view.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  await expect(view.locator('[data-delete-check]')).toContainText('Safe to delete.');
});

test('a kind with no delete here shows a plain word and where to remove it', async ({ page }) => {
  await stub(page);
  // Was ip_space until 2026-12-09, when IP spaces and DNS views became deletable; a policy still has no delete.
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(BLOCK_RUNS('policy'))));
  await page.goto('/#made');
  const row = rows(page).filter({ hasText: '10.251.0.0/16' }).first();
  await expect(row).toContainText('Policy');
  await expect(row).not.toContainText('policy_');
  await expect(row).toContainText('Remove it in Infoblox');
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('a delete record folds into its item, dated by the delete; one that matches nothing stays as a line', async ({ page }) => {
  await stub(page);
  await page.goto('/#made?show=deleted');
  const folded = rows(page).filter({ hasText: '10.250.0.1' });
  await expect(folded).toHaveCount(1);
  await expect(folded).toContainText('No copy was kept');
  await expect(folded.getByRole('button')).toHaveCount(0);
  const orphan = rows(page).filter({ hasText: 'printer.example.com' });
  await expect(orphan).toHaveCount(1);
  await expect(orphan.getByRole('button', { name: 'Restore printer.example.com' })).toBeVisible();
  await expect(rows(page).filter({ hasText: 'Deleted 10.250.0.1' })).toHaveCount(0);
  // Both went on Dec 8. The other two were removed with no time kept, which is said.
  await expect(days(page)).toHaveText([/^Dec 8, 2026\s*2$/, /^Time not recorded\s*2$/]);
});

test('the kind filter lists only kinds in the data, and the search matches names', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  const kind = page.getByRole('combobox', { name: 'Kind' });
  const find = page.getByRole('searchbox', { name: 'Find a change' });
  await expect(kind.locator('option')).toHaveText(['Kind', 'Demo server', 'DNS name', 'IP address', 'Network']);
  // Narrowing opens the jobs that hold a match.
  await pickOption(kind, 'IP address');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('10.250.1.1');
  await pickOption(kind, '');
  await find.fill('DB01');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('db01.example-lab.test. A');
  await find.fill('no such thing');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('[data-made-none]')).toContainText('Nothing matches.');
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect(find).toHaveValue('');
  await openAll(page);
  await expect(rows(page)).toHaveCount(4);
  await page.getByRole('tab', { name: 'Deleted', exact: true }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(kind.locator('option')).toHaveText(['Kind', 'Custom list', 'DNS name', 'DNS zone', 'IP address']);
});

test('sorting: When puts the oldest day first and back, Item sorts by name with no days', async ({ page }) => {
  await stub(page);
  await page.goto('/#made?show=deleted');
  await expect(rows(page)).toHaveCount(4);
  const when = page.getByRole('columnheader', { name: 'Deleted' });
  const name = page.getByRole('columnheader', { name: 'Item' });
  const labels = () => days(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-made-group')));
  const newest = await labels();
  expect(newest).toEqual(['Dec 8, 2026', 'No date']);
  await when.getByRole('button').click();
  await expect(when).toHaveAttribute('aria-sort', 'ascending');
  expect(await labels()).toEqual([...newest].reverse());
  await when.getByRole('button').click();
  expect(await labels()).toEqual(newest);
  await name.getByRole('button').click();
  await expect(name).toHaveAttribute('aria-sort', 'ascending');
  await expect(days(page)).toHaveCount(0);
  await expect(rows(page).locator('th')).toContainText(['10.250.0.1', 'custom-list', 'lab.example.test.', 'printer.example.com']);
});

test('a long history opens with its newest days, and Next reaches the oldest', async ({ page }) => {
  await stub(page);
  const day = (id: string, created: string, n: number) => ({ id, title: id, created, source: 'address', tenant: HERE, status: 'built',
    objects: Array.from({ length: n }, (_, i) => o('address', `a/${id}${i}`, `${id}-${i}`)) });
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [day('many', '2026-12-07T12:00:00Z', 200), day('old', '2026-12-02T12:00:00Z', 5)] })));
  await page.goto('/#made');
  const list = page.locator('main');
  await expect(rows(page)).toHaveCount(12);
  await expect(range(list)).toHaveText('1 to 12 of 205');
  await expect(days(page)).toHaveCount(1);
  let seen = 0;
  await everyPage(list, async () => { seen += await rows(page).count(); });
  expect(seen).toBe(205);
  await expect(range(list)).toHaveText('205 of 205');
  // The day is named again on a page it carries on to.
  await expect(days(page)).toHaveCount(1);
});

test('every old control is still reachable: item Undo, whole-job Undo, demo server, older demo Remove', async ({ page }) => {
  const removes = await stub(page);
  await page.goto('/#made');
  await openAll(page);
  // Per-item Undo, with its one check.
  const item = rows(page).filter({ hasText: '10.251.0.0/24' });
  await item.getByRole('button', { name: 'Undo 10.251.0.0/24' }).click();
  await expect(item.locator('[data-delete-check]')).toContainText('Safe to delete.');
  await item.getByRole('button', { name: 'Cancel' }).click();
  // The whole job's Undo sits on the job's line, at the head of its items.
  const job = page.locator('[data-run="j1"]');
  await expect(job).toContainText('Network spg-demo-aws');
  await job.getByRole('button', { name: 'Undo Network spg-demo-aws' }).click();
  await expect(job.locator('[data-remove-plan]')).toContainText('10.251.0.0/24');
  expect(removes).toEqual([{ run: 'j1', dry: true }]);
  // The demo server in the job is a line with its own state.
  const demo = page.locator('[data-demo-server="c-1"]');
  await expect(demo).toContainText('demo server 10.99.0.5: ready');
  // Older demo servers keep their Remove.
  const older = page.locator('[data-older-demos]');
  await older.getByRole('button', { name: 'Remove' }).click();
  expect(removes.at(-1)).toEqual({ demo_change: 'c-older', dry: true });
  // The finder is available in search.
  await page.locator('.calm-side').waitFor();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('Delete any item');
  await palette.getByRole('option', { name: 'Delete any item', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Delete any item' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find item' })).toBeVisible();
});

test('keyboard: a job opens with Enter and Space, a slash goes to the search, and every control has a name', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  const job = more(page, 'j1');
  await job.focus();
  await page.keyboard.press('Enter');
  await expect(job).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(job).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Find a change' })).toBeFocused();
  await expect(page.getByRole('combobox', { name: 'Kind' })).toBeVisible();
  for (const name of ['Item', 'When']) await expect(page.getByRole('columnheader', { name }).getByRole('button')).toBeVisible();
  await expect(job).toHaveAccessibleName('3 items in Network spg-demo-aws');
});

test('at 1024 wide nothing scrolls sideways, even with every job and check open', async ({ page }) => {
  await stub(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#made');
  await openAll(page);
  await rows(page).filter({ hasText: '10.251.0.0/24' }).getByRole('button', { name: 'Undo 10.251.0.0/24' }).click();
  await expect(page.locator('[data-delete-check="s/1"]')).toContainText('Safe to delete.');
  await page.locator('[data-run="j1"]').getByRole('button', { name: 'Undo Network spg-demo-aws' }).click();
  await expect(page.locator('[data-run="j1"] [data-remove-plan]')).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});
