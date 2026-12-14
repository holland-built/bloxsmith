import fs from 'node:fs';
import type { Locator, Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, openMenuGroup } from './page-fixtures';
import { pickOption } from './pick-option';
import { inBothThemes } from './theme-helpers';
import { expectStep, nextStep, pickNetwork, startJob, wizard } from './wizard-helpers';

// Step 5 of the new look: one Novice / Advanced switch, always in view. It
// changes the menu and nothing else. The number on each test is its check in
// checks-5.md.

// This browser as a first visit finds it. Tests that want a saved view say so.
test.use({ view: null });

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const nav = (page: Page) => page.locator('nav[data-job-rail]');
const view = (page: Page) => page.getByRole('banner').getByRole('group', { name: 'View', exact: true });
const pick = (page: Page, name: 'Novice' | 'Advanced') => view(page).getByRole('button', { name, exact: true });
const allPages = (scope: Page | Locator) => scope.getByRole('button', { name: 'All pages, reports and settings · Advanced' });
const offer = (page: Page) => page.locator('[data-view-offer]');
const menuButton = (page: Page) => page.locator('header button[data-menu]');
const menu = (page: Page) => page.locator('header [role="menu"]');
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const save = (page: Page, saved: Record<string, string>) => page.addInitScript((s) => {
  for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
}, saved);
async function expectView(page: Page, name: 'Novice' | 'Advanced') {
  await expect(pick(page, name)).toHaveAttribute('aria-pressed', 'true');
  await expect(pick(page, name === 'Novice' ? 'Advanced' : 'Novice')).toHaveAttribute('aria-pressed', 'false');
}

const FIVE: [string, string][] = [['Overview', '#overview'], ['Investigate', '#investigate'], ['Make a change', '#automate'], ['History', '#changes'], ['Demos', '#demos']];
const GROUPS = ['Overview', 'Investigate', 'Make a change', 'History', 'Demos', 'Reports'];

type World = { groups?: Record<string, boolean>; report?: boolean; known?: boolean; writable?: boolean; require_ref?: boolean };
const ACCOUNT = 'baseline-tenant';
async function world(page: Page, w: World = {}) {
  const session = await installBaselineWorld(page);
  const now = { tenant: ACCOUNT, report: w.report ?? true, known: w.known ?? true, writable: w.writable ?? true };
  const permissions: unknown[] = [];
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: now.tenant, llmSendsTo: 'api.groq.com',
    tenants: [{ id: ACCOUNT, label: 'Baseline Tenant' }, { id: 'second', label: 'Second account' }], groups: { product: true, health: true, demo: true, ...w.groups } }));
  await page.route('**/api/vault/write-target', (r) => json(r, now.known
    ? { known: true, tenant: `${now.tenant}/-`, label: 'Baseline Tenant', writable: now.writable, health_report: now.report, require_ref: !!w.require_ref }
    : { known: false, reason: 'Could not read the account.' }));
  await page.route('**/api/vault/tenant-writable', (r) => { permissions.push(r.request().postDataJSON()); return json(r, { ok: true }); });
  return { session, now, permissions };
}

