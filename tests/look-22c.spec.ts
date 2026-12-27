import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installBaselineWorld, addressItem } from './page-fixtures';
import { pickOption } from './pick-option';

// Another browser tab moves Bloxsmith to another Infoblox account while a
// change is on its way here. What each page read for the old account goes at
// once, but never the change itself: how it ended stays on screen until the
// next press, and nothing of the old account can be deleted on the new one.
// Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

const OLD = 'baseline-tenant/-', NEW = 'baseline-tenant/second';
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const REFUSED = { ok: false, error: 'Infoblox said no: this item is in use.' };

// `late` holds what was asked for after the switch when a test wants it to wait.
let account = OLD;
async function install(page: Page) {
  account = OLD;
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: account, label: account === OLD ? 'First account' : 'Second account', writable: true }));
}
/** Answers for the old account; after the switch nothing answers until `free` is called. */
async function oldOnly(page: Page, path: string, body: unknown, next: unknown = { error: 'down' }) {
  const waiting: Route[] = [];
  let freed = false; // a switch spreads its reads over half a second, so one may come later
  await page.route(path, (r) => (account === OLD ? json(r, body) : freed ? json(r, next) : void waiting.push(r)));
  return () => { freed = true; return Promise.all(waiting.splice(0).map((r) => json(r, next).catch(() => {}))); };
}
/** The switch as the page meets it: the header asks which account is in use and hears another. */
async function switchAccount(page: Page) {
  const moved = page.evaluate(() => new Promise<void>((done) => addEventListener('bx:tenant-changed', () => setTimeout(done, 150), { once: true })));
  account = NEW;
  await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await moved;
}
/** A change that waits for its answer. Checks (dry) are answered with `check`. */
async function held(page: Page, path: string, check: unknown) {
  const sent: Route[] = [];
  await page.route(path, (r) => (r.request().postDataJSON()?.dry ? json(r, check) : void sent.push(r)));
  return { sent, arrived: () => expect.poll(() => sent.length).toBe(1), answer: (body: unknown, status = 200) => json(sent[0], body, status) };
}
const CHECK = { ok: true, dry_run: true, label: 'printer.example.com', made: true, changed: false, gone: false, blocked: '', confirm: 'code-1', account: OLD };
const RUNS = { tenant: OLD, runs: [
  { id: 'r1', title: 'printer.example.com', source: 'dns', created: '2026-01-01T11:00:00Z', tenant: OLD, status: 'built', objects: [{ kind: 'dns_record', id: 'dns/record/r1', label: 'printer.example.com', state: 'created' }] },
  { id: 'r2', title: 'scanner.example.com', source: 'dns', created: '2026-01-01T10:00:00Z', tenant: OLD, status: 'built', objects: [{ kind: 'dns_record', id: 'dns/record/r2', label: 'scanner.example.com', state: 'created' }] },
  { id: 'j1', title: 'Network demo-aws', created: '2025-12-31T12:00:00Z', tenant: OLD, status: 'failed', objects: [{ kind: 'subnet', id: 's/1', label: '10.251.0.0/24', state: 'created' }] },
] };
const REMOVE = { ok: true, would_remove: [{ kind: 'subnet', id: 's/1', label: '10.251.0.0/24', exists: true }] };
const main = (page: Page) => page.getByRole('main');

test('1: Made in Bloxsmith keeps the row and the box of a delete on its way, with the old rows\' Delete off', async ({ page }) => {
  await install(page);
  const free = await oldOnly(page, '**/api/desk/runs*', RUNS, { ...RUNS, tenant: NEW });
  const del = await held(page, '**/api/made/delete', CHECK);
  await page.goto('/#made');
  const row = page.locator('[data-delete-check="dns/record/r1"]');
  await row.getByRole('button', { name: 'Undo printer.example.com' }).click();
  await row.getByRole('button', { name: 'Delete it' }).click();
  await del.arrived();
  await switchAccount(page);
  await expect(row.getByRole('button', { name: 'Deleting…' })).toBeVisible();
  await free();
  await expect(main(page)).toContainText('another account');
  await expect(row.getByRole('button', { name: 'Deleting…' })).toBeVisible();
  await expect(page.locator('[data-delete-check="dns/record/r2"]')).toHaveCount(0);
  await del.answer(REFUSED, 409);
  await expect(row).toContainText('Infoblox said no: this item is in use.');
});

