import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { expectStep, goToWizardStep, newEditorItem, wizard } from './wizard-helpers';
import type { Locator, Page, Route } from '@playwright/test';

// New look, step 11: review edits, removal and restore. Every call is faked.
const NAME = 'Example Corp Lab';
const HERE = 'lab-tenant/-', OTHER = 'other-tenant/-';
const UNSURE = /may or may not have happened/;
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Two zones of one name, in two DNS views, each with an intranet record.
const ZONES = { zones: [
  { id: 'z-in', fqdn: 'corp.example.', view: 'v-in' }, { id: 'z-out', fqdn: 'corp.example.', view: 'v-out' },
  { id: 'z-rev', fqdn: '41.0.10.in-addr.arpa.', view: 'v-in' },
], views: [{ id: 'v-in', name: 'Inside' }, { id: 'v-out', name: 'Outside' }] };
type Rec = { id: string; type: string; name_in_zone: string; ttl: number | null; dns_rdata: string; comment: string };
const REC: Rec = { id: 'dns/record/in', type: 'A', name_in_zone: 'intranet', ttl: 300, dns_rdata: '10.0.41.51', comment: 'Intranet site' };
const ADDR = { id: 'ipam/address/7', address: '10.0.41.7', name: 'printer-2f', state: 'used', comment: 'Second floor' };

type End = 'ok' | 'refused' | 'conflict' | 'server' | 'drop' | 'empty';
async function finish(r: Route, how: End, ok: unknown = { ok: true }) {
  if (how === 'drop') return r.abort('failed');
  if (how === 'empty') return r.fulfill({ status: 200, body: '' });
  if (how === 'server') return r.fulfill(json({ error: 'boom' }, 500));
  if (how === 'refused') return r.fulfill(json({ ok: false, error: 'Infoblox refused it: the range is locked.' }, 400));
  if (how === 'conflict') return r.fulfill(json({ error: 'record changed since it was read — re-fetch and retry' }, 409));
  return r.fulfill(json(ok));
}

async function world(page: Page, opts: { target?: Record<string, unknown> | 'down'; records?: Rec[]; addresses?: (typeof ADDR)[] } = {}) {
  await installBaselineWorld(page);
  const w = {
    records: opts.records ?? [{ ...REC }], addresses: opts.addresses ?? [{ ...ADDR }],
    end: 'ok' as End, target: opts.target ?? {}, tenant: HERE,
    patches: [] as Record<string, unknown>[], deletes: [] as Record<string, unknown>[], refs: [] as (string | undefined)[], reads: [] as string[],
    hold: undefined as undefined | Promise<void>, release: () => {},
    wait() { w.hold = new Promise((go) => { w.release = () => { w.hold = undefined; go(); }; }); },
    // Another account is picked, in this page or another browser tab.
    switch(to = OTHER) { w.tenant = to; return page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); },
  };
  await page.route('**/api/vault/write-target*', (r) => (w.target === 'down' ? r.fulfill(json({ error: 'unreachable' }, 502))
    : r.fulfill(json({ known: true, tenant: w.tenant, label: w.tenant === HERE ? NAME : 'Other Account', writable: true, ...(w.target as object) }))));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: w.tenant, runs: [] })));
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'sp', name: 'Office' }] })));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets: [{ id: 'net', address: '10.0.41.0', cidr: 24, name: 'Floor 2' }, { id: 'net-b', address: '10.0.42.0', cidr: 24, name: 'Floor 3' }] })));
  await page.route('**/api/dns/records**', async (r) => {
    const req = r.request();
    if (req.method() === 'PATCH') {
      const b = req.postDataJSON();
      w.patches.push(b); w.refs.push(req.headers()['x-change-ref']);
      if (b.dry) { await w.hold; return r.fulfill(json({ ok: true, account: w.tenant, would_update: {} })); }
      await w.hold;
      if (w.end === 'ok') w.records = w.records.map((x) => (x.id === b.id ? { ...x, ...(b.value !== undefined && { dns_rdata: b.value }), ...(b.ttl !== undefined && { ttl: b.ttl || null }), ...(b.comment !== undefined && { comment: b.comment }) } : x));
      return finish(r, w.end);
    }
    const q = new URL(req.url()).searchParams;
    w.reads.push(q.toString());
    const all = w.records.filter((x) => (!q.get('name') || (x.name_in_zone === q.get('name') && x.type === q.get('type'))) && (!q.get('q') || `${x.name_in_zone} ${x.dns_rdata}`.includes(q.get('q')!)));
    const at = Number(q.get('_offset') || 0);
    return r.fulfill(json({ records: all.slice(at, at + 200), total: all.length }));
  });
  await page.route('**/api/ipam/addresses*', (r) => {
    const q = new URL(r.request().url()).searchParams.get('q');
    return r.fulfill(json({ addresses: w.addresses.filter((x) => !q || x.address === q || x.comment.includes(q)) }));
  });
  await page.route('**/api/made/delete', async (r) => {
    const b = r.request().postDataJSON();
    w.deletes.push(b); w.refs.push(r.request().headers()['x-change-ref']);
    await w.hold;
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, label: b.id, made: true, made_on: '2025-12-30T10:00:00Z', confirm: `code-${b.id}`, account: w.tenant }));
    if (w.end === 'ok') { w.records = w.records.filter((x) => x.id !== b.id); w.addresses = w.addresses.filter((x) => x.id !== b.id); }
    return finish(r, w.end, { ok: true, already_gone: false });
  });
  return w;
}

const records = (page: Page) => page.getByRole('region', { name: 'Records', exact: true });
const addresses = (page: Page) => page.getByRole('region', { name: 'Addresses', exact: true });
const button = (box: Page | Locator, name: string | RegExp) => box.getByRole('button', { name, exact: true });
const left = (page: Page) => page.locator('[data-change-left]');
const live = (xs: Record<string, unknown>[]) => xs.filter((x) => x.dry === false);