const SPACE = 'ipam/ip_space/look5';
const SUBNET = 'ipam/subnet/look5';
type Sent = { method: string; path: string; ref: string | null; body: { dry: boolean; name: string } };
// The guided printer job against made-up networks. `hold` keeps a dry run waiting.
async function jobWorld(page: Page, w: World = {}) {
  const base = await world(page, w);
  const sent: Sent[] = [];
  const held: (() => void)[] = [];
  const gate = { hold: false, fail: null as unknown };
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: `${base.now.tenant}/-`, runs: [] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Look space', yours: false }] }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Look space' }] }));
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [] }));
  await page.route('**/api/ipam/subnets*', (r) => json(r, { subnets: [{ id: SUBNET, address: '10.30.1.0', cidr: 24 }] }));
  await page.route('**/api/dns/zones*', (r) => json(r, { zones: [] }));
  await page.route('**/api/selfservice/allocate', async (r) => {
    const q = r.request();
    const body = q.postDataJSON();
    sent.push({ method: q.method(), path: new URL(q.url()).pathname + new URL(q.url()).search, ref: q.headers()['x-change-ref'] ?? null, body });
    if (body.dry && gate.hold) await new Promise<void>((go) => held.push(go));
    if (!body.dry && gate.fail) return json(r, gate.fail);
    const fixed = body.dhcp && { fixed_address: { address: '10.30.1.7', mac: body.dhcp.mac, name: body.name } };
    return json(r, { ok: true, ...(body.dry ? { dry_run: true } : {}), addresses: [{ address: '10.30.1.7' }], ...fixed });
  });
  return { ...base, sent, held, gate };
}
const nameBox = (box: Locator) => box.getByRole('textbox', { name: 'Name (optional)', exact: true });
const apply = (box: Locator) => box.getByRole('button', { name: 'Reserve an IP', exact: true });
async function printer(page: Page) {
  const box = await startJob(page, 'ip');
  await pickNetwork(box, SPACE, SUBNET);
  await nameBox(box).fill('printer-07');
  await box.getByRole('textbox', { name: 'Device MAC address' }).fill('aa:bb:cc:dd:ee:07');
  return box;
}
// The mouse itself: Playwright's own click first scrolls a sticky header back to
// where it would sit unstuck, which a person's click does not do.
const press = async (page: Page, name: 'Novice' | 'Advanced') => {
  const b = (await pick(page, name).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expectView(page, name);
};
const twice = async (page: Page) => { await press(page, 'Advanced'); await press(page, 'Novice'); };

// ---------- jobs ----------

test('2: the printer job sends the same two requests whether or not the view was switched on the way', async ({ page }) => {
  const { sent } = await jobWorld(page);
  const run = async (switching: boolean) => {
    const box = await printer(page);
    if (switching) await twice(page);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
    if (switching) await twice(page);
    expect(sent.map((s) => s.body.dry)).toEqual([true]);
    await apply(box).click();
    await expectStep(box, 5, 'Address reserved');
    await expect(box.getByRole('status')).toContainText('10.30.1.7');
    if (switching) await twice(page);
    await expect(box.getByRole('status')).toContainText('10.30.1.7');
    return sent.splice(0);
  };
  await save(page, { 'bloxsmith.view': 'novice' });
  const plain = await run(false);
  expect(await run(true)).toEqual(plain);
  const path = '/api/selfservice/allocate';
  expect(plain).toEqual([
    { method: 'POST', path, ref: null, body: { dry: true, subnet_id: SUBNET, count: 1, name: 'printer-07', dhcp: { mac: 'aa:bb:cc:dd:ee:07', name: 'printer-07' } } },
    { method: 'POST', path, ref: null, body: { dry: false, subnet_id: SUBNET, count: 1, name: 'printer-07', dhcp: { mac: 'aa:bb:cc:dd:ee:07', name: 'printer-07', address: '10.30.1.7' } } },
  ]);
});

test('3: switching twice at Details and while Preview is on its way keeps the form, focus, step, address and scroll, and sends nothing', async ({ page }) => {
  const { sent, held, gate } = await jobWorld(page);
  const box = await printer(page);
  const field = nameBox(box);
  await field.evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same box'; });
  await field.focus();
  await page.evaluate(() => scrollTo(0, 40));
  const where = () => page.evaluate(() => [location.hash, scrollY, history.length]);
  const before = await where();
  await twice(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('printer-07');
  expect(await field.evaluate((el) => (el as HTMLElement & { mark?: string }).mark)).toBe('same box');
  await expectStep(box, 3, 'Name the device');
  expect(await where()).toEqual(before);
  expect(sent).toEqual([]);
  // The Preview is slow: switch while it is out, then let it land.
  gate.hold = true;
  await nextStep(box, 4, 'Check what will be made');
  await expect.poll(() => sent.length).toBe(1);
  await twice(page);
  held.splice(0).forEach((go) => go());
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  await twice(page);
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  await expect(apply(box)).toBeEnabled();
  await page.waitForTimeout(300);
  expect(sent.map((s) => s.body.dry)).toEqual([true]);
});

test('3: after an answer changes, the late Preview of the old one can never be applied', async ({ page }) => {
  const { sent, held, gate } = await jobWorld(page);
  const box = await printer(page);
  gate.hold = true;
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await twice(page);
  await page.goBack();
  await expectStep(box, 3, 'Name the device');
  await nameBox(box).fill('printer-08');
  await twice(page);
  gate.hold = false;
  held.splice(0).forEach((go) => go());
  await page.waitForTimeout(300);
  await expect(apply(box)).toHaveCount(0);
  await nextStep(box, 4, 'Check what will be made');
  await expect(apply(box)).toBeEnabled();
  expect(sent.map((s) => [s.body.dry, s.body.name])).toEqual([[true, 'printer-07'], [true, 'printer-08']]);
});

test('4: a reload after switching brings back the same answers, and another account gets none of them', async ({ page }) => {
  const { now, sent } = await jobWorld(page);
  const box = await printer(page);
  const draft = (account: string) => page.evaluate((a) => localStorage.getItem(`bloxsmith:wizard:${encodeURIComponent(a)}:job-ip`), account);
  await expect.poll(() => draft(ACCOUNT)).toContain('printer-07');
  const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k !== 'bloxsmith.view').toSorted()));
  const before = await saved();
  await pick(page, 'Advanced').click();
  expect(await saved(), 'the switch saves the view and nothing else').toBe(before);
  await page.reload();
  await expectView(page, 'Advanced');
  await expectStep(box, 3, 'Name the device');
  await expect(nameBox(box)).toHaveValue('printer-07');
  await nextStep(box, 4, 'Check what will be made');
  await expect(apply(box)).toBeEnabled();
  expect(sent).toHaveLength(1);
  now.tenant = 'second';
  await page.reload();
  await expectView(page, 'Advanced');
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(wizard(page).locator('[data-write-preview]')).toHaveCount(0);
  expect(await draft('second') ?? '').not.toContain('printer-07');
  now.tenant = ACCOUNT;
  await page.goto('about:blank');
  await page.goto('/#automate?job=ip&step=3');
  await expect(nameBox(wizard(page))).toHaveValue('printer-07');
});

for (const [name, w] of [['changes allowed', {}], ['look only', { writable: false }], ['unknown', { known: false }]] as const) {
  test(`1: with ${name}, both views give the same Apply, and neither switching nor cancelling grants anything`, async ({ page }) => {
    const { sent, permissions } = await jobWorld(page, w);
    const box = await printer(page);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
    const state = async () => ({ on: await box.locator('button:enabled', { hasText: 'Reserve an IP' }).count(), words: (await box.innerText()).replace(/\s+/g, ' '), chip: await page.locator('header [data-write]').innerText() });
    const novice = await state();
    // On only when the account is known to allow changes (lib/writeTarget.js).
    expect(novice.on).toBe(name === 'changes allowed' ? 1 : 0);
    await pick(page, 'Advanced').click();
    await expectView(page, 'Advanced');
    expect(await state()).toEqual(novice);
    if (name === 'look only') {
      await box.getByRole('switch', { name: 'Allow changes' }).click();
      await expect(box.getByRole('button', { name: 'Yes, allow changes' })).toBeVisible();
      await pick(page, 'Novice').click();
      await expect(box.getByRole('button', { name: 'Yes, allow changes' })).toBeVisible();
      await box.getByRole('button', { name: 'Cancel', exact: true }).click();
      expect((await state()).on).toBe(0);
    }
    if (name === 'unknown') {
      expect(novice.chip).toBe("Can't tell");
      expect(novice.words).not.toMatch(/look only|read-only/i);
      await expect(box).toContainText('Could not check whether this account allows changes.');
      await expect(box.getByRole('button', { name: 'Check again', exact: true })).toBeEnabled();
      await twice(page);
      await expect(apply(box)).toHaveCount(0);
    }
    expect(sent.map((s) => s.body.dry)).toEqual([true]);
    expect(permissions).toEqual([]);
  });
}

