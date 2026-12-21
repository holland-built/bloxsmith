import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

// "Delete what is inside, then this IP space": one button, one confirmation
// listing every item in delete order, then one delete at a time with a result
// per item; a failure stops the run and stays on screen (owner, 2026-12-09:
// "i keep doing the same thing over and over again"). Every call is faked, and
// the fake follows the real rules: a container refuses while anything is in it.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const SPACE = 'ipam/ip_space/sp1';
const BLOCK = 'ipam/address_block/b1';
const NEWB = 'ipam/address_block/b2';
const LABEL = { [SPACE]: 'bloxsmith-demo-sholland', [BLOCK]: '10.241.0.0/16', [NEWB]: '10.242.0.0/16' } as Record<string, string>;
const MADE = { [SPACE]: true, [BLOCK]: false, [NEWB]: false } as Record<string, boolean>;

type Opts = { more?: number; unlisted?: number; failBlockDelete?: { status: number; body?: unknown } | 'network'; staleBlockCode?: boolean; bumpSpaceCode?: boolean };

async function world(page: Page, opts: Opts = {}) {
  const state = { alive: new Set([SPACE, BLOCK]), deletes: [] as string[], writable: true, opts: { ...opts }, checks: [] as string[], spaceVer: 1 };
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: state.writable })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [
    { id: 'r1', title: 'Demo data', created: '2026-12-09T09:00:00Z', tenant: HERE, status: 'built', source: 'address',
      objects: [{ kind: 'ip_space', id: SPACE, label: LABEL[SPACE], state: state.alive.has(SPACE) ? 'created' : 'removed' }] }] })));
  const code = (id: string) => (id === SPACE ? `code-${id}-${state.spaceVer}` : `code-${id}`);
  await page.route('**/api/made/delete', async (r) => {
    const b = r.request().postDataJSON();
    const id = String(b.id);
    const kind = String(b.kind);
    if (!state.alive.has(id)) return r.fulfill(json({ ok: true, dry_run: b.dry, gone: true, already_gone: !b.dry, kind, id, label: id, confirm: 'gone' }));
    const kids = id === SPACE ? [BLOCK, NEWB].filter((k) => state.alive.has(k)) : [];
    const holds = kids.length > 0;
    const blocked = holds ? `This IP space still holds ${kids.length} address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.` : '';
    const inside = kids.map((k) => ({ kind: 'address_block', id: k, label: LABEL[k], made: MADE[k] }));
    if (b.dry) {
      state.checks.push(id);
      const stale = state.opts.staleBlockCode && id === BLOCK && state.checks.filter((x) => x === BLOCK).length > 1;
      return r.fulfill(json({ ok: true, dry_run: true, kind, id, gone: false, blocked, inside, more: holds ? state.opts.more ?? 0 : 0, more_at_least: false,
        unlisted: holds ? state.opts.unlisted ?? 0 : 0, changed: false, made: MADE[id], confirm: stale ? 'other' : code(id), label: LABEL[id] }));
    }
    if (id === BLOCK && state.opts.failBlockDelete) {
      const f = state.opts.failBlockDelete;
      if (f === 'network') return r.abort('failed');
      return r.fulfill(json(f.body ?? { ok: false, error: 'Infoblox said it still holds 1 network.' }, f.status));
    }
    if (blocked) return r.fulfill(json({ ok: false, error: blocked }, 409));
    if (b.confirm !== code(id)) return r.fulfill(json({ ok: false, error: 'It changed since the check, or it was not checked first. Nothing was deleted. Check again to see it as it is now.' }, 409));
    state.deletes.push(id);
    state.alive.delete(id);
    if (id === BLOCK && state.opts.bumpSpaceCode) state.spaceVer++;
    return r.fulfill(json({ ok: true }));
  });
  return state;
}

const spaceRow = (page: Page) => page.locator('[data-made-item]').filter({ hasText: LABEL[SPACE] }).first();
const status = (page: Page) => page.getByRole('status').filter({ hasText: /Done|Stopped|Deleting/ });

async function toConfirm(page: Page) {
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
  await row.getByRole('button', { name: 'Delete what is inside, then this IP space' }).click();
  return row;
}