test('1: Made in Bloxsmith says how a whole job\'s removal ended', async ({ page }) => {
  await install(page);
  const free = await oldOnly(page, '**/api/desk/runs*', RUNS, { ...RUNS, tenant: NEW });
  const remove = await held(page, '**/api/desk/remove', REMOVE);
  await page.goto('/#made');
  const job = page.locator('[data-job-line]');
  await job.getByRole('button', { name: 'Undo Network demo-aws' }).click();
  await job.getByRole('button', { name: 'Make this 1 change' }).or(job.getByRole('button', { name: /^(Delete|Make)/ })).first().click();
  await remove.arrived();
  await switchAccount(page);
  await expect(job).toContainText('Network demo-aws');
  await remove.answer(REFUSED, 409);
  await expect(job).toContainText('Infoblox said no: this item is in use.');
  await free();
  await expect(job).toContainText('Made on another account');
  await expect(job).toContainText('Infoblox said no: this item is in use.');
});

test('3: a half-built chart keeps its choices when the menus are read again', async ({ page }) => {
  await install(page);
  await page.route('**/api/chart?*', (r) => json(r, { status: 'ok', query: {}, rows: [{ 'DhcpLeaseActivityV1.lease_op': 'Update', 'DhcpLeaseActivityV1.total_count': '4701' }] }));
  await page.goto('/#chart');
  await pickOption(page.getByLabel('What to count'), { label: 'DHCP lease changes' });
  await pickOption(page.getByLabel('When'), { label: 'Last 30 days' });
  const heading = page.locator('[data-chart-result] h2');
  await expect(heading).toHaveText(/DHCP lease changes, last 30 days$/);
  const was = await heading.innerText();
  await page.getByRole('button', { name: 'Add to a page' }).click();
  await page.getByLabel('Name on the page').fill('My lease chart');
  await switchAccount(page);
  // The name is asked for on the next step, beside the same chart.
  await expect(page.locator('[data-chart-review] h3')).toHaveText(was);
  await expect(page.getByLabel('Name on the page')).toHaveValue('My lease chart');
});

test('5: Add a DNS record stays on the record being made, then shows it', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/dns/zones*', { zones: [{ id: 'z1', fqdn: 'example.com.' }] });
  const make = await held(page, '**/api/dns/records', { ok: true, account: OLD, record: { name: 'host' } });
  await page.goto('/#automate?job=dns&zone_id=z1');
  const form = page.locator('[data-add-record]:visible');
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('host');
  await form.getByRole('textbox', { name: 'Value', exact: true }).fill('192.0.2.10');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await make.arrived();
  await switchAccount(page);
  await expect(form).toContainText('Sending…');
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('host');
  await make.answer({ ok: true, record: { id: 'dns/record/new' } });
  await expect(form).toContainText('Created the A record host.example.com');
});

test('5: Add a DNS record from an older link says how a refused change ended', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/dns/zones*', { zones: [{ id: 'z1', fqdn: 'example.com.' }] });
  const make = await held(page, '**/api/dns/records', { ok: true, account: OLD, record: { name: 'host' } });
  await page.goto('/#automate?job=dns&more=1&zone_id=z1&name_in_zone=host&value=192.0.2.10');
  const form = page.locator('[data-automate-job="dns"]:visible');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await make.arrived();
  await switchAccount(page);
  await make.answer(REFUSED, 409);
  await expect(form).toContainText('Infoblox said no: this item is in use.');
  // The press after it opens an empty form on the new account.
  await form.getByRole('button', { name: 'Try again' }).click();
  await expect(form).not.toContainText('Infoblox said no');
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('');
});