for (const [way, first, then] of [
  ['allowed, then the read fails', true, null],
  ['allowed, then the server cannot tell', true, { known: false, reason: 'locked' }],
  ['look only, then the server cannot tell', false, { known: false, reason: 'locked' }],
] as const) test(`step 24 recheck: ${way}: the job's button goes off, the answers stay, and it comes back by itself`, async ({ page }) => {
  const { sent } = await jobWorld(page);
  const good = { known: true, tenant: `${ACCOUNT}/-`, label: 'Baseline Tenant', writable: first };
  let reply: Record<string, unknown> | null = good;
  await page.route('**/api/vault/write-target*', (r) => (reply ? json(r, reply) : r.fulfill({ status: 500, body: '' })));
  const box = await printer(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  const on = box.locator('button:enabled', { hasText: 'Reserve an IP' });
  await expect(on).toHaveCount(first ? 1 : 0);
  reply = then;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(box).toContainText('Could not check whether this account allows changes.');
  await expect(on).toHaveCount(0);
  await expect(box).not.toContainText(/look only/i);
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  reply = { ...good, writable: true };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  // A review made while changes were off is made again before anything is sent.
  if (!first) await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(on).toHaveCount(1);
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  expect(sent.map((s) => s.body.dry)).toEqual(first ? [true] : [true, true]);
});

test('1: a change reference is asked for in both views, survives the switch and travels with the change', async ({ page }) => {
  const { sent } = await jobWorld(page, { require_ref: true });
  const box = await printer(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  const ref = box.getByLabel('Change reference');
  await expect(apply(box)).toBeDisabled();
  await twice(page);
  await expect(apply(box)).toBeDisabled();
  await ref.fill('CHG 0012');
  await pick(page, 'Advanced').click();
  await expect(ref).toHaveValue('CHG 0012');
  await expect(apply(box)).toBeDisabled();
  await ref.fill('CHG0012345');
  await pick(page, 'Novice').click();
  await expect(ref).toHaveValue('CHG0012345');
  await apply(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(sent.map((s) => [s.body.dry, s.ref])).toEqual([[true, null], [false, 'CHG0012345']]);
});

for (const [name, answer, words] of [
  ['a refusal', { ok: false, error: 'This device already has the address 10.30.1.4. Nothing was changed.' }, 'already has the address 10.30.1.4'],
  ['a half-finished job', { ok: true, addresses: [{ address: '10.30.1.7' }], warning: 'The name could not be set' }, 'The name could not be set'],
] as const) {
  test(`5: ${name} reads the same after switching, and is not sent again`, async ({ page }) => {
    const { sent, gate } = await jobWorld(page);
    gate.fail = answer;
    const box = await printer(page);
    await nextStep(box, 4, 'Check what will be made');
    await apply(box).click();
    await expect(box).toContainText(words);
    const text = await box.innerText();
    await twice(page);
    expect(await box.innerText()).toBe(text);
    await page.waitForTimeout(300);
    expect(sent.map((s) => s.body.dry)).toEqual([true, false]);
  });
}

// ---------- menus ----------

test('9: Novice has exactly five choices, and one press opens the full menu', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expectView(page, 'Novice');
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  for (const [i, [name, href]] of FIVE.entries()) {
    const link = nav(page).getByRole('link').nth(i);
    await expect(link).toHaveAccessibleName(name);
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAccessibleDescription(/\w+ \w+/);
  }
  for (const [name, href] of FIVE) {
    await nav(page).getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(nav(page).locator('[aria-current]')).toHaveAccessibleName(name);
    if (name !== 'Overview') await expect(page.locator('main')).toBeFocused(); // already there
  }
  // One further in: the choice it belongs to stays marked.
  await page.goto('/#dns');
  await expect(nav(page).locator('[aria-current]')).toHaveAccessibleName('Investigate');
  await allPages(nav(page)).click();
  await expectView(page, 'Advanced');
  await expect(page).toHaveURL(/#dns$/);
  await expect(nav(page).locator('a').first()).toBeFocused();
  // Only the group you are in is open; the rest open where they are.
  for (const name of GROUPS) {
    const fold = nav(page).getByRole('button', { name: `${name} pages` });
    await expect(fold).toHaveAttribute('aria-expanded', String(name === 'Investigate'));
  }
  for (const name of GROUPS) await openMenuGroup(page, name);
  const hrefs = await nav(page).getByRole('link').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  expect(hrefs).toHaveLength(32); // 29 pages and the three index pages
});

test('9: History in Novice reaches its three pages, and Undo still leads to Delete another item', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await nav(page).getByRole('link', { name: 'History', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'History pages' });
  await expect(tabs.getByRole('link')).toHaveText(['Changes by item', 'Activity', 'Undo a job']);
  for (const [name, id] of [['Activity', 'audit'], ['Undo a job', 'made'], ['Changes by item', 'changes']]) {
    await tabs.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.locator('main h1')).toHaveText(name);
    await expect(tabs.locator('[aria-current="page"]')).toHaveText(name);
    await expect(nav(page).locator('[aria-current]')).toHaveAccessibleName('History');
  }
  await pick(page, 'Advanced').click();
  await expect(tabs).toHaveCount(0); // the menu names them there
  await pick(page, 'Novice').click();
  await tabs.getByRole('link', { name: 'Undo a job', exact: true }).click();
  await expect(page.locator('main a[href="#made?other=1"]').first()).toBeVisible();
  await page.goto('/#made?other=1');
  await expect(page).toHaveURL(/#made\?other=1$/);
  await expect(page.locator('main')).toContainText('Delete another item');
});

test('9: Investigate, Demos and Reports end with the way to every page, in Novice only', async ({ page }) => {
  await world(page);
  for (const id of ['investigate', 'demos', 'reports']) await test.step(id, async () => {
    await page.goto(`/#${id}`);
    await pick(page, 'Novice').click();
    await allPages(page.locator('main')).click();
    await expectView(page, 'Advanced');
    await expect(nav(page).locator('a').first()).toBeFocused();
    await expect(allPages(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
  });
});

const ON: Record<string, [string, string][]> = {
  product: [['Overview', '#overview'], ['Investigate', '#investigate'], ['Make a change', '#automate'], ['History', '#changes']],
  health: [['Morning review', '#daily'], ['Investigate', '#investigate']],
  demo: [['Make a change', '#automate'], ['Demos', '#demos']],
};
for (const [on, expected] of Object.entries(ON)) {
  test(`6: with only ${on} on, Novice offers just what is on, on a phone and a computer, and a switched-off page says why`, async ({ page }) => {
    const reads: string[] = [];
    page.on('request', (r) => { if (/\/api\/(network|audit|demo|lab|topology|health-report)/.test(r.url())) reads.push(r.url()); });
    await world(page, { groups: { product: on === 'product', health: on === 'health', demo: on === 'demo' } });
    const off = on === 'product' ? 'demo' : 'audit';
    for (const width of [390, 1440]) await test.step(`${width}px`, async () => {
      await page.goto('about:blank');
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(page.locator('main [data-group-off]')).toHaveCount(0);
      if (width === 390) await menuButton(page).click();
      const links = width === 390 ? menu(page).locator('a[role="menuitem"]') : nav(page).getByRole('link');
      await expect(links).toHaveCount(expected.length);
      expect(await links.evaluateAll((els) => els.map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]))).toEqual(expected);
    });
    await page.goto('about:blank');
    reads.length = 0;
    await page.goto(`/#${off}`);
    for (const width of [1440, 390]) for (const name of ['Novice', 'Advanced'] as const) {
      await page.setViewportSize({ width, height: 844 });
      await pick(page, name).click();
      await expect(page.locator('main [data-group-off]')).toContainText(`Turn on ${on === 'product' ? 'Demo' : 'Product'} in Settings`);
      await expect(page.getByRole('navigation', { name: 'History pages' })).toHaveCount(0);
    }
    expect(reads).toEqual([]);
  });
}

test('6: the Grid health report stays behind its own account setting in both views', async ({ page }) => {
  await world(page, { report: false });
  await page.goto('/#reports');
  await expect(page.locator('main [data-page-index] a[href="#health-report"]')).toHaveCount(0);
  await page.goto('/#health-report');
  for (const name of ['Novice', 'Advanced'] as const) {
    await pick(page, name).click();
    await expect(page.locator('[data-health-report]')).toContainText('Turn on “Show the Grid health report”');
    await expect(page.locator('nav a[href="#health-report"]')).toHaveCount(0);
  }
});

const OLD: [string, string, string][] = [
  ['#home', '#home', 'Overview'], ['#no-such-page', '#no-such-page', 'Overview'], ['#daily', '#daily', 'Morning review'],
  ['#network?minUtil=90&links=1', '#network?minUtil=90&links=1', 'Networks and DHCP'], ['#value', '#value', 'Monthly results'],
  ['#selfservice', '#automate?job=ip', 'Reserve an IP'], ['#selfservice?task=record', '#automate?job=dns', 'Add a DNS record'],
  ['#selfservice?task=records', '#automate?job=records', 'Edit DNS record'], ['#selfservice?task=addresses', '#automate?job=giveback', 'Return an IP'],
  ['#provision', '#automate?job=network&more=1', 'Create a network'], ['#editor', '#automate?job=edit', 'Create or edit an item'],
  ['#demo-ready', '#automate?job=demo', 'Build a demo'], ['#dossier?q=host.example', '#dossier?q=host.example', 'Search result'], ['#ai', '#ai', 'Ask AI'],
];
for (const part of [0, 1]) test(`8: in Novice an old address opens its page, cold and by Back, part ${part + 1} of 2`, async ({ page }) => {
  test.setTimeout(60_000);
  await world(page);
  for (const [address, settles, name] of OLD.slice(part * 7, part * 7 + 7)) await test.step(`${address} opens ${name}`, async () => {
    // As a first visit finds it: nothing saved, no page open.
    await page.goto('about:blank');
    await page.goto(`/${address}`);
    await expectView(page, 'Novice');
    await expect(page).toHaveTitle(`${name} — Bloxsmith`);
    expect(await page.evaluate(() => location.hash)).toBe(settles);
    // And from a page that is already open.
    await page.goto('/#investigate');
    await expect(page).toHaveTitle('Investigate — Bloxsmith');
    await page.evaluate((h) => { location.hash = h; }, address);
    await expect(page).toHaveTitle(`${name} — Bloxsmith`);
    await twice(page);
    await page.goBack();
    await expect(page).toHaveTitle('Investigate — Bloxsmith');
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  });
});

test('8: an old link cannot skip to a result', async ({ page }) => {
  const { sent } = await jobWorld(page);
  await page.goto('/#automate?job=ip&step=5');
  await expect(wizard(page).locator('.wizard-count strong')).not.toHaveText('5 of 5');
  await twice(page);
  await expect(wizard(page).locator('.wizard-count strong')).not.toHaveText('5 of 5');
  expect(sent).toEqual([]);
});

// ---------- an expert page stays open ----------

for (const address of ['#value', '#automate?job=ip&more=1']) {
  test(`10: ${address} stays exactly as it is through Advanced, Novice, Advanced`, async ({ page }) => {
    const { session } = await world(page);
    await save(page, { 'bloxsmith.view': 'advanced' });
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto(`/${address}`);
    await expect(page.locator('main h1').first()).toBeVisible();
    await page.waitForTimeout(1200); // let the page's own reads finish
    await page.locator('main h1').first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
    await page.evaluate(() => scrollTo(0, 180));
    const state = () => page.evaluate(() => ({ hash: location.hash, y: scrollY, at: Math.round(document.querySelector('main h1')!.getBoundingClientRect().top),
      mark: (document.querySelector('main h1') as HTMLElement & { mark?: string }).mark, panels: [...document.querySelectorAll('[data-panel-id]')].map((p) => p.getAttribute('data-panel-id')),
      text: (document.querySelector('main') as HTMLElement).innerText }));
    const before = await state();
    const calls: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
    await press(page, 'Novice');
    await expect(nav(page).getByRole('link')).toHaveCount(5);
    expect(await state()).toEqual(before);
    await press(page, 'Advanced');
    await expect(nav(page).getByRole('button', { name: 'Reports pages' })).toBeVisible();
    expect(await state()).toEqual(before);
    expect(calls, 'switching reads nothing').toEqual([]);
    expect(session.unmatched()).toEqual([]);
  });
}

// Overview's list has its filter and trends in Advanced only (2026-12-13, step 15b),
// so those words differ. Everything else, and every place, is the same.
test('10: #overview keeps its address, list, folds, panels and place through Advanced, Novice, Advanced', async ({ page }) => {
  const { session } = await world(page);
  await save(page, { 'bloxsmith.view': 'advanced' });
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/#overview');
  await expect(page.locator('[data-ev-row]').first()).toBeVisible();
  await page.waitForTimeout(1200); // let the page's own reads finish
  await page.locator('main h1').first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
  await page.evaluate(() => scrollTo(0, 180));
  const kept = () => page.evaluate(() => ({ hash: location.hash, y: scrollY, mark: (document.querySelector('main h1') as HTMLElement & { mark?: string }).mark,
    places: [...document.querySelectorAll('main h1, [data-ev-row], .br-fold h2, #ov-charts-title, [data-panel-id]')].map((el) => Math.round(el.getBoundingClientRect().top)),
    rows: [...document.querySelectorAll('[data-ev-row] .ev-row-name')].map((r) => (r as HTMLElement).innerText), detail: (document.querySelector('.ev-detail') as HTMLElement).innerText,
    below: (document.querySelector('.br-below') as HTMLElement).innerText, panels: [...document.querySelectorAll('[data-panel-id]')].map((p) => [p.getAttribute('data-panel-id'), (p as HTMLElement).innerText]) }));
  const whole = () => page.evaluate(() => (document.querySelector('main') as HTMLElement).innerText);
  const [before, wholeBefore] = [await kept(), await whole()];
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
  await press(page, 'Novice');
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  expect(await kept()).toEqual(before);
  await press(page, 'Advanced');
  await expect(nav(page).getByRole('button', { name: 'Reports pages' })).toBeVisible();
  expect(await kept()).toEqual(before);
  expect(await whole()).toBe(wholeBefore);
  expect(calls, 'switching reads nothing').toEqual([]);
  expect(session.unmatched()).toEqual([]);
});

// Networks folds its other panels in Novice (2026-12-13, step 16). The address,
// the page and its filtered rows stay through the switch with the row on screen,
// nothing is read, the focus does not move, and Advanced comes back
// exactly as it was left, at the same place in the page.
test('10: #network?minUtil=90&links=1 keeps its address, filter and rows through Advanced, Novice, Advanced', async ({ page }) => {
  const { session } = await world(page);
  await save(page, { 'bloxsmith.view': 'advanced' });
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/#network?minUtil=90&links=1');
  await expect(page.locator('[data-ev-row]')).toHaveCount(1);
  await page.waitForTimeout(1200); // let the page's own reads finish
  await page.locator('main h1').first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
  await page.evaluate(() => scrollTo(0, 180));
  const kept = () => page.evaluate(() => ({ hash: location.hash, mark: (document.querySelector('main h1') as HTMLElement & { mark?: string }).mark,
    filter: (document.querySelector('[data-landing-filter]') as HTMLElement).innerText, rows: [...document.querySelectorAll('[data-ev-row] .ev-name')].map((r) => r.textContent) }));
  const whole = () => page.evaluate(() => ({ at: Math.round(document.querySelector('main h1')!.getBoundingClientRect().top),
    panels: [...document.querySelectorAll('[data-panel-id]')].map((p) => p.getAttribute('data-panel-id')), text: (document.querySelector('main') as HTMLElement).innerText }));
  // Arriving puts the focus on the list; taken off it here, it must stay off.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const keptBefore = await kept();
  const before = await whole();
  expect(before.panels).toHaveLength(7);
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
  await press(page, 'Novice');
  await expect(nav(page).getByRole('link')).toHaveCount(5);
  expect(await kept()).toEqual(keptBefore);
  expect((await whole()).panels).toEqual(['network-exhaustion']);
  await expect(page.locator('[data-ev-row]')).toBeInViewport();
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-panel-id]')?.getAttribute('data-panel-id') ?? null);
  expect(await focused(), 'the switch moves no focus').toBeNull();
  await press(page, 'Advanced');
  await expect(nav(page).getByRole('button', { name: 'Reports pages' })).toBeVisible();
  expect(await kept()).toEqual(keptBefore);
  await page.waitForTimeout(700); // past a smooth scroll, which must not happen
  expect(await whole()).toEqual(before);
  expect(await focused(), 'the switch moves no focus').toBeNull();
  expect(calls, 'switching reads nothing').toEqual([]);
  expect(session.unmatched()).toEqual([]);
});

// ---------- what is remembered ----------

test('11: a first visit is Novice and stays Novice, with no note', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expectView(page, 'Novice');
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await expectView(page, 'Novice');
  await expect(offer(page)).toHaveCount(0);
});

