import { test, expect } from './fixtures';
import type { Locator, Page, Route } from '@playwright/test';
import { pickOption } from './pick-option';
import { addressItem, dataPayload, installBaselineWorld, recordItem } from './page-fixtures';

// The owner's rule: two clicks at most to anything on DNS and Addresses, from
// the page the thing is on. The final button that makes the change is the safety
// confirm, and is not counted. Boxes are typed in with the keyboard only, and only
// where the focus already is, so a click into a box would be counted.
// Sample data only: every write is answered here.

test.use({ viewport: { width: 1440, height: 900 } });
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'baseline-tenant/-';
const ZONE = { id: 'dns/auth_zone/z1', fqdn: 'corp.example.com.', view: 'dns/view/v1', view_name: 'internal', primary_type: 'cloud', disabled: false, ttl: 28800, neg_ttl: 86400, dnssec_status: 'SIGNED', issues: ['High Neg-TTL'] };
const REC = { id: 'dns/record/r1', type: 'A', name_in_zone: 'vpn', ttl: 300, dns_rdata: '192.0.2.44', comment: 'HQ gateway', absolute_zone_name: ZONE.fqdn, view: ZONE.view };
const PRINTER = { id: 'ipam/address/p1', address: '10.30.0.40', name: 'printer-2f', state: 'used', comment: '' };
const ZONE_AT = `/#dossier?${new URLSearchParams({ kind: 'zone', q: ZONE.fqdn, id: ZONE.id })}`;
const NET = '10.30.0.0/24';

/** Every write that was not a check lands in `sent`; `hold` keeps the next ones waiting. */
async function world(page: Page, over: { writable?: boolean; zones?: unknown[] } = {}) {
  const sent: any[] = [], checks: any[] = [];
  const state = { tenant: HERE, hold: null as null | Promise<void>, item: addressItem(PRINTER, 'Baseline Space', 'ipam/ip_space/baseline'), address: [PRINTER] as unknown[], confirm: 'code-1' };
  await page.addInitScript(() => {
    (window as any).clicks = 0;
    window.addEventListener('click', (e) => { if (e.isTrusted) (window as any).clicks++; }, true);
  });
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, writable: over.writable ?? true, tenant: state.tenant }));
  await page.route('**/api/mcp/write-status*', (r) => json(r, { mcp: true }));
  await page.route('**/api/item/zone?*', (r) => json(r, { availability: 'ok', offset: 0, rows: [ZONE] }));
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [{ id: ZONE.view, name: 'internal' }, { id: 'dns/view/v2', name: 'external' }], zones: over.zones ?? [{ id: ZONE.id, fqdn: ZONE.fqdn, view: ZONE.view }] }));
  const write = async (r: Route, reply: (b: any) => unknown) => {
    const b = r.request().postDataJSON();
    (b.dry === false ? sent : checks).push(b);
    if (b.dry === false) await state.hold;
    return json(r, reply(b));
  };
  await page.route('**/api/dns/records**', (r) => {
    if (r.request().method() === 'POST') return write(r, (b) => ({ ok: true, account: HERE, dry_run: b.dry !== false, record: b, reverse_zone: 'found' }));
    if (r.request().method() === 'PATCH') return write(r, () => ({ ok: true, account: HERE, would_update: {} }));
    return json(r, { records: [REC], total: 1, limit: 200 });
  });
  await page.route('**/api/selfservice/allocate', (r) => write(r, () => ({ ok: true, account: HERE, addresses: [{ address: '10.30.0.250' }] })));
  await page.route('**/api/ipam/addresses*', (r) => json(r, { addresses: state.address }));
  await page.route('**/api/made/delete', (r) => write(r, (b) => {
    if (b.dry === false) return { ok: true, id: b.id };
    const item = b.kind === 'address' ? state.item : recordItem(REC, 'corp.example.com', 'internal', ZONE.view);
    return { id: b.id, label: item.value, item, made: false, changed: false, gone: false, blocked: '', ok: true, dry_run: true, confirm: state.confirm, account: HERE };
  }));
  const data = dataPayload();
  await page.route('**/api/data*', (r) => json(r, { ...data, zones: [{ ...data.zones[0], ...ZONE, view: 'internal' }] }));
  return { sent, checks, state };
}
const clicks = (page: Page) => page.evaluate(() => (window as any).clicks as number);
/** The most clicks spent before the button that makes the change can be pressed. */
async function within(page: Page, n: number, confirm: Locator) {
  await expect(confirm).toBeEnabled();
  expect(await clicks(page)).toBe(n);
}
const button = (at: Page | Locator, name: string) => at.getByRole('button', { name, exact: true });
const box = (at: Page | Locator, name: string) => at.getByRole('textbox', { name, exact: true });
const form = (page: Page) => page.locator('.inline-change');
const openReturn = async (page: Page) => {
  await page.locator('.quick-nets tr[data-list-row]', { hasText: NET }).getByRole('button').click();
  await button(page.locator('.group-details'), 'Return an IP').click();
};

