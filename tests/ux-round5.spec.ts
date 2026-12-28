import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { addressItem, FIXED_NOW, HOST_TRIAGE, installBaselineWorld, recordItem } from './page-fixtures';
import { openEvent } from './block-helpers';

// UX round 5, the owner's picks in mockups/r4: A 1 (Delete goes inside a •••
// menu on the IP search result, the zone page and the network page) and B 1
// (zone records and threat insights are the page's main list, 25 rows at a
// time at normal text size, charts below). Plus two leftovers from round 4.
// Every answer is made up, and no delete reaches an account: /api/made/delete
// is answered here.

test.use({ viewport: { width: 1440, height: 900 } });

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'baseline-tenant/-';

type Sent = { kind: string; id: string; dry: boolean; confirm?: string; account?: string };
type Item = { value: string; name: string; where: string; scope: string; scope_id: string; type?: string; data?: string };
// What Infoblox holds, by id. A test changes an entry to make the item change.
const held = (): Record<string, Item> => ({
  'ipam/subnet/n1': { value: '10.30.0.0/24', name: 'hq-floor3-users', where: 'IP space', scope: 'Corporate', scope_id: 'ipam/ip_space/corp' },
  'dns/auth_zone/z1': { value: 'corp.example.com.', name: '', where: 'DNS view', scope: 'internal', scope_id: 'dns/view/v1' },
  'ipam/address/a1': { value: '10.30.0.25', name: '', where: 'IP space', scope: 'Corporate', scope_id: 'ipam/ip_space/corp' },
  'ipam/address/a2': { value: '10.30.0.25', name: '', where: 'IP space', scope: 'Lab-East', scope_id: 'ipam/ip_space/lab' },
});
// The code covers the name and scope, as the server's does (made.go), and a
// delete without the code for the item as it is now is refused.
const codeFor = (id: string, item: Item) => `code|${id}|${item.value}|${item.name}|${item.scope_id}|${item.scope}`;
async function writable(page: Page, { ok = true, items = held(), requireRef = false } = {}) {
  const sent: Sent[] = [];
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, writable: ok, tenant: HERE, require_ref: requireRef }));
  await page.route('**/api/mcp/write-status*', (r) => json(r, { mcp: true }));
  await page.route('**/api/made/delete', (r) => {
    const body = r.request().postDataJSON() as Sent;
    sent.push(body);
    const item = items[body.id];
    if (!item) return json(r, { id: body.id, label: body.id, made: false, changed: false, gone: true, blocked: '', ok: true, dry_run: body.dry, account: HERE });
    const out = { id: body.id, label: item.value, item, made: false, changed: false, gone: false, blocked: '' };
    if (body.dry) return json(r, { ...out, ok: true, dry_run: true, confirm: codeFor(body.id, item), account: HERE });
    if (body.account !== HERE || body.confirm !== codeFor(body.id, item))
      return r.fulfill({ status: 409, json: { ...out, ok: false, error: 'It changed since the check, or it was not checked first. Nothing was deleted. Check again to see it as it is now.' } });
    return json(r, { ...out, ok: true });
  });
  return sent;
}

const NETWORK = { id: 'ipam/subnet/n1', address: '10.30.0.0', cidr: 24, name: 'hq-floor3-users', comment: 'HQ third floor, user VLAN 130', space: 'ipam/ip_space/corp', space_name: 'Corporate', tags: { site: 'HQ' }, utilization: { utilization: 91, total: 254, used: 231 } };
const ZONE = { id: 'dns/auth_zone/z1', fqdn: 'corp.example.com.', view: 'dns/view/v1', view_name: 'internal', primary_type: 'cloud', disabled: false, comment: 'Internal names for HQ and the data centers' };

async function networkPage(page: Page, { items = held(), row = NETWORK as Record<string, unknown> } = {}) {
  await installBaselineWorld(page);
  const sent = await writable(page, { items });
  await page.route('**/api/item/network?*', (r) => json(r, { availability: 'ok', offset: 0, rows: [row] }));
  await page.goto('/#dossier?kind=network&q=10.30.0.0%2F24&id=ipam%2Fsubnet%2Fn1');
  const item = page.locator('[data-item-page="network"]');
  await expect(item.locator('[data-item-details]')).toContainText('hq-floor3-users');
  return { item, sent };
}

async function zonePage(page: Page) {
  await installBaselineWorld(page);
  const sent = await writable(page);
  await page.route('**/api/item/zone?*', (r) => json(r, { availability: 'ok', offset: 0, rows: [ZONE] }));
  await page.goto('/#dossier?kind=zone&q=corp.example.com.&id=dns%2Fauth_zone%2Fz1');
  const item = page.locator('[data-item-page="zone"]');
  await expect(item.locator('[data-zone-line]')).toContainText('internal');
  return { item, sent };
}

