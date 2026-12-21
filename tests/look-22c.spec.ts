import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { checkWizard, expectStep, goToWizardStep, wizard } from './wizard-helpers';
import { recentItems } from './made-helpers';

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
  await row.getByRole('button', { name: 'Delete printer.example.com' }).click();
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
  await page.locator('[data-made-group] summary').last().click();
  await job.getByRole('button', { name: 'Remove' }).click();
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

const TARGETS = { ok: true, lists: [], policies: [{ id: 7, name: 'Office', rules: [] }], redirects: [] };
const PLAN = { ok: true, dry_run: true, fingerprint: 'fp-1', account: OLD, list: { name: 'top-sites', new: true, will_add: 1, already_there: 0, also_used_by: [] },
  policy: { id: 7, name: 'Office', adds_rule: true, existing_rule: 0, after: [{ type: 'custom_list', data: 'top-sites', action: 'action_block' }] }, sample: ['example.com'] };
async function lists(page: Page) {
  await oldOnly(page, '**/api/lists/targets', TARGETS);
  await page.route('**/api/lists/never-add', (r) => json(r, { ok: true, sites: [] }));
  await page.route('**/api/lists/watches', (r) => json(r, { ok: true, watches: {} }));
}

test('2: Block or allow websites stays on the change being sent, then says Done', async ({ page }) => {
  await install(page);
  await lists(page);
  await page.route('**/api/lists/proposals', (r) => json(r, { ok: true, proposals: [] }));
  const add = await held(page, '**/api/lists/apply', PLAN);
  await page.goto('/#lists');
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('example.com');
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('top-sites');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  await page.getByRole('button', { name: /^Make these 2 changes/ }).click();
  await add.arrived();
  await switchAccount(page);
  await expect(wizard(page).locator('.wizard-count strong')).toHaveText('4 of 5');
  await add.answer({ ...PLAN, dry_run: undefined, steps: { list: { added: 1 }, policy: { position: 1 } } });
  await expectStep(wizard(page), 5, 'Done');
  await expect(page.getByText('Done. top-sites gained 1 website')).toBeVisible();
});

test('2: a daily proposal stays while its approval is sent, and its result until the next press', async ({ page }) => {
  await install(page);
  await lists(page);
  await oldOnly(page, '**/api/lists/proposals', { ok: true, proposals: [{ list_id: 5, list_name: 'vip', proposal: { at: 't-1', add: ['example.com'], drop: [], risky: [], unchecked: 0 } }] });
  const approve = await held(page, '**/api/lists/proposal/apply', { ok: true, dry_run: true, fingerprint: 'fp-9', drop: [], account: OLD });
  await page.goto('/#lists');
  const proposal = page.locator('[data-proposal="5"]');
  await proposal.getByRole('button', { name: 'Preview' }).click();
  await proposal.getByRole('button', { name: /^(Approve|Make)/ }).click();
  await approve.arrived();
  await switchAccount(page);
  await expect(proposal).toBeVisible();
  await approve.answer({ ok: true, add: { to_add: ['example.com'] }, drop: [] });
  await expect(proposal).toContainText('Done. vip: 1 website added');
  // The next press takes the page to the account in use.
  await page.getByRole('heading', { level: 1 }).click();
  await expect(proposal).toHaveCount(0);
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
  await goToWizardStep(page, 3);
  await wizard(page).getByRole('textbox', { name: 'Name', exact: true }).fill('host');
  await wizard(page).getByRole('textbox', { name: 'Value', exact: true }).fill('192.0.2.10');
  await checkWizard(page);
  await wizard(page).getByRole('button', { name: 'Create', exact: true }).click();
  await make.arrived();
  await switchAccount(page);
  await expect(wizard(page).locator('.wizard-count strong')).toHaveText('4 of 5');
  await make.answer({ ok: true, record: { id: 'dns/record/new' } });
  await expectStep(wizard(page), 5, 'Built');
});

test('5: the one-page DNS form says how its change ended', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/dns/zones*', { zones: [{ id: 'z1', fqdn: 'example.com.' }] });
  const make = await held(page, '**/api/dns/records', { ok: true, account: OLD, record: { name: 'host' } });
  await page.goto('/#automate?job=dns&more=1&zone_id=z1&name_in_zone=host&value=192.0.2.10');
  const form = page.locator('[data-automate-job="dns"]:visible');
  await form.getByRole('button', { name: 'Preview' }).click();
  await form.getByRole('button', { name: /^(Create|Make this)/ }).click();
  await make.arrived();
  await switchAccount(page);
  await make.answer(REFUSED, 409);
  await expect(form).toContainText('Infoblox said no: this item is in use.');
});