for (const [key, value] of [['bloxsmith.nav.open', '["overview"]'], ['density', 'compact'], ['theme', 'dark'], ['purpose', 'network']]) {
  test(`11: someone with ${key} already saved starts Advanced and sees the note once`, async ({ page }) => {
    await world(page);
    await save(page, { [key]: value });
    await page.goto('/#overview');
    await expectView(page, 'Advanced');
    await expect(offer(page).getByRole('button', { name: 'Try the simpler view' })).toBeVisible();
    await page.reload();
    await expectView(page, 'Advanced');
    await expect(offer(page)).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(key === 'bloxsmith.nav.open' ? '["overview"]' : value);
  });
}

for (const [button, name] of [['Try the simpler view', 'Novice'], ['Keep Advanced', 'Advanced']] as const) {
  test(`11: "${button}" answers the note, moves focus to the switch and is remembered`, async ({ page }) => {
    await world(page);
    await save(page, { theme: 'light' });
    await page.goto('/#value');
    await offer(page).getByRole('button', { name: button }).click();
    await expect(offer(page)).toHaveCount(0);
    await expectView(page, name);
    await expect(pick(page, name)).toBeFocused();
    await expect(page).toHaveURL(/#value$/);
    await page.reload();
    await expectView(page, name);
    await expect(offer(page)).toHaveCount(0);
  });
}

test('11: a value nobody knows is Novice', async ({ page }) => {
  await world(page);
  await save(page, { 'bloxsmith.view': 'expert', theme: 'dark' });
  await page.goto('/#overview');
  await expectView(page, 'Novice');
  await expect(offer(page)).toHaveCount(0);
});

test('11: with saved settings blocked the app opens and the switch works for the visit', async ({ page }) => {
  await world(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem', 'removeItem'] as const) Storage.prototype[name] = () => { throw new Error('storage blocked'); };
  });
  await page.goto('/#overview');
  await expectView(page, 'Novice');
  await pick(page, 'Advanced').click();
  await expect(nav(page).getByRole('button', { name: 'Reports pages' })).toBeVisible();
  await openMenuGroup(page, 'Reports');
  await nav(page).getByRole('link', { name: 'Monthly results', exact: true }).click();
  await expect(page.locator('main h1')).toHaveText('Monthly results');
  await expectView(page, 'Advanced');
  expect(errors).toEqual([]);
});

