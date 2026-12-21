import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { expectBoundedScroll } from './scroll-box-helpers';

// Made with Bloxsmith list (owner, 2026-12-09): "all over the place, no sorting,
// no filtering, no collapsing". One line per thing, a count line, a search, a
// Still there / Deleted / All choice, a kind filter, a sort, and groups that
// open and close. Every call is faked; nothing reaches Infoblox.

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
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, made: true, confirm: 'c', label: b.id }));
  });
  return removes;
}

const rows = (page: import('@playwright/test').Page, status?: string) =>
  page.locator(`[data-made-item]${status ? `[data-status="${status}"]` : ''}`);
const show = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('group', { name: 'Show' }).getByRole('button', { name, exact: true }).click();
const groups = (page: import('@playwright/test').Page) => page.locator('[data-made-group]');
async function openAll(page: import('@playwright/test').Page) {
  const closed = page.locator('[data-made-group]:not([open]) > summary');
  while ((await closed.count()) > 0) await closed.first().click();
}

test('the count line comes from the data, and Still there is the first view', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await expect(page.locator('[data-made-counts]')).toHaveText('4 still there · 4 deleted · 8 made in all');
  await expect(page.getByRole('button', { name: 'Undo all (3)' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Still there' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page, 'gone')).toHaveCount(0);
  await expect(page.locator('[data-made-foot]')).toContainText('Showing 4 of 8');
});

test('groups by day: the first is open, the others are closed, each says how many and how many are still there', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await expect(groups(page)).toHaveCount(2);
  await expect(groups(page).nth(0)).toHaveAttribute('open', '');
  await expect(groups(page).nth(1)).not.toHaveAttribute('open', '');
  await expect(groups(page).nth(0).locator('summary')).toContainText('3 items · 3 still there');
  await expect(groups(page).nth(1).locator('summary')).toContainText('1 item · 1 still there');
  await groups(page).nth(1).locator('summary').click();
  await expect(groups(page).nth(1)).toHaveAttribute('open', '');
  await groups(page).nth(0).locator('summary').click();
  await expect(groups(page).nth(0)).not.toHaveAttribute('open', '');
});

test('each chip changes the list, and nothing is hidden: Deleted and All show every deleted thing', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await show(page, 'Deleted');
  await openAll(page);
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page, 'gone')).toHaveCount(4);
  for (const name of ['10.250.0.1', 'lab.example.test.', 'custom-list', 'printer.example.com']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  await show(page, 'All');
  await openAll(page);
  await expect(rows(page)).toHaveCount(8);
  await expect(page.locator('[data-made-foot]')).toContainText('Showing 8 of 8');
});

const BLOCK_RUNS = (kind: string) => ({ ...RUNS, runs: [
  { id: 'blk', title: 'Address block', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address', objects: [o(kind, 'ipam/address_block/b1', '10.251.0.0/16')] },
  ...RUNS.runs] });

test('an address block has a plain word and Delete, and its check says Bloxsmith made it', async ({ page }) => {
  await stub(page);
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(BLOCK_RUNS('address_block'))));
  await page.goto('/#made');
  await expect(page.locator('[data-made-counts]')).toHaveText('5 still there · 4 deleted · 9 made in all');
  const row = rows(page).filter({ hasText: '10.251.0.0/16' }).first();
  await expect(row).toContainText('Address block');
  await expect(row).not.toContainText('Address_block');
  await expect(row).toContainText('Still there');
  await expect(row).not.toContainText('cannot delete this kind here');
  await row.getByRole('button', { name: 'Delete 10.251.0.0/16' }).click();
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
  await row.getByRole('button', { name: 'Delete 10.251.0.0/16' }).click();
  await expect(row.locator('[data-delete-check]')).toContainText('2 network(s)');
  await expect(row.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
});