test('a space with an empty block not made by Bloxsmith: one button, one confirmation, both deleted in order, space last', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
  // The refused box: the inside list and the one main button, plus Close.
  await expect(row.getByRole('list', { name: /What is inside/ })).toContainText('Not made by Bloxsmith');
  await expect(row.getByRole('button', { name: 'Close' })).toBeVisible();
  await row.getByRole('button', { name: 'Delete what is inside, then this IP space' }).click();
  // One confirmation: every item in order, who made it, the warning, focus on Cancel.
  const box = row.getByRole('group', { name: /and what is inside/ });
  const items = box.getByRole('list', { name: 'Items in delete order' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('1. Address block 10.241.0.0/16');
  await expect(items.nth(0)).toContainText('Not made by Bloxsmith');
  await expect(items.nth(1)).toContainText(`2. IP space ${LABEL[SPACE]}`);
  await expect(items.nth(1)).toContainText('Made by Bloxsmith');
  await expect(box).toContainText('1 of these was not made by Bloxsmith. Deleting cannot be undone in Infoblox.');
  await expect(box.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(w.deletes).toEqual([]);
  await box.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  expect(w.deletes).toEqual([BLOCK, SPACE]);
  // The result stays until it is closed, even though the list now says Deleted.
  await page.getByRole('button', { name: 'Refresh the list' }).click();
  await expect(page.locator('[data-inside-refresh]')).toHaveText('The list is refreshed.');
  await expect(row.locator('th')).toContainText('Deleted');
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toHaveCount(0);
});

test('a space whose code moves when its block is deleted is still deleted in the same run', async ({ page }) => {
  const w = await world(page, { bumpSpaceCode: true });
  const row = await toConfirm(page);
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  expect(w.deletes).toEqual([BLOCK, SPACE]);
});

test('a failing child stops the run with its reason, the space is not attempted, and trying the rest works', async ({ page }) => {
  const w = await world(page, { failBlockDelete: { status: 409, body: { ok: false, error: 'Infoblox said it still holds 1 network.' } } });
  const row = await toConfirm(page);
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  const res = page.getByRole('status').filter({ hasText: 'Stopped: 0 deleted, 2 not deleted' });
  await expect(res).toBeVisible();
  await expect(res).toContainText('Infoblox said it still holds 1 network.');
  await expect(res).toContainText('Not attempted');
  expect(w.deletes).toEqual([]);
  // The cause is gone; trying the rest checks first and deletes both.
  w.opts.failBlockDelete = undefined;
  await res.getByRole('button', { name: 'Try the rest again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 deleted' })).toBeVisible();
  expect(w.deletes).toEqual([BLOCK, SPACE]);
});

test('Try the rest again with something new inside goes back to the confirmation and deletes nothing more', async ({ page }) => {
  const w = await world(page, { failBlockDelete: { status: 409, body: { ok: false, error: 'Infoblox said it still holds 1 network.' } } });
  const row = await toConfirm(page);
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  const res = page.getByRole('status').filter({ hasText: 'Stopped: 0 deleted, 2 not deleted' });
  await expect(res).toBeVisible();
  // The cause goes away, but a new block has appeared inside the space.
  w.opts.failBlockDelete = undefined;
  w.alive.add(NEWB);
  await res.getByRole('button', { name: 'Try the rest again' }).click();
  const box = row.getByRole('group', { name: /and what is inside/ });
  await expect(box.getByRole('alert')).toContainText('new or changed since you confirmed');
  await expect(box.getByRole('list', { name: 'Items in delete order' }).getByRole('listitem')).toHaveCount(3);
  await expect(box.getByRole('button', { name: 'Delete 3 items' })).toBeVisible();
  expect(w.deletes).toEqual([]);
  // Confirming again deletes all three, the space last.
  await box.getByRole('button', { name: 'Delete 3 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 3 deleted' })).toBeVisible();
  expect(w.deletes[w.deletes.length - 1]).toBe(SPACE);
});

test('a failure with no answer at all, or a 500, keeps its reason on screen', async ({ page }) => {
  for (const fail of ['network', { status: 500, body: { ok: false, error: 'boom' } }] as Opts['failBlockDelete'][]) {
    const p = await page.context().newPage();
    await world(p, { failBlockDelete: fail });
    const row = await toConfirm(p);
    await row.getByRole('button', { name: 'Delete 2 items' }).click();
    const res = p.getByRole('status').filter({ hasText: /Stopped/ });
    await expect(res).toContainText(/may or may not have happened|No answer|Could not/i);
    await expect(res).toContainText('Not attempted');
    await p.close();
  }
});

test('a list that is not complete hides the button and says why', async ({ page }) => {
  await world(page, { more: 2 });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
  await expect(row.getByRole('list', { name: /What is inside/ })).toBeVisible();
  await expect(row.getByRole('button', { name: /Delete what is inside/ })).toHaveCount(0);
  await expect(row.locator('[data-inside-why]')).toContainText('more than this list shows');
  // Things the page cannot list: the same.
  const p2 = await page.context().newPage();
  await world(p2, { unlisted: 1 });
  await p2.goto('/#made');
  const row2 = spaceRow(p2);
  await row2.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
  await expect(row2.getByRole('button', { name: /Delete what is inside/ })).toHaveCount(0);
  await expect(row2.locator('[data-inside-why]')).toContainText('cannot delete');
});

