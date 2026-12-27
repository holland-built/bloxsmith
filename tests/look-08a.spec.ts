import { mkdirSync, readFileSync } from 'node:fs';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld, recordItem } from './page-fixtures';
import { eachLook, expectStep, FIRST, goToWizardStep, nextStep, pickNetwork, resultTitle, startJob, stepTotal, wizard } from './wizard-helpers';
import type { Locator, Page } from '@playwright/test';

// New look, step 8a: every step-by-step job has one layout. Back and the next
// button never move, the steps are numbered, and one review follows its answers.
// Numbers in the names are the checks in mockups/new-look/checks-8a.md.
const ACCOUNT = 'baseline-tenant/-';
const NAME = 'Baseline Tenant';
const SPACE = 'ipam/ip_space/look';
const BLOCK = 'ipam/address_block/look';
const SUBNET = 'ipam/subnet/look';
const ZONE = 'dns/auth_zone/look';
const MAC = '00:00:5e:00:53:01';
const OFF = 'Preview only, changes are off';
const CREATE = 'Create';
type Body = { dry: boolean } & Record<string, any>;

type Target = { writable: boolean; require_ref?: boolean };
async function world(page: Page, target: Target = { writable: true }) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, ...target } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: SPACE, name: 'Baseline Space' }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.30.0.0', cidr: 16 }] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: SUBNET, address: '10.30.0.0', cidr: 24, utilization: { free: 200 } }] } }));
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: ZONE, fqdn: 'baseline.example.' }] } }));
  await page.route('**/api/mcp/write-status', (r) => r.fulfill({ json: { mcp: true } }));
}
const answer = (b: Body) => b.dry ? {
  ok: true, dry_run: true, addresses: [{ address: '10.30.0.250' }],
  fixed_address: { dry_run: true, address: '10.30.0.250', mac: MAC, name: 'office-printer' },
} : { ok: true, addresses: [{ address: '10.30.0.250' }], fixed_address: { ok: true, address: '10.30.0.250', mac: MAC } };
const endpoint = (id: string) => (id === 'ip' ? '/api/selfservice/allocate' : '/api/dns/records');
async function record(page: Page, id: string) {
  const posts: Body[] = [];
  await page.route(`**${endpoint(id)}`, (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: answer(b) }); });
  return posts;
}
async function where(page: Page, id: string) {
  const box = await startJob(page, id);
  if (id === 'ip') { await pickNetwork(box, SPACE, SUBNET); return box; }
  await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  return box;
}
async function fillRecord(box: Locator) {
  await nextStep(box, 3, 'Details');
  await box.getByRole('textbox', { name: 'Name', exact: true }).fill('office-printer');
  await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.0.250');
}
async function details(page: Page, id: string) {
  const box = await where(page, id);
  if (id === 'ip') {
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await box.getByRole('textbox', { name: 'Device MAC address' }).fill(MAC);
  } else await fillRecord(box);
  return box;
}
// A new account keeps the DNS job and asks for its zone again.
async function fromTheStart(page: Page) {
  await expectStep(wizard(page), 2, 'Where');
  const box = page.locator('[data-automate-job="dns"]:visible');
  await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  await fillRecord(box);
  return box;
}
// The review is the step before the last: 3 of 4 on Reserve an IP, 4 of 5 elsewhere.
const check = async (box: Locator) => nextStep(box, (await stepTotal(box)) - 1, 'Check what will be made');
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const footer = (box: Locator) => box.locator('.wizard-nav');

