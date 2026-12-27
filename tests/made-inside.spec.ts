import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

// A refused IP space, DNS view or address block lists what is inside, says
// whether Bloxsmith made each, and offers Delete on each (owner, 2026-12-09:
// "offer to delete, suggest to do"). Every call is faked; nothing reaches Infoblox.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const o = (kind: string, id: string, label: string, state = 'created') => ({ kind, id, label, state });
const SPACE = 'ipam/ip_space/sp1';
const BLOCK = 'ipam/address_block/b1';
const NET = 'ipam/subnet/s9';
const HELD = 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.';

// A tiny Infoblox: the space holds what is in `inside` until each is deleted.
async function world(page: Page, opts: { writable?: boolean; inside?: Record<string, unknown>[]; blockHoldsNetwork?: boolean } = {}) {
  const inside = opts.inside ?? [{ kind: 'address_block', id: BLOCK, label: '10.250.0.0/16', made: true }];
  const gone = new Set<string>();
  const deletes: string[] = [];
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: opts.writable !== false })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [
    { id: 'r1', title: 'Demo data', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address',
      objects: [o('ip_space', SPACE, 'bloxsmith-demo-jsmith')] }] })));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const left = inside.filter((x) => !gone.has(String(x.id)));
    if (b.id === SPACE) {
      const blocked = left.length ? HELD : '';
      if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, inside: left, more: 0, changed: false, made: true, confirm: 'cs', label: 'bloxsmith-demo-jsmith' }));
      deletes.push(b.id);
      return r.fulfill(json({ ok: true }));
    }
    const it = inside.find((x) => x.id === b.id);
    const blocked = b.id === BLOCK && opts.blockHoldsNetwork && !gone.has(NET) ? 'This address block still holds 1 network(s), so it was not deleted. Delete the networks and other things inside it first, then try again.' : '';
    const kids = blocked ? [{ kind: 'subnet', id: NET, label: '10.250.1.0/24', made: false }] : [];
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked, inside: kids, more: 0, changed: false, made: it?.made === true, confirm: `c-${b.id}`, label: String(it?.label ?? b.id) }));
    deletes.push(b.id);
    gone.add(b.id);
    return r.fulfill(json({ ok: true }));
  });
  return { deletes };
}

const spaceRow = (page: Page) => page.locator('[data-made-item]').filter({ hasText: 'bloxsmith-demo-jsmith' }).first();

test('a refused IP space lists the block inside with who made it, and its Delete opens its own confirm; deleting it lets the space show Delete', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  const list = row.getByRole('list', { name: 'What is inside bloxsmith-demo-jsmith' });
  await expect(list).toContainText('Address block 10.250.0.0/16');
  await expect(list).toContainText('Made by Bloxsmith');
  await expect(list).not.toContainText('Not made by Bloxsmith');
  // The space itself offers no Delete it, and says Close.
  await expect(row.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Close' })).toBeVisible();
  // The inside item's Delete opens its own one confirmation, and deletes nothing yet.
  await list.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' }).click();
  const confirm = list.locator('[data-delete-check]').first();
  await expect(confirm).toContainText('Address block 10.250.0.0/16');
  await expect(confirm).toContainText('Made by Bloxsmith.');
  await expect(confirm).toContainText('Deleting cannot be undone in Infoblox.');
  expect(w.deletes).toEqual([]);
  await confirm.getByRole('button', { name: 'Delete it' }).click();
  // The space is checked again and now offers its own Delete it.
  await expect(row.getByRole('button', { name: 'Delete it' })).toBeVisible();
  await expect(row.getByRole('list', { name: /What is inside/ })).toHaveCount(0);
  expect(w.deletes).toEqual([BLOCK]);
});