test('a code that is stale at its turn is refused and nothing more is deleted', async ({ page }) => {
  const w = await world(page, { staleBlockCode: true });
  const row = await toConfirm(page);
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  const res = page.getByRole('status').filter({ hasText: /Stopped/ });
  await expect(res).toContainText('It changed since the check');
  await expect(res).toContainText('Not attempted');
  expect(w.deletes).toEqual([]);
});

test('access lost mid-run sends nothing more', async ({ page }) => {
  const w = await world(page);
  const row = await toConfirm(page);
  // The block is deleted, then the account stops taking changes before the space.
  await page.route('**/api/made/delete', async (r) => {
    const b = r.request().postDataJSON();
    if (!b.dry && b.id === BLOCK) w.writable = false;
    await r.fallback();
  });
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  const res = page.getByRole('status').filter({ hasText: /Stopped/ });
  await expect(res).toContainText('no longer takes changes');
  expect(w.deletes).toEqual([BLOCK]);
});

test('a read-only account sees the confirmation, with the final Delete off and the reason stated', async ({ page }) => {
  const w = await world(page);
  w.writable = false;
  const row = await toConfirm(page);
  const box = row.getByRole('group', { name: /and what is inside/ });
  await expect(box).toContainText('This account is look only, so nothing can be deleted.');
  await expect(box.getByRole('button', { name: 'Delete 2 items' })).toBeDisabled();
  expect(w.deletes).toEqual([]);
});

test('while another delete or Undo all holds the lock, the combined delete sends nothing', async ({ page }) => {
  const w = await world(page);
  const row = await toConfirm(page);
  // Another tab (or Undo all) holds the lock for as long as this page lives.
  await page.evaluate(() => { navigator.locks.request('bloxsmith-undo-all', () => new Promise(() => {})); });
  await row.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(row.getByRole('alert')).toContainText('already running in another tab');
  await expect(row.getByRole('button', { name: 'Delete 2 items' })).toHaveCount(0);
  expect(w.deletes).toEqual([]);
});

test('Cancel returns to the refused box and deletes nothing', async ({ page }) => {
  const w = await world(page);
  const row = await toConfirm(page);
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.getByRole('button', { name: 'Delete what is inside, then this IP space' })).toBeVisible();
  expect(w.deletes).toEqual([]);
});

// The single Delete on an inside item: when it fails, the reason stays on the
// nested box and nothing reloads the list under it.
test('a failed delete of one inside item keeps its box open with the reason, and can be retried', async ({ page }) => {
  const w = await world(page, { failBlockDelete: { status: 409, body: { ok: false, error: 'It changed since the check, or it was not checked first. Nothing was deleted. Check again to see it as it is now.' } } });
  await page.goto('/#made');
  const row = spaceRow(page);
  await row.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
  const list = row.getByRole('list', { name: /What is inside/ });
  await list.getByRole('button', { name: 'Delete Address block 10.241.0.0/16' }).click();
  await expect(list).toContainText('Not made by Bloxsmith. Are you sure?');
  await list.getByRole('button', { name: 'Delete it' }).click();
  await expect(list.locator('[data-delete-failure]')).toContainText('Check again to see it as it is now.');
  // Still there after the page's own poll and after the parent's list is read again.
  await page.waitForTimeout(1500);
  await expect(list.locator('[data-delete-failure]')).toBeVisible();
  await expect(list.getByRole('button', { name: 'Cancel' })).toBeVisible();
  // A 409 offers a fresh check; with the cause gone, it deletes.
  w.opts.failBlockDelete = undefined;
  await list.getByRole('button', { name: 'Check again' }).click();
  await list.getByRole('button', { name: 'Delete it' }).click();
  await expect(row.getByRole('button', { name: 'Delete it' })).toBeVisible();
  expect(w.deletes).toEqual([BLOCK]);
});

test('a failed delete of one inside item with a 500 or no answer keeps the reason too', async ({ page }) => {
  for (const fail of ['network', { status: 500, body: { ok: false, error: 'boom' } }] as Opts['failBlockDelete'][]) {
    const p = await page.context().newPage();
    await world(p, { failBlockDelete: fail });
    await p.goto('/#made');
    const row = spaceRow(p);
    await row.getByRole('button', { name: `Undo ${LABEL[SPACE]}` }).click();
    const list = row.getByRole('list', { name: /What is inside/ });
    await list.getByRole('button', { name: 'Delete Address block 10.241.0.0/16' }).click();
    await list.getByRole('button', { name: 'Delete it' }).click();
    await expect(list.locator('[data-delete-failure]')).toContainText(/may or may not have happened/);
    await expect(list.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    // It may be gone already, so it is looked at again before anything is sent.
    await list.getByRole('button', { name: 'Check again' }).click();
    await expect(list.getByRole('button', { name: 'Delete it' })).toBeEnabled();
    await expect(list.locator('[data-delete-failure]')).toHaveCount(0);
    await p.close();
  }
});
