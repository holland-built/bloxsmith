import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld, openMenuGroup } from './page-fixtures';
import { inBothThemes } from './theme-helpers';
import type { Locator, Page, Route } from '@playwright/test';

// New look, step 1: Resolve and Reopen on Incidents change the real Infoblox
// account, so each one opens a review first and sends only from its own button.
// Every account and incident here is made up.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
type Row = Record<string, unknown> & { id: string; title: string; status?: string };
type Target = Record<string, unknown>;
type Write = { method: string; url: string; body: unknown; ref?: string; token?: string };

const OPEN: Row = { id: 'act-1', title: 'Sample lookup to check', status: 'active', priority: 'high', type: 'investigation' };
const DONE: Row = { id: 'act-2', title: 'Sample lookup already handled', status: 'resolved', priority: 'low', type: 'investigation' };
const A: Target = { known: true, tenant: 'sample-a/-', label: 'Sample Company', writable: true };
const B: Target = { known: true, tenant: 'sample-b/-', label: 'Sample Company', writable: true };

// One small Infoblox: a list, an account, and a status write that changes the list.
async function world(page: Page, target: Target = A) {
  await installBaselineWorld(page);
  const w = {
    target, rows: [{ ...OPEN }, { ...DONE }] as Row[], writes: [] as Write[], listFails: false,
    reply: null as null | ((route: Route) => Promise<unknown>),
  };
  await page.route('**/api/vault/write-target*', (r) => json(r, w.target));
  await page.route(/\/api\/actions(\?.*)?$/, (r) => (w.listFails ? json(r, { error: 'list failed' }, 502) : json(r, { availability: 'ok', actions: w.rows })));
  await page.route('**/api/actions/*/status*', (r) => {
    const q = r.request();
    const h = q.headers();
    const body = q.postDataJSON();
    w.writes.push({ method: q.method(), url: q.url().replace(/^https?:\/\/[^/]+/, ''), body, ref: h['x-change-ref'], token: h['x-auth-token'] });
    if (w.reply) return w.reply(r);
    const id = decodeURIComponent(q.url().split('/').at(-2)!);
    w.rows = w.rows.map((x) => (x.id === id ? { ...x, status: body.status } : x));
    return json(r, { ok: true, outcome: 'applied', id, new_status: body.status });
  });
  return w;
}

const queue = (page: Page) => page.locator('[data-panel-id="incidents-soc-queue"]');
const row = (page: Page, r: Row) => queue(page).locator('tbody tr').filter({ hasText: r.title });
const fact = (box: Locator, name: string) => box.locator('dt', { hasText: new RegExp(`^${name}$`) }).locator('xpath=following-sibling::dd');

async function review(page: Page, r: Row, verb: 'Resolve' | 'Reopen') {
  await row(page, r).getByRole('button', { name: verb, exact: true }).click();
  const box = page.getByRole('dialog', { name: `${verb} this incident?` });
  await expect(box).toBeVisible();
  await expect(box.getByRole('button', { name: `${verb} this incident` })).toBeEnabled();
  return box;
}

// Reads the lists again the way the header's refresh does, although a dialog covers it.
// Its button pauses for five seconds after a press, which the page's clock skips
// over afterwards (the test has to install that clock).
async function refresh(page: Page) {
  const button = page.getByRole('button', { name: 'Refresh now', includeHidden: true }).first();
  await expect(button).toBeEnabled();
  const read = page.waitForResponse(/\/api\/actions$/);
  await button.dispatchEvent('click');
  await read;
  await page.clock.runFor(5000);
}
const accountEvent = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
const closed = (page: Page) => expect(page.getByRole('dialog')).toHaveCount(0);