test('an item not made by Bloxsmith says so in the warning colour, and a nested container lists its own contents', async ({ page }) => {
  await world(page, { inside: [{ kind: 'address_block', id: BLOCK, label: '10.250.0.0/16', made: false }], blockHoldsNetwork: true });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  const outer = row.getByRole('list', { name: 'What is inside bloxsmith-demo-jsmith' });
  await expect(outer).toContainText('Not made by Bloxsmith');
  await outer.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' }).click();
  const nested = outer.getByRole('list', { name: 'What is inside Address block 10.250.0.0/16' });
  await expect(nested).toContainText('Network 10.250.1.0/24');
  await expect(nested).toContainText('Not made by Bloxsmith');
  await expect(nested.getByRole('button', { name: 'Delete Network 10.250.1.0/24' })).toBeVisible();
});

test('the confirmation of an inside item names it as its own check does, not as the list did', async ({ page }) => {
  await world(page);
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.id !== BLOCK) return r.fallback();
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, made: true, confirm: 'c', label: '10.250.0.0/17' }));
  });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  const list = row.getByRole('list', { name: 'What is inside bloxsmith-demo-jsmith' });
  await list.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' }).click();
  await expect(list.locator('[data-delete-check]').first()).toContainText('Address block 10.250.0.0/17');
});

test('the inside Delete is reachable and labelled by keyboard, and no Delete all is offered', async ({ page }) => {
  await world(page);
  await page.goto('/#made');
  const row = spaceRow(page);
  const open = row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' });
  await open.focus();
  await page.keyboard.press('Enter');
  const inner = row.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' });
  await expect(inner).toBeVisible();
  await inner.focus();
  await expect(inner).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row.getByRole('button', { name: 'Delete it' })).toBeVisible();
  await expect(row.getByRole('button', { name: /delete all|delete everything/i })).toHaveCount(0);
});

test('a list longer than the cap says how many more, and the check lists nothing it could not read', async ({ page }) => {
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: true })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [
    { id: 'r1', title: 'Demo data', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address', objects: [o('ip_space', SPACE, 'bloxsmith-demo-jsmith')] }] })));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    const inside = Array.from({ length: 10 }, (_, i) => ({ kind: 'address_block', id: `ipam/address_block/c${i}`, label: `10.250.${i}.0/24`, made: true }));
    return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: HELD, inside, more: 3, more_at_least: true, changed: false, made: true, confirm: 'c', label: 'bloxsmith-demo-jsmith' }));
  });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  await expect(row.getByRole('list', { name: /What is inside/ }).getByRole('listitem')).toHaveCount(10);
  await expect(row).toContainText('And at least 3 more');
});

test('a read-only account sees the rows, and the inside item cannot be deleted', async ({ page }) => {
  const w = await world(page, { writable: false });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  const list = row.getByRole('list', { name: /What is inside/ });
  await list.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' }).click();
  await expect(list.getByRole('button', { name: 'Delete it' })).toBeDisabled();
  expect(w.deletes).toEqual([]);
});

test('Undo all: a Stays row lists what is inside, each with its own Delete, and says to run Undo all again', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (1)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box.getByRole('row', { name: /IP space bloxsmith-demo-jsmith.*Stays: it still holds 1 address block\(s\)\./ })).toBeVisible();
  const list = box.getByRole('list', { name: 'What is inside IP space bloxsmith-demo-jsmith' });
  await expect(list).toContainText('Address block 10.250.0.0/16');
  await expect(list).toContainText('Made by Bloxsmith');
  await expect(box).toContainText('Delete what is inside, then run Undo all again.');
  // Delete it from its own Delete; the space is then checked again and will be deleted.
  await list.getByRole('button', { name: 'Delete Address block 10.250.0.0/16' }).click();
  await list.getByRole('button', { name: 'Delete it' }).click();
  await expect(box.getByRole('row', { name: /IP space bloxsmith-demo-jsmith.*Will be deleted/ })).toBeVisible();
  expect(w.deletes).toEqual([BLOCK]);
});

test('at 1024 wide the refused panel stays inside the page, with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await world(page);
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: 'Undo bloxsmith-demo-jsmith' }).click();
  await expect(row.getByRole('list', { name: /What is inside/ })).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
  const box = await row.locator('[data-delete-open] [role="group"]').first().boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(1024);
});