test('a zone\'s records: 1 click from the zone list', async ({ page }) => {
  await world(page);
  await page.goto('/#dns');
  // The first problem's details already show the link to its records.
  await expect(page.locator('.quick-zones').getByText('View records')).toHaveCount(0);
  await page.locator('.quick-zones .group-details').getByRole('link', { name: 'See its records' }).click();
  await expect(page.locator('[data-record-row]')).toContainText('192.0.2.44');
  expect(await clicks(page)).toBe(1);
  // One short line, and the rest in a closed fold.
  await expect(page.locator('[data-zone-line]')).toHaveText(/DNS view\s*internal\s*DNSSEC\s*Signed\s*Issues\s*remembers/);
  await expect(page.locator('[data-item-details]')).toBeHidden();
  await page.getByText('Zone settings', { exact: true }).click();
  await expect(page.locator('[data-item-details]')).toContainText('8 hours');
  await expect(page.locator('[data-zone-why]')).toBeVisible();
});

for (const [where, at, open] of [['the zone list', '/#dns', 'Add record'], ['the zone\'s page', ZONE_AT, 'Add a DNS record']] as const) {
  test(`add an A record from ${where}: 1 click, with the first field focused`, async ({ page }) => {
    const { sent } = await world(page);
    await page.goto(at);
    await button(page, open).click();
    await expect(box(form(page), 'Name')).toBeFocused();
    await page.keyboard.type('app1');
    await page.keyboard.press('Tab');
    await page.keyboard.type('10.30.0.60');
    await within(page, 1, button(form(page), 'Create'));
    await button(form(page), 'Create').click();
    const said = form(page).getByRole('status').first();
    await expect(said).toContainText('Created the A record app1.corp.example.com');
    await expect(said).toBeFocused();
    // No TTL typed: the zone's own is used.
    expect(sent).toEqual([{ zone_id: ZONE.id, name_in_zone: 'app1', type: 'A', value: '10.30.0.60', dry: false, account: HERE }]);
    await button(form(page), 'Add another').click();
    await expect(box(form(page), 'Name')).toHaveValue('');
    await expect(box(form(page), 'Name')).toBeFocused();
    await button(form(page), 'Cancel').click();
    await expect(button(page, open)).toBeFocused();
  });
}

test('add another type of record: 2 clicks, and the arrow keys pick the type too', async ({ page }) => {
  const { sent } = await world(page);
  await page.goto('/#dns');
  await button(page, 'Add record').click();
  const type = (name: string) => form(page).getByRole('radio', { name, exact: true });
  await type('MX').click();
  await expect(box(form(page), 'Name')).toBeFocused();
  await page.keyboard.type('@');
  await page.keyboard.press('Tab');
  await page.keyboard.type('10 mail.example.com.');
  await within(page, 2, button(form(page), 'Create'));
  await type('MX').focus();
  await page.keyboard.press('ArrowRight');
  await expect(type('SRV')).toBeChecked();
  await expect(type('SRV')).toBeFocused();
  // The ring is on the button a person sees, not on the hidden radio.
  expect(await type('SRV').evaluate((el) => getComputedStyle(el.closest('label')!).outlineStyle)).toBe('solid');
  await page.keyboard.press('ArrowLeft');
  await expect(button(form(page), 'Create')).toBeEnabled();
  await button(form(page), 'Create').click();
  await expect(form(page)).toContainText('Created the MX record');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ type: 'MX', name_in_zone: '@' });
});