test('5: Return an IP says how the release ended', async ({ page }) => {
  await install(page);
  await oldOnly(page, '**/api/ipam/spaces*', { spaces: [{ id: 's1', name: 'Default' }] });
  await oldOnly(page, '**/api/ipam/subnets*', { subnets: [{ id: 'n1', address: '10.0.0.0', cidr: 24, name: 'sub' }] });
  await oldOnly(page, '**/api/ipam/addresses*', { addresses: [{ id: 'a1', address: '10.0.0.5', state: 'used', name: '', comment: '' }] });
  const release = await held(page, '**/api/made/delete', CHECK);
  await page.goto('/#automate?job=giveback&space=s1&subnet=n1');
  const form = page.locator('[data-automate-job="giveback"]');
  await form.getByRole('button', { name: 'Release', exact: true }).click();
  await form.getByRole('button', { name: 'Confirm release' }).click();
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
  await form.getByRole('button', { name: 'Edit', exact: true }).click();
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

test('5: the jobs under Make a change say how a removal ended', async ({ page }) => {
  await install(page);
  const free = await oldOnly(page, '**/api/desk/runs*', RUNS, { ...RUNS, tenant: NEW });
  const remove = await held(page, '**/api/desk/remove', REMOVE);
  await page.goto('/#automate?job=records');
  const row = (await recentItems(page)).locator('[data-run="j1"]');
  await row.getByRole('button', { name: 'Remove' }).click();
  await row.getByRole('button', { name: /^(Delete|Make)/ }).click();
  await remove.arrived();
  await switchAccount(page);
  await remove.answer(REFUSED, 409);
  await expect(row).toContainText('Infoblox said no: this item is in use.');
  await free();
  await expect(row).toContainText('Infoblox said no: this item is in use.');
  await expect(row).toContainText('Made on another account');
});

test('5: History says how the removal of the latest job ended', async ({ page }) => {
  await install(page);
  const job1 = { ...RUNS, runs: RUNS.runs.slice(2).map((r) => ({ ...r, status: 'built' })) };
  const free = await oldOnly(page, '**/api/desk/runs*', job1, { ...job1, tenant: NEW });
  await page.route('**/api/csp-audit?*', (r) => json(r, { status: 'ok', truncated: false, count: 0, rows: [] }));
  const remove = await held(page, '**/api/desk/remove', REMOVE);
  await page.goto('/#changes');
  const job = page.getByRole('region', { name: 'Latest job' });
  await job.getByRole('button', { name: 'Review removal' }).click();
  await job.locator('[data-remove-plan]').getByRole('button', { name: /^(Delete|Make)/ }).click();
  await remove.arrived();
  await switchAccount(page);
  await free();
  await remove.answer(REFUSED, 409);
  await expect(job).toContainText('Infoblox said no: this item is in use.');
  await expect(job).toContainText('Made on another account');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(job).not.toContainText('Network demo-aws');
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

const sse = (frames: object[]) => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') });
test('5: Demo server says what a tear down removed', async ({ page }) => {
  await install(page);
  const status = { tenant: OLD, settings: {}, problems: [], unlocked: true, steps: [], runs: [{ change: 'c-1', tenant: OLD, status: 'ready', ip: '10.99.0.2', zone: 'demo.example.', vmid: 211, vmName: 'demo-211' }] };
  const free = await oldOnly(page, '**/api/demo/status', status, { ...status, tenant: NEW });
  const live: Route[] = [];
  await page.route('**/api/teardown/demo/stream?*', (r) => (r.request().url().includes('dry=1')
    ? r.fulfill(sse([{ done: true, dry: true, account: OLD, removes: ['VM 211 (demo-211)'] }])) : void live.push(r)));
  await page.goto('/#demo');
  await page.getByRole('button', { name: 'Tear down' }).click();
  await page.getByRole('button', { name: 'Remove these' }).click();
  await expect.poll(() => live.length).toBe(1);
  await switchAccount(page);
  await expect(main(page)).toContainText('Removing…');
  await live[0].fulfill(sse([{ event: { step: 'remove', note: 'Deleted VM 211' } }, { done: true }]));
  await expect(page.locator('[data-removal-result]')).toContainText('Deleted VM 211');
  await free();
  await expect(page.locator('[data-removal-result]')).toContainText('Deleted VM 211');
});
