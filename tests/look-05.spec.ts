import type { Locator, Page, Route } from '@playwright/test';
import { test, expect, openSettings, showEveryPanel, openSideMore, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, pickNetwork, startJob, wizard } from './wizard-helpers';

// "Show every panel", in the Parts and settings menu, changes how much a page shows
// and nothing else: not a job, a preview, an answer, the address or the account.

// This browser as a first visit finds it. Tests that want a saved choice say so.
test.use({ view: null });

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const save = (page: Page, saved: Record<string, string>) => page.addInitScript((s) => {
  for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
}, saved);
// What the menu says is on, read without changing it.
async function expectEvery(page: Page, on: boolean) {
  await openMore(page);
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  await expect(page.getByRole('checkbox', { name: 'Show every panel' })).toBeChecked({ checked: on });
  await page.keyboard.press('Escape');
}
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });

type World = { groups?: Record<string, boolean>; report?: boolean; known?: boolean; writable?: boolean; require_ref?: boolean };
const ACCOUNT = 'baseline-tenant';
async function world(page: Page, w: World = {}) {
  const session = await installBaselineWorld(page);
  const now = { tenant: ACCOUNT, report: w.report ?? true, known: w.known ?? true, writable: w.writable ?? true };
  const permissions: unknown[] = [];
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: now.tenant, llmSendsTo: 'api.groq.com',
    tenants: [{ id: ACCOUNT, label: 'Baseline Tenant' }, { id: 'second', label: 'Second account' }], groups: { dashboard: true, automation: true, reports: true, demos: true, ...w.groups } }));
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
const twice = async (page: Page) => { await showEveryPanel(page, true); await showEveryPanel(page, false); };

// ---------- jobs ----------

test('2: the printer job sends the same two requests whether or not every panel was shown on the way', async ({ page }) => {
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
  await save(page, { 'bloxsmith.panels': 'novice' });
  const plain = await run(false);
  expect(await run(true)).toEqual(plain);
  const path = '/api/selfservice/allocate';
  expect(plain).toEqual([
    { method: 'POST', path, ref: null, body: { dry: true, subnet_id: SUBNET, count: 1, name: 'printer-07', dhcp: { mac: 'aa:bb:cc:dd:ee:07', name: 'printer-07' } } },
    { method: 'POST', path, ref: null, body: { dry: false, subnet_id: SUBNET, count: 1, name: 'printer-07', dhcp: { mac: 'aa:bb:cc:dd:ee:07', name: 'printer-07', address: '10.30.1.7' } } },
  ]);
});

test('3: switching twice at Details and while Preview is on its way keeps the form, step, address and scroll, and sends nothing', async ({ page }) => {
  const { sent, held, gate } = await jobWorld(page);
  const box = await printer(page);
  const field = nameBox(box);
  await field.evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same box'; });
  await field.focus();
  await page.evaluate(() => scrollTo(0, 40));
  const where = () => page.evaluate(() => [location.hash, scrollY, history.length]);
  const before = await where();
  await twice(page);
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
  const saved = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k !== 'bloxsmith.panels').toSorted()));
  const before = await saved();
  await showEveryPanel(page, true);
  expect(await saved(), 'the switch saves its own choice and nothing else').toBe(before);
  await page.reload();
  await expectEvery(page, true);
  await expectStep(box, 3, 'Name the device');
  await expect(nameBox(box)).toHaveValue('printer-07');
  await nextStep(box, 4, 'Check what will be made');
  await expect(apply(box)).toBeEnabled();
  expect(sent).toHaveLength(1);
  now.tenant = 'second';
  await page.reload();
  await expectEvery(page, true);
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(wizard(page).locator('[data-write-preview]')).toHaveCount(0);
  expect(await draft('second') ?? '').not.toContain('printer-07');
  now.tenant = ACCOUNT;
  await page.goto('about:blank');
  await page.goto('/#automate?job=ip&step=3');
  await expect(nameBox(wizard(page))).toHaveValue('printer-07');
});