test('2: a late reply, good or bad, after leaving the check never brings the review or Apply back', async ({ page }) => {
  await world(page);
  let release = () => {}, sent = 0, answered = false, reply = 'success', held = Promise.resolve();
  let account = ACCOUNT;
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: account, tenants: [] } }));
  await page.route('**/api/dns/records', async (r) => {
    sent++; await held;
    await r.fulfill(reply === 'success' ? { json: answer({ dry: true }) } : { status: 502, json: { ok: false, error: 'late failure' } });
    answered = true;
  });
  const start = async (box: Locator, how: string) => {
    reply = how; sent = 0; answered = false;
    held = new Promise<void>((done) => { release = done; });
    await check(box);
    await expect.poll(() => sent).toBe(1);
    await expect(button(box, CREATE)).toHaveCount(0);
  };
  let box = await details(page, 'dns');
  try {
    for (const leave of ['an earlier step\'s address', 'browser Back', 'another job', 'another account']) for (const how of ['success', 'error']) await test.step(`a late ${how} reply after ${leave}`, async () => {
      await start(box, how);
      if (leave === 'browser Back') await page.goBack();
      else if (leave.includes('address')) await page.evaluate(() => { location.hash = '#automate?job=dns&step=3'; });
      else if (leave === 'another job') await page.evaluate(() => { location.hash = '#automate?job=ip&step=1'; });
      else { account = `${how}-tenant/-`; await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); }
      const open = wizard(page);
      const at = leave === 'another job' ? '1 of 4' : leave === 'another account' ? '2 of 5' : '3 of 5';
      await expect(open.locator('.wizard-count strong')).toHaveText(at);
      release();
      await expect.poll(() => answered).toBe(true);
      await page.waitForTimeout(300);
      await expect(open.locator('.wizard-count strong')).toHaveText(at);
      await expect(page.locator('[data-write-preview]')).toHaveCount(0);
      await expect(page.getByText('late failure')).toHaveCount(0);
      await expect(button(open, CREATE)).toHaveCount(0);
      expect(sent).toBe(1);
      // Back at the last question with its answers, for the next one.
      if (leave === 'another job') await page.evaluate(() => { location.hash = '#automate?job=dns&step=3'; });
      if (leave === 'another account') box = await fromTheStart(page);
      await expectStep(box, 3, 'Details');
    });
    for (const how of ['success', 'error']) await test.step(`Back waits for a running check, then takes a late ${how} reply away for good`, async () => {
      await start(box, how);
      const back = button(box, 'Back');
      // A real press on the button where it stands, while the check is running.
      await expect(back).toBeDisabled();
      await back.scrollIntoViewIfNeeded();
      const spot = (await back.boundingBox())!;
      await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await expectStep(box, 4, 'Check what will be made');
      release();
      if (how === 'success') await expect(button(box, CREATE)).toBeEnabled();
      else await expect(box.getByRole('alert')).toBeVisible();
      await back.click();
      await expectStep(box, 3, 'Details');
      await page.waitForTimeout(300);
      await expectStep(box, 3, 'Details');
      await expect(page.locator('[data-write-preview]')).toHaveCount(0);
      await expect(button(box, CREATE)).toHaveCount(0);
      expect(sent).toBe(1);
    });
  } finally { release(); }
});

test('1, 2, 9, 12: a second click on Next does nothing, a changed answer is checked afresh, and a reload keeps the answers and checks again', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'dns');
  // Every answer is given, so a second click would reach a Preview that works.
  const box = await details(page, 'dns');
  await button(box, 'Back').click();
  await expectStep(box, 2, 'Where');
  await test.step('the second click of a double-click on Next does nothing', async () => {
    await button(box, 'Next').dblclick();
    await page.waitForTimeout(300);
    await expectStep(box, 3, 'Details');
    expect(posts).toEqual([]);
    await button(box, 'Next').dblclick();
    await expect(button(box, CREATE)).toBeEnabled();
    await page.waitForTimeout(300);
    await expectStep(box, 4, 'Check what will be made');
    expect(posts.map((p) => p.dry)).toEqual([true]);
  });
  await test.step('Change the form returns to the question', async () => {
    await button(box, 'Change the form').click();
    await expectStep(box, 3, 'Details');
    await expect(box.getByRole('heading', { name: 'Details', exact: true })).toBeFocused();
    await expect(button(box, CREATE)).toHaveCount(0);
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('lobby-printer');
    await check(box);
    await expect(button(box, CREATE)).toBeEnabled();
    expect(posts.map((p) => [p.dry, p.name_in_zone])).toEqual([[true, 'office-printer'], [true, 'lobby-printer']]);
  });
  await test.step('a reload at the check step keeps the answers and makes a new check', async () => {
    await page.reload();
    await expect(button(box, CREATE)).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([true, true, true]);
    expect(posts[2]).toEqual(posts[1]);
  });
});

test('3: a look-only review stays readable, names how to allow changes, and is made again before Apply', async ({ page }) => {
  const target = { writable: false };
  await world(page, target);
  const posts = await record(page, 'dns');
  const permissions: unknown[] = [];
  await page.route('**/api/vault/tenant-writable', (r) => { permissions.push(r.request().postDataJSON()); target.writable = true; return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, ...target } }));
  const box = await details(page, 'dns');
  await check(box);
  await expect(box.locator('[data-write-preview]')).toContainText('Preview. Nothing has been changed yet.');
  const off = button(footer(box), OFF);
  await expect(off).toBeDisabled();
  await expect(off).toHaveAccessibleDescription(`This account is look only. Allow changes for ${NAME}`);
  await expect(button(box, CREATE)).toHaveCount(0);
  await expect(box.locator('.wizard-access')).toContainText(`To continue, allow changes for ${NAME} and preview again.`);
  await button(footer(box), `Allow changes for ${NAME}`).click();
  const allow = box.getByRole('switch', { name: 'Allow changes' });
  await expect(allow).toBeFocused();
  await page.keyboard.press('Space');
  await button(box, 'Cancel').click();
  expect(permissions).toEqual([]);
  await expect(off).toBeDisabled();
  await allow.click();
  await button(box, 'Yes, allow changes').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  expect(permissions).toEqual([{ id: ACCOUNT, writable: true }]);
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(button(box, CREATE)).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
  await button(footer(box), 'Preview').click();
  await expect(button(footer(box), CREATE)).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
});