for (const [verb, r, from, to, status] of [
  ['Resolve', OPEN, 'Open', 'Resolved', 'resolved'], ['Reopen', DONE, 'Resolved', 'Open', 'active'],
] as const) {
  test(`${verb} asks first, and Cancel or Escape sends nothing`, async ({ page }) => {
    const w = await world(page);
    await page.goto('/#incidents');
    const opener = row(page, r).getByRole('button', { name: verb, exact: true });
    let box = await review(page, r, verb);
    await expect(fact(box, 'Account')).toContainText('Sample Company');
    await expect(fact(box, 'Account')).toContainText('sample-a/-');
    await expect(fact(box, 'Incident')).toHaveText(r.title);
    await expect(fact(box, 'Status now')).toHaveText(from);
    await expect(fact(box, 'Status after')).toHaveText(to);
    await expect(fact(box, 'Sent through')).toHaveText('Infoblox MCP');
    await box.getByRole('button', { name: 'Cancel', exact: true }).click();
    await closed(page);
    await expect(opener).toBeFocused();

    // By keyboard: Enter opens, focus is inside, Tab stays inside, Escape cancels.
    await page.keyboard.press('Enter');
    box = page.getByRole('dialog', { name: `${verb} this incident?` });
    await expect(box).toBeVisible();
    await expect(box.getByRole('button', { name: `${verb} this incident` })).toBeEnabled();
    for (const key of ['Enter', 'Enter', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key); // Enter right after opening lands on nothing that sends
      await expect(box).toBeVisible();
      expect(w.writes).toEqual([]);
      expect(await box.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await closed(page);
    await expect(opener).toBeFocused();
    expect(w.writes).toEqual([]);
  });

  test(`${verb} sends today's request once, then offers the opposite through its own review`, async ({ page }) => {
    const w = await world(page);
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    w.reply = async (route) => {
      await held;
      w.reply = null;
      w.rows = w.rows.map((x) => (x.id === r.id ? { ...x, status } : x));
      return json(route, { ok: true, outcome: 'applied' });
    };
    await page.goto('/#incidents');
    const box = await review(page, r, verb);
    await box.getByRole('button', { name: `${verb} this incident` }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Sending the change to Infoblox…', { exact: true })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button', { name: `${verb} this incident` })).toBeDisabled();
    expect(w.writes).toHaveLength(1);
    release();
    await expect(dialog.getByRole('status').first()).toContainText(`${r.title} changed from ${from} to ${to} in Sample Company.`);
    expect(w.writes).toEqual([{ method: 'POST', url: `/api/actions/${r.id}/status`, body: { status }, ref: undefined, token: undefined }]);

    // The opposite is a fresh review: Cancel sends nothing, its own button sends one.
    const back = verb === 'Resolve' ? 'Reopen' : 'Resolve';
    await dialog.getByRole('button', { name: `${back} this incident` }).click();
    const again = page.getByRole('dialog', { name: `${back} this incident?` });
    await expect(fact(again, 'Status now')).toHaveText(to);
    await expect(fact(again, 'Status after')).toHaveText(from);
    await again.getByRole('button', { name: 'Cancel', exact: true }).click();
    await closed(page);
    expect(w.writes).toHaveLength(1);
    const second = await review(page, r, back);
    await second.getByRole('button', { name: `${back} this incident` }).click();
    await expect(page.getByRole('dialog').getByRole('status').first()).toContainText(`changed from ${to} to ${from}`);
    expect(w.writes).toHaveLength(2);
    expect(w.writes[1].body).toEqual({ status: verb === 'Resolve' ? 'active' : 'resolved' });
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await closed(page);
    await expect(row(page, r).getByRole('button', { name: verb, exact: true })).toBeFocused();
  });
}

test('an open review closes when the account changes, stops allowing changes or cannot be read, and nothing is sent', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  for (const [what, next, said] of [
    ['an account that no longer allows changes', { ...A, writable: false }, 'This account no longer allows changes.'],
    ['an account Bloxsmith cannot read', { known: false, reason: 'locked' }, 'can no longer tell which account'],
    ['another account with the same name', B, 'The account changed.'],
  ] as const) await test.step(what, async () => {
    await review(page, OPEN, 'Resolve');
    await expect(queue(page)).not.toContainText(said);
    w.target = next;
    await accountEvent(page);
    await closed(page);
    await expect(queue(page)).toContainText(said);
    expect(w.writes).toEqual([]);
    if (next === B) {
      const box = await review(page, OPEN, 'Resolve');
      await expect(fact(box, 'Account')).toContainText('sample-b/-');
      return;
    }
    w.target = A;
    await accountEvent(page);
  });
});

test('an account switched where this page cannot see it is caught when confirming', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  const box = await review(page, OPEN, 'Resolve');
  w.target = B; // no event and no poll: only the check at confirm can know
  await box.getByRole('button', { name: 'Resolve this incident' }).click();
  await closed(page);
  await expect(queue(page)).toContainText('The account changed. Nothing was sent. Review it again.');
  expect(w.writes).toEqual([]);
  await expect(fact(await review(page, OPEN, 'Resolve'), 'Account')).toContainText('sample-b/-');
});