test('5: Return an IP says how the release ended', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/ipam/spaces*', { spaces: [{ id: 's1', name: 'Default' }] });
  await oldOnly(page, '**/api/ipam/subnets*', { subnets: [{ id: 'n1', address: '10.0.0.0', cidr: 24, name: 'sub' }] });
  await oldOnly(page, '**/api/ipam/addresses*', { addresses: [{ id: 'a1', address: '10.0.0.5', state: 'used', name: '', comment: '' }] });
  const release = await held(page, '**/api/made/delete', { ...CHECK, label: '10.0.0.5', item: addressItem({ address: '10.0.0.5' }, 'Default', 's1') });
  await page.goto('/#automate?job=giveback&space=s1&subnet=n1');
  const form = page.locator('[data-automate-job="giveback"]');
  await form.getByRole('button', { name: 'Return', exact: true }).click();
  await form.getByRole('button', { name: 'Confirm return' }).click();
  await release.arrived();
  await switchAccount(page);
  await release.answer(REFUSED, 409);
  await expect(form).toContainText('Infoblox said no: this item is in use.');
});

test('5: Edit a DNS record says how the delete and the update ended', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/dns/zones*', { zones: [{ id: 'z1', fqdn: 'example.com.' }] });
  const record = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: 'web' };
  const sent: Route[] = [];
  await page.route('**/api/dns/records*', (r) => {
    if (r.request().method() === 'GET') return account === OLD ? json(r, { records: [record] }) : undefined;
    return r.request().postDataJSON().dry ? json(r, { ok: true, account: OLD, would_update: {} }) : void sent.push(r);
  });
  await page.goto('/#automate?job=records&zone_id=z1');
  const form = page.locator('[data-automate-job="records"]');
  await form.getByRole('button', { name: 'Edit or delete', exact: true }).click();
  await form.getByRole('textbox', { name: 'Value' }).fill('192.0.2.11');
  await form.getByRole('button', { name: 'Preview' }).click();
  await form.getByRole('button', { name: /^Make this/ }).click();
  await expect.poll(() => sent.length).toBe(1);
  await switchAccount(page);
  await json(sent[0], REFUSED, 409);
  await expect(form).toContainText('Infoblox said no: this item is in use.');
});

test('5: Create or edit an item says how its delete ended', async ({ page }) => {
  await install(page);
  const del = await held(page, '**/api/made/delete', CHECK);
  await page.goto('/#editor?type=dns_zone&id=zone-1');
  await page.getByRole('button', { name: 'Delete DNS zone' }).click();
  await page.getByRole('button', { name: 'Permanently delete' }).click();
  await del.arrived();
  await switchAccount(page);
  await del.answer(REFUSED, 409);
  await expect(main(page)).toContainText('Infoblox said no: this item is in use.');
});

test('5: Delete another item says how the delete ended, and no other row can be deleted', async ({ page }) => {
  await install(page);
  await page.route('**/api/made/find*', (r) => json(r, { ok: true, results: [{ id: 'dns/record/r9', label: 'printer' }, { id: 'dns/record/r8', label: 'scanner' }] }));
  const del = await held(page, '**/api/made/delete', CHECK);
  await page.goto('/#made?other=1');
  await page.getByRole('textbox', { name: 'Name or address' }).fill('printer');
  await page.getByRole('button', { name: 'Find item' }).click();
  const row = page.locator('[data-delete-check="dns/record/r9"]');
  await row.getByRole('button', { name: 'Delete' }).click();
  await row.getByRole('button', { name: 'Delete it' }).click();
  await del.arrived();
  await switchAccount(page);
  await expect(row.getByRole('button', { name: 'Deleting…' })).toBeVisible();
  await del.answer(REFUSED, 409);
  await expect(row).toContainText('Infoblox said no: this item is in use.');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(page.locator('[data-found]')).toHaveCount(0);
});