test('A 1: the network page has no Delete beside Copy; the ••• menu names the network and its IP space, and the step names them again', async ({ page }) => {
  const { item, sent } = await networkPage(page);
  const actions = item.locator('[data-item-actions]');
  await expect(actions.getByRole('link', { name: 'Delete', exact: true })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Copy' })).toBeVisible();
  const more = actions.getByRole('button', { name: 'Actions for 10.30.0.0/24' });
  // The ••• comes after Copy.
  const [copy, dots] = await Promise.all([actions.getByRole('button', { name: 'Copy' }).boundingBox(), more.boundingBox()]);
  expect(dots!.x).toBeGreaterThan(copy!.x);
  await more.click();
  const entry = page.getByRole('menu').getByRole('menuitem');
  await expect(entry).toHaveText(['Delete 10.30.0.0/24 in IP space Corporate…']);
  expect(sent).toEqual([]);
  await entry.click();
  await expect(page.getByRole('menu')).toHaveCount(0);

  const step = item.locator('[data-item-delete]');
  await expect(step).toContainText('Delete network 10.30.0.0/24 (hq-floor3-users) in IP space Corporate? It was not made by Bloxsmith. Deleting cannot be undone in Infoblox.');
  await expect(step.locator('b')).toHaveText('Corporate');
  // Only the check was asked: nothing is deleted before the red button.
  expect(sent).toEqual([{ kind: 'subnet', id: 'ipam/subnet/n1', dry: true }]);
  // Focus starts on Cancel, so a second Enter cannot delete.
  await expect(step.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await step.getByRole('button', { name: 'Cancel' }).click();
  await expect(step).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(sent.filter((s) => !s.dry)).toEqual([]);

  await more.click();
  await page.getByRole('menuitem', { name: 'Delete 10.30.0.0/24 in IP space Corporate…' }).click();
  await step.getByRole('button', { name: 'Delete 10.30.0.0/24 in Corporate' }).click();
  await expect(item.locator('[data-item-deleted]')).toHaveText('Network 10.30.0.0/24 in IP space Corporate was deleted.');
  expect(sent.filter((s) => !s.dry)).toEqual([{ kind: 'subnet', id: 'ipam/subnet/n1', dry: false, confirm: codeFor('ipam/subnet/n1', held()['ipam/subnet/n1']), account: HERE }]);
});

test('A 1: when the check finds another IP space or name than was picked, the step says what changed and has no Delete', async ({ page }) => {
  const items = held();
  const { item, sent } = await networkPage(page, { items });
  Object.assign(items['ipam/subnet/n1'], { scope: 'Lab-East', scope_id: 'ipam/ip_space/lab' });
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  await page.getByRole('menuitem', { name: 'Delete 10.30.0.0/24 in IP space Corporate…' }).click();
  const step = item.locator('[data-item-delete]');
  await expect(step.locator('[data-delete-stopped]')).toHaveText('This network is not as you picked it: its IP space is now Lab-East, not Corporate. Nothing was deleted. Refresh the page to see it as it is now.');
  await expect(step.getByRole('button')).toHaveText(['Close']);
  await step.getByRole('button', { name: 'Close' }).click();
  await expect(step).toHaveCount(0);
  expect(sent.map((s) => s.dry)).toEqual([true]);
});

test('A 1: a change after the check refuses the delete, and Check again never offers the new item under the old words', async ({ page }) => {
  const items = held();
  const { item, sent } = await networkPage(page, { items });
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  await page.getByRole('menuitem', { name: /^Delete 10\.30\.0\.0\/24/ }).click();
  const step = item.locator('[data-item-delete]');
  const red = step.getByRole('button', { name: 'Delete 10.30.0.0/24 in Corporate' });
  await expect(red).toBeEnabled();
  items['ipam/subnet/n1'].name = 'servers';
  await red.click();
  await expect(step.getByRole('alert')).toContainText('Nothing was deleted');
  await step.getByRole('button', { name: 'Check again' }).click();
  await expect(step.locator('[data-delete-stopped]')).toContainText('its name is now servers, not hq-floor3-users');
  await expect(step.getByRole('button')).toHaveText(['Close']);
  await expect(item.locator('[data-item-deleted]')).toHaveCount(0);
  expect(sent.map((s) => s.dry)).toEqual([true, false, true]);
});

test('A 1: a network whose IP space has no known name cannot be deleted, and its ID is not shown as one', async ({ page }) => {
  const { space_name: _, ...row } = NETWORK;
  const { item, sent } = await networkPage(page, { row });
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  const entry = page.getByRole('menuitem');
  await expect(entry).toHaveCount(1);
  await expect(entry).toHaveAttribute('aria-disabled', 'true');
  await expect(entry).toContainText('Its IP space is not known, so it cannot be deleted here');
  await expect(entry).not.toContainText('ip_space');
  expect(sent).toEqual([]);
});

// Another browser tab moved Bloxsmith to another account.
async function switchAccount(page: Page, tenant = 'other-tenant/-') {
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, writable: true, tenant, label: tenant }));
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
}

test('A 1: an open step on a network page closes when the account changes', async ({ page }) => {
  const { item } = await networkPage(page);
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  await page.getByRole('menuitem', { name: /^Delete 10\.30\.0\.0\/24/ }).click();
  await expect(item.locator('[data-item-delete]').getByRole('button', { name: 'Cancel' })).toBeVisible();
  await switchAccount(page);
  await expect(page.locator('[data-item-delete]')).toHaveCount(0);
});