test('11: folded groups are as they were after a spell in Novice and a reload, and a page opens its own', async ({ page }) => {
  await world(page);
  await save(page, { 'bloxsmith.view': 'advanced', 'bloxsmith.nav.open': '["demo","unknown"]' });
  await page.goto('/#overview');
  const open = async () => { const on: string[] = []; for (const g of GROUPS) if (await nav(page).getByRole('button', { name: `${g} pages` }).getAttribute('aria-expanded') === 'true') on.push(g); return on; };
  expect(await open()).toEqual(['Overview', 'Demos']);
  await pick(page, 'Novice').click();
  await page.reload();
  await nav(page).getByRole('link', { name: 'History', exact: true }).click();
  await pick(page, 'Advanced').click();
  expect(await open()).toEqual(['Overview', 'History', 'Demos']);
});

// ---------- the rest of the header ----------

test('12: account, refresh, theme and spacing keep working in both views, and a failed read stays in view', async ({ page }) => {
  await world(page, { writable: false });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/api/data*', (r) => json(r, { subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: { degraded: true }, _meta: { subnets: 'error', hosts: 'error', leases: 'error' } }));
  await page.goto('/#network');
  const header = page.getByRole('banner');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const refresh = header.getByRole('combobox', { name: 'Automatic refresh' });
  const choices = await refresh.locator('option').allInnerTexts();
  expect(choices).toHaveLength(5);
  const chip = header.getByRole('button', { name: /Baseline Tenant/ });
  for (const [i, name] of (['Advanced', 'Novice'] as const).entries()) {
    await pick(page, name).click();
    await expect(header.locator('[data-write]')).toHaveText('Look only');
    await expect(header.locator('[data-state]')).toContainText("didn't load");
    await chip.click();
    const list = header.locator('.frame-tenant-list');
    await expect(list).toContainText('Second account');
    const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '');
    await page.keyboard.press('End');
    expect(await focused()).toContain('Second account');
    await page.keyboard.press('Home');
    expect(await focused()).toContain('Baseline Tenant');
    await page.keyboard.press('ArrowDown');
    expect(await focused()).toContain('Second account');
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(chip).toBeFocused();
    await refresh.selectOption({ index: 2 + i });
    const value = await refresh.inputValue();
    await page.reload();
    await expectView(page, name);
    await expect(refresh).toHaveValue(value);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await header.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
  await sheet.getByRole('radio', { name: 'Compact density' }).click();
  await sheet.getByRole('radio', { name: 'Dark theme' }).click();
  await page.keyboard.press('Escape');
  await pick(page, 'Advanced').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
});