test('a late answer about the old account cannot bring its review back', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  await review(page, OPEN, 'Resolve');
  const late: Route[] = [];
  await page.route('**/api/vault/write-target*', (r) => { late.push(r); });
  await accountEvent(page);
  await expect.poll(() => late.length).toBeGreaterThan(0);
  await page.unroute('**/api/vault/write-target*');
  await page.route('**/api/vault/write-target*', (r) => json(r, w.target));
  w.target = B;
  await accountEvent(page);
  await closed(page);
  for (const r of late) await json(r, A);
  await expect(fact(await review(page, OPEN, 'Resolve'), 'Account')).toContainText('sample-b/-');
  expect(w.writes).toEqual([]);
});

test("a review closes when the incident's status or title changes, or its row goes away", async ({ page }) => {
  const w = await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await page.goto('/#incidents');
  const first = w.rows;
  for (const [what, change] of [
    ['status changed', (rows: Row[]) => rows.map((r) => (r.id === OPEN.id ? { ...r, status: 'resolved' } : r))],
    ['title changed', (rows: Row[]) => rows.map((r) => (r.id === OPEN.id ? { ...r, title: 'Renamed sample lookup' } : r))],
    ['row went away', (rows: Row[]) => rows.filter((r) => r.id !== OPEN.id)],
  ] as const) await test.step(what, async () => {
    const box = await review(page, OPEN, 'Resolve');
    await expect(queue(page)).not.toContainText('Nothing was sent. Review it again.');
    // The same row read again leaves the review as it was.
    await refresh(page);
    await expect(box.getByRole('button', { name: 'Resolve this incident' })).toBeEnabled();
    w.rows = change(first);
    await refresh(page);
    await closed(page);
    await expect(queue(page)).toContainText('Nothing was sent. Review it again.');
    expect(w.writes).toEqual([]);
    w.rows = first;
    await refresh(page);
  });
});

test('a new change reference closes the review; the one reviewed is the one sent', async ({ page }) => {
  const w = await world(page, { ...A, require_ref: true });
  await page.goto('/#incidents');
  const field = page.getByLabel('Change reference', { exact: true });
  await expect(row(page, OPEN).getByRole('button', { name: 'Resolve', exact: true })).toBeDisabled();
  await field.fill('CHG0012345');
  const box = await review(page, OPEN, 'Resolve');
  await expect(fact(box, 'Change reference')).toHaveText('CHG0012345');
  // The page behind the review cannot take typing, so set the box directly.
  await field.evaluate((el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'CHG0099999');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await closed(page);
  await expect(queue(page)).toContainText('The change reference changed. Nothing was sent.');
  expect(w.writes).toEqual([]);
  const second = await review(page, OPEN, 'Resolve');
  await second.getByRole('button', { name: 'Resolve this incident' }).click();
  await expect.poll(() => w.writes.length).toBe(1);
  expect(w.writes[0]).toMatchObject({ body: { status: 'resolved' }, ref: 'CHG0099999' });
});

test('a change that fails says so, claims no success and offers no reversal', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  // No two in a row say the same, so each step reads its own words and not the last one's.
  for (const [i, [what, status, body, said, heading]] of ([
    ['403', 403, { ok: false, error: 'operator required' }, 'You need permission to make changes. Check Settings > Allow changes.', 'Nothing was changed'],
    ['unknown outcome', 502, { ok: false, outcome: 'unknown', error: 'timed out, but nothing was sent back' }, 'this may or may not have happened', 'No clear answer from Infoblox'],
    ['428', 428, { ok: false, error: 'This account needs a change reference. Nothing was changed.' }, 'This account needs a change reference. Nothing was changed.', 'Nothing was changed'],
    ['reply with no verdict', 200, {}, 'this may or may not have happened', 'No clear answer from Infoblox'],
    ['not sent', 400, { ok: false, outcome: 'not-sent', error: 'Infoblox actions are not available' }, 'Infoblox actions are not available', 'Nothing was changed'],
    ['dropped connection', 0, null, 'this may or may not have happened', 'No clear answer from Infoblox'],
  ] as const).entries()) await test.step(what, async () => {
    w.reply = (r) => (status ? json(r, body, status) : r.abort('failed'));
    const box = await review(page, OPEN, 'Resolve');
    await box.getByRole('button', { name: 'Resolve this incident' }).click();
    const dialog = page.getByRole('dialog', { name: heading });
    await expect(dialog.getByRole('alert')).toContainText(said);
    await expect(dialog.getByRole('button', { name: /this incident/ })).toHaveCount(0);
    await expect(dialog).not.toContainText(/changed from/);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await closed(page);
    await expect(row(page, OPEN)).toContainText('Open');
    await expect(row(page, OPEN)).toContainText(said);
    expect(w.writes).toHaveLength(i + 1);
  });
});