test('A 1: the zone page menu names the DNS view, and works from the keyboard', async ({ page }) => {
  const { item, sent } = await zonePage(page);
  const actions = item.locator('[data-item-actions]');
  await expect(actions.getByRole('link', { name: 'Delete', exact: true })).toHaveCount(0);
  const more = actions.getByRole('button', { name: 'Actions for corp.example.com.' });
  await more.focus();
  await page.keyboard.press('Enter');
  const entry = page.getByRole('menuitem', { name: 'Delete corp.example.com. in DNS view internal…' });
  await expect(entry).toBeFocused();
  await page.keyboard.press('Enter');
  const step = item.locator('[data-item-delete]');
  await expect(step).toContainText('Delete DNS zone corp.example.com. in DNS view internal?');
  await expect(step.getByRole('button', { name: 'Delete corp.example.com. in internal' })).toBeVisible();
  await expect(step.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // Escape closes the step and gives the focus back to the •••.
  await page.keyboard.press('Escape');
  await expect(step).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(sent).toEqual([{ kind: 'dns_zone', id: 'dns/auth_zone/z1', dry: true }]);
});

test('A 1: on a look-only account the step still names the item, and its red button is off', async ({ page }) => {
  await installBaselineWorld(page);
  const sent = await writable(page, { ok: false });
  await page.route('**/api/item/network?*', (r) => json(r, { availability: 'ok', offset: 0, rows: [NETWORK] }));
  await page.goto('/#dossier?kind=network&q=10.30.0.0%2F24&id=ipam%2Fsubnet%2Fn1');
  const item = page.locator('[data-item-page="network"]');
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  await page.getByRole('menuitem', { name: /^Delete 10\.30\.0\.0\/24/ }).click();
  const step = item.locator('[data-item-delete]');
  await expect(step).toContainText('This account is look only, so the final Delete is off.');
  await expect(step.getByRole('button', { name: 'Delete 10.30.0.0/24 in Corporate' })).toBeDisabled();
  expect(sent.filter((s) => !s.dry)).toEqual([]);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });
  test('A 1: a tap opens the network page menu and a tap picks Delete', async ({ page }) => {
    const { item } = await networkPage(page);
    await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).tap();
    await page.getByRole('menuitem', { name: 'Delete 10.30.0.0/24 in IP space Corporate…' }).tap();
    await expect(item.locator('[data-item-delete]')).toContainText('Delete network 10.30.0.0/24 (hq-floor3-users) in IP space Corporate?');
  });
});

async function twoSpaces(page: Page, { spaces = null as null | object, items = held(), requireRef = false, ok = true } = {}) {
  await installBaselineWorld(page);
  const sent = await writable(page, { items, requireRef, ok });
  await page.route('**/api/search/ipam?*', (r) => json(r, { availability: 'ok', rows: [
    { id: 'ipam/address/a1', address: '10.30.0.25', name: 'intranet', state: 'used', space: 'ipam/ip_space/corp' },
    { id: 'ipam/address/a2', address: '10.30.0.25', name: 'bench-7', state: 'used', space: 'ipam/ip_space/lab' },
  ] }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, spaces ?? { spaces: [{ id: 'ipam/ip_space/corp', name: 'Corporate' }, { id: 'ipam/ip_space/lab', name: 'Lab-East' }] }));
  await page.goto('/#dossier?q=10.30.0.25');
  return { sent, find: page.locator('.sr-find') };
}

test('A 1: the IP search result has one Return entry for each IP space, after Copy, and returns the one picked', async ({ page }) => {
  const { sent, find } = await twoSpaces(page);
  await expect(find.getByRole('link', { name: 'Delete', exact: true })).toHaveCount(0);
  const more = find.getByRole('button', { name: 'Actions for 10.30.0.25' });
  const [copy, dots] = await Promise.all([find.getByRole('button', { name: 'Copy' }).boundingBox(), more.boundingBox()]);
  expect(dots!.x).toBeGreaterThan(copy!.x);
  await more.click();
  await expect(page.getByRole('menuitem')).toHaveText(['Return 10.30.0.25 in IP space Corporate…', 'Return 10.30.0.25 in IP space Lab-East…']);
  await page.getByRole('menuitem', { name: 'Return 10.30.0.25 in IP space Lab-East…' }).click();
  const step = page.locator('[data-item-delete]');
  await expect(step).toContainText('Return IP address 10.30.0.25 in IP space Lab-East? It was not made by Bloxsmith.');
  await expect(step.getByRole('button', { name: 'Return 10.30.0.25 in Lab-East' })).toBeVisible();
  await expect(step).not.toContainText(/delet/i);
  await expect(step.locator('[data-review-facts] dd')).toHaveText(['No name recorded', 'Only this address']);
  const dns = step.locator('[data-linked-records]');
  await expect(dns).toContainText('DNS records that point at 10.30.0.25 were not checked. They stay when it is returned.');
  await page.route('**/api/search/dns?q=10.30.0.25', r => json(r, { availability: 'ok', rows: [{ id: 'dns/record/r1', absolute_name_spec: 'printer.example.', type: 'A' }] }));
  await dns.getByRole('button', { name: 'Check DNS records' }).click();
  await expect(dns.locator('li')).toHaveText(['printer.example A']);
  await expect(dns).toContainText('They stay when it is returned.');
  expect(sent).toEqual([{ kind: 'address', id: 'ipam/address/a2', dry: true }]);
  // Through to the request that deletes: this account, the Lab-East address, and the code for it in that space.
  await step.getByRole('button', { name: 'Return 10.30.0.25 in Lab-East' }).click();
  await expect(page.locator('[data-item-deleted]')).toHaveText('10.30.0.25 in IP space Lab-East was returned.');
  expect(sent.slice(1)).toEqual([{ kind: 'address', id: 'ipam/address/a2', dry: false, account: HERE, confirm: 'code|ipam/address/a2|10.30.0.25||ipam/ip_space/lab|Lab-East' }]);
});

test('A 1: with the IP space names unread, an address cannot be returned from the search result', async ({ page }) => {
  const { sent, find } = await twoSpaces(page, { spaces: { spaces: [{ id: 'ipam/ip_space/corp', name: 'Corporate' }] } });
  await find.getByRole('button', { name: 'Actions for 10.30.0.25' }).click();
  const entries = page.getByRole('menuitem');
  await expect(entries.nth(0)).toHaveText('Return 10.30.0.25 in IP space Corporate…');
  await expect(entries.nth(1)).toHaveAttribute('aria-disabled', 'true');
  await expect(entries.nth(1)).toContainText('Its IP space is not known, so it cannot be returned here');
  expect(sent).toEqual([]);
});