async function openRecords(page: Page) {
  await page.goto('/#automate?job=records');
  await pickOption(page.getByRole('combobox', { name: 'Zone', exact: true }), 'z-in');
  await expect(button(records(page), 'Edit').first()).toBeVisible({ timeout: 20_000 });
  return records(page);
}
async function review(page: Page, value = '10.0.41.200') {
  const box = await openRecords(page);
  await button(box, 'Edit').first().click();
  await box.getByLabel('Value', { exact: true }).fill(value);
  await button(box, 'Preview').click();
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  return box;
}
async function openAddresses(page: Page) {
  await page.goto('/#automate?job=giveback&space=sp&subnet=net');
  await expect(button(addresses(page), 'Release').first()).toBeVisible({ timeout: 20_000 });
  return addresses(page);
}
async function checkRelease(page: Page) {
  const box = await openAddresses(page);
  await button(box, 'Release').first().click();
  await expect(button(box, 'Confirm release')).toBeVisible();
  return box;
}

// ---- 3: exactly one record ----

test('3: the review names the zone, view, name and type, shows before and after, and sends that record alone', async ({ page }) => {
  const w = await world(page);
  const box = await review(page);
  const shown = box.locator('[data-before-after]');
  for (const [k, v] of [['DNS zone', 'corp.example'], ['DNS view', 'Inside'], ['Name', 'intranet'], ['Type', 'A']]) {
    await expect(shown.locator('[data-review-facts] > div').filter({ has: page.getByText(k, { exact: true }) }).locator('dd')).toHaveText(v);
  }
  await expect(shown.locator('[data-change-of="value"]')).toHaveText('Current value10.0.41.51New value10.0.41.200');
  await expect(shown.locator('[data-change-of]')).toHaveCount(1);
  await expect(shown).toContainText('Zone settings and every other record stay the same.');
  expect(w.patches).toEqual([{ id: REC.id, expected: { value: '10.0.41.51', ttl: 300, comment: 'Intranet site' }, value: '10.0.41.200', dry: true }]);
  const before = w.reads.length;
  await button(box, 'Make this change').click();
  await expect(box.getByRole('status').filter({ hasText: 'DNS record updated.' })).toBeVisible();
  expect(Object.fromEntries(new URLSearchParams(w.reads[before]))).toEqual({ zone: 'z-in', _limit: '200', name: 'intranet', type: 'A' });
  expect(live(w.patches)).toEqual([{ ...w.patches[0], dry: false, account: HERE }]);
});

test('3: after a 409 the record is read again, a field nobody touched here follows it, and a fresh preview is needed', async ({ page }) => {
  const w = await world(page);
  const box = await review(page);
  w.end = 'conflict';
  await button(box, 'Make this change').click();
  await expect(box.getByRole('alert')).toContainText('record changed since it was read');
  await expect(button(box, 'Make this change')).toHaveCount(0);
  // Somebody else gave it another TTL and value meanwhile.
  w.end = 'ok';
  w.records = [{ ...REC, ttl: 900, dns_rdata: '10.0.41.60' }];
  await button(box, 'Read this record again').click();
  await expect(box.getByLabel('TTL', { exact: true })).toHaveValue('900');
  await expect(box.getByLabel('Value', { exact: true })).toHaveValue('10.0.41.200');
  await expect(button(box, 'Make this change')).toHaveCount(0);
  await button(box, 'Preview').click();
  await expect(box.locator('[data-change-of="value"]')).toContainText('Current value10.0.41.60');
  await button(box, 'Make this change').click();
  await expect(box.getByText('DNS record updated.')).toBeVisible();
  expect(live(w.patches).at(-1)).toEqual({ id: REC.id, expected: { value: '10.0.41.60', ttl: 900, comment: 'Intranet site' }, value: '10.0.41.200', dry: false, account: HERE });
});

// ---- 1: permission ----

for (const [what, target, why] of [['look-only', { writable: false }, 'This account is look only'], ['unreadable', 'down', 'Could not check whether this account allows changes']] as const) {
  test(`1: on a ${what} account every check can be read, the last buttons are off with the reason, and nothing is sent`, async ({ page }) => {
    const w = await world(page, { target });
    const box = await review(page);
    await expect(box.locator('[data-change-of="value"]')).toBeVisible();
    await expect(button(box, 'Make this change')).toBeDisabled();
    await expect(box.getByText(`${why}, so this change is off.`)).toBeVisible();
    await button(box, 'Cancel').click();
    await button(box, 'Delete').click();
    await expect(button(box, 'Confirm delete')).toBeDisabled();
    await expect(box.getByText(`${why}, so the final Delete is off.`)).toBeVisible();
    const back = await checkRelease(page);
    await expect(button(back, 'Confirm release')).toBeDisabled();
    await expect(back.getByText(`${why}, so the final Release is off.`)).toBeVisible();
    expect([...live(w.patches), ...live(w.deletes)]).toEqual([]);
  });
}

test('1: a required change reference blocks an edit and a release until it is valid, then travels with them', async ({ page }) => {
  const w = await world(page, { target: { require_ref: true } });
  const box = await review(page);
  await expect(button(box, 'Make this change')).toBeDisabled();
  await box.getByLabel(/Change reference/).fill('CHG-1042');
  await button(box, 'Make this change').click();
  await expect(box.getByText('DNS record updated.')).toBeVisible();
  expect(w.refs.at(-1)).toBe('CHG-1042');
  const back = await checkRelease(page);
  await button(back, 'Confirm release').click();
  await expect(back.getByText('10.0.41.7 was released.')).toBeVisible();
  expect(w.refs.at(-1)).toBe('CHG-1042');
});