// The same job started one page earlier, on the list of zones, takes the click
// that opens the zone as well.
for (const [from, at, n] of [['the zone\'s page', ZONE_AT, 2], ['the zone list', '/#dns', 3]] as const) {
  const openRow = async (page: Page) => {
    await page.goto(at);
    if (at === '/#dns') await page.locator('.quick-zones .group-details').getByRole('link', { name: 'See its records' }).click();
    const row = page.locator('[data-record-row]');
    await button(row, 'Edit or delete').click();
    await expect(row.getByLabel('Value')).toBeFocused();
    return row;
  };
  test(`edit a record from ${from}: ${n} clicks, then a confirm with the old and new value`, async ({ page }) => {
    const { sent } = await world(page);
    const row = await openRow(page);
    await page.keyboard.type('192.0.2.45'); // typed over the old value
    await button(row, 'Preview').click();
    await within(page, n, button(row, 'Make this change'));
    const review = row.locator('[data-write-preview]');
    for (const said of ['vpn', '192.0.2.44', '192.0.2.45', 'internal']) await expect(review).toContainText(said);
    expect(sent).toEqual([]);
    await button(row, 'Make this change').click();
    await expect.poll(() => sent).toEqual([{ id: REC.id, expected: { value: '192.0.2.44', ttl: 300, comment: 'HQ gateway' }, value: '192.0.2.45', dry: false, account: HERE }]);
  });

  test(`delete a record from ${from}: ${n} clicks, then a confirm that names it and its DNS view`, async ({ page }) => {
    const { sent } = await world(page);
    const row = await openRow(page);
    await button(row, 'Delete').click();
    await within(page, n, button(row, 'Confirm delete'));
    const step = row.getByRole('group', { name: /This deletes/ });
    for (const said of ['A vpn', '192.0.2.44', 'internal']) await expect(step).toContainText(said);
    expect(sent).toEqual([]);
    await button(row, 'Confirm delete').click();
    await expect.poll(() => sent).toEqual([{ kind: 'dns_record', id: REC.id, dry: false, confirm: 'code-1', account: HERE }]);
  });
}