test('A 1: an open step on the search result closes when the account changes', async ({ page }) => {
  const { find } = await twoSpaces(page);
  await find.getByRole('button', { name: 'Actions for 10.30.0.25' }).click();
  await page.getByRole('menuitem', { name: /Lab-East/ }).click();
  await expect(page.locator('[data-item-delete]').getByRole('button', { name: 'Cancel' })).toBeVisible();
  await switchAccount(page);
  await expect(page.locator('[data-item-delete]')).toHaveCount(0);
});

test('A 1: an address no IP space holds keeps the menu, with its one entry greyed and the reason', async ({ page }) => {
  await installBaselineWorld(page);
  await writable(page);
  await page.route('**/api/search/ipam?*', (r) => json(r, { availability: 'ok', rows: [] }));
  await page.goto('/#dossier?q=10.99.0.1');
  await page.locator('.sr-find').getByRole('button', { name: 'Actions for 10.99.0.1' }).click();
  const entry = page.getByRole('menuitem', { name: /^Return 10\.99\.0\.1…/ });
  await expect(entry).toHaveAttribute('aria-disabled', 'true');
  await expect(entry).toContainText('No IP space holds 10.99.0.1 as an IPAM address');
});

test('Return shows the checked holder, requires the reference and refuses a changed address', async ({ page }) => {
  const items = held();
  const item = items['ipam/address/a2'];
  item.name = 'printer.example';
  const { sent, find } = await twoSpaces(page, { items, requireRef: true });
  await find.getByRole('button', { name: 'Actions for 10.30.0.25' }).click();
  await page.getByRole('menuitem', { name: 'Return 10.30.0.25 in IP space Lab-East…' }).click();
  const step = page.locator('[data-item-delete]');
  await expect(step.locator('[data-review-facts] dd')).toHaveText(['printer.example', 'Only this address']);
  const confirm = step.getByRole('button', { name: 'Return 10.30.0.25 in Lab-East' });
  await expect(confirm).toBeDisabled();
  await expect(step).toContainText('Add a change reference to return.');
  await step.getByLabel('Change reference', { exact: true }).fill('CHG12345');
  const code = codeFor('ipam/address/a2', item);
  item.scope = 'Other';
  await confirm.click();
  await expect(step.getByRole('alert')).toContainText('The address was not returned.');
  await step.getByRole('button', { name: 'Check again' }).click();
  await expect(step.locator('[data-delete-stopped]')).toContainText('its IP space is now Other, not Lab-East. The address was not returned.');
  await expect(step.getByRole('button')).toHaveText(['Close']);
  expect(sent.filter(s => !s.dry)).toEqual([{ kind: 'address', id: 'ipam/address/a2', dry: false, account: HERE, confirm: code }]);
});

test('Return on a look only account still shows who holds the IP but cannot send', async ({ page }) => {
  const { sent, find } = await twoSpaces(page, { ok: false });
  await find.getByRole('button', { name: 'Actions for 10.30.0.25' }).click();
  await page.getByRole('menuitem', { name: 'Return 10.30.0.25 in IP space Corporate…' }).click();
  const step = page.locator('[data-item-delete]');
  await expect(step).toContainText('No name recorded');
  await expect(step).toContainText('This account is look only, so the final Return is off.');
  await expect(step.getByRole('button', { name: 'Return 10.30.0.25 in Corporate' })).toBeDisabled();
  expect(sent).toEqual([{ kind: 'address', id: 'ipam/address/a1', dry: true }]);
});

test('an uncertain return still requires a new check', async ({ page }) => {
  const { find, sent } = await twoSpaces(page);
  await find.getByRole('button', { name: 'Actions for 10.30.0.25' }).click();
  await page.getByRole('menuitem', { name: 'Return 10.30.0.25 in IP space Corporate…' }).click();
  const step = page.locator('[data-item-delete]');
  const confirm = step.getByRole('button', { name: 'Return 10.30.0.25 in Corporate' });
  await expect(confirm).toBeEnabled();
  await page.route('**/api/made/delete', r => r.abort(), { times: 1 });
  await confirm.click();
  await expect(step.getByRole('alert')).toContainText('this may or may not have happened');
  await expect(confirm).toHaveCount(0);
  await step.getByRole('button', { name: 'Check again' }).click();
  await expect(confirm).toBeEnabled();
  expect(sent.map(s => s.dry)).toEqual([true, true]);
});

// ---- B 1: the list is the main thing ----

const rec = (i: number) => ({ id: `dns/record/r${i}`, type: 'A', name_in_zone: `host-${String(i).padStart(3, '0')}`, ttl: 300, dns_rdata: `10.50.${Math.floor(i / 250)}.${i % 250}`, comment: '', absolute_zone_name: 'corp.example.com.', view: 'dns/view/v1' });

test('B 1: zone records are a full-height list at normal text size, 25 at a time', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [{ id: 'dns/view/v1', name: 'internal' }], zones: [{ id: 'dns/auth_zone/z1', fqdn: 'corp.example.com.', name: 'corp.example.com.', view: 'dns/view/v1' }] }));
  await page.route('**/api/dns/records?*', (r) => json(r, { records: Array.from({ length: 60 }, (_, i) => rec(i)), total: 60, limit: 200 }));
  await page.goto('/#automate?job=records&zone=corp.example.com&view=dns%2Fview%2Fv1&zone_id=dns%2Fauth_zone%2Fz1');
  const list = page.getByRole('region', { name: 'Records', exact: true });
  const rows = list.locator('[data-record-row]');
  await expect(rows).toHaveCount(25);
  await expect(list.locator('[data-record-count]')).toHaveText('Showing 25 of 60 records');
  // No box of its own that scrolls: the page grows with the list.
  await expect(list.getByRole('group', { name: 'Scrollable records' })).toHaveCount(0);
  const boxes = await list.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.scrollHeight > n.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)).length);
  expect(boxes).toBe(0);
  // Normal table text, as the rest of the page.
  const [value, body] = await page.evaluate(() => {
    const cell = document.querySelector('[data-record-row] [data-record-value]')!;
    const probe = document.createElement('span');
    probe.className = 'text-copy';
    document.body.append(probe);
    return [getComputedStyle(cell).fontSize, getComputedStyle(probe).fontSize];
  });
  expect(value).toBe(body);
  await list.getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows).toHaveCount(50);
  await expect(list.locator('[data-record-count]')).toHaveText('Showing 50 of 60 records');
  await list.getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows).toHaveCount(60);
  await expect(list.locator('[data-record-count]')).toHaveText('Showing 60 of 60 records');
  await expect(list.getByRole('button', { name: /^Show .* more$/ })).toHaveCount(0);
});