test('13: the switch works from the keyboard, says which view is on and shows its focus', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await page.getByRole('banner').getByRole('link', { name: 'Ask AI', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(pick(page, 'Novice')).toBeFocused();
  expect(await pick(page, 'Novice').evaluate((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; })).toBe(true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expectView(page, 'Advanced');
  await expect(pick(page, 'Advanced')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  await expectView(page, 'Novice');
  await expect(pick(page, 'Novice')).toBeFocused();
  // The menu: five links, then the way to the rest. Nothing hidden takes a Tab.
  await nav(page).locator('a').first().focus();
  for (const [name] of FIVE.slice(1)) { await page.keyboard.press('Tab'); await expect(nav(page).getByRole('link', { name, exact: true })).toBeFocused(); }
  await page.keyboard.press('Tab');
  await expect(allPages(nav(page))).toBeFocused();
  await page.keyboard.press('Enter');
  await expectView(page, 'Advanced');
  await expect(nav(page).locator('a').first()).toBeFocused();
});

test('13: the phone menu has the five choices, its keys, refresh, and opens every page in place', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await menuButton(page).click();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('href') ?? document.activeElement?.textContent);
  await expect.poll(focused).toBe('#overview');
  for (const [, href] of FIVE.slice(1)) { await page.keyboard.press('ArrowDown'); expect(await focused()).toBe(href); }
  await page.keyboard.press('End');
  expect(await focused()).toContain('All pages, reports and settings · Advanced');
  await page.keyboard.press('Home');
  expect(await focused()).toBe('#overview');
  await page.keyboard.press('ArrowUp');
  expect(await focused()).toContain('All pages, reports');
  await expect(page.locator('.frame-menu-foot').getByRole('combobox', { name: 'Automatic refresh' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menuButton(page)).toBeFocused();
  await menuButton(page).click();
  await expect.poll(focused).toBe('#overview');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expectView(page, 'Advanced');
  await expect(menu(page).locator('[role="group"]')).toHaveCount(6);
  await expect.poll(focused).toBe('#overview');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('main h1')).toHaveText('Coverage gaps');
  await expect(page.locator('[data-tab-live]')).toHaveText('Coverage gaps page');
  await expect(page.locator('main')).toBeFocused();
});

test('13: choosing the page already open in the Novice phone menu puts focus on the page', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [name, href] of [FIVE[1], FIVE[3]]) {
    await page.goto(`/${href}`);
    await menuButton(page).click();
    await menu(page).getByRole('menuitem', { name, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();
  }
});

test('13: the Novice phone menu marks the choice you are inside, and looks the same before and after its final part loads', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const look = async (stand: number) => {
    await page.goto('about:blank');
    await page.goto('/#network');
    await menuButton(page).click();
    await expect(page.locator('[data-novice-menu] .ax-menu-fallback')).toHaveCount(stand);
    await expect(menu(page)).toBeVisible();
    const here = menu(page).locator('[aria-current]');
    await expect(here).toHaveCount(1);
    await expect(here).toHaveAttribute('aria-current', 'true');
    await expect(here).toHaveAccessibleName('Investigate');
    // Measured once it has finished opening: it grows to its size.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    return page.evaluate(() => {
      const host = document.querySelector('[data-novice-menu]')!;
      const rows = [...host.querySelectorAll('[role="menuitem"]')];
      const words = (text: string) => { const el = [...host.querySelectorAll('span, small')].filter((n) => n.textContent === text).at(-1)!; const s = getComputedStyle(el); return [s.fontWeight, s.fontSize, s.color]; };
      return { width: host.querySelector('.ax-menu-surface, [popover]')!.getBoundingClientRect().width, rows: rows.map((r) => Math.round(r.getBoundingClientRect().width)), hint: words('Check names and IPs'), tint: getComputedStyle(rows[1]).backgroundColor, cut: rows.some((r) => [...r.querySelectorAll('span')].some((n) => n.scrollWidth - n.clientWidth > 1 && getComputedStyle(n).display !== 'inline')) };
    });
  };
  const loaded = await look(0);
  expect(loaded.cut).toBe(false);
  expect(loaded.hint[0]).toBe('400');
  await page.route(/MenuControl/, (r) => r.abort());
  expect(await look(1)).toEqual(loaded);
});