test('only one confirm is open: Delete closes the edit\'s, and Cancel brings back what was typed', async ({ page }) => {
  const { sent } = await world(page);
  await page.goto(ZONE_AT);
  const row = page.locator('[data-record-row]');
  await button(row, 'Edit or delete').click();
  await row.getByLabel('Value').fill('192.0.2.45');
  await button(row, 'Preview').click();
  await expect(button(row, 'Make this change')).toBeEnabled();
  await button(row, 'Delete').click();
  await expect(button(row, 'Confirm delete')).toBeVisible();
  await expect(button(row, 'Make this change')).toHaveCount(0);
  await expect(row.locator('[data-write-preview]')).toHaveCount(0);
  await expect(row.getByLabel('Value')).toBeHidden();
  await row.getByRole('group', { name: /This deletes/ }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(button(row, 'Confirm delete')).toHaveCount(0);
  await expect(row.getByLabel('Value')).toHaveValue('192.0.2.45');
  await expect(button(row, 'Delete')).toBeFocused();
  // The edit's own confirm needs a fresh preview.
  await expect(button(row, 'Make this change')).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('another zone picked from a long list is checked again before Create can send it', async ({ page }) => {
  const zones = Array.from({ length: 12 }, (_, i) => ({ id: `dns/auth_zone/n${i}`, fqdn: `zone-${i}.example.com.`, view: ZONE.view }));
  const { sent, checks } = await world(page, { zones });
  await page.goto('/#automate?job=dns&name_in_zone=www&value=192.0.2.9&ttl=600');
  await expect(box(form(page), 'TTL in seconds (optional)')).toHaveValue('600');
  const zone = form(page).getByRole('combobox', { name: 'Zone', exact: true });
  await expect(zone).toHaveAttribute('aria-autocomplete', 'list'); // the long list is here: a box to search, not a dropdown
  await pickOption(zone, { value: zones[1].id });
  await expect(button(form(page), 'Create')).toBeEnabled();
  await pickOption(zone, { value: zones[2].id });
  await expect.poll(() => checks.at(-1)?.zone_id).toBe(zones[2].id);
  await expect(button(form(page), 'Create')).toBeEnabled();
  await button(form(page), 'Create').dblclick();
  await expect(form(page)).toContainText('Created the A record www.zone-2.example.com');
  expect(sent).toEqual([{ zone_id: zones[2].id, name_in_zone: 'www', type: 'A', value: '192.0.2.9', ttl: 600, dry: false, account: HERE }]);
  expect(checks.map((c) => c.zone_id)).toEqual([zones[1].id, zones[2].id]);
});

test('reserve an IP: 2 clicks', async ({ page }) => {
  await world(page);
  await page.goto('/#network');
  await page.locator('.quick-nets tr[data-list-row]', { hasText: NET }).getByRole('button').click();
  await button(page.locator('.group-details'), 'Reserve an IP').click();
  await within(page, 2, button(form(page), 'Reserve'));
});

test('return an IP: 2 clicks, in place under the row, worded from the check that gave its code', async ({ page }) => {
  const { sent } = await world(page);
  await page.goto('/#network');
  await openReturn(page);
  await expect(page).toHaveURL(/#network\?row=ipam%2Fsubnet%2Fbaseline-3/);
  await expect(form(page).getByRole('heading')).toContainText(`Return an IP to ${NET}`);
  await expect(box(form(page), 'IP address')).toBeFocused();
  await expect(button(form(page), 'Return')).toBeDisabled();
  await page.keyboard.type(PRINTER.address);
  await within(page, 2, button(form(page), 'Return'));
  for (const said of ['This returns 10.30.0.40 (printer-2f)', 'Baseline Space', 'Only this address']) await expect(form(page)).toContainText(said);
  await button(form(page), 'Return').click();
  await expect(form(page).getByRole('status')).toHaveText('10.30.0.40 was returned.');
  expect(sent).toEqual([{ kind: 'address', id: PRINTER.id, dry: false, confirm: 'code-1', account: HERE }]);
  await button(form(page), 'Close').click();
  await expect(form(page)).toHaveCount(0);
  await expect(button(page.locator('.group-details'), 'Return an IP')).toBeFocused();
});

test('return an IP: another address in the box retires the check, and one not in use says so', async ({ page }) => {
  const { state, sent } = await world(page);
  await page.goto('/#network');
  await openReturn(page);
  const ip = box(form(page), 'IP address');
  await ip.fill(PRINTER.address);
  await expect(button(form(page), 'Return')).toBeEnabled();
  state.address = [];
  await ip.fill('10.30.0.41');
  await expect(button(form(page), 'Return')).toBeDisabled();
  await expect(form(page)).toContainText('10.30.0.41 is not in use in');
  await expect(form(page)).not.toContainText('printer-2f');
  expect(sent).toEqual([]);
});

for (const [what, over, said] of [
  ['holder', { name: 'badge-reader' }, 'its name is now badge-reader, not printer-2f'],
  ['address', { value: '10.30.0.99' }, 'it is now 10.30.0.99, not 10.30.0.40'],
] as const) test(`return an IP in place: a changed ${what} stops it and says what changed`, async ({ page }) => {
  const { state } = await world(page);
  Object.assign(state.item, over);
  await page.goto('/#network');
  await openReturn(page);
  await box(form(page), 'IP address').fill(PRINTER.address);
  await expect(form(page)).toContainText(said);
  await expect(button(form(page), 'Return')).toBeDisabled();
});

test('a look-only account sees the checks, and every last button is off', async ({ page }) => {
  const { sent } = await world(page, { writable: false });
  await page.goto('/#network');
  await openReturn(page);
  await box(form(page), 'IP address').fill(PRINTER.address);
  await expect(form(page)).toContainText('This account is look only.');
  await expect(form(page)).toContainText('This returns 10.30.0.40');
  await expect(button(form(page), 'Return')).toBeDisabled();
  await page.goto('/#automate?job=dns&zone_id=' + encodeURIComponent(ZONE.id) + '&name_in_zone=www&value=192.0.2.9');
  await expect(form(page)).toContainText('No duplicate record found.');
  await expect(button(form(page), 'Create')).toBeDisabled();
  expect(sent).toEqual([]);
});

test('returning an IP while the account is switched still says how it ended, then shows the new account', async ({ page }) => {
  const { state } = await world(page);
  let go!: () => void;
  state.hold = new Promise<void>((done) => { go = done; });
  await page.goto('/#network');
  await openReturn(page);
  await box(form(page), 'IP address').fill(PRINTER.address);
  await button(form(page), 'Return').click();
  await expect(form(page)).toContainText('Returning the address…');
  state.tenant = 'other-tenant/-';
  await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: 'other-tenant' })));
  const left = page.locator('[data-change-left]');
  await expect(left).toContainText('still on its way');
  go();
  await expect(left).toContainText('10.30.0.40 was returned.');
  await button(left, 'Close').click();
  await expect(left).toHaveCount(0);
  await expect(page.locator('.quick-nets tbody tr').first()).toBeVisible();
  await expect(form(page)).toHaveCount(0);
});