test('B 1: without a total from Infoblox the records count says at least', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [{ id: 'dns/view/v1', name: 'internal' }], zones: [{ id: 'dns/auth_zone/z1', fqdn: 'corp.example.com.', name: 'corp.example.com.', view: 'dns/view/v1' }] }));
  let truncated = true;
  await page.route('**/api/dns/records?*', (r) => json(r, { records: Array.from({ length: 60 }, (_, i) => rec(i)), truncated, limit: 60 }));
  const open = '/#automate?job=records&zone=corp.example.com&view=dns%2Fview%2Fv1&zone_id=dns%2Fauth_zone%2Fz1';
  await page.goto(open);
  const count = page.getByRole('region', { name: 'Records', exact: true }).locator('[data-record-count]');
  await expect(count).toHaveText('Showing 25 of at least 60 records');
  // The server read them all: that is the total.
  truncated = false;
  await page.reload();
  await expect(count).toHaveText('Showing 25 of 60 records');
});

const RECORDS_AT = '/#automate?job=records&zone=corp.example.com&view=dns%2Fview%2Fv1&zone_id=dns%2Fauth_zone%2Fz1';
/** The zone's records with a Delete that works on made-up items: `count` of them, read 200 at a time. */
async function recordsPage(page: Page, count: number) {
  await installBaselineWorld(page);
  let all = Array.from({ length: count }, (_, i) => rec(i));
  const items: Record<string, Item> = Object.fromEntries(all.map((x) => [x.id, recordItem(x, 'corp.example.com', 'internal', 'dns/view/v1')]));
  const sent = await writable(page, { items });
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [{ id: 'dns/view/v1', name: 'internal' }], zones: [{ id: 'dns/auth_zone/z1', fqdn: 'corp.example.com.', name: 'corp.example.com.', view: 'dns/view/v1' }] }));
  await page.route('**/api/dns/records?*', (r) => {
    const gone = new Set(sent.filter((b) => !b.dry).map((b) => b.id));
    all = all.filter((x) => !gone.has(x.id));
    const q = new URL(r.request().url()).searchParams;
    const found = all.filter((x) => !q.get('name') || x.name_in_zone === q.get('name'));
    const from = Number(q.get('_offset') || 0);
    return json(r, { records: found.slice(from, from + 200), total: found.length, limit: 200 });
  });
  await page.goto(RECORDS_AT);
  const list = page.getByRole('region', { name: 'Records', exact: true });
  const ask = async (name: string) => {
    const row = list.locator('[data-record-row]').filter({ hasText: name });
    await row.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    return row;
  };
  return { list, items, sent, ask };
}

test('a record\'s confirm step says the type, name and DNS view its check found', async ({ page }) => {
  const { items, ask } = await recordsPage(page, 3);
  // The value changed between the list and the check: the step shows the one the code is for.
  items['dns/record/r1'].data = '10.99.0.1';
  const row = await ask('host-001');
  const step = row.getByRole('group', { name: /This deletes/ });
  await expect(step).toContainText('This deletes A host-001 -> 10.99.0.1');
  await expect(step).toContainText('host-001.corp.example.com');
  await expect(step).toContainText('internal');
});

for (const [what, over, said] of [
  ['name', { value: 'mail.corp.example.com.' }, 'it is now mail.corp.example.com., not host-001.corp.example.com'],
  ['type', { type: 'CNAME' }, 'its type is now CNAME, not A'],
  ['DNS view', { scope: 'external', scope_id: 'dns/view/v2' }, 'its DNS view is now external, not internal'],
] as const) {
  test(`a record whose ${what} is not the one pressed has no confirm step, and says what changed`, async ({ page }) => {
    const { list, items, sent, ask } = await recordsPage(page, 3);
    Object.assign(items['dns/record/r1'], over);
    await ask('host-001');
    await expect(list.getByText(said)).toBeVisible();
    await expect(list.getByRole('button', { name: 'Confirm delete' })).toHaveCount(0);
    expect(sent.filter((b) => !b.dry)).toEqual([]);
  });
}

// Releasing an address follows the same rule as a record.
const PRINTER = { id: 'ipam/address/p1', address: '10.30.0.40', name: 'printer-2f', state: 'used', comment: '' };
async function releasePage(page: Page) {
  await installBaselineWorld(page);
  const items: Record<string, Item> = { [PRINTER.id]: addressItem(PRINTER, 'Corporate', 'ipam/ip_space/corp') };
  const sent = await writable(page, { items });
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/corp', name: 'Corporate' }] }));
  await page.route('**/api/ipam/subnets*', (r) => json(r, { subnets: [{ id: 'ipam/subnet/n1', address: '10.30.0.0', cidr: 24, name: 'users' }] }));
  await page.route('**/api/ipam/addresses*', (r) => json(r, { addresses: [PRINTER] }));
  await page.goto('/#automate?job=giveback&space=ipam%2Fip_space%2Fcorp&subnet=ipam%2Fsubnet%2Fn1');
  const list = page.getByRole('region', { name: 'Addresses', exact: true });
  return { list, items, sent, ask: () => list.getByRole('button', { name: 'Return', exact: true }).click() };
}