test('3, 4: a permission taken away since, and a change reference the server still wants, show the refusal, no result, and no second try', async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  let refusal = { status: 403, error: 'This account is look only. Nothing was changed.' };
  await page.route('**/api/dns/records', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill(b.dry ? { json: answer(b) } : { status: refusal.status, json: { ok: false, error: refusal.error } }); });
  const box = await details(page, 'dns');
  await check(box);
  for (const next of [refusal, { status: 428, error: 'needs a change reference. Nothing was changed.' }]) await test.step(`refused with ${next.status}`, async () => {
    refusal = next; posts.length = 0;
    await button(box, CREATE).click();
    await expect(box.getByRole('alert')).toContainText(next.error);
    await expectStep(box, 4, 'Check what will be made');
    await expect(button(box, CREATE)).toHaveCount(0);
    await expect(button(footer(box), 'Preview')).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([false]);
    await button(footer(box), 'Preview').click();
    await expect(button(box, CREATE)).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([false, true]);
  });
});

test('4, 6, 12: the reference, its reason and the MCP or API line stand with Apply and come before Back, and Apply waits for them', async ({ page }) => {
  await world(page, { writable: true, require_ref: true });
  const refs: (string | undefined)[] = [];
  await page.route('**/api/dns/records', (r) => { const b = r.request().postDataJSON(); if (!b.dry) refs.push(r.request().headers()['x-change-ref']); return r.fulfill({ json: answer(b) }); });
  const box = await details(page, 'dns');
  await check(box);
  const foot = footer(box);
  const apply = button(foot, CREATE);
  await expect(foot.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await expect(apply).toBeDisabled();
  await expect(foot.getByText('Add a change reference to apply.')).toBeVisible();
  await expect(apply).toHaveAccessibleDescription('Add a change reference to apply.');
  const ref = foot.getByLabel('Change reference', { exact: true });
  await ref.fill('CHG 12'); await ref.blur();
  await expect(ref).toHaveAttribute('aria-invalid', 'true');
  await expect(apply).toBeDisabled();
  expect(refs).toEqual([]);
  // Both lines are read before the button that they are about.
  const button_ = (await apply.boundingBox())!;
  for (const line of [ref, foot.locator('[data-via]')]) { const b = (await line.boundingBox())!; expect(b.y + b.height).toBeLessThanOrEqual(button_.y); }
  await ref.fill('CHG0012345');
  await expect(apply).toBeEnabled();
  await expect(apply).toHaveAccessibleDescription('');
  // The Tab key meets them in that order too.
  await page.keyboard.press('Tab');
  await expect(button(foot, 'Back')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(apply).toBeFocused();
  await apply.click();
  await expectStep(box, 5, 'Built');
  expect(refs).toEqual(['CHG0012345']);
});

test('8, 12: a link to a later step stops at the first missing answer; the steps are named, only earlier ones open, and reading order is steps, question, footer', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'ip');
  // With only one space the form can pick it and a network automatically.
  // Two unranked spaces leave the first question unanswered.
  await page.route('**/api/desk/spaces*', r => r.fulfill({ json: { spaces: [
    { id: SPACE, name: 'Baseline Space' }, { id: 'ipam/ip_space/second', name: 'Second Space' },
  ] } }));
  for (const step of ['3', '4', '99']) {
    await page.goto('/#overview');
    await page.goto(`/#automate?job=ip&step=${step}`);
    await expectStep(wizard(page), 1, FIRST.ip);
    await expect(button(wizard(page), 'Next')).toBeDisabled();
  }
  expect(posts).toEqual([]);
  const box = await where(page, 'ip');
  const steps = box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button');
  await expect(steps).toHaveText(['1Network', '2Device', '3Preview', '4Result']);
  await expect(steps.nth(1)).toHaveAccessibleName('2. Device, current step');
  for (const n of [1, 2, 3]) await expect(steps.nth(n)).toBeDisabled();
  const order = await box.locator('.wizard').evaluate((el) => {
    const all = [...el.querySelectorAll('button:not(:disabled), input, select, a[href]')];
    return ['.wizard-side', '.wizard-question', '.wizard-nav'].map((part) => all.findIndex((c) => c.closest(part)));
  });
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order.every((n) => n >= 0)).toBe(true);
  await button(box, 'Back').focus();
  await page.keyboard.press('Tab');
  await expect(button(box, 'Preview')).toBeFocused();
  await steps.nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(wizard(page), 1, FIRST.ip);
  await expect(button(wizard(page), 'Back')).toBeDisabled();
});