test('a change that lands but a list that will not refresh: the old row is not offered as current', async ({ page }) => {
  const w = await world(page);
  w.reply = (r) => { w.listFails = true; return json(r, { ok: true, outcome: 'applied' }); };
  await page.goto('/#incidents');
  const box = await review(page, OPEN, 'Resolve');
  await box.getByRole('button', { name: 'Resolve this incident' }).click();
  const dialog = page.getByRole('dialog', { name: 'Incident resolved' });
  await expect(dialog).toContainText('The list does not show this yet.');
  await expect(dialog.getByRole('button', { name: 'Reopen this incident' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(row(page, OPEN)).toContainText('Changed to resolved. This list does not show it yet.');
  await expect(row(page, OPEN).getByRole('button', { name: 'Resolve', exact: true })).toBeDisabled();
  expect(w.writes).toHaveLength(1);
});

// What a background poll does: only the account is read again, with no event.
const pollAccount = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('after a switch no row of the old account can open a review while the new list loads', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  await expect(row(page, OPEN).getByRole('button', { name: 'Resolve', exact: true })).toBeEnabled();
  const theirs = { ...OPEN, title: 'Other company lookup' };
  const held: Route[] = [];
  await page.route(/\/api\/actions(\?.*)?$/, (r) => { held.push(r); });
  w.target = B;
  await pollAccount(page);
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await expect(queue(page).getByRole('button', { name: /^(Resolve|Reopen)$/, disabled: false })).toHaveCount(0);
  await expect(page.getByText(OPEN.title)).toHaveCount(0);
  await page.unroute(/\/api\/actions(\?.*)?$/);
  await page.route(/\/api\/actions(\?.*)?$/, (r) => json(r, { availability: 'ok', actions: [theirs] }));
  for (const r of held) await json(r, { availability: 'ok', actions: [theirs] });
  const box = await review(page, theirs, 'Resolve');
  await expect(fact(box, 'Account')).toContainText('sample-b/-');
  await expect(fact(box, 'Incident')).toHaveText(theirs.title);
  expect(w.writes).toEqual([]);
});

test('an open Action detail closes for good when the account changes', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#incidents');
  await queue(page).getByRole('button', { name: OPEN.title }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  w.target = B;
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(row(page, OPEN)).toBeVisible();
  await closed(page);
  await expect(row(page, OPEN).getByRole('button', { name: 'Resolve', exact: true })).toBeEnabled();
  await closed(page);
});

test('after a switch the review and the request carry the new account\'s own change reference', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('bx:changeRef:sample-a/-', 'CHG-FOR-A');
    sessionStorage.setItem('bx:changeRef:sample-b/-', 'CHG-FOR-B');
  });
  const w = await world(page, { ...A, require_ref: true });
  await page.goto('/#incidents');
  await expect(page.getByLabel('Change reference', { exact: true })).toHaveValue('CHG-FOR-A');
  const listed = page.waitForRequest(/\/api\/actions$/);
  w.target = { ...B, require_ref: true };
  await pollAccount(page);
  await listed;
  const box = await review(page, OPEN, 'Resolve');
  await expect(fact(box, 'Account')).toContainText('sample-b/-');
  await expect(fact(box, 'Change reference')).toHaveText('CHG-FOR-B');
  await box.getByRole('button', { name: 'Resolve this incident' }).click();
  await expect.poll(() => w.writes.map((x) => x.ref)).toEqual(['CHG-FOR-B']);
});