test('a release is worded from its check: the address, who holds it and its IP space', async ({ page }) => {
  const { list, sent, ask } = await releasePage(page);
  await ask();
  const step = list.getByRole('group', { name: /This returns/ });
  await expect(step).toContainText('This returns 10.30.0.40 (printer-2f)');
  await expect(step).toContainText('Corporate');
  await step.getByRole('button', { name: 'Confirm return' }).click();
  await expect(list.getByText('10.30.0.40 was returned.')).toBeVisible();
  expect(sent.filter((b) => !b.dry)).toHaveLength(1);
});

for (const [what, over, said] of [
  ['holder', { name: 'badge-reader' }, 'its name is now badge-reader, not printer-2f'],
  ['IP space', { scope: 'Lab-East', scope_id: 'ipam/ip_space/lab' }, 'its IP space is now Lab-East, not Corporate'],
  ['address', { value: '10.30.0.99' }, 'it is now 10.30.0.99, not 10.30.0.40'],
] as const) {
  test(`an address whose ${what} is not the one pressed is not released, and says what changed`, async ({ page }) => {
    const { list, items, sent, ask } = await releasePage(page);
    Object.assign(items[PRINTER.id], over);
    await ask();
    await expect(list.getByText(said)).toBeVisible();
    await expect(list.getByRole('button', { name: 'Confirm return' })).toHaveCount(0);
    expect(sent.filter((b) => !b.dry)).toEqual([]);
  });
}

test('an address that went between the list and its check is said to be gone, with no confirm step', async ({ page }) => {
  const { list, items, ask } = await releasePage(page);
  delete items[PRINTER.id];
  await ask();
  await expect(list.getByText('That address is no longer there. The list has been refreshed.')).toBeVisible();
  await expect(list.getByRole('button', { name: 'Confirm return' })).toHaveCount(0);
});

test('a record that went between the list and its check is said to be gone, with no confirm step', async ({ page }) => {
  const { list, items, ask } = await recordsPage(page, 3);
  delete items['dns/record/r1'];
  await ask('host-001');
  await expect(list.getByText('That record is no longer there. The list has been refreshed.')).toBeVisible();
  await expect(list.getByRole('button', { name: 'Confirm delete' })).toHaveCount(0);
});

test('the records total goes down after a delete, past the first page too', async ({ page }) => {
  const { list, ask } = await recordsPage(page, 230);
  const count = list.locator('[data-record-count]');
  const more = list.getByRole('button', { name: 'Show 25 more' });
  await expect(count).toHaveText('Showing 25 of 230 records');
  for (let shown = 50; shown <= 225; shown += 25) { await more.click(); await expect(count).toHaveText(`Showing ${shown} of 230 records`); }
  const row = await ask('host-004');
  await row.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(count).toHaveText('Showing 225 of 229 records');
  await more.click();
  await expect(count).toHaveText('Showing 229 of 229 records');
  await expect(more).toHaveCount(0);
});

const insight = (i: number) => ({ insight_id: `ins-${i}`, name: `Baseline insight ${String(i).padStart(2, '0')}`, severity: i < 10 ? 'Critical' : 'High', status: 'Needs Review', total_assets: 1, total_events: 5 + i, date_created: '2025-12-30T00:00:00Z' });

test('B 1: threat insights lead the Threats tab, 25 rows without a scroll box, with the charts below them', async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  await page.route('**/api/insights-v2', (r) => json(r, { data: Array.from({ length: 60 }, (_, i) => insight(i)), total: 60 }));
  await page.goto('/#security?tab=threats');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(25);
  await expect(panel.locator('[data-insight-count]')).toHaveText('Showing 25 of 60 threat insights');
  const boxes = await panel.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.scrollHeight > n.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)).length);
  expect(boxes).toBe(0);
  // The charts come after the list.
  const chart = page.locator('[data-panel-id="security-threat-feed-activity"]');
  const [list, below] = await Promise.all([panel.boundingBox(), chart.boundingBox()]);
  expect(below!.y).toBeGreaterThanOrEqual(list!.y + list!.height);
  await panel.getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows).toHaveCount(50);
  await expect(panel.locator('[data-insight-count]')).toHaveText('Showing 50 of 60 threat insights');
  // A filter shows what it matched, from the first.
  await panel.getByLabel('Filter threat insights').fill('insight 0');
  await expect(rows).toHaveCount(10);
  await expect(panel.locator('[data-insight-count]')).toHaveText('Showing 10 of 10 threat insights');
});

test('B 1: the threat insights count says at least when Infoblox gives no total, and the real total when it gives one', async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  let total: number | undefined;
  await page.route('**/api/insights-v2', (r) => json(r, { data: Array.from({ length: 60 }, (_, i) => insight(i)), total }));
  await page.goto('/#security?tab=threats');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  const count = panel.locator('[data-insight-count]');
  await expect(count).toHaveText('Showing 25 of at least 60 threat insights');
  total = 312;
  await page.reload();
  await page.getByRole('tab', { name: /^Threats/ }).click();
  await expect(count).toHaveText('Showing 25 of 312 threat insights');
  // The filter looks only in the rows that were read.
  await panel.getByLabel('Filter threat insights').fill('insight 0');
  await expect(count).toHaveText('Showing 10 of at least 10 threat insights');
});