// The account on the server, and a switch made in another browser tab.
const OTHER = { tenant: 'other-tenant/-', label: 'Other Account' };
async function accounts(page: Page, first: Target, second: Target) {
  let now: Record<string, unknown> = { tenant: ACCOUNT, label: NAME, ...first };
  let held: Promise<void> | undefined, release = () => {}, broken = false;
  await page.route('**/api/vault/write-target*', async (r) => {
    await held;
    return broken ? r.fulfill({ status: 502, json: { error: 'unreachable' } }) : r.fulfill({ json: { known: true, ...now } });
  });
  return {
    hold() { held = new Promise((done) => { release = done; }); },
    release() { held = undefined; release(); },
    set(change: Target | undefined, isBroken = false) { if (change) now = { ...now, ...change }; broken = isBroken; return page.evaluate(() => window.dispatchEvent(new Event('bx:write-target'))); },
    // Switched in another tab, and this page has not noticed yet.
    quiet() { now = { ...OTHER, ...second }; },
    quietBack() { now = { tenant: ACCOUNT, label: NAME, ...first }; },
    account: () => now.tenant,
    switch() { now = { ...OTHER, ...second }; return page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); },
  };
}

test('1, 2: an account switched in another tab takes its name, permission and review away until the new one is known', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: false }, { writable: true });
  const posts = await record(page, 'dns');
  const box = await details(page, 'dns');
  await check(box);
  await expect(button(footer(box), `Allow changes for ${NAME}`)).toBeVisible();
  server.hold();
  try {
    await server.switch();
    await expectStep(wizard(page), 2, 'Where');
    await expect(wizard(page).getByText(NAME)).toHaveCount(0);
    await expect(page.locator('[data-write-preview]')).toHaveCount(0);
    // The new account's name and permission are still on their way.
    const again = await fromTheStart(page);
    await check(again);
    await expect(again.locator('[data-write-preview]')).toBeVisible();
    await expect(button(again, CREATE)).toHaveCount(0);
    await expect(again.getByText('Allow changes for')).toHaveCount(0);
    server.release();
    await expect(again.locator('.wizard-account')).toHaveText(OTHER.label);
    await expect(button(again, CREATE)).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([true, true]);
  } finally { server.release(); }
});