// ---- 2: late answers ----

const TWO = [{ ...REC }, { ...REC, id: 'dns/record/two', name_in_zone: 'wiki', dns_rdata: '10.0.41.52' }];
test('2: a late preview cannot arm another record, and a late delete check cannot arm another search', async ({ page }) => {
  const w = await world(page, { records: TWO });
  const box = await openRecords(page);
  await button(box, 'Edit').first().click();
  await box.getByLabel('Value', { exact: true }).fill('10.0.41.200');
  w.wait();
  await button(box, 'Preview').click();
  await expect.poll(() => w.patches.length).toBe(1);
  await button(box, 'Edit').first().click(); // the other row; the open one says Cancel
  await expect(box.getByLabel('Value', { exact: true })).toHaveValue('10.0.41.52');
  w.release();
  await page.waitForTimeout(400);
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(button(box, 'Preview')).toBeEnabled();
  await button(box, 'Cancel').click();

  w.wait();
  await button(box, 'Delete').first().click();
  await expect.poll(() => w.deletes.length).toBe(1);
  await page.getByRole('searchbox', { name: 'Find a record' }).fill('wiki');
  await expect(button(box, 'Delete')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Find a record' }).fill('');
  await expect(button(box, 'Delete')).toHaveCount(2);
  w.release();
  await page.waitForTimeout(400);
  await expect(button(box, 'Confirm delete')).toHaveCount(0);
  expect([...live(w.patches), ...live(w.deletes)]).toEqual([]);
});

test('2: pressing twice while the answer is on its way sends one change, one delete and one release', async ({ page }) => {
  const w = await world(page, { records: TWO });
  const box = await review(page);
  w.wait();
  await button(box, 'Make this change').dblclick();
  await expect.poll(() => live(w.patches).length).toBe(1);
  await expect(button(box, 'Edit')).toBeDisabled();
  for (const b of await button(box, 'Delete').all()) await expect(b).toBeDisabled();
  w.release();
  await expect(box.getByText('DNS record updated.')).toBeVisible();
  await button(box, 'Delete').first().click();
  await expect(button(box, 'Confirm delete')).toBeVisible();
  w.wait();
  await button(box, 'Confirm delete').dblclick();
  await expect(box.getByRole('status').filter({ hasText: 'Deleting the record…' })).toBeVisible();
  w.release();
  await expect(box.getByText('DNS record deleted.')).toBeVisible();
  const back = await checkRelease(page);
  await button(back, 'Confirm release').dblclick();
  await expect(back.getByText('10.0.41.7 was released.')).toBeVisible();
  expect([live(w.patches).length, live(w.deletes).length]).toEqual([1, 2]);
});

// ---- the two known faults ----

test('2, 9: an edit that ends after the account was switched still shows its result, and only Close', async ({ page }) => {
  const w = await world(page);
  // The one with no clear answer comes last, because it holds the next change.
  for (const [end, said, role] of [['ok', 'DNS record updated.', 'status'], ['refused', 'Infoblox refused it: the range is locked.', 'alert'], ['drop', UNSURE, 'alert']] as const) await test.step(end, async () => {
    w.patches.length = 0; w.records = [{ ...REC }];
    const box = await review(page);
    w.end = end; w.wait();
    await button(box, 'Make this change').click();
    await expect.poll(() => live(w.patches).length).toBe(1);
    await w.switch();
    await expect(left(page)).toContainText('still on its way');
    w.release();
    await expect(left(page)).toContainText('This is how the change ended in the account it was made in.');
    await expect(left(page)).toContainText('Change DNS record intranet A in corp.example');
    await expect(left(page).getByRole(role).filter({ hasText: said })).toBeVisible();
    await expect(left(page).getByRole('button')).toHaveCount(1);
    await button(left(page), 'Close').click();
    await expect(left(page)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Zone', exact: true })).toBeVisible();
    await expect(button(page, 'Make this change')).toHaveCount(0);
    expect(live(w.patches)).toHaveLength(1);
    await w.switch(HERE);
  });
});

test('4: a release that ends after the account was switched still shows its result', async ({ page }) => {
  const w = await world(page);
  for (const [end, said] of [['ok', '10.0.41.7 was released.'], ['server', UNSURE]] as const) await test.step(end, async () => {
    w.deletes.length = 0; w.addresses = [{ ...ADDR }];
    const box = await checkRelease(page);
    w.end = end; w.wait();
    await button(box, 'Confirm release').click();
    await expect.poll(() => live(w.deletes).length).toBe(1);
    await w.switch();
    w.release();
    await expect(left(page)).toContainText('Release 10.0.41.7 (printer-2f)');
    await expect(left(page)).toContainText(said);
    if (end === 'server') await expect(left(page)).not.toContainText(/was released|failed|not released/i);
    await button(left(page), 'Close').click();
    await expect(left(page)).toHaveCount(0);
    expect(live(w.deletes)).toHaveLength(1);
    await w.switch(HERE);
  });
});

test('2: an account switched between the check and the change stops it before it is sent', async ({ page }) => {
  const w = await world(page);
  const box = await review(page);
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route('**/api/dns/records?*name=intranet*', async (r) => { await held; await r.fallback(); });
  await button(box, 'Make this change').click();
  await w.switch();
  go();
  await expect(left(page)).toContainText('The Infoblox account was switched before the change was sent. Nothing was changed.');
  expect(live(w.patches)).toEqual([]);
});

test('9: no clear answer is never called done or failed, survives a reload, and blocks the next change until the list is read', async ({ page }) => {
  const w = await world(page);
  const box = await review(page);
  w.end = 'empty';
  await button(box, 'Make this change').click();
  const doubt = page.locator('[data-change-doubt]');
  await expect(doubt).toContainText('The last change here may have worked.');
  await expect(box.getByRole('alert').filter({ hasText: UNSURE })).toBeVisible();
  await expect(page.getByText('DNS record updated.')).toHaveCount(0);
  await page.reload();
  await expect(doubt).toBeVisible({ timeout: 20_000 });
  await expect(doubt.locator('[data-doubt-what]')).toHaveText('Change DNS record intranet A in corp.example');
  await expect(button(doubt, 'Read the list again')).toHaveCount(0); // no list picked yet
  await pickOption(page.getByRole('combobox', { name: 'Zone', exact: true }), 'z-out');
  await expect(button(box, 'Edit').first()).toBeVisible();
  await expect(button(doubt, 'Read the list again')).toHaveCount(0); // another zone than the one it was made in
  await expect(doubt).toContainText('Pick its zone');
  await pickOption(page.getByRole('combobox', { name: 'Zone', exact: true }), 'z-in');
  await button(box, 'Edit').click();
  await box.getByLabel('Value', { exact: true }).fill('10.0.41.200');
  await button(box, 'Preview').click();
  await expect(button(box, 'Make this change')).toBeDisabled();
  const reads = w.reads.length;
  let down = true;
  await page.route('**/api/dns/records?*', (r) => (down ? r.fulfill(json({ error: 'offline' }, 500)) : r.fallback()));
  await button(doubt, 'Read the list again').click();
  await expect(doubt).toContainText('The list could not be read, so this stays until it is.', { timeout: 25_000 });
  await expect(button(doubt, 'Read the list again')).toBeVisible();
  down = false;
  await button(doubt, 'Read the list again').click();
  await expect(doubt).toHaveCount(0);
  await expect.poll(() => w.reads.length).toBeGreaterThan(reads);
  expect(live(w.patches)).toHaveLength(1);
});

// ---- 4: Return an IP and Delete DNS record ----

test('4: a release shows the holder, the maker and what goes, and asks about DNS records only when pressed', async ({ page }) => {
  const w = await world(page);
  const asked: string[] = [];
  let found: unknown = { availability: 'ok', rows: [{ id: 'r1', absolute_name_spec: 'printer.corp.example.', type: 'A' }] };
  await page.route('**/api/search/dns*', (r) => { asked.push(new URL(r.request().url()).searchParams.get('q')!); return r.fulfill(json(found)); });
  const box = await checkRelease(page);
  for (const text of ['Made by Bloxsmith on', '10.0.41.7', 'printer-2f', 'Second floor', 'Floor 2', 'Only this address', 'were not checked']) await expect(box).toContainText(text);
  expect(asked).toEqual([]);
  await button(box, 'Check DNS records').click();
  await expect(box.locator('[data-linked-records]')).toContainText('printer.corp.example A');
  expect(asked).toEqual(['10.0.41.7']);
  await button(box, 'Cancel').click();
  found = { availability: 'error' };
  await button(box, 'Release').click();
  await button(box, 'Check DNS records').click();
  await expect(box.locator('[data-linked-records]')).toContainText('Could not check which DNS records point at 10.0.41.7');
  await button(box, 'Confirm release').click();
  await expect(box.getByRole('status').filter({ hasText: '10.0.41.7 was released.' })).toBeVisible();
  const id = ADDR.id;
  expect(w.deletes).toEqual([{ kind: 'address', id, dry: true }, { kind: 'address', id, dry: true }, { kind: 'address', id, dry: false, confirm: `code-${id}`, account: HERE }]);
});

test('4: deleting a DNS record shows that record in full and sends only its id', async ({ page }) => {
  const w = await world(page);
  const box = await openRecords(page);
  await button(box, 'Delete').click();
  await expect(button(box, 'Cancel')).toBeFocused();
  for (const text of ['corp.example', 'Inside', 'intranet', '10.0.41.51', '300 seconds', 'Only this DNS record']) await expect(box.locator('[data-review-facts]')).toContainText(text);
  await button(box, 'Cancel').click();
  await expect(button(box, 'Delete')).toBeFocused();
  expect(live(w.deletes)).toEqual([]);
  await button(box, 'Delete').click();
  await button(box, 'Confirm delete').click();
  await expect(box.getByText('DNS record deleted.')).toBeVisible();
  expect(live(w.deletes)).toEqual([{ kind: 'dns_record', id: REC.id, dry: false, confirm: `code-${REC.id}`, account: HERE }]);
});

// ---- 11: past the first 200 ----

test('11: a record on page two is changed in place, and only once the change is confirmed', async ({ page }) => {
  const many = Array.from({ length: 205 }, (_, i) => ({ ...REC, id: `dns/record/${i}`, name_in_zone: `host-${i}`, dns_rdata: `10.9.0.${i}` }));
  const w = await world(page, { records: many });
  const box = await openRecords(page);
  await expect(box).toContainText('showing 200 of 205');
  await button(box, 'Show 200 more').click();
  await expect(box).toContainText('showing 205 of 205');
  expect(Object.fromEntries(new URLSearchParams(w.reads.at(-1)))).toEqual({ zone: 'z-in', _limit: '200', _offset: '200' });
  await button(box, 'Edit').last().click();
  await box.getByLabel('Value', { exact: true }).fill('10.9.9.9');
  await button(box, 'Preview').click();
  w.wait();
  await button(box, 'Make this change').click();
  await expect.poll(() => live(w.patches).length).toBe(1);
  await expect(box.getByTitle('10.9.9.9', { exact: true })).toHaveCount(0);
  w.release();
  await expect(box.getByTitle('10.9.9.9', { exact: true })).toBeVisible();
});

// ---- 10: the item editor ----

async function editHost(page: Page, end: () => End) {
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/edit/host/find*', (r) => r.fulfill(json({ items: [{ id: 'host/7', label: 'web7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'Old rack' } }] })));
  await page.route('**/api/edit/host/*', (r) => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    const b = r.request().postDataJSON(); writes.push(b);
    return b.dry ? r.fulfill(json({ ok: true, account: HERE, would_update: {} })) : finish(r, end(), { ok: true, message: 'Host updated.' });
  });
  await page.goto('/#automate?job=edit&type=host&q=web&id=host/7');
  const box = wizard(page);
  await expect(box.getByRole('button', { name: 'web7', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('New rack');
  await goToWizardStep(page, 4);
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  return { box, writes };
}

test('10: the item review names the account and the item, and shows the old and the new value', async ({ page }) => {
  await world(page);
  const { box, writes } = await editHost(page, () => 'ok');
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  await expect(box.locator('[data-review-facts]')).toContainText('host web7');
  await expect(box.locator('[data-change-of="comment"]')).toHaveText('Current commentOld rackNew commentNew rack');
  await button(box, 'Make this change').click();
  await expectStep(box, 5, 'Done');
  expect(writes).toEqual([{ comment: 'New rack', dry: true }, { comment: 'New rack', dry: false, account: HERE }]);
});

test('10: an item change with no clear answer cannot be sent again, also after a reload', async ({ page }) => {
  await world(page);
  const { box, writes } = await editHost(page, () => 'server');
  await button(box, 'Make this change').click();
  await expect(box.getByText(UNSURE)).toBeVisible();
  await expect(button(box, 'Preview')).toHaveCount(0);
  await expect(button(box, 'Start another')).toBeVisible();
  await page.reload();
  await expect(button(wizard(page), 'Start another')).toBeVisible({ timeout: 20_000 });
  await expect(wizard(page)).toContainText('The last try may have worked.');
  await button(wizard(page), 'Start another').click();
  await expect(button(wizard(page), 'Next')).toBeEnabled();
  expect(live(writes)).toHaveLength(1);
});

for (const [what, status, answer, said] of [
  ['made, but not read back', 201, { created_unreadable: true, accepted: true, resource: 'subnet', error: 'Infoblox made this subnet' }, 'The change was made, but Bloxsmith could not read it back.'],
  ['answered without naming a network', 502, { created_unreadable: true, resource: 'subnet', error: 'Infoblox did not confirm this subnet (status 200): the network MAY EXIST. Look for it in this account' }, 'MAY EXIST'],
] as const) test(`10: a network ${what} cannot be made a second time, also after a reload`, async ({ page }) => {
  await world(page);
  await page.unroute('**/api/ipam/spaces*');
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/edit/subnet', (r) => {
    const b = r.request().postDataJSON(); posts.push(b);
    return r.fulfill(b.dry ? json({ ok: true, dry_run: true, account: HERE, would_create: {} }) : json(answer, status));
  });
  await page.goto('/#editor?type=subnet');
  await newEditorItem(page);
  await pickOption(page.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  await pickOption(page.locator('[data-editor-form]').getByRole('combobox', { name: 'Address block' }), 'ipam/address_block/baseline-1');
  await page.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  await goToWizardStep(page, 4);
  const box = wizard(page);
  await button(box, 'Make this change').click();
  await expect(box.getByRole('alert').filter({ hasText: said })).toBeVisible();
  await expect(box.getByText(/\btenant\b/)).toHaveCount(0);
  for (let i = 0; i < 2; i += 1) {
    await expect(button(box, 'Start another')).toBeVisible({ timeout: 20_000 });
    await expect(box.getByRole('button', { name: /^(Preview|Make this change)$/ })).toHaveCount(0);
    if (!i) await page.reload();
  }
  expect(live(posts)).toHaveLength(1);
});

// ---- 5, 7, 9: history ----

const made = (page: Page) => page.locator('[data-panel-id="made-all"]');
const JOB = (state = 'created') => ({ id: 'j1', title: 'Build a site: Hillcrest', tenant: HERE, status: 'built', created: '2025-12-31T09:00:00Z', objects: [
  { kind: 'subnet', id: 'ipam/subnet/1', label: '10.251.0.0/24', state }, { kind: 'address', id: 'ipam/address/5', label: '10.251.0.5', state }] });

async function history(page: Page, w: Awaited<ReturnType<typeof world>>, runs: () => unknown[]) {
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: w.tenant, runs: runs() })));
  await page.goto('/#made');
  await expect(made(page)).toContainText('still there', { timeout: 20_000 });
}