test('a threat insights search over part of the list says so instead of no match', async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  let total: number | undefined = 312;
  await page.route('**/api/insights-v2', (r) => json(r, { data: Array.from({ length: 60 }, (_, i) => insight(i)), total }));
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  for (const [given, said] of [
    [312, 'No threat insights match in the 60 read. There may be more in Infoblox.'],
    [undefined, 'No threat insights match in the 60 read. There may be more in Infoblox.'],
    [60, 'No threat insights match'],
  ] as const) {
    total = given;
    await page.goto('about:blank');
    await page.goto('/#security?tab=threats');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    await panel.getByLabel('Filter threat insights').fill('nothing like this');
    await expect(panel.getByText(said, { exact: true })).toBeVisible();
  }
});

// ---- leftovers from round 4 ----

const agoIso = (ms: number) => new Date(Date.now() - ms).toISOString();
const change = (over: Record<string, string>) => ({ action: 'UPDATE', resource: 'addressservice', result: 'success', user: 'provider_id.aaaa', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin', ...over });

test('History: the view of changes by people does not show the main read\'s partial mark', async ({ page }) => {
  await installBaselineWorld(page);
  const automatic = Array.from({ length: 30 }, (_, i) => change({ id: `a${i}`, ts: agoIso((i + 1) * 60_000), resource_name: `net-${i}` }));
  const people = [change({ id: 'p1', ts: agoIso(5 * 3_600_000), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice' })];
  await page.route('**/api/csp-audit*', (route) => route.request().url().includes('kind=people')
    ? json(route, { count: people.length, rows: people, status: 'ok', truncated: false })
    : json(route, { count: automatic.length, rows: automatic, status: 'ok', truncated: true }));
  await page.goto('/#history');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
  await page.locator('[data-changes-people-pick]').click();
  await expect(page.locator('[data-changes-picked]')).toBeVisible();
  // The people read was whole, so its view is not partial.
  await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toHaveCount(0);
  await page.locator('[data-changes-picked]').getByRole('button').click();
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

test('History: when changes by people cannot be read while their view is open, it says so and is not called complete', async ({ page }) => {
  await installBaselineWorld(page);
  const automatic = Array.from({ length: 3 }, (_, i) => change({ id: `a${i}`, ts: agoIso((i + 1) * 60_000), resource_name: `net-${i}` }));
  const people = [change({ id: 'p1', ts: agoIso(5 * 3_600_000), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice' })];
  let fail = false;
  await page.route('**/api/csp-audit*', (route) => route.request().url().includes('kind=people')
    ? json(route, fail ? { count: 0, rows: [], status: 'error' } : { count: people.length, rows: people, status: 'ok', truncated: false })
    : json(route, { count: automatic.length, rows: automatic, status: 'ok', truncated: false }));
  await page.goto('/#history');
  await page.locator('[data-changes-people-pick]').click();
  await expect(page.locator('[data-changes-picked]')).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.locator('.calm-none')).toContainText("Changes by people couldn't be read.");
  await expect(page.getByText('None left in the list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

test('History: a failed read of changes by people never says none are left', async ({ page }) => {
  await page.clock.install({ time: FIXED_NOW });
  await installBaselineWorld(page);
  const ago = (min: number) => new Date(FIXED_NOW.getTime() - min * 60_000).toISOString();
  const automatic = [change({ id: 'a1', ts: ago(5), resource_name: 'net-1' })];
  // One change by a person, a few minutes before it is older than 24 hours.
  const people = [change({ id: 'p1', ts: ago(24 * 60 - 3), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice' })];
  let fail = false;
  await page.route('**/api/csp-audit*', (route) => {
    if (!route.request().url().includes('kind=people')) return json(route, { count: 1, rows: automatic, status: 'ok', truncated: false });
    return fail ? route.fulfill({ status: 502, json: { error: 'down' } }) : json(route, { count: 1, rows: people, status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  await page.locator('[data-changes-people-pick]').click();
  await expect(page.locator('[data-changes-picked]')).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.locator('[data-changes-people-old]')).toBeVisible();
  // The one change passes 24 hours, so the list empties while its read is failing.
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 5 * 60_000));
  await page.clock.runFor(31_000);
  await expect(page.locator('.calm-none')).toContainText("Changes by people couldn't be read.");
  await expect(page.getByText('None left in the list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

const at = (min: number) => new Date(FIXED_NOW.getTime() - min * 60_000).toISOString();
const ev = (qname: string, min: number, severity: string, policy_action: string) =>
  ({ qname, event_time: at(min), severity, policy_action, device: `device-${min}`, network: 'Office network', feed_name: 'baseline-feed', threat_indicator: `seen-${min}` });

test('Security: the response stays picked going to critical or high events and back', async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  const events = [ev('one.baseline.example', 1, 'HIGH', 'BLOCK'), ev('two.baseline.example', 2, 'CRITICAL', 'LOG'), ev('three.baseline.example', 3, 'LOW', 'LOG'), ev('four.baseline.example', 4, 'LOW', 'ALLOW')];
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', complete: true, truncated: false, total: 4, counted: 4, returned: 4, events,
    blocked: 1, logged: 2, counts: { critical: 1, high: 1, medium: 0, low: 2 } }));
  await page.goto('/#security');
  const list = page.locator('[data-sec-list]');
  await expect(list.locator('tr[data-sec-row]').first()).toBeVisible({ timeout: 20_000 });
  const response = list.getByRole('group', { name: 'Response' });
  await expect(response.getByRole('button', { pressed: true })).toHaveText('All');
  await expect(response.getByRole('button')).toHaveText(['All', 'Blocked (1)', 'Logged (2)', 'Allowed']);
  await expect(list.locator('tr[data-sec-row] td:first-child').first()).toHaveText('two.baseline.example');
  await response.getByRole('button', { name: 'Logged (2)' }).click();
  await expect(list.locator('tr[data-sec-row]')).toHaveCount(2);
  await expect(list.locator('[data-sec-left-out]')).toContainText('Logged filter stays on');
  await list.getByRole('button', { name: 'Show all 2 critical or high events', exact: true }).click();
  await expect(page).toHaveURL(/#security\?severity=high$/);
  await expect(response.getByRole('button')).toHaveText(['All', 'Blocked', 'Logged']);
  await expect(response.getByRole('button', { pressed: true })).toHaveText('Logged');
  await expect(list.locator('[data-landing-filter]')).toContainText('2 events before filtering');
  await expect(list.locator('tr[data-sec-row] td:first-child')).toHaveText(['two.baseline.example']);
  await list.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(response.getByRole('button', { pressed: true })).toHaveText('Logged (2)');
  await expect(list.locator('tr[data-sec-row] td:first-child')).toHaveText(['two.baseline.example', 'three.baseline.example']);
  await response.getByRole('button', { name: 'Blocked (1)' }).click();
  await expect(list.locator('tr[data-sec-row] td:first-child')).toHaveText(['one.baseline.example']);
  await response.getByRole('button', { name: 'Allowed' }).click();
  await expect(list.locator('tr[data-sec-row] td:first-child')).toHaveText(['four.baseline.example']);
  await list.getByRole('button', { name: 'Show all 2 critical or high events', exact: true }).click();
  await expect(list).toContainText('No names match allowed only.');
  await expect(response.getByRole('button', { pressed: true })).toHaveText('Allowed');
  await response.getByRole('button', { name: 'All', exact: true }).click();
  await expect(list.locator('tr[data-sec-row] td:first-child')).toHaveText(['two.baseline.example', 'one.baseline.example']);
});

// ---- items 4 and 12 of the round 5 review ----

async function blockedLookup(page: Page) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  const blocked = { ...ev('5243c6bf5eeac091.com.', 3, 'HIGH', 'BLOCK'), policy_name: 'CommercialPolicy' };
  await page.route('**/api/hub/security*', (r) => json(r, { availability: 'ok', complete: true, truncated: false, total: 1, counted: 1, returned: 1, events: [blocked],
    blocked: 1, logged: 0, counts: { critical: 0, high: 1, medium: 0, low: 0 } }));
  await page.goto('/#security');
  const detail = await openEvent(page, '5243c6bf5eeac091.com.');
  const look = detail.getByRole('link', { name: 'Look up this website' });
  const href = new URLSearchParams((await look.getAttribute('href'))!.split('?')[1]);
  expect(href.get('blocked')).toBe(blocked.event_time);
  expect(href.get('policy')).toBe('CommercialPolicy');
  await look.click();
  await expect(page.locator('[data-site-prior]')).toBeVisible();
  return blocked;
}

test('4: the line about the blocked request goes when the same name is searched again', async ({ page }) => {
  await blockedLookup(page);
  await page.getByRole('button', { name: 'Search again' }).click();
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
  await expect(page).toHaveURL(/#dossier\?q=5243c6bf5eeac091\.com\.$/);
  await expect(page.locator('[data-website-check]').getByRole('button', { name: 'Block this website' })).toHaveAttribute('data-variant', 'primary');
});

test('4: the line about the blocked request goes when the account changes', async ({ page }) => {
  await blockedLookup(page);
  await switchAccount(page);
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
  // Nor does opening the old link on the other account bring it back.
  await page.reload();
  await expect(page.locator('[data-website-check]')).toBeVisible();
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
});

test('4: the line about the blocked request stays gone when the first account is picked again', async ({ page }) => {
  await blockedLookup(page);
  await switchAccount(page);
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
  await switchAccount(page, HERE);
  await expect(page.locator('[data-website-check]')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
  await expect(page).toHaveURL(/#dossier\?q=5243c6bf5eeac091\.com\.$/);
});

test('4: a website looked up from a blocked request says it was blocked, by which policy and when, and Block is a plain button', async ({ page }) => {
  const blocked = await blockedLookup(page);
  const card = page.locator('[data-website-check]');
  const time = await page.evaluate((t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), blocked.event_time);
  await expect(card.locator('[data-site-prior]')).toHaveText(`Request blocked by CommercialPolicy at ${time}.`);
  await expect(card.getByRole('button', { name: 'Block this website' })).toHaveAttribute('data-variant', 'secondary');
  // A new search carries nothing over.
  await page.getByRole('textbox', { name: 'Search everything' }).fill('other.example');
  await page.getByRole('button', { name: 'Search again' }).click();
  await expect(page).toHaveURL(/#dossier\?q=other\.example$/);
  await expect(page.locator('[data-site-prior]')).toHaveCount(0);
});

async function besideLabels(page: Page, kind: string) {
  const list = page.locator(`[data-item-page="${kind}"] [data-item-details]`);
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(600);
  for (const row of await list.locator(':scope > div').all()) {
    const [dt, dd] = await Promise.all([row.locator('dt').boundingBox(), row.locator('dd').boundingBox()]);
    // The value starts right after its label, not across the page.
    expect(dd!.x - (dt!.x)).toBeLessThan(220);
  }
}

test('12: a zone page keeps each value beside its label, in rows about 600px wide', async ({ page }) => {
  await zonePage(page);
  await page.getByText('Zone settings', { exact: true }).click();
  await besideLabels(page, 'zone');
});

test('12: a server page keeps each value beside its label, in rows about 600px wide', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/host-triage*', (r) => json(r, HOST_TRIAGE));
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ id: 'infra/host/triage-1', display_name: 'nios-x-dal-2', ip_address: '10.20.4.18', composite_status: 'online', host_version: '9.1.0' }] }));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  await besideLabels(page, 'server');
});