for (const [name, w] of [['changes allowed', {}], ['look only', { writable: false }], ['unknown', { known: false }]] as const) {
  test(`1: with ${name}, short and full pages give the same Apply, and neither switching nor cancelling grants anything`, async ({ page }) => {
    const { sent, permissions } = await jobWorld(page, w);
    const box = await printer(page);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
    const state = async () => ({ on: await box.locator('button:enabled', { hasText: 'Reserve an IP' }).count(), words: (await box.innerText()).replace(/\s+/g, ' '), chip: await page.locator('.frame-foot [data-write]').innerText() });
    const novice = await state();
    // On only when the account is known to allow changes (lib/writeTarget.js).
    expect(novice.on).toBe(name === 'changes allowed' ? 1 : 0);
    await showEveryPanel(page, true);
    expect(await state()).toEqual(novice);
    if (name === 'look only') {
      await box.getByRole('switch', { name: 'Allow changes' }).click();
      await expect(box.getByRole('button', { name: 'Yes, allow changes' })).toBeVisible();
      await showEveryPanel(page, false);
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

test('1: a change reference is asked for either way, survives the switch and travels with the change', async ({ page }) => {
  const { sent } = await jobWorld(page, { require_ref: true });
  const box = await printer(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toContainText('10.30.1.7');
  const ref = box.getByLabel('Change reference');
  await expect(apply(box)).toBeDisabled();
  await twice(page);
  await expect(apply(box)).toBeDisabled();
  await ref.fill('CHG 0012');
  await showEveryPanel(page, true);
  await expect(ref).toHaveValue('CHG 0012');
  await expect(apply(box)).toBeDisabled();
  await ref.fill('CHG0012345');
  await showEveryPanel(page, false);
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

test('6: the Grid health report stays behind its own account setting either way', async ({ page }) => {
  await world(page, { report: false });
  await page.goto('/#health-report');
  for (const on of [false, true]) {
    await showEveryPanel(page, on);
    await expect(page.locator('[data-health-report]')).toContainText('Turn on “Show the Grid health report”');
    await openSideMore(page);
    await expect(page.locator('.calm-more').getByRole('link', { name: 'Setup check', exact: true })).toBeVisible();
    await expect(page.locator('.calm-more a[href="#health-report"]')).toHaveCount(0);
  }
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
  test(`10: ${address} stays exactly as it is when every panel is hidden and shown again`, async ({ page }) => {
    const { session } = await world(page);
    await page.route('**/api/demo-data', (r) => r.fulfill({ json: { ok: true, who: 'jsmith', name: 'bloxsmith-demo-jsmith', ready: false, partial: false, space: null, block: null, view: null, zone: null, subnet: null } }));
    await save(page, { 'bloxsmith.panels': 'advanced' });
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto(`/${address}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForTimeout(1200); // let the page's own reads finish
    await page.getByRole('heading', { level: 1 }).first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
    await page.evaluate(() => scrollTo(0, 180));
    const state = () => page.evaluate(() => ({ hash: location.hash, y: scrollY, at: Math.round(document.querySelector('main h1')!.getBoundingClientRect().top),
      mark: (document.querySelector('main h1') as HTMLElement & { mark?: string }).mark, panels: [...document.querySelectorAll('[data-panel-id]')].map((p) => p.getAttribute('data-panel-id')),
      text: (document.querySelector('main') as HTMLElement).innerText }));
    const before = await state();
    const calls: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
    await showEveryPanel(page, false);
    expect(await state()).toEqual(before);
    await showEveryPanel(page, true);
    expect(await state()).toEqual(before);
    expect(calls, 'switching reads nothing').toEqual([]);
    expect(session.unmatched()).toEqual([]);
  });
}

test('10: #overview keeps its address, list, open charts and place when every panel is hidden and shown again', async ({ page }) => {
  const { session } = await world(page);
  await save(page, { 'bloxsmith.panels': 'advanced' });
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/#overview');
  await expect(page.locator('[data-problem]').first()).toBeVisible();
  await page.locator('.ov-fold summary').first().click();
  await expect(page.locator('[data-panel-id="dns-hero"]')).toBeVisible();
  await page.waitForTimeout(1200); // let the page's own reads finish
  await page.getByRole('heading', { level: 1 }).first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
  await page.evaluate(() => scrollTo(0, 180));
  const kept = () => page.evaluate(() => ({ hash: location.hash, y: scrollY, mark: (document.querySelector('h1') as HTMLElement & { mark?: string }).mark,
    places: [...document.querySelectorAll('h1, [data-problem], .ov-fold summary')].map((el) => Math.round(el.getBoundingClientRect().top)),
    rows: [...document.querySelectorAll('[data-problem]')].map((r) => (r as HTMLElement).innerText), chartsOpen: (document.querySelector('.ov-fold') as HTMLDetailsElement).open }));
  const whole = () => page.evaluate(() => (document.querySelector('main') as HTMLElement).innerText);
  const [before, wholeBefore] = [await kept(), await whole()];
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
  await showEveryPanel(page, false);
  expect(await kept()).toEqual(before);
  await showEveryPanel(page, true);
  expect(await kept()).toEqual(before);
  expect(await whole()).toBe(wholeBefore);
  expect(calls, 'switching reads nothing').toEqual([]);
  expect(session.unmatched()).toEqual([]);
});

// Networks folds its other panels in Novice (2026-12-13, step 16). The address,
// the page and its filtered rows stay through the switch with the row on screen,
// nothing is read, the focus does not move, and Advanced comes back
// exactly as it was left, at the same place in the page.
test('10: #network?minUtil=90&links=1 keeps its address, filter and rows when every panel is hidden and shown again', async ({ page }) => {
  const { session } = await world(page);
  await save(page, { 'bloxsmith.panels': 'advanced' });
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/#network?minUtil=90&links=1');
  await expect(page.locator('[data-ev-row]')).toHaveCount(1);
  await page.waitForTimeout(1200); // let the page's own reads finish
  await page.getByRole('heading', { level: 1 }).first().evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same page'; });
  // The list sits under Addresses' table: its row on screen, as the switch keeps it.
  await page.evaluate(() => document.querySelector('[data-ev-row]')!.scrollIntoView({ block: 'center' }));
  const kept = () => page.evaluate(() => ({ hash: location.hash, mark: (document.querySelector('h1') as HTMLElement & { mark?: string }).mark,
    filter: (document.querySelector('[data-landing-filter]') as HTMLElement).innerText, rows: [...document.querySelectorAll('[data-ev-row] .ev-name')].map((r) => r.textContent) }));
  const whole = () => page.evaluate(() => ({ at: Math.round(document.querySelector('[data-panel-id="network-exhaustion"]')!.getBoundingClientRect().top),
    panels: [...document.querySelectorAll('[data-panel-id]')].map((p) => p.getAttribute('data-panel-id')), text: (document.querySelector('main') as HTMLElement).innerText }));
  // Arriving puts the focus on the list; taken off it here, it must stay off.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const keptBefore = await kept();
  const before = await whole();
  expect(before.panels).toHaveLength(7);
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
  await showEveryPanel(page, false);
  expect(await kept()).toEqual(keptBefore);
  expect((await whole()).panels).toEqual(['network-exhaustion']);
  await expect(page.locator('[data-ev-row]')).toBeInViewport();
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-panel-id]')?.getAttribute('data-panel-id') ?? null);
  expect(await focused(), 'the switch moves no focus').toBeNull();
  await showEveryPanel(page, true);
  expect(await kept()).toEqual(keptBefore);
  await page.waitForTimeout(700); // past a smooth scroll, which must not happen
  expect(await whole()).toEqual(before);
  expect(await focused(), 'the switch moves no focus').toBeNull();
  expect(calls, 'switching reads nothing').toEqual([]);
  expect(session.unmatched()).toEqual([]);
});

// ---------- what is remembered ----------

for (const [key, value] of [['', ''], ['density', 'compact'], ['theme', 'dark']]) {
  test(`11: ${key ? `someone with ${key} already saved` : 'a first visit'} starts with the short pages and stays there`, async ({ page }) => {
    await world(page);
    if (key) await save(page, { [key]: value });
    await page.goto('/#overview');
    await expectEvery(page, false);
    await page.reload();
    await expectEvery(page, false);
    if (key) expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
  });
}

test('11: a value nobody knows is the short pages', async ({ page }) => {
  await world(page);
  await save(page, { 'bloxsmith.panels': 'expert', theme: 'dark' });
  await page.goto('/#overview');
  await expectEvery(page, false);
});

test('11: with saved settings blocked the app opens and the switch works for the visit', async ({ page }) => {
  await world(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem', 'removeItem'] as const) Storage.prototype[name] = () => { throw new Error('storage blocked'); };
  });
  await page.goto('/#overview');
  await expectEvery(page, false);
  await showEveryPanel(page, true);
  await openSideMore(page);
  await page.locator('.calm-more').getByRole('link', { name: 'Results', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Results');
  await expectEvery(page, true);
  expect(errors).toEqual([]);
});

// ---------- the rest of the header ----------

test('12: account, refresh, theme and spacing keep working either way, and a failed read stays in view', async ({ page }) => {
  await world(page, { writable: false });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/api/data*', (r) => json(r, { subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: { degraded: true }, _meta: { subnets: 'error', hosts: 'error', leases: 'error' } }));
  await page.goto('/#network');
  const header = page.locator('.calm-side');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const foot = page.locator('.frame-foot');
  const refresh = foot.getByRole('combobox', { name: 'Automatic refresh' });
  const choices = await refresh.locator('option').allInnerTexts();
  expect(choices).toHaveLength(5);
  const chip = header.getByRole('button', { name: /Baseline Tenant/ });
  for (const [i, on] of [true, false].entries()) {
    await showEveryPanel(page, on);
    await expect(foot.locator('[data-write]')).toHaveText('Look only');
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
    await expectEvery(page, on);
    await expect(refresh).toHaveValue(value);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
  await sheet.getByRole('radio', { name: 'Compact density' }).click();
  await sheet.getByRole('radio', { name: 'Dark theme' }).click();
  await page.keyboard.press('Escape');
  await showEveryPanel(page, true);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
});

test('13: Show every panel works from the keyboard, keeps its focus and shows it', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await openMore(page);
  const button = page.getByRole('button', { name: 'Parts and settings' });
  await button.focus();
  await page.keyboard.press('Enter');
  const every = page.getByRole('checkbox', { name: 'Show every panel' });
  for (let i = 0; i < 15 && !(await every.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(every).toBeFocused();
  expect(await every.evaluate((el) => [el, ...(el.closest('label') ? [el.closest('label')!] : [])].some((x) => { const s = getComputedStyle(x); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; }))).toBe(true);
  for (const on of [true, false]) {
    await page.keyboard.press('Space');
    await expect(every).toBeChecked({ checked: on });
    await expect(every).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(every).toHaveCount(0);
  await expect(button).toBeFocused();
});

for (const [width, height, touch] of [[1024, 900, true], [1024, 900, false], [1440, 900, false]] as const) test.describe(`header at ${width}${touch ? ' with touch' : ''}`, () => {
  test.use({ hasTouch: touch, isMobile: touch, viewport: { width, height } });
  const headerBottom = (page: Page) => page.locator('header.calm-top').evaluate((el) => el.getBoundingClientRect().bottom);
  test(`14: ${width}px${touch ? ' with touch' : ''} and two accounts, a heading scrolled to and everything Shift+Tab reaches stop below the whole header`, async ({ page }) => {
    await world(page);
    await page.goto('/#visibility');
    await expect(page.locator('.calm-side button.frame-conn')).toBeVisible();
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

// ---------- failures and search ----------

test('2: a failed Preview says so in plain words, changes nothing, and the next one works', async ({ page }) => {
  const { sent } = await jobWorld(page);
  let broken = true;
  await page.route('**/api/selfservice/allocate', (r) => (broken ? json(r, { ok: false, error: 'HTTP 502' }, 502) : r.fallback()));
  const box = await printer(page);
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

test('2: an address taken after the Preview is not called built, and a new Preview shows the next one', async ({ page }) => {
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

test('6: search opens pages that are on and never offers one that is switched off', async ({ page }) => {
  await world(page, { groups: { demos: false } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  await page.getByRole('banner').getByRole('button', { name: 'Search', exact: true }).click();
  const box = palette(page).getByRole('combobox');
  await box.fill('DNS server');
  // The one row left offers the typed words to the AI.
  await expect(palette(page).getByRole('option')).toHaveCount(1);
  await expect(palette(page).getByRole('option')).toContainText('Ask the AI');
  await box.fill('Results');
  await expect(palette(page).getByRole('option').first()).toContainText('Results');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#value$/);
});