test('5, 13: a job removal opens on Cancel, sends only the reviewed items, and names what it kept', async ({ page }) => {
  const w = await world(page);
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/desk/remove', (r) => {
    const b = r.request().postDataJSON(); sent.push(b);
    return r.fulfill(json(b.dry ? { ok: true, would_remove: [
      { id: 'ipam/subnet/1', label: '10.251.0.0/24', exists: true }, { id: 'ipam/address/5', label: '10.251.0.5', exists: true },
      { id: 'x', label: 'shared-zone', exists: true, blocked: 'another job uses it' }, { id: 'y', label: 'old-host', gone: true }] } : { ok: true }));
  });
  await history(page, w, () => [JOB()]);
  const job = made(page).locator('[data-job-line]');
  await button(job, 'Remove').focus();
  await page.keyboard.press('Enter');
  await expect(button(job, 'Cancel')).toBeFocused();
  await expect(job).toContainText('Will be kept: another job uses it');
  await expect(job).toContainText('Already gone.');
  await page.keyboard.press('Enter'); // a second Enter cancels, it never deletes
  await expect(button(job, 'Remove')).toBeFocused();
  expect(sent).toEqual([{ run: 'j1', dry: true }]);
  await button(job, 'Remove').click();
  await button(job, 'Make these 2 changes').click();
  await expect.poll(() => sent.at(-1)).toEqual({ run: 'j1', dry: false, ids: ['ipam/subnet/1', 'ipam/address/5'] });
});