test('1, 2: an account the made list names first is read again for the name beside Apply', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await accounts(page, { writable: true }, { writable: true });
  const box = await details(page, 'dns');
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, writable: true, ...OTHER } }));
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: OTHER.tenant, tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: OTHER.tenant, runs: [] } }));
  // Noticed by itself within 40 seconds, which pass at once here.
  let seconds = 0;
  await expect(async () => {
    if (seconds < 40) { seconds += 10; await page.clock.runFor(10_000); }
    await expect(wizard(page).locator('.wizard-account')).toHaveText(OTHER.label, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
});

// What the server does for every write with a preview (refusePreviewed in
// go/internal/server/desk.go): the preview names its account, and the change is
// refused unless it carries that of the account in use.
const MOVED = 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.';
async function boundTo(page: Page, url: string, now: () => unknown, reply: (b: Body) => object) {
  const posts: Body[] = [];
  await page.route(url, (r) => {
    const b = r.request().postDataJSON(); posts.push(b);
    if (!b.dry && b.account !== now()) return r.fulfill({ status: 409, json: { ok: false, outcome: 'not-sent', error: MOVED } });
    return r.fulfill({ json: { ...reply(b), ...(b.dry ? { account: now() } : {}) } });
  });
  return posts;
}
// Every kind of step-by-step job that names its account: to the last question, unpreviewed.
const BOUND: Record<string, { url: string; reply: (b: Body) => object; open: (page: Page) => Promise<Locator>; at: [number, string]; apply: RegExp }> = {
  ip: { url: '**/api/selfservice/allocate', reply: answer, open: (page) => details(page, 'ip'), at: [3, 'Check what will be made'], apply: /^Reserve an IP$/ },
  dns: { url: '**/api/dns/records', reply: (b) => ({ ok: true, ...(b.dry ? { dry_run: true, would_create: b } : { record: { id: 'dns/record/look' } }) }), open: async (page) => {
    const box = await where(page, 'dns');
    await nextStep(box, 3, 'Details');
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('www');
    await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.0.9');
    return box;
  }, at: [4, 'Check what will be made'], apply: /^Create$/ },
  edit: { url: '**/api/edit/host/*', reply: (b) => ({ ok: true, ...(b.dry ? { dry_run: true, would_update: { comment: b.comment } } : { host: { id: 'ipam/host/look' } }) }), open: async (page) => {
    await page.route('**/api/edit/host/find*', (r) => r.fulfill({ json: { ok: true, items: [{ id: 'ipam/host/look', label: 'look-host', fields: { name: 'look-host', comment: 'old' } }] } }));
    await page.goto('/#automate?job=edit&type=host&q=look-host&id=ipam/host/look');
    const box = page.locator('[data-wizard="edit-item"]');
    await expect(box.getByRole('button', { name: 'look-host', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await goToWizardStep(page, 3);
    await box.getByRole('textbox', { name: /^Comment/ }).fill('new');
    return box;
  }, at: [4, 'Check'], apply: /^Make this change$/ },
};
for (const [id, job] of Object.entries(BOUND)) {
  test(`1, 2: ${id}: a change reviewed on one account is never offered or made on another, also before this page notices the switch`, async ({ page }) => {
    await world(page);
    const server = await accounts(page, { writable: true }, { writable: true });
    const posts = await boundTo(page, job.url, server.account, job.reply);
    const box = await job.open(page);
    const apply = footer(box).getByRole('button', { name: job.apply });
    await test.step('a review made for an account this page does not name yet is not offered', async () => {
      server.quiet();
      await nextStep(box, ...job.at);
      await expect(box.getByText('The account was switched. Preview again before you apply.')).toBeVisible();
      await expect(box.locator('.wizard-account')).toHaveText(OTHER.label);
      await expect(apply).toHaveCount(0);
      await button(footer(box), 'Preview').click();
      await expect(apply).toBeEnabled();
      expect(posts.map((p) => p.dry)).toEqual([true, true]);
    });
    await test.step('switched again before this page notices, nothing is changed under the old name', async () => {
      posts.length = 0;
      await expect(box.locator('.wizard-account')).toHaveText(OTHER.label);
      server.quietBack();
      await apply.click();
      // Refused in plain words, the new name at once, and only Preview offered.
      await expect(box.getByRole('alert')).toHaveText(MOVED);
      await expect(box.locator('.wizard-account')).toHaveText(NAME);
      await expect(apply).toHaveCount(0);
      expect(posts.map((p) => [p.dry, p.account])).toEqual([[false, OTHER.tenant]]);
      await button(footer(box), 'Preview').click();
      await expect(apply).toBeEnabled();
      await apply.click();
      await expect.poll(() => posts.map((p) => [p.dry, p.account]).slice(1)).toEqual([[true, undefined], [false, ACCOUNT]]);
      await expect(box.getByRole('alert')).toHaveCount(0);
    });
  });
}

// The result of a change is the only word on it, so a switch made while it is on
// its way waits: the page starts afresh only once that result has been read.
for (const id of ['dns', 'edit']) {
  test(`1, 2: ${id}: an account switched while the change is on its way leaves its result on screen, made or failed, then starts afresh`, async ({ page }) => {
    const job = BOUND[id], WENT_WRONG = 'Infoblox could not do this';
    await world(page);
    const server = await accounts(page, { writable: true }, { writable: true });
    let release = () => {}, sent = 0, reply = '', held = Promise.resolve();
    const posts = await boundTo(page, job.url, () => ACCOUNT, job.reply);
    await page.route(job.url, async (r) => {
      if (r.request().postDataJSON().dry) return r.fallback();
      sent++; await held;
      return reply === 'made' ? r.fallback() : r.fulfill({ status: 400, json: { ok: false, outcome: 'not-sent', error: WENT_WRONG } });
    });
    for (const how of ['made', 'failed']) await test.step(how, async () => {
      reply = how; sent = 0; posts.length = 0;
      held = new Promise<void>((done) => { release = done; });
      try {
        const box = await job.open(page);
        const count = box.locator('.wizard-count strong'), name = box.locator('.wizard-account');
        await nextStep(box, ...job.at);
        await footer(box).getByRole('button', { name: job.apply }).click();
        await expect.poll(() => sent).toBe(1);
        const reread = page.waitForResponse('**/api/vault/write-target*');
        await server.switch();
        await reread;
        await page.waitForTimeout(300);
        await expect(count).toHaveText(new RegExp(`^${job.at[0]} of`));
        await expect(button(footer(box), 'Working…')).toBeVisible();
        await expect(name).toHaveText(NAME);
        release();
        if (reply === 'made') {
          await expect(count).toHaveText('5 of 5');
          await page.waitForTimeout(300);
          await expect(count).toHaveText('5 of 5');
          // Made on the first account, so that is the name beside it.
          await expect(name).toHaveText(NAME);
          expect(posts.filter((p) => !p.dry).map((p) => p.account)).toEqual([ACCOUNT]);
          await footer(box).getByRole('button', { name: /another/ }).click();
        } else {
          await expect(box.getByRole('alert')).toContainText(WENT_WRONG);
          await page.waitForTimeout(300);
          await expect(box.getByRole('alert')).toContainText(WENT_WRONG);
          await button(footer(box), 'Preview').click();
        }
        const open = page.locator('.wizard:visible');
        await expect(open.locator('.wizard-count strong')).toHaveText(id === 'dns' ? '2 of 5' : /^1 of/);
        await expect(open.locator('.wizard-account')).toHaveText(OTHER.label);
        await expect(page.getByText(WENT_WRONG)).toHaveCount(0);
        expect(sent).toBe(1);
      } finally { release(); }
      // The first account again, on a page opened afresh.
      server.quietBack();
      await page.evaluate(() => localStorage.clear());
      await page.goto('about:blank');
    });
  });
}

test('1, 2: Edit DNS record and its Delete send the account they were checked on, and say so when it has moved', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true }, { writable: true });
  const row = { id: 'dns/record/look', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '10.30.0.9', comment: '' };
  const posts = await boundTo(page, '**/api/dns/records', server.account, (b) => b.dry ? { ok: true, dry_run: true, would_update: { comment: 'new' } } : { ok: true });
  await page.route('**/api/dns/records?*', (r) => r.fulfill({ json: { records: [row] } }));
  const deletes = await boundTo(page, '**/api/made/delete', server.account, (b) => b.dry ? { ok: true, dry_run: true, made: true, label: 'www', item: recordItem(row, 'baseline.example'), confirm: 'checked-code' } : { ok: true });
  await page.goto('/#automate?job=records');
  await pickOption(page.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  const records = page.getByRole('region', { name: 'Records', exact: true });
  await records.getByRole('button', { name: 'Edit or delete', exact: true }).click();
  await records.getByLabel('Comment', { exact: true }).fill('new');
  await records.getByRole('button', { name: 'Preview', exact: true }).click();
  const apply = records.getByRole('button', { name: 'Make this change', exact: true });
  await expect(apply).toBeEnabled();
  server.quiet();
  await apply.click();
  await expect(records.getByRole('alert')).toHaveText(MOVED);
  expect(posts.map((p) => [p.dry, p.account])).toEqual([[true, undefined], [false, ACCOUNT]]);
  await records.getByRole('button', { name: 'Delete', exact: true }).click();
  await records.getByRole('button', { name: 'Confirm delete', exact: true }).click();
  await expect.poll(() => deletes.map((p) => [p.dry, p.account, p.confirm])).toEqual([[true, undefined, undefined], [false, OTHER.tenant, 'checked-code']]);
});

test('2, 4: a change reference typed for one account is not used for the next', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true, require_ref: true }, { writable: true, require_ref: true });
  const posts = await record(page, 'dns');
  const box = await details(page, 'dns');
  await check(box);
  await footer(box).getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await expect(button(box, CREATE)).toBeEnabled();
  await server.switch();
  const again = await fromTheStart(page);
  await check(again);
  await expect(footer(again).getByLabel('Change reference', { exact: true })).toHaveValue('');
  await expect(again.locator('.wizard-account')).toHaveText(OTHER.label);
  await expect(button(again, CREATE)).toBeDisabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
});