test('13: when the phone menu cannot load, the app says so and the page stays usable', async ({ page }) => {
  await world(page);
  await page.route(/PhoneMenu-/, (r) => r.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  await menuButton(page).click();
  await expect(page.getByRole('alert')).toHaveText('The menu could not load.');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('main h1')).toHaveText('Networks and DHCP');
});

for (const touch of [false, true]) test.describe(touch ? 'reload by tap' : 'reload by mouse', () => {
  test.use({ hasTouch: touch, isMobile: touch, viewport: { width: 390, height: 844 } });
  test(`13: when the phone menu cannot load, Reload the page works ${touch ? 'by tap' : 'with the mouse'}`, async ({ page }) => {
    await world(page);
    await page.route(/PhoneMenu-/, (r) => r.abort());
    await page.goto('/#network');
    await menuButton(page).click();
    await expect(page.getByRole('alert')).toHaveText('The menu could not load.');
    await page.evaluate(() => { (window as Window & { before?: boolean }).before = true; });
    await page.unroute(/PhoneMenu-/);
    const b = (await page.getByRole('button', { name: 'Reload the page', exact: true }).boundingBox())!;
    const at = [b.x + b.width / 2, b.y + b.height / 2] as const;
    // A person's press is down, then up a moment later.
    if (touch) await page.touchscreen.tap(...at);
    else await page.mouse.click(...at, { delay: 80 });
    await expect.poll(() => page.evaluate(() => (window as Window & { before?: boolean }).before ?? false).catch(() => true)).toBe(false);
    await menuButton(page).click();
    await expect(menu(page)).toBeVisible();
  });
});

for (const [width, height, touch] of [[390, 844, true], [800, 900, false], [1440, 900, false]] as const) test.describe(`header at ${width}`, () => {
  test.use({ hasTouch: touch, isMobile: touch, viewport: { width, height } });
  const headerBottom = (page: Page) => page.locator('header.frame-top').evaluate((el) => el.getBoundingClientRect().bottom);
  test(`14: ${width}px${touch ? ' with touch' : ''} and two accounts, a heading scrolled to and everything Shift+Tab reaches stop below the whole header`, async ({ page }) => {
    await world(page);
    await page.goto('/#visibility');
    await expect(page.locator('header button.frame-conn')).toBeVisible();
    await expect(page.locator('.vis-cat')).toHaveCount(4);
    for (const i of [1, 2, 0]) {
      const tile = page.locator('.vis-tile').nth(i);
      await tile.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      if (touch) await tile.tap(); else await tile.click();
      let last = -1;
      await expect.poll(async () => { const now = await page.evaluate(() => scrollY); const still = now === last; last = now; return still; }, { intervals: [250] }).toBe(true);
      const head = await page.locator(`#vis-cat-${i}`).evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, view: innerHeight }; });
      const header = await headerBottom(page);
      expect(head.top, `category ${i} under a ${header}px header`).toBeGreaterThanOrEqual(header);
      expect(head.bottom).toBeLessThanOrEqual(head.view);
    }
    // Then up the page from its end by keyboard.
    await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      [...document.querySelectorAll<HTMLElement>('main :is(a[href], button, summary)')].filter((el) => el.getClientRects().length && !el.closest('[hidden]')).at(-1)!.focus();
    });
    let checked = 0;
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press('Shift+Tab');
      await page.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))));
      const at = await page.evaluate(() => { const el = document.activeElement!; const r = el.getBoundingClientRect(); return { main: !!el.closest('main') && el.tagName !== 'MAIN', top: r.top, name: el.getAttribute('aria-label') || el.textContent?.slice(0, 40) }; });
      if (!at.main) break;
      checked++;
      expect(at.top, `${at.name}`).toBeGreaterThanOrEqual(await headerBottom(page));
    }
    expect(checked).toBeGreaterThan(8);
  });
});