test('1, 5: on a look-only account the removal can be read, and says why its button is off', async ({ page }) => {
  const w = await world(page, { target: { writable: false } });
  await page.route('**/api/desk/remove', (r) => r.fulfill(json({ ok: true, would_remove: [{ id: 'ipam/subnet/1', label: '10.251.0.0/24', exists: true }] })));
  await history(page, w, () => [JOB()]);
  const job = made(page).locator('[data-job-line]');
  await button(job, 'Remove').click();
  await expect(button(job, 'Make this change')).toBeDisabled();
  await expect(job.locator('[data-remove-off]')).toHaveText('This account is look only, so nothing can be removed.');
});

test('5: a job removal with no clear answer still says so after the account was switched', async ({ page }) => {
  const w = await world(page);
  const sent: Record<string, unknown>[] = [];
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route('**/api/desk/remove', async (r) => {
    const b = r.request().postDataJSON(); sent.push(b);
    if (b.dry) return r.fulfill(json({ ok: true, would_remove: [{ id: 'ipam/subnet/1', label: '10.251.0.0/24', exists: true }] }));
    await held; return r.abort('failed');
  });
  await history(page, w, () => [JOB()]);
  const job = made(page).locator('[data-job-line]');
  await button(job, 'Remove').click();
  await button(job, 'Make this change').click();
  await expect.poll(() => live(sent).length).toBe(1);
  await w.switch();
  await page.waitForTimeout(500);
  go();
  await expect(job.getByRole('alert')).toHaveText(UNSURE);
  expect(live(sent)).toHaveLength(1);
});