for (const how of ['the person refreshes', 'the list is read again later'] as const) {
  test(`a list that still shows the old status keeps the row off until ${how}`, async ({ page }) => {
    const w = await world(page);
    await page.clock.install({ time: FIXED_NOW });
    w.reply = (r) => json(r, { ok: true, outcome: 'applied' }); // accepted, but the list lags
    await page.goto('/#incidents');
    const box = await review(page, OPEN, 'Resolve');
    const read = page.waitForResponse(/\/api\/actions$/);
    await box.getByRole('button', { name: 'Resolve this incident' }).click();
    const dialog = page.getByRole('dialog', { name: 'Incident resolved' });
    await read;
    await expect(dialog.getByRole('button', { name: 'Reopen this incident' })).toBeDisabled();
    const button = row(page, OPEN).getByRole('button', { name: 'Resolve', exact: true, includeHidden: true });
    if (how === 'the person refreshes') {
      await page.clock.runFor(500);
      await expect(button).toBeDisabled();
      await dialog.getByRole('button', { name: 'Refresh the list' }).click();
      await expect(button).toBeEnabled();
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    } else {
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.clock.runFor(500);
      await expect(button).toBeDisabled();
      await expect(row(page, OPEN)).toContainText('Changed to resolved. This list does not show it yet.');
      await page.clock.runFor(45_000);
      await expect(button).toBeEnabled();
    }
    await expect(row(page, OPEN)).toContainText('the list still shows the old status');
    expect(w.writes).toHaveLength(1);
  });
}

test('a review closes when the account starts or stops needing a change reference', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('bx:changeRef:sample-a/-', 'CHG0012345'));
  const w = await world(page, { ...A, require_ref: false });
  await page.goto('/#incidents');
  const said = 'This account changed whether it needs a change reference. Nothing was sent.';
  for (const starts of [true, false]) await test.step(starts ? 'starts' : 'stops', async () => {
    await review(page, OPEN, 'Resolve');
    await expect(queue(page)).not.toContainText(said);
    w.target = { ...A, require_ref: starts };
    await pollAccount(page);
    await closed(page);
    await expect(queue(page)).toContainText(said);
    await expect(page.getByLabel('Change reference', { exact: true })).toHaveCount(starts ? 1 : 0);
    expect(w.writes).toEqual([]);
  });
});

test('the result uses the status Infoblox had before the change, not the one on the old row', async ({ page }) => {
  const w = await world(page);
  w.reply = (r) => { w.rows[0].status = 'resolved'; return json(r, { ok: true, outcome: 'applied', old_status: 'resolved', new_status: 'resolved' }); };
  await page.goto('/#incidents');
  await (await review(page, OPEN, 'Resolve')).getByRole('button', { name: 'Resolve this incident' }).click();
  const dialog = page.getByRole('dialog', { name: 'Incident resolved' });
  await expect(dialog).toContainText(`${OPEN.title} was already Resolved in Sample Company.`);
  await expect(fact(dialog, 'Status before')).toHaveText('Resolved');
});

test('step 24 recheck: when the permission cannot be read, Resolve and Reopen go off, and come back by themselves', async ({ page }) => {
  const w = await world(page);
  let reply: unknown = A;
  const held: (() => void)[] = [];
  await page.route('**/api/vault/write-target*', async (r) => {
    if (reply === 'held') await new Promise<void>((go) => held.push(go));
    return (reply ? json(r, reply) : r.fulfill({ status: 500, body: '' })).catch(() => {});
  });
  await page.goto('/#incidents');
  const on = page.locator('[data-action-status]:enabled');
  for (const [way, first, then, event] of [
    ['allowed, then the read fails', A, null, 'bx:write-target'],
    ['look only, then the server cannot tell', { ...A, writable: false }, { known: false, reason: 'locked' }, 'bx:write-target'],
    ['the account changed and is not read yet', A, 'held', 'bx:tenant-changed'],
  ] as const) await test.step(way, async () => {
    reply = first;
    await accountEvent(page);
    if (first === A) await expect(on).toHaveCount(2);
    else await expect(queue(page)).toContainText('is look only');
    reply = then;
    await page.evaluate((name) => window.dispatchEvent(Object.assign(new Event(name), { tenant: 'sample-b' })), event);
    await expect(on).toHaveCount(0);
    if (then !== 'held') {
      await expect(queue(page)).toContainText('Could not check whether this account allows changes. Resolve and Reopen are off.');
      await page.waitForTimeout(500);
      await expect(on).toHaveCount(0);
    }
    await expect(queue(page)).not.toContainText('is look only');
    reply = then === 'held' ? B : A;
    held.forEach((go) => go());
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(on).toHaveCount(2);
    expect(w.writes).toEqual([]);
  });
});