test('an IP space and a DNS view each have Delete and no note, and a refused one shows the reason', async ({ page }) => {
  await stub(page);
  const why = 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.';
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ ...RUNS, runs: [
    { id: 'sp', title: 'Demo data', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address', objects: [o('ip_space', 'ipam/ip_space/sp1', 'bloxsmith-demo-sholland'), o('dns_view', 'dns/view/v1', 'bloxsmith-demo-sholland')] },
    ...RUNS.runs] })));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const blocked = b.kind === 'ip_space' ? why : '';
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, changed: false, made: true, confirm: 'c', label: 'bloxsmith-demo-sholland' }));
  });
  await page.goto('/#made');
  const space = rows(page).filter({ hasText: 'IP space' }).first();
  const view = rows(page).filter({ hasText: 'DNS view' }).first();
  for (const row of [space, view]) {
    await expect(row).toContainText('Still there');
    await expect(row).not.toContainText('cannot delete this kind here');
    await expect(row.locator('[data-no-delete]')).toHaveCount(0);
  }
  await space.getByRole('button', { name: 'Delete bloxsmith-demo-sholland' }).click();
  await expect(space.locator('[data-delete-check]')).toContainText('1 address block(s)');
  await expect(space.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await view.getByRole('button', { name: 'Delete bloxsmith-demo-sholland' }).click();
  await expect(view.locator('[data-delete-check]')).toContainText('Safe to delete.');
});

test('a kind with no delete here shows a plain word and a note, and still counts as still there', async ({ page }) => {
  await stub(page);
  // Was ip_space until 2026-12-09, when IP spaces and DNS views became deletable; a policy still has no delete.
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(BLOCK_RUNS('policy'))));
  await page.goto('/#made');
  await expect(page.locator('[data-made-counts]')).toHaveText('5 still there · 4 deleted · 9 made in all');
  const row = rows(page).filter({ hasText: '10.251.0.0/16' }).first();
  await expect(row).toContainText('Policy');
  await expect(row).not.toContainText('policy_');
  await expect(row).toContainText('Still there');
  await expect(row).toContainText('Bloxsmith cannot delete this kind here. Remove it in Infoblox.');
  await expect(row.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
});

test('a delete record folds into its item; one that matches nothing stays as a Deleted line', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await show(page, 'All');
  await openAll(page);
  const folded = rows(page).filter({ hasText: '10.250.0.1' });
  await expect(folded).toHaveCount(1);
  await expect(folded).toContainText('Deleted');
  await expect(folded).toContainText('deleted Dec 8, 2026');
  await expect(folded.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  const orphan = rows(page).filter({ hasText: 'printer.example.com' });
  await expect(orphan).toHaveCount(1);
  await expect(orphan).toContainText('Deleted');
  await expect(rows(page).filter({ hasText: 'Deleted 10.250.0.1' })).toHaveCount(0);
});

test('the kind filter lists only kinds in the data, and the search matches names', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await show(page, 'All');
  const kind = page.getByRole('combobox', { name: 'Kind' });
  expect(await kind.locator('option').allTextContents()).toEqual(['All kinds', 'Custom list', 'Demo server', 'DNS name', 'DNS zone', 'IP address', 'Network']);
  await pickOption(kind, 'IP address');
  await openAll(page);
  await expect(rows(page)).toHaveCount(2);
  await pickOption(kind, '');
  await page.getByRole('searchbox', { name: 'Search' }).fill('DB01');
  await openAll(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('db01.example-lab.test. A');
  await page.getByRole('searchbox', { name: 'Search' }).fill('no such thing');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('[data-made-none]')).toContainText('Nothing matches.');
  await page.getByRole('button', { name: 'Show everything' }).click();
  await openAll(page);
  await expect(rows(page)).toHaveCount(8);
});