test('9: a delete with no clear answer is looked at again, never sent again', async ({ page }) => {
  const w = await world(page);
  await page.route('**/api/made/find*', (r) => r.fulfill(json({ results: [{ id: REC.id, label: 'intranet.corp.example' }] })));
  await page.goto('/#made?other=1');
  await page.getByRole('textbox', { name: 'Name or address' }).fill('intranet');
  await button(page, 'Find item').click();
  await button(page, 'Delete intranet.corp.example').click();
  w.end = 'drop';
  await button(page, 'Delete it').click();
  const why = page.locator('[data-delete-failure]');
  await expect(why).toHaveText(UNSURE);
  const warn = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--color-warn)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  await expect(why).toHaveCSS('color', warn);
  await expect(button(page, 'Try again')).toHaveCount(0);
  await button(page, 'Check again').click();
  await expect(button(page, 'Delete it')).toBeEnabled();
  expect(live(w.deletes)).toHaveLength(1);
  expect(w.deletes).toHaveLength(3);
});

test('4: the buttons of a release are one size, its last one solid red, and a single change says its own way', async ({ page }) => {
  await world(page);
  const box = await checkRelease(page);
  const heights = await Promise.all(['Check DNS records', 'Confirm release', 'Cancel'].map(async (n) => Math.round((await button(box, n).boundingBox())!.height)));
  expect(new Set(heights).size, heights.join()).toBe(1);
  const red = await page.evaluate(() => { const p = document.createElement('p'); p.style.backgroundColor = 'var(--color-crit)'; document.body.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; });
  await expect(button(box, 'Confirm release')).toHaveCSS('background-color', red);
  await page.route('**/api/mcp/write-status', (r) => r.fulfill(json({ mcp: true })));
  const rec = await review(page);
  await expect(rec.locator('[data-write-preview] [data-via]')).toHaveText('Through the Infoblox MCP');
});

test('7: Refresh the list after Undo all says the list is out of date when it could not be read', async ({ page }) => {
  const w = await world(page);
  await history(page, w, () => [{ ...JOB(), source: 'address' }]);
  await button(made(page), 'Undo all (2)').click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await button(box, 'Delete 2 items').click();
  await expect(box).toContainText('Done: 2 deleted');
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ error: 'offline' }, 500)));
  await button(box, 'Refresh the list').click();
  await expect(box.locator('[data-undo-refresh]')).toHaveText('The list could not be refreshed, so it is out of date.');
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: HERE, runs: [JOB('removed')] })));
  await button(box, 'Refresh the list').click();
  await expect(box.locator('[data-undo-refresh]')).toHaveText('The list is refreshed.');
});

const OLD = 'dns/record/old';
async function restore(page: Page, w: Awaited<ReturnType<typeof world>>, reply: (r: Route) => Promise<void> | void) {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/made/restore', (r) => {
    const b = r.request().postDataJSON(); sent.push(b);
    return b.dry ? r.fulfill(json({ ok: true, confirm: 'c', would_create: { type: 'A', rdata: { address: '10.0.41.51' }, ttl: 0, zone: 'corp.example', disabled: true } })) : reply(r);
  });
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: w.tenant, runs: [{ id: 'd1', source: 'delete', tenant: HERE, status: 'built', created: '2025-12-31T09:00:00Z', objects: [{ kind: 'dns_record', id: OLD, label: 'intranet.corp.example', state: 'removed', has_copy: true }] }] })));
  await page.goto('/#made');
  await page.getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name: 'Deleted', exact: true }).click();
  await button(page, 'Restore intranet.corp.example').click();
  return { sent, card: page.getByRole('dialog', { name: 'Bring back intranet.corp.example?' }) };
}