test('9: when the Novice menu cannot load its look, its five choices and the way to the rest still work', async ({ page }) => {
  await world(page);
  await page.route(/NoviceRail-/, (r) => r.abort());
  await page.goto('/#overview');
  await expect(nav(page).getByRole('link')).toHaveText(FIVE.map(([name]) => name));
  await nav(page).getByRole('link', { name: 'Demos', exact: true }).click();
  await expect(page).toHaveURL(/#demos$/);
  await allPages(nav(page)).click();
  await expectView(page, 'Advanced');
});

// ---------- failures and search in Novice ----------

test('2: in Novice a failed Preview says so in plain words, changes nothing, and the next one works', async ({ page }) => {
  const { sent } = await jobWorld(page);
  let broken = true;
  await page.route('**/api/selfservice/allocate', (r) => (broken ? json(r, { ok: false, error: 'HTTP 502' }, 502) : r.fallback()));
  const box = await printer(page);
  await expectView(page, 'Novice');
  await nextStep(box, 4, 'Check what will be made');
  const said = box.getByRole('alert');
  await expect(said).toHaveText('Bloxsmith could not reach the service. Check your connection. Try again.');
  await expect(apply(box)).toHaveCount(0);
  await twice(page);
  await expect(said).toHaveText('Bloxsmith could not reach the service. Check your connection. Try again.');
  expect(sent).toEqual([]);
  broken = false;
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  await expect(apply(box)).toBeEnabled();
});

test('2: in Novice an address taken after the Preview is not called built, and a new Preview shows the next one', async ({ page }) => {
  const { sent, gate } = await jobWorld(page);
  const box = await printer(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  gate.fail = { ok: false, error: 'The address 10.30.1.7 is already in use.' };
  await apply(box).click();
  await expect(box).toContainText('The address 10.30.1.7 is already in use.');
  await twice(page);
  await expect(box).toContainText('The address 10.30.1.7 is already in use.');
  await expectStep(box, 4, 'Check what will be made');
  await expect(box).not.toContainText('is reserved for');
  expect(sent.map((s) => s.body.dry)).toEqual([true, false]);
  // Infoblox now has another one free.
  await page.route('**/api/selfservice/allocate', (r) => json(r, { ok: true, dry_run: true, addresses: [{ address: '10.30.1.8' }], fixed_address: { address: '10.30.1.8', mac: 'aa:bb:cc:dd:ee:07', name: 'printer-07' } }));
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.8');
  await expect(box.locator('[data-write-preview]')).not.toContainText('10.30.1.7');
});

test('6: in Novice both searches open pages that are on and never offer one that is switched off', async ({ page }) => {
  await world(page, { groups: { demo: false } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  await expectView(page, 'Novice');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const box = page.locator('[data-onebox]');
  await box.fill('Demo server');
  await expect(page.getByRole('search')).not.toContainText('Enter: Demo server');
  await page.keyboard.press('ControlOrMeta+k');
  await palette.locator('input').fill('Demo server');
  // The one row left offers the typed words to the AI.
  await expect(palette.getByRole('option')).toHaveCount(1);
  await expect(palette.getByRole('option')).toContainText('Ask the AI');
  // A page Novice leaves out of its menu is still found.
  await palette.locator('input').fill('Monthly results');
  await expect(palette.getByRole('option').first()).toContainText('Monthly results');
  await page.keyboard.press('Escape');
  await box.fill('Monthly results');
  await expect(page.getByRole('search')).toContainText('Enter: Monthly results');
  await box.press('Enter');
  await expect(page).toHaveURL(/#value$/);
  await expectView(page, 'Novice');
});

// ---------- fit ----------

const lowContrast = (page: Page) => page.evaluate(() => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: string) => rgb(c).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
  return [...document.querySelectorAll('.frame-view button, .novice-link strong, .novice-link small, .novice-all span, .frame-tabs a, .frame-offer p, .frame-offer button, .page-index-all span, header [role="menu"] [role="menuitem"], header [role="menu"] [role="menuitem"] :is(span, small)')].filter((n) => n.getClientRects().length).map((node) => {
    let back: Element | null = node;
    while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement;
    const [lo, hi] = [lum(getComputedStyle(node).color), lum(back ? getComputedStyle(back).backgroundColor : '#fff')].sort((a, b) => a - b);
    return { text: node.textContent, ratio: (hi + 0.05) / (lo + 0.05), cut: node.scrollWidth - node.clientWidth > 1 };
  }).filter((x) => x.ratio < 4.5 || x.cut);
});

test('14: the Novice menu wears the dark green rail in light and dark, and marks where you are', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#changes');
  const [active, white, bright, link] = ['rgb(26, 48, 39)', 'rgb(255, 255, 255)', 'rgb(95, 237, 131)', 'rgb(134, 244, 172)'];
  const current = nav(page).locator('[aria-current]');
  const other = nav(page).getByRole('link', { name: 'Demos', exact: true });
  await inBothThemes(page, async (theme) => {
    await expect(page.locator('.frame-rail')).toHaveCSS('background-color', 'rgb(11, 25, 21)');
    await expect(current).toHaveAccessibleName('History');
    await expect(current).toHaveCSS('background-color', active);
    await expect(current).toHaveCSS('color', white);
    expect(await current.evaluate((el) => { const s = getComputedStyle(el, '::after'); return [s.backgroundColor, s.width, s.height]; })).toEqual([bright, '8px', '8px']);
    await expect(allPages(nav(page))).toHaveCSS('color', link);
    await other.hover();
    await expect(other).toHaveCSS('background-color', active);
    expect(await lowContrast(page), theme).toEqual([]);
    await other.focus();
    await page.keyboard.press('Tab');
    await expect(allPages(nav(page))).toHaveCSS('outline-color', bright);
    await page.mouse.move(700, 600);
  });
});

// Pictures for the side-by-side with the mockup, taken only when asked for.
const SHOTS = process.env.LOOK05_SHOTS;
for (const [width, height] of [[1440, 900], [1000, 900], [390, 844], [720, 450], [320, 640]] as const) {
  test(`14: the switch and both menus fit and read at ${width}x${height} in light and dark`, async ({ page }) => {
    test.setTimeout(120_000);
    await jobWorld(page);
    await page.setViewportSize({ width, height }); // 720 by 450 is 1440 by 900 at 200% zoom
    const check = (name: string, picture: string, covered = false) => inBothThemes(page, async (theme) => {
      const what = `${name} in ${theme}`;
      expect(await sideways(page), what).toBeLessThanOrEqual(0);
      expect(await lowContrast(page), what).toEqual([]);
      await expect(pick(page, 'Novice'), what).toBeInViewport({ ratio: 1 });
      await expect(pick(page, 'Advanced'), what).toBeInViewport({ ratio: 1 });
      // Nothing in the header sits on the switch; only the open phone menu covers it.
      const hit = await view(page).evaluate((el) => [...el.querySelectorAll('button')].every((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }));
      if (!covered) expect(hit, what).toBe(true);
      if (SHOTS && ['1440', '1000', '390'].includes(String(width))) fs.writeFileSync(`${SHOTS}/${picture}-${width}-${theme}.png`, await page.screenshot());
    });
    for (const name of ['novice', 'advanced'] as const) {
      // Networks is measured at these sizes by look-06b's "the frame fits".
      for (const id of ['investigate', 'reports', 'changes']) {
        await page.goto(`/#${id}`);
        await page.locator(`[data-view="${name}"]`).click();
        await expect(page.locator('main h1').first()).toBeVisible();
        await check(`${name} ${id}`, `${id}-${name}`);
      }
      if (width < 768) {
        await menuButton(page).click();
        await expect(menu(page)).toBeVisible();
        await check(`${name} menu`, `menu-${name}`, true);
        await page.keyboard.press('Escape');
      }
    }
    const box = await printer(page);
    await nextStep(box, 4, 'Check what will be made');
    for (const name of ['advanced', 'novice'] as const) {
      await page.locator(`[data-view="${name}"]`).click();
      await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
      await expect(apply(box)).toBeVisible();
      await check(`${name} preview`, `preview-${name}`);
    }
    // The note someone who used the app before sees: that version saved the menu by itself.
    await page.evaluate(() => { localStorage.removeItem('bloxsmith.view'); localStorage.setItem('bloxsmith.nav.open', '["overview"]'); });
    await page.goto('about:blank');
    await page.goto('/#investigate');
    await expect(offer(page)).toBeVisible();
    await check('note', 'note-advanced');
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('14: on a phone the switch is tapped, stays in the wizard and is a full-size target', async ({ page }) => {
    const { sent } = await jobWorld(page);
    const box = await printer(page);
    for (const name of ['Advanced', 'Novice'] as const) {
      const size = (await pick(page, name).boundingBox())!;
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
      await pick(page, name).tap();
      await expectView(page, name);
      await expectStep(box, 3, 'Name the device');
      await expect(nameBox(box)).toHaveValue('printer-07');
    }
    expect(sent).toEqual([]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