test('3: a permission that cannot be read is never called allowed, and asks to check again', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: false }, { writable: true });
  const posts = await record(page, 'dns');
  const box = await details(page, 'dns');
  await check(box);
  await expect(button(footer(box), OFF)).toBeVisible();
  await server.set(undefined, true);
  await expect(footer(box).getByRole('alert')).toHaveText('Could not check whether this account allows changes.');
  await expect(box.getByText('Changes are allowed now.')).toHaveCount(0);
  await expect(button(box, CREATE)).toHaveCount(0);
  await page.unroute('**/api/vault/write-target*');
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, writable: true } }));
  await button(footer(box), 'Check again').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  await expect(button(box, CREATE)).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
});

test('1: the second tap of a double-tap on Next does nothing', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 659 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    await world(page);
    const posts = await record(page, 'dns');
    // Every answer is given, so a second tap would reach a Preview that works.
    const box = await details(page, 'dns');
    // The setup click on Next is outside the double-tap under test.
    await page.waitForTimeout(500);
    await button(box, 'Back').tap();
    await expectStep(box, 2, 'Where');
    await page.waitForTimeout(500);
    await button(box, 'Next').evaluate((el: HTMLElement) => {
      const tap = () => document.querySelector('.wizard-next button')!.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType: 'touch' }));
      tap(); setTimeout(tap, 150); void el;
    });
    // Past the second tap and the 400 ms in which another one counts as its double.
    await page.waitForTimeout(700);
    await expectStep(box, 3, 'Details');
    expect(posts).toEqual([]);
    await button(box, 'Next').tap();
    await expectStep(box, 4, 'Check what will be made');
  } finally { await context.close(); }
});