test('8, 9: a restore shows a zero TTL and that it is off, then the new ID and what old links do', async ({ page }) => {
  const w = await world(page);
  const { sent, card } = await restore(page, w, (r) => r.fulfill(json({ ok: true, new_id: 'dns/record/new' })));
  await expect(card).toContainText('TTL 0');
  await expect(card).toContainText('(disabled)');
  await button(card, 'Restore it').click();
  await expect(card.locator('[data-new-id]')).toHaveText('dns/record/new');
  await expect(card).toContainText('still points at the deleted ID');
  expect(sent).toEqual([{ run: 'd1', kind: 'dns_record', id: OLD, dry: true }, { run: 'd1', kind: 'dns_record', id: OLD, dry: false, confirm: 'c' }]);
});

for (const [what, reply] of [['the old ID back', { ok: true, new_id: OLD }], ['an ID that is not one', { ok: true, new_id: 7 }]] as const) {
  test(`9: a restore that names ${what} needs checking, and is not offered again`, async ({ page }) => {
    const w = await world(page);
    const { sent, card } = await restore(page, w, (r) => r.fulfill(json(reply)));
    await button(card, 'Restore it').click();
    await expect(card).toContainText('The restore result needs checking.');
    await expect(card).not.toContainText(/Done|Nothing was restored/);
    await expect(button(card, /Try again|Restore it/)).toHaveCount(0);
    expect(live(sent)).toHaveLength(1);
  });
}

test('12: a restore check that is slow to download says so, and one that cannot be says so with Reload and the menu still there', async ({ page }) => {
  const w = await world(page);
  let fail = () => {};
  const held = new Promise<void>((done) => { fail = done; });
  await page.route(/\/assets\/RestoreCheck-[^/]+\.js$/, async (r) => { await held; await r.abort('failed'); });
  const { sent } = await restore(page, w, (r) => r.fulfill(json({ ok: true, new_id: 'dns/record/new' })));
  await expect(page.getByText('Getting the restore check…')).toBeVisible();
  fail();
  await expect(page.getByRole('alert').filter({ hasText: 'The restore check could not load. Nothing was restored.' })).toBeVisible();
  await expect(button(page, 'Reload the page')).toBeVisible();
  await expect(page.locator('nav[data-job-rail]').getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
  await button(page, 'Close').click();
  await expect(page.getByText('The restore check could not load')).toHaveCount(0);
  await expect(button(page, 'Restore intranet.corp.example')).toBeVisible();
  expect(sent).toEqual([]);
});

test('2, 9: a restore that ends after the account was switched still shows its result', async ({ page }) => {
  const w = await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  const { sent, card } = await restore(page, w, async (r) => { await held; await r.fulfill(json({ ok: true, new_id: 'dns/record/new' })); });
  await button(card, 'Restore it').click();
  await expect.poll(() => live(sent).length).toBe(1);
  const read = page.waitForResponse('**/api/desk/runs');
  await w.switch();
  // History reads its list again every 10 seconds; those pass at once here.
  await page.clock.runFor(10_000);
  await read;
  await page.waitForTimeout(300);
  await expect(card).toContainText('still on its way');
  go();
  await expect(card.locator('[data-new-id]')).toHaveText('dns/record/new');
  await expect(button(card, 'Show it in the list')).toHaveCount(0);
  await button(card, 'Close').click();
  await expect(card).toHaveCount(0);
});

for (const [end, said] of [['ok', 'It was deleted.'], ['drop', UNSURE]] as const) {
  test(`2, 12: a delete from Delete another item that ends (${end}) after a switch keeps its result`, async ({ page }) => {
    const w = await world(page);
    await page.route('**/api/made/find*', (r) => r.fulfill(json({ results: [{ id: REC.id, label: 'intranet.corp.example' }] })));
    await page.goto('/#made?other=1');
    await page.getByRole('textbox', { name: 'Name or address' }).fill('intranet');
    await button(page, 'Find item').click();
    await button(page, 'Delete intranet.corp.example').click();
    w.end = end; w.wait();
    await button(page, 'Delete it').click();
    await expect.poll(() => live(w.deletes).length).toBe(1);
    await w.switch();
    w.release();
    await expect(page.getByText(said)).toBeVisible();
    await button(page, end === 'ok' ? 'Close' : 'Cancel').click();
    await expect(page.getByText(said)).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Name or address' })).toHaveValue('');
    expect(live(w.deletes)).toHaveLength(1);
  });
}

// ---- zone copy: its last buttons in the bottom row, and the account line ----

// To the last step of a move, before anything is copied.
async function moveZone(page: Page) {
  await world(page);
  await page.unroute('**/api/dns/zones*');
  const sent: unknown[] = [];
  const plan = { ok: true, plan_id: 'p1', expires: '2099-01-01T00:00:00Z', rows: [{ type: 'A', copy: 3, already: 0, not_copied: 0 }], clashes: [], not_copied: [], dest: { label: 'Other Account', view: 'x', zone_exists: false } };
  await page.route('**/api/dns/zone-copy/targets*', (r) => r.fulfill(json({ tenants: [{ id: 'a', label: NAME, current: true, writable: true, needs_ref: false }, { id: 'b', label: 'Other Account', current: false, writable: true, needs_ref: false }], views: [{ id: 'v', name: 'x' }] })));
  await page.route('**/api/dns/zone-copy/check', (r) => r.fulfill(json(plan)));
  await page.route('**/api/dns/zone-copy/stream*', (r) => r.fulfill({ contentType: 'text/event-stream', body: `event: final\ndata: ${JSON.stringify({ ok: true, run_id: 'r', made: 3, already: 0, failed: [], verified: true, differences: [] })}\n\n` }));
  await page.route('**/api/dns/zone-copy/remove', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill(json({ ok: true, plan: [] })); });
  await page.goto('/#dns');
  await button(page, 'Copy or move').click();
  const box = page.getByRole('region', { name: 'Copy or move a DNS zone' });
  await pickOption(box.getByLabel('Zone', { exact: true }), 'dns/auth_zone/baseline-1');
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  await box.getByRole('radio', { name: 'Move', exact: true }).check();
  await button(box, 'Next').click();
  await pickOption(box.getByLabel('Account', { exact: true }), 'b');
  await expect(button(box, 'Next')).toBeEnabled();
  await button(box, 'Next').click();
  await expect(box.getByRole('columnheader', { name: 'Already there', exact: true })).toBeVisible();
  await button(box, 'Next').click();
  return { box, foot: box.locator('.wizard-nav'), sent };
}