test('sorting: oldest first reverses the days, name is one group, kind groups by kind', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  await show(page, 'All');
  const labels = () => groups(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-made-group')));
  const newest = await labels();
  expect(newest).toHaveLength(4);
  const sort = page.getByRole('combobox', { name: 'Sort' });
  await pickOption(sort, 'old');
  expect(await labels()).toEqual([...newest].reverse());
  await pickOption(sort, 'name');
  expect(await labels()).toEqual(['A to Z']);
  await openAll(page);
  const first = await rows(page).first().innerText();
  expect(first.startsWith('10.250.0.1')).toBe(true);
  await pickOption(sort, 'kind');
  expect(await labels()).toEqual(['Custom list', 'Demo server', 'DNS name', 'DNS zone', 'IP address', 'Network']);
});

test('a long list stops at a set height and scrolls inside, A to Z included', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stub(page);
  const objects = Array.from({ length: 80 }, (_, i) => o('address', `a/t${i}`, `10.252.0.${i + 1}`));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [{ id: 'many', title: 'Many addresses', created: '2026-12-07T12:00:00Z', tenant: HERE, status: 'built', objects }] })));
  await page.goto('/#made');
  await page.getByRole('combobox', { name: 'Sort' }).selectOption('name');
  const list = page.locator('[data-made-list]');
  await expect(rows(page)).toHaveCount(80);
  await expectBoundedScroll(list, rows(page).last(), 420);
});

test('every old control is still reachable: item Delete, whole-job Remove, demo server, older demo Remove', async ({ page }) => {
  const removes = await stub(page);
  await page.goto('/#made');
  await openAll(page);
  // Per-item Delete, with its one check.
  const item = rows(page).filter({ hasText: '10.251.0.0/24' });
  await item.getByRole('button', { name: 'Delete 10.251.0.0/24' }).click();
  await expect(item.locator('[data-delete-check]')).toContainText('Safe to delete.');
  await item.getByRole('button', { name: 'Cancel' }).click();
  // The whole job's Remove sits on the job's line, at the head of its items.
  const job = page.locator('[data-run="j1"]');
  await expect(job).toContainText('Network spg-demo-aws');
  await job.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(job.locator('[data-remove-plan]')).toContainText('10.251.0.0/24');
  expect(removes).toEqual([{ run: 'j1', dry: true }]);
  // The demo server in the job is a line with its own state.
  const demo = page.locator('[data-demo-server="c-1"]');
  await expect(demo).toContainText('demo server 10.99.0.5: ready');
  // Older demo servers keep their Remove.
  const older = page.locator('[data-older-demos]');
  await older.getByRole('button', { name: 'Remove' }).click();
  expect(removes.at(-1)).toEqual({ demo_change: 'c-older', dry: true });
  // And the finder, on its own view one link away.
  await page.getByRole('link', { name: 'Delete another item', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Delete another item' })).toBeVisible();
  await expect(page.locator('[data-panel-id="made-find"]').getByRole('button', { name: 'Find item' })).toBeVisible();
});

test('keyboard: a group heading opens with Enter and Space, and every control has a name', async ({ page }) => {
  await stub(page);
  await page.goto('/#made');
  const second = groups(page).nth(1);
  await second.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(second).toHaveAttribute('open', '');
  await page.keyboard.press('Space');
  await expect(second).not.toHaveAttribute('open', '');
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Kind' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort' })).toBeVisible();
  for (const name of ['Still there', 'Deleted', 'All']) {
    await expect(page.getByRole('group', { name: 'Show' }).getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', /true|false/);
  }
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Deleted', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Deleted', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('at 390 wide nothing scrolls sideways, even with every group and the Undo all summary open', async ({ page }) => {
  await stub(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#made');
  await show(page, 'All');
  await openAll(page);
  await rows(page).filter({ hasText: '10.251.0.0/24' }).getByRole('button', { name: 'Delete 10.251.0.0/24' }).click();
  await expect(page.locator('[data-delete-check="s/1"]')).toContainText('Safe to delete.');
  await page.locator('[data-run="j1"]').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('[data-run="j1"] [data-remove-plan]')).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});