// The optional line of each job, and the live request it must shape.
for (const [id, line, on, reply, sent] of [
  ['ip', /^Add DNS name office-printer\.baseline\.example/, false, {}, (b: Body) => b.dns],
  ['dns', /^Add the reverse record \(PTR\)/, true, { record: { name_in_zone: 'office-printer', type: 'A' }, reverse_zone: 'found' }, (b: Body) => b.create_ptr],
] as const) test(`3, 6: the ${id} review keeps its ticks when it is made again for the same answers`, async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: false }, { writable: true });
  const posts: Body[] = [];
  await page.route(`**${endpoint(id)}`, (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: { ...answer(b), ...reply } }); });
  const box = await where(page, id);
  if (id !== 'ip') await nextStep(box, 3, 'Details');
  if (id === 'ip') {
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await box.getByRole('checkbox', { name: 'Also give it a DNS name' }).check();
    await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  } else {
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('office-printer');
    await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.0.250');
  }
  await check(box);
  const tick = box.locator('[data-write-preview]').getByRole('checkbox', { name: line });
  await expect(tick).toBeChecked({ checked: !on });
  await tick.setChecked(on);
  await server.set({ writable: true });
  await expect(box.getByText('Changes are allowed now.')).toBeVisible();
  await button(footer(box), 'Preview').click();
  await expect(tick).toBeChecked({ checked: on });
  // Another answer is another review, so it starts from the usual ticks.
  await button(footer(box), 'Back').click();
  const name = box.getByRole('textbox', { name: id === 'ip' ? 'Name (optional)' : 'Name', exact: true });
  await name.fill('lobby');
  await check(box);
  const fresh = box.locator('[data-write-preview]').getByRole('checkbox', { name: id === 'ip' ? /^Add DNS name lobby/ : line });
  await expect(fresh).toBeChecked({ checked: !on });
  await fresh.setChecked(on);
  await button(footer(box), id === 'ip' ? 'Reserve an IP' : 'Create').click();
  await expectStep(box, id === 'ip' ? 4 : 5, resultTitle(id));
  expect(posts.map((p) => p.dry)).toEqual([true, true, true, false]);
  expect(!!sent(posts[3])).toBe(on);
});

for (const [what, id, target] of [['look only', 'ip', { writable: false }], ['with a change reference', 'dns', { writable: true, require_ref: true }]] as const)
  test(`13: on a tablet with the browser's bars showing, every change is above Apply, ${what}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 659 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    try {
      await world(page, target);
      await record(page, id);
      const box = await details(page, id);
      await check(box);
      await expect(box.locator('[data-write-line]').first()).toBeVisible();
      if (!target.writable) await expect(box.getByRole('switch', { name: 'Allow changes' })).toBeVisible();
      else {
        await expect(footer(box).getByLabel('Change reference', { exact: true })).toBeVisible();
        // One line above it: the footer's own.
        expect(await footer(box).locator('.wizard-lines').evaluate((el) => [...el.children].filter((c) => parseFloat(getComputedStyle(c).borderTopWidth) > 0).length)).toBe(0);
      }
      const seen = await box.locator('.wizard-question').evaluate((el) => {
        const nav = el.parentElement!.querySelector('.wizard-nav')!.getBoundingClientRect();
        const last = [...el.querySelectorAll('[data-write-preview] *, .wizard-extra *')].reduce((low, n) => Math.max(low, n.getBoundingClientRect().bottom), 0);
        return { hidden: el.scrollHeight - el.clientHeight, last, nav: nav.top, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      expect(seen.hidden).toBeLessThanOrEqual(1);
      expect(seen.last).toBeLessThanOrEqual(seen.nav + 1);
      expect(seen.sideways).toBeLessThanOrEqual(0);
      const last = button(footer(box), target.writable ? CREATE : OFF);
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      if (PICTURES) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${PICTURES}/safari-${id}-4-393-light-app.png`, fullPage: true });
      }
    } finally { await context.close(); }
  });