test('14: Copy or move a zone names the account, and its two last buttons stand in the bottom row', async ({ page }) => {
  const { box, foot, sent } = await moveZone(page);
  await expect(button(box, 'Copy zone and records')).toHaveCount(1);
  await button(foot, 'Copy zone and records').click();
  await expect(box.getByText('Copy verified.')).toBeVisible();
  await button(foot, 'Next').click();
  await button(box, 'Check removal').click();
  await expect(button(foot, 'Remove the original')).toBeDisabled();
  await expect(foot).toContainText('Check the copy and confirm removal first.');
  await box.getByRole('checkbox').check();
  await button(foot, 'Remove the original').click();
  await expect(box.getByText('The original zone and its records were removed.')).toBeVisible();
  expect(sent).toEqual([{ plan_id: 'p1', dry: true }, { plan_id: 'p1', dry: false }]);
});

// ---- 13, 14 ----

test('13: the review keeps its words when the view is switched, and a later edit takes it away', async ({ page }) => {
  await world(page);
  const box = await review(page);
  for (const v of ['Novice', 'Advanced']) {
    await page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: v, exact: true }).click();
    await expect(box.locator('[data-change-of="value"]')).toBeVisible();
    await expect(box.getByLabel('Value', { exact: true })).toHaveValue('10.0.41.200');
  }
  await box.getByLabel('Value', { exact: true }).fill('10.0.41.201');
  await expect(button(box, 'Make this change')).toHaveCount(0);
});

const LONG = 'a-very-long-service-name-for-the-second-floor-meeting-rooms.and-their-screens';
const SCREENS = [[1440, 900], [1000, 900], [390, 844]] as const;
test('14: the new value is on screen as soon as the preview is, at every width', async ({ page }) => {
  await world(page);
  const box = await openRecords(page);
  for (const [width, height] of SCREENS) await test.step(`${width}px`, async () => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await button(box, 'Edit').first().click();
    await box.getByLabel('Value', { exact: true }).fill('10.0.41.200');
    await button(box, 'Preview').click();
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await expect(box.locator('[data-change-of="value"]')).toBeInViewport({ ratio: 1 });
    await button(box, 'Cancel').click();
  });
});

test('14: the edit and release reviews fit every screen, with every button in reach', async ({ page }) => {
  await world(page, { records: [{ ...REC, name_in_zone: LONG, comment: LONG }], addresses: [{ ...ADDR, name: LONG }], target: { require_ref: true } });
  for (const [open, last] of [[() => review(page, `${LONG}.example`), 'Make this change'], [() => checkRelease(page), 'Confirm release']] as const) {
    const box = await open();
    for (const [width, height] of SCREENS) {
      await page.setViewportSize({ width, height });
      await button(box, last).scrollIntoViewIfNeeded();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(0);
      const b = (await button(box, last).boundingBox())!;
      expect(b.x, `${width}px`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${width}px`).toBeLessThanOrEqual(width);
    }
  }
});

// Pictures beside the mockup, on request only (SHOTS=1).
if (process.env.SHOTS) for (const theme of ['light', 'dark']) for (const width of [1440, 1000, 390]) test(`pictures ${theme} ${width}`, async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
  await page.addInitScript((t) => { localStorage.setItem('theme', t); }, theme);
  const w = await world(page);
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath(`${name}-${width}-${theme}.png`), fullPage: true }); };
  await review(page); await shot('edit');
  await checkRelease(page); await shot('return');
  await editHost(page, () => 'ok'); await shot('item');
  await page.route('**/api/desk/remove', (r) => r.fulfill(json({ ok: true, would_remove: [{ id: 'ipam/subnet/1', label: '10.251.0.0/24', exists: true }, { id: 'ipam/address/5', label: '10.251.0.5', exists: true }] })));
  await history(page, w, () => [JOB()]);
  await button(made(page).locator('[data-job-line]'), 'Remove').click();
  await expect(made(page).locator('[data-remove-plan]')).toBeVisible(); await shot('remove');
  const { card } = await restore(page, w, (r) => r.fulfill(json({ ok: true, new_id: 'dns/record/new' })));
  await expect(button(card, 'Restore it')).toBeVisible(); await shot('restore');
  await button(card, 'Restore it').click();
  await expect(card.locator('[data-new-id]')).toBeVisible(); await shot('restored');
});
if (process.env.SHOTS) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) test(`pictures of review fixes ${theme} ${width}`, async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
  await page.addInitScript((t) => { localStorage.setItem('theme', t); }, theme);
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath(`${name}-${width}-${theme}.png`), fullPage: true }); };
  const { foot } = await moveZone(page);
  await foot.scrollIntoViewIfNeeded(); await shot('zone-copy');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const w = await world(page, { target: { writable: false } });
  await review(page); await shot('look-only');
  w.target = {};
  await page.goto('about:blank');
  const box = await review(page);
  w.end = 'drop';
  await button(box, 'Make this change').click();
  await expect(page.locator('[data-change-doubt]')).toBeVisible(); await shot('unclear');
});