test('a record being added on a zone\'s page while the account is switched still says how it ended', async ({ page }) => {
  const { state } = await world(page);
  let go!: () => void;
  state.hold = new Promise<void>((done) => { go = done; });
  await page.goto(ZONE_AT);
  await button(page, 'Add a DNS record').click();
  await box(form(page), 'Name').fill('app1');
  await box(form(page), 'Value').fill('10.30.0.60');
  await button(form(page), 'Create').click();
  await expect(form(page)).toContainText('Sending…');
  state.tenant = 'other-tenant/-';
  await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: 'other-tenant' })));
  await expect(form(page)).toContainText('Sending…');
  go();
  await expect(form(page)).toContainText('Created the A record app1.corp.example.com');
});

test('a record checked on one account is refused on another, says so, and is checked again there', async ({ page }) => {
  const { sent, state } = await world(page);
  await page.goto('/#dns');
  await button(page, 'Add record').click();
  await box(form(page), 'Name').fill('app1');
  await box(form(page), 'Value').fill('10.30.0.60');
  await expect(button(form(page), 'Create')).toBeEnabled();
  // The server refuses a change checked on another account (refusePreviewed in go/internal/server/desk.go).
  const refused: any[] = [];
  await page.route('**/api/dns/records', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry !== false || refused.length) return r.fallback();
    refused.push(b);
    return json(r, { ok: false, outcome: 'not-sent', error: 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.' }, 409);
  });
  await button(form(page), 'Create').click();
  await expect(form(page)).toContainText('previewed on another Infoblox account, so nothing was made. Try again to check it on this one.');
  await expect(button(form(page), 'Create')).toBeDisabled();
  expect(refused.map((b) => b.account)).toEqual([state.tenant]);
  await button(form(page), 'Try again').click();
  await expect(button(form(page), 'Create')).toBeEnabled();
  expect(sent).toEqual([]);
});

for (const old of ['job=dns', 'job=dns&step=3', 'job=dns&more=1', `job=dns&zone=${ZONE.fqdn}&zone_id=${encodeURIComponent(ZONE.id)}`]) {
  test(`an old link to the steps opens the short form: ${old.slice(0, 24)}`, async ({ page }) => {
    await world(page);
    await page.goto(`/#automate?${old}`);
    await expect(page.locator('.wizard')).toHaveCount(0);
    const linked = old.includes('zone_id');
    await expect(form(page).getByRole('heading')).toHaveText(linked ? 'New record in corp.example.com' : 'New record');
    await expect(form(page).getByLabel('Zone', { exact: true }).last()).toHaveValue(linked ? ZONE.id : '');
    if (linked) await expect(box(form(page), 'Name')).toBeFocused();
    else await expect(form(page).locator('select')).toBeFocused();
  });
}