const SIZES = [[1440, 900], [1280, 720], [1024, 900]] as const;
// Pictures for the reviewer: LOOK_08A_PICTURES=<folder>, LOOK_08A_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_08A_PICTURES;
const MOCKUP = process.env.LOOK_08A_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
const sizes = SIZES;
for (const [id, writable] of [['ip', false]] as const) {
  test(`13: ${id} keeps Back and the next button in one place, in light and dark`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page, { writable });
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    await record(page, id);
    const spots: Record<string, { back: number[]; next: number[] }[]> = {};
    const look = (step: number, last: string) => eachLook(page, sizes, async (width, height, theme) => {
      const box = wizard(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      // All three in one look, while the review draws.
      const parts = [box.locator('.wizard-split'), button(footer(box), step === 5 ? 'Start another' : 'Back'),
        footer(box).getByRole(step === 5 ? 'link' : 'button', { name: last, exact: true })];
      const [frame, back, next] = await page.evaluate((els) => els.map((el) => { const { x, y, width, height } = el!.getBoundingClientRect(); return { x, y, width, height }; }),
        await Promise.all(parts.map((part) => part.elementHandle())));
      // Measured inside the box, because the page itself may be scrolled.
      const from = frame.y;
      // In a short window the preview is shown whole, so its buttons stand under it.
      const grows = step === 3 && height <= 800;
      if (!grows) (spots[width] ??= []).push({ back: [back.x - frame.x, back.y - from].map(Math.round), next: [next.x + next.width - frame.x, next.y - from].map(Math.round) });
      const steps = (await box.locator('.wizard-bar').boundingBox())!, question = (await box.locator('.wizard-question').boundingBox())!;
      expect(steps.x + steps.width).toBeLessThanOrEqual(question.x);
      expect(question.y + question.height).toBeLessThanOrEqual(back.y);
      // On a computer the footer is on screen without scrolling the page.
      if (!grows) expect(frame.y + frame.height + await page.evaluate(() => scrollY)).toBeLessThanOrEqual(height);
      for (const n of await box.locator('.wizard-num').all()) await expect(n).toBeVisible();
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); });
        await page.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-app.png`, fullPage: true });
      }
    });
    await page.goto(`/#automate?job=${id}`);
    await expectStep(wizard(page), 1, 'Choose a network');
    await expect(wizard(page).getByRole('group', { name: 'Network', exact: true })).toBeVisible();
    await look(1, 'Next');

    const box = await where(page, id);
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await look(2, 'Preview');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await look(3, OFF);
    for (const [width] of sizes) {
      expect(spots[width].length).toBeGreaterThan(3);
      for (const spot of spots[width]) expect(spot, `${width}px`).toEqual(spots[width][0]);
    }
    if (PICTURES && MOCKUP) {
      const mock = await context.newPage();
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const [width, height] of sizes) for (const theme of ['light', 'dark']) for (const step of [1, 2, 3, 4, 5]) {
        await mock.setViewportSize({ width, height });
        await mock.goto(`http://mockup.test/?screen=wizard&job=ip&step=${step}&mode=novice&theme=${theme}${writable ? '&access=write' : ''}`);
        await mock.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-mockup.png`, fullPage: true });
      }
      await mock.close();
    }
  });
}

test('13: at 200% zoom nothing covers the review, and touch targets stay 44px', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 720, height: 450 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    await world(page, { writable: true, require_ref: true });
    await record(page, 'dns');
    const box = await details(page, 'dns');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const question = box.locator('.wizard-question');
    expect(await question.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    const q = (await question.boundingBox())!, f = (await footer(box).boundingBox())!;
    expect(q.y + q.height).toBeLessThanOrEqual(f.y + 1);
    for (const name of ['Back', CREATE]) expect((await button(footer(box), name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const step of await box.locator('.wizard-bar button').all()) {
      const b = (await step.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
    }
  } finally { await context.close(); }
});

test('13: step and footer words pass 4.5:1 in light and dark', async ({ page }) => {
  await world(page, { writable: false });
  await record(page, 'dns');
  const box = await details(page, 'dns');
  await check(box);
  await expect(button(box, OFF)).toBeVisible();
  await eachLook(page, [[1440, 900]], async (width, _, theme) => {
    const low = await box.locator('.wizard').evaluate((root) => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
      const behind = (el: Element | null): number[] => { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3] === 1) return c; el = el.parentElement; } return [255, 255, 255]; };
      return [...root.querySelectorAll<HTMLElement>('.wizard-num, .wizard-step-name, .wizard-count, .wizard-account, .wizard-fact span, .wizard-reason, .wizard-reason button, .wizard-back, .wizard-primary, .wizard-access p')]
        .filter((el) => el.offsetParent).flatMap((el) => {
          const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x);
          const ratio = (a + .05) / (b + .05);
          return ratio < 4.5 ? [`${el.className} "${el.textContent}" ${ratio.toFixed(2)}`] : [];
        });
    });
    expect(low, `${width}px in ${theme}`).toEqual([]);
  });
});