test('step 24 recheck: a permission read that is never answered turns the buttons off after 8 seconds, and coming back to the page at 5 adds none', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let hold = false;
  await page.route('**/api/vault/write-target*', (r) => (hold ? undefined : json(r, A)));
  await page.goto('/#incidents');
  const on = page.locator('[data-action-status]:enabled');
  await expect(on).toHaveCount(2);
  hold = true;
  await page.evaluate(() => window.dispatchEvent(new Event('bx:other-tab')));
  await page.clock.runFor(5000);
  await expect(on).toHaveCount(2);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(4500);
  await expect(on).toHaveCount(0, { timeout: 2000 }); // 8 seconds from the first ask, not from the return
  await expect(page.locator('header [data-write]')).toContainText("Can't tell");
});

test('a look-only account opens no review', async ({ page }) => {
  const w = await world(page, { ...A, writable: false });
  await page.goto('/#incidents');
  await expect(queue(page)).toContainText('Sample Company is look only. Resolve and Reopen are off.');
  for (const [r, verb] of [[OPEN, 'Resolve'], [DONE, 'Reopen']] as const) {
    await expect(row(page, r).getByRole('button', { name: verb, exact: true })).toBeDisabled();
    await row(page, r).getByRole('button', { name: verb, exact: true }).dispatchEvent('click');
  }
  await closed(page);
  expect(w.writes).toEqual([]);
  await row(page, OPEN).getByRole('button', { name: OPEN.title }).click();
  await expect(page.getByRole('dialog', { name: 'Action detail' })).toBeVisible();
});

for (const width of [1440, 390]) test(`the menu at ${width} no longer says Dashboard changes nothing`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await world(page);
  await page.goto('/#incidents');
  if (width === 390) await page.getByRole('button', { name: 'All pages', exact: true }).click();
  else await openMenuGroup(page, 'Make a change');
  // The side menu is hidden at 390, so look inside the menu a person sees, at
  // the group that changes things.
  const menu = width === 390 ? page.getByRole('menu', { name: 'All pages' }) : page.locator('[data-job-rail]');
  await expect(menu.getByRole('group', { name: 'Make a change', exact: true }).getByText('Changes your Infoblox', { exact: true })).toBeVisible();
  await expect(page.getByText('Look, nothing changes')).toHaveCount(0);
});

// Lowest text contrast in the open drawer, measured on what is drawn.
const contrast = (page: Page) => page.locator('.ax-dialog-body').evaluate((body) => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const over = (colour: string, under: number[]) => {
    c.fillStyle = `rgb(${under.join(' ')})`; c.fillRect(0, 0, 1, 1);
    c.fillStyle = colour; c.fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (rgb: number[]) => {
    const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (el: Element | null): number[] => (el ? over(getComputedStyle(el).backgroundColor, behind(el.parentElement)) : [255, 255, 255]);
  return Math.min(...[...body.querySelectorAll('h2, p, dt, dd, dd span, button')].filter((el) => el.textContent && (el as HTMLElement).offsetParent).map((el) => {
    const bg = behind(el);
    const [a, b] = [light(over(getComputedStyle(el).color, bg)), light(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }));
});

const LONG = { ...OPEN, title: 'Repeated lookups of a very-long-sample-name-without-any-break.regional-distribution-centre.baseline.example from several servers' };
for (const width of [1440, 1000, 390]) {
  test(`the review fits at ${width} in light and dark with long names`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const w = await world(page, { ...A, label: 'Sample Company Northern Distribution and Logistics', require_ref: true });
    w.rows = [LONG, DONE];
    await page.goto('/#incidents');
    await page.getByLabel('Change reference', { exact: true }).fill('CHG0012345');
    await queue(page).scrollIntoViewIfNeeded();
    const box = await review(page, LONG, 'Resolve');
    const fits = (name: string) => inBothThemes(page, async (theme) => {
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${width}-${theme}.png` });
      expect(await contrast(page), `${name} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(await page.locator('.ax-dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });
    await fits('after-review');
    for (const name of ['Cancel', 'Resolve this incident']) {
      const b = (await box.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(b.height).toBeGreaterThanOrEqual(24);
    }
    w.reply = (r) => json(r, { ok: false, error: 'operator required' }, 403);
    await box.getByRole('button', { name: 'Resolve this incident' }).click();
    await expect(page.getByRole('dialog', { name: 'Nothing was changed' })).toBeVisible();
    await fits('after-refused');
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    w.reply = null;
    await (await review(page, LONG, 'Resolve')).getByRole('button', { name: 'Resolve this incident' }).click();
    await expect(page.getByRole('dialog', { name: 'Incident resolved' }).getByRole('button', { name: 'Reopen this incident' })).toBeEnabled();
    await fits('after-done');
  });
}
