import { mkdirSync, readFileSync } from 'node:fs';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { detailsTitle, expectStep, FIRST, goToWizardStep, NETWORK, nextStep, pickBlock, pickIn, pickNetwork, pickTemplate, resultTitle, SITE, startJob, wizard } from './wizard-helpers';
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
const TEMPLATE = 'amer/lab/look.yaml';
const MAC = '00:00:5e:00:53:01';
const OFF = 'Preview only, changes are off';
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
  await page.route('**/api/templates', (r) => r.fulfill({ json: [{ name: TEMPLATE, site: 'Branch office', type: 'site', valid: true }] }));
  await page.route('**/api/mcp/write-status', (r) => r.fulfill({ json: { mcp: true } }));
}
const answer = (b: Body) => b.dry ? {
  ok: true, dry_run: true, addresses: [{ address: '10.30.0.250' }],
  fixed_address: { dry_run: true, address: '10.30.0.250', mac: MAC, name: 'office-printer' },
  would_create: { address: '10.30.1.0', cidr: 28 }, subnets: [{ address: '10.30.1.0/24', name: 'lakeside', id: '(dry-run)' }],
} : { ok: true, addresses: [{ address: '10.30.0.250' }], fixed_address: { ok: true, address: '10.30.0.250', mac: MAC }, run: { objects: [{ kind: 'subnet', label: '10.30.1.0/28' }] } };
const endpoint = (id: string) => (id === 'ip' ? '/api/selfservice/allocate' : id === 'dns' ? '/api/dns/records' : '/api/desk/run');
async function record(page: Page, id: string) {
  const posts: Body[] = [];
  await page.route(`**${endpoint(id)}`, (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: answer(b) }); });
  return posts;
}
async function where(page: Page, id: string) {
  const box = await startJob(page, id);
  if (id === 'ip') { await pickNetwork(box, SPACE, SUBNET); return box; }
  if (id === 'branch') { await pickTemplate(box, SPACE, TEMPLATE); return box; }
  if (id === 'network') { await pickBlock(box, SPACE, BLOCK); return box; }
  if (id === 'dns') await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  else await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
  return box;
}
async function details(page: Page, id: string) {
  const box = await where(page, id);
  if (id !== 'ip' && id !== 'branch') await nextStep(box, 3, detailsTitle(id));
  if (id === 'branch') {
    await box.getByRole('textbox', { name: 'Site name' }).fill('lakeside');
  } else if (id === 'ip') {
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await box.getByRole('textbox', { name: 'Device MAC address' }).fill(MAC);
  } else await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
  return box;
}
const check = (box: Locator) => nextStep(box, 4, 'Check what will be made');
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const footer = (box: Locator) => box.locator('.wizard-nav');

test('1: one look and one confirmed change send exactly the reviewed answers, even on a double press', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'ip');
  const box = await details(page, 'ip');
  expect(posts).toEqual([]);
  await check(box);
  const apply = footer(box).getByRole('button', { name: 'Reserve an IP', exact: true });
  await expect(apply).toBeEnabled();
  const base = { subnet_id: SUBNET, count: 1, name: 'office-printer' };
  expect(posts).toEqual([{ ...base, dhcp: { mac: MAC, name: 'office-printer' }, dry: true }]);
  await apply.dblclick();
  await expectStep(box, 5, 'Address reserved');
  expect(posts.slice(1)).toEqual([{ ...base, dhcp: { mac: MAC, name: 'office-printer', address: '10.30.0.250' }, dry: false }]);
  // The result keeps the two ways on in the same two places.
  await expect(button(footer(box), 'Start another')).toBeVisible();
  await expect(footer(box).getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '#overview');
});

for (const reply of ['success', 'error']) for (const leave of ['an earlier step\'s address', 'browser Back', 'another job', 'another account']) {
  test(`2: a late ${reply} reply after ${leave} never brings the review or Apply back`, async ({ page }) => {
    await world(page);
    let release = () => {}, sent = 0, answered = false;
    const held = new Promise<void>((done) => { release = done; });
    let account = ACCOUNT;
    await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: account, tenants: [] } }));
    await page.route('**/api/desk/run', async (r) => {
      sent++; await held;
      await r.fulfill(reply === 'success' ? { json: answer({ dry: true }) } : { status: 502, json: { ok: false, error: 'late failure' } });
      answered = true;
    });
    try {
      const box = await details(page, 'network');
      await check(box);
      await expect.poll(() => sent).toBe(1);
      await expect(button(box, NETWORK)).toHaveCount(0);
      if (leave === 'browser Back') await page.goBack();
      else if (leave.includes('address')) await page.evaluate(() => { location.hash = '#automate?job=network&step=3'; });
      else if (leave === 'another job') await page.evaluate(() => { location.hash = '#automate?job=dns&step=2'; });
      else { account = 'other-tenant/-'; await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); }
      const open = wizard(page);
      await expect(open.locator('.wizard-count strong')).toHaveText(leave === 'another job' ? '2 of 5' : leave === 'another account' ? '1 of 5' : '3 of 5');
      release();
      await expect.poll(() => answered).toBe(true);
      await page.waitForTimeout(300);
      await expect(open.locator('.wizard-count strong')).toHaveText(leave === 'another job' ? '2 of 5' : leave === 'another account' ? '1 of 5' : '3 of 5');
      await expect(page.locator('[data-write-preview]')).toHaveCount(0);
      await expect(page.getByText('late failure')).toHaveCount(0);
      await expect(button(open, NETWORK)).toHaveCount(0);
      expect(sent).toBe(1);
    } finally { release(); }
  });
}

for (const reply of ['success', 'error']) test(`2: Back waits for a running check, then takes a late ${reply} reply away for good`, async ({ page }) => {
  await world(page);
  let release = () => {}, sent = 0;
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/desk/run', async (r) => {
    sent++; await held;
    await r.fulfill(reply === 'success' ? { json: answer({ dry: true }) } : { status: 502, json: { ok: false, error: 'late failure' } });
  });
  try {
    const box = await details(page, 'network');
    await check(box);
    await expect.poll(() => sent).toBe(1);
    const back = button(box, 'Back');
    // A real press on the button where it stands, while the check is running.
    await expect(back).toBeDisabled();
    await back.scrollIntoViewIfNeeded();
    const spot = (await back.boundingBox())!;
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await expectStep(box, 4, 'Check what will be made');
    release();
    if (reply === 'success') await expect(button(box, NETWORK)).toBeEnabled();
    else await expect(box.getByRole('alert')).toBeVisible();
    await back.click();
    await expectStep(box, 3, 'Name the network');
    await page.waitForTimeout(300);
    await expectStep(box, 3, 'Name the network');
    await expect(page.locator('[data-write-preview]')).toHaveCount(0);
    await expect(button(box, NETWORK)).toHaveCount(0);
    expect(sent).toBe(1);
  } finally { release(); }
});

test('2, 12: Change the form returns to the question, and a changed answer is checked afresh', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(box, NETWORK)).toBeEnabled();
  await button(box, 'Change the form').click();
  await expectStep(box, 3, 'Name the network');
  await expect(box.getByRole('heading', { name: 'Name the network', exact: true })).toBeFocused();
  await expect(button(box, NETWORK)).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('lobby-printer');
  await check(box);
  await expect(button(box, NETWORK)).toBeEnabled();
  expect(posts.map((p) => [p.dry, p.input.name])).toEqual([[true, 'office-printer'], [true, 'lobby-printer']]);
});

test('3: a look-only review stays readable, names how to allow changes, and is made again before Apply', async ({ page }) => {
  const target = { writable: false };
  await world(page, target);
  const posts = await record(page, 'network');
  const permissions: unknown[] = [];
  await page.route('**/api/vault/tenant-writable', (r) => { permissions.push(r.request().postDataJSON()); target.writable = true; return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, ...target } }));
  const box = await details(page, 'network');
  await check(box);
  await expect(box.locator('[data-write-preview]')).toContainText('Preview. Nothing has been changed yet.');
  const off = button(footer(box), OFF);
  await expect(off).toBeDisabled();
  await expect(off).toHaveAccessibleDescription(`This account is look only. Allow changes for ${NAME}`);
  await expect(button(box, NETWORK)).toHaveCount(0);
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
  await expect(button(box, NETWORK)).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
  await button(footer(box), 'Preview').click();
  await expect(button(footer(box), NETWORK)).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
});

for (const [what, status, error] of [
  ['3: a permission taken away since', 403, 'This account is read-only. Nothing was changed.'],
  ['4: a change reference the server still wants', 428, 'needs a change reference. Nothing was changed.'],
] as const) test(`${what} shows the refusal, no result, and no second try`, async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill(b.dry ? { json: answer(b) } : { status, json: { ok: false, error } }); });
  const box = await details(page, 'network');
  await check(box);
  await button(box, NETWORK).click();
  await expect(box.getByRole('alert')).toContainText('Nothing was changed');
  await expectStep(box, 4, 'Check what will be made');
  await expect(button(box, NETWORK)).toHaveCount(0);
  await expect(button(footer(box), 'Preview')).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

test('4, 6: the reference, its reason and the MCP or API line stand with Apply, and Apply waits for them', async ({ page }) => {
  await world(page, { writable: true, require_ref: true });
  const refs: (string | undefined)[] = [];
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (!b.dry) refs.push(r.request().headers()['x-change-ref']); return r.fulfill({ json: answer(b) }); });
  const box = await details(page, 'network');
  await check(box);
  const foot = footer(box);
  const apply = button(foot, NETWORK);
  await expect(foot.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await expect(apply).toBeDisabled();
  await expect(foot.getByText('Add a change reference to apply.')).toBeVisible();
  const ref = foot.getByLabel('Change reference', { exact: true });
  await ref.fill('CHG 12'); await ref.blur();
  await expect(ref).toHaveAttribute('aria-invalid', 'true');
  await expect(apply).toBeDisabled();
  expect(refs).toEqual([]);
  // Both lines are read before the button that they are about.
  const button_ = (await apply.boundingBox())!;
  for (const line of [ref, foot.locator('[data-via]')]) { const b = (await line.boundingBox())!; expect(b.y + b.height).toBeLessThanOrEqual(button_.y); }
  await ref.fill('CHG0012345');
  await apply.click();
  await expectStep(box, 5, 'Network created');
  expect(refs).toEqual(['CHG0012345']);
});

test('5: a change with no clear answer says to check first and is never sent again by itself', async ({ page }) => {
  await world(page);
  let live = 0;
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fulfill({ json: answer(b) }); live++; return r.abort(); });
  const box = await details(page, 'network');
  await check(box);
  await button(box, NETWORK).click();
  await expect(box.getByRole('alert')).toBeVisible();
  await page.waitForTimeout(500);
  expect(live).toBe(1);
  await expect(button(box, NETWORK)).toHaveCount(0);
  await expectStep(box, 4, 'Check what will be made');
});

test('8: a link to a later step stops at the first missing answer and checks nothing', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  for (const step of ['4', '5', '99']) {
    await page.goto('/#overview');
    await page.goto(`/#automate?job=network&step=${step}`);
    await expectStep(wizard(page), 1, FIRST.network);
    await expect(button(wizard(page), 'Next')).toBeDisabled();
  }
  expect(posts).toEqual([]);
});

test('9: a reload at the check step keeps the answers and makes a new check', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(box, NETWORK)).toBeEnabled();
  await page.reload();
  await expect(button(box, NETWORK)).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
  expect(posts[1]).toEqual(posts[0]);
});

test('12: the steps are named, only earlier ones open, and reading order is steps, question, footer', async ({ page }) => {
  await world(page);
  const box = await where(page, 'network');
  const steps = box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button');
  await expect(steps).toHaveText(['1Address block', '2Size', '3Name', '4Preview', '5Result']);
  await expect(steps.nth(1)).toHaveAccessibleName('2. Size, current step');
  for (const n of [1, 2, 3, 4]) await expect(steps.nth(n)).toBeDisabled();
  const order = await box.locator('.wizard').evaluate((el) => {
    const all = [...el.querySelectorAll('button:not(:disabled), input, select, a[href]')];
    return ['.wizard-side', '.wizard-question', '.wizard-nav'].map((part) => all.findIndex((c) => c.closest(part)));
  });
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order.every((n) => n >= 0)).toBe(true);
  await button(box, 'Back').focus();
  await page.keyboard.press('Tab');
  await expect(button(box, 'Next')).toBeFocused();
  await steps.nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(wizard(page), 1, FIRST.network);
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
    account: () => now.tenant,
    switch() { now = { ...OTHER, ...second }; return page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); },
  };
}

test('1, 2: an account switched in another tab takes its name, permission and review away until the new one is known', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: false }, { writable: true });
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(footer(box), `Allow changes for ${NAME}`)).toBeVisible();
  server.hold();
  try {
    await server.switch();
    await expectStep(wizard(page), 1, FIRST.network);
    await expect(wizard(page).getByText(NAME)).toHaveCount(0);
    await expect(page.locator('[data-write-preview]')).toHaveCount(0);
    // The new account's name and permission are still on their way.
    const again = page.locator('[data-automate-job="network"]:visible');
    await pickBlock(again, SPACE, BLOCK);
    await nextStep(again, 3, 'Name the network');
    await check(again);
    await expect(again.locator('[data-write-preview]')).toBeVisible();
    await expect(button(again, NETWORK)).toHaveCount(0);
    await expect(again.getByText('Allow changes for')).toHaveCount(0);
    server.release();
    await expect(again.locator('.wizard-account')).toHaveText(OTHER.label);
    await expect(button(again, NETWORK)).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([true, true]);
  } finally { server.release(); }
});

test('1, 2: an account the made list names first is read again for the name beside Apply', async ({ page }) => {
  await world(page);
  await accounts(page, { writable: true }, { writable: true });
  const box = await details(page, 'network');
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, writable: true, ...OTHER } }));
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: OTHER.tenant, tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: OTHER.tenant, runs: [] } }));
  await expect(wizard(page).locator('.wizard-account')).toHaveText(OTHER.label, { timeout: 45_000 });
});

test('1, 2: Block or allow websites starts afresh when the account is switched in another tab', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true }, { writable: true });
  const posts: Body[] = [];
  await page.route('**/api/lists/targets', (r) => r.fulfill({ json: { ok: true, lists: [], policies: [{ id: 7, name: 'Office', rules: [] }], redirects: [] } }));
  await page.route('**/api/lists/never-add', (r) => r.fulfill({ json: { ok: true, sites: [] } }));
  await page.route('**/api/lists/apply', (r) => { posts.push(r.request().postDataJSON()); return r.fulfill({ json: {
    ok: true, dry_run: true, fingerprint: 'f', list: { name: 'look', new: true, will_add: 1, already_there: 0, also_used_by: [] },
    policy: { id: 7, name: 'Office', adds_rule: true, existing_rule: 0, after: [{ type: 'custom_list', data: 'look', action: 'action_block' }] }, sample: ['example.com'],
  } }); });
  await page.goto('/#lists');
  const box = wizard(page);
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('example.com');
  await nextStep(box, 2, 'Which list');
  await page.getByRole('textbox', { name: 'New list name' }).fill('look');
  await nextStep(box, 3, 'Which policy');
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await nextStep(box, 4, 'Check');
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  await server.switch();
  await expect(box.locator('.wizard-account')).toHaveText(OTHER.label);
  await expectStep(box, 1, 'Where the websites come from');
  await expect(page.locator('[data-write-preview]')).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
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
const listPlan = { ok: true, dry_run: true, fingerprint: 'f', list: { name: 'look', new: true, will_add: 1, already_there: 0, also_used_by: [] },
  policy: { id: 7, name: 'Office', adds_rule: true, existing_rule: 0, after: [{ type: 'custom_list', data: 'look', action: 'action_block' }] }, sample: ['example.com'] };
// Every kind of step-by-step job that names its account: to the last question, unpreviewed.
const BOUND: Record<string, { url: string; reply: (b: Body) => object; open: (page: Page) => Promise<Locator>; at: [number, string]; apply: RegExp }> = {
  ip: { url: '**/api/selfservice/allocate', reply: answer, open: (page) => details(page, 'ip'), at: [4, 'Check what will be made'], apply: /^Reserve an IP$/ },
  dns: { url: '**/api/dns/records', reply: (b) => ({ ok: true, ...(b.dry ? { dry_run: true, would_create: b } : { record: { id: 'dns/record/look' } }) }), open: async (page) => {
    const box = await where(page, 'dns');
    await nextStep(box, 3, 'Details');
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('www');
    await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.0.9');
    return box;
  }, at: [4, 'Check what will be made'], apply: /^Create$/ },
  network: { url: '**/api/desk/run', reply: answer, open: (page) => details(page, 'network'), at: [4, 'Check what will be made'], apply: /^Create network$/ },
  edit: { url: '**/api/edit/host/*', reply: (b) => ({ ok: true, ...(b.dry ? { dry_run: true, would_update: { comment: b.comment } } : { host: { id: 'ipam/host/look' } }) }), open: async (page) => {
    await page.route('**/api/edit/host/find*', (r) => r.fulfill({ json: { ok: true, items: [{ id: 'ipam/host/look', label: 'look-host', fields: { name: 'look-host', comment: 'old' } }] } }));
    await page.goto('/#automate?job=edit&type=host&q=look-host&id=ipam/host/look');
    const box = page.locator('[data-wizard="edit-item"]');
    await expect(box.getByRole('button', { name: 'look-host', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await goToWizardStep(page, 3);
    await box.getByRole('textbox', { name: /^Comment/ }).fill('new');
    return box;
  }, at: [4, 'Check'], apply: /^Make this change$/ },
  lists: { url: '**/api/lists/apply', reply: (b) => b.dry ? listPlan : { ...listPlan, dry_run: false, outcome: 'verified' }, open: async (page) => {
    await page.route('**/api/lists/targets', (r) => r.fulfill({ json: { ok: true, lists: [], policies: [{ id: 7, name: 'Office', rules: [] }], redirects: [] } }));
    await page.route('**/api/lists/never-add', (r) => r.fulfill({ json: { ok: true, sites: [] } }));
    await page.goto('/#lists');
    const box = wizard(page);
    await page.getByRole('radio', { name: 'Paste them in' }).check();
    await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('example.com');
    await nextStep(box, 2, 'Which list');
    await page.getByRole('textbox', { name: 'New list name' }).fill('look');
    await nextStep(box, 3, 'Which policy');
    await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
    return box;
  }, at: [4, 'Check'], apply: /^Make th(is|ese) / },
};
for (const [id, job] of Object.entries(BOUND)) {
  test(`1, 2: ${id}: an account switched in another tab before this page notices is never changed under the old name`, async ({ page }) => {
    await world(page);
    const server = await accounts(page, { writable: true }, { writable: true });
    const posts = await boundTo(page, job.url, server.account, job.reply);
    const box = await job.open(page);
    const apply = footer(box).getByRole('button', { name: job.apply });
    await nextStep(box, ...job.at);
    await expect(apply).toBeEnabled();
    await expect(box.locator('.wizard-account')).toHaveText(NAME);
    server.quiet();
    await apply.click();
    // Refused in plain words, the new name at once, and only Preview offered.
    await expect(box.getByRole('alert')).toHaveText(MOVED);
    await expect(box.locator('.wizard-account')).toHaveText(OTHER.label);
    await expect(apply).toHaveCount(0);
    expect(posts.map((p) => [p.dry, p.account])).toEqual([[true, undefined], [false, ACCOUNT]]);
    await button(footer(box), 'Preview').click();
    await expect(apply).toBeEnabled();
    await apply.click();
    await expect.poll(() => posts.map((p) => [p.dry, p.account]).slice(2)).toEqual([[true, undefined], [false, OTHER.tenant]]);
    await expect(box.getByRole('alert')).toHaveCount(0);
  });

  test(`1, 2: ${id}: a review made for an account this page does not name yet is not offered`, async ({ page }) => {
    await world(page);
    const server = await accounts(page, { writable: true }, { writable: true });
    const posts = await boundTo(page, job.url, server.account, job.reply);
    const box = await job.open(page);
    server.quiet();
    await nextStep(box, ...job.at);
    await expect(box.getByText('The account was switched. Preview again before you apply.')).toBeVisible();
    await expect(box.locator('.wizard-account')).toHaveText(OTHER.label);
    await expect(footer(box).getByRole('button', { name: job.apply })).toHaveCount(0);
    await button(footer(box), 'Preview').click();
    await expect(footer(box).getByRole('button', { name: job.apply })).toBeEnabled();
    expect(posts.map((p) => p.dry)).toEqual([true, true]);
  });
}

// The result of a change is the only word on it, so a switch made while it is on
// its way waits: the page starts afresh only once that result has been read.
for (const id of ['lists', 'network', 'edit']) for (const reply of ['made', 'failed']) {
  test(`1, 2: ${id}: an account switched while the change is on its way leaves its ${reply} result on screen, then starts afresh`, async ({ page }) => {
    const job = BOUND[id], WENT_WRONG = 'Infoblox could not do this';
    await world(page);
    const server = await accounts(page, { writable: true }, { writable: true });
    const posts = await boundTo(page, job.url, () => ACCOUNT, job.reply);
    let release = () => {}, sent = 0;
    const held = new Promise<void>((done) => { release = done; });
    await page.route(job.url, async (r) => {
      if (r.request().postDataJSON().dry) return r.fallback();
      sent++; await held;
      return reply === 'made' ? r.fallback() : r.fulfill({ status: 400, json: { ok: false, outcome: 'not-sent', error: WENT_WRONG } });
    });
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
      await expect(open.locator('.wizard-count strong')).toHaveText(/^1 of/);
      await expect(open.locator('.wizard-account')).toHaveText(OTHER.label);
      await expect(page.getByText(WENT_WRONG)).toHaveCount(0);
      expect(sent).toBe(1);
    } finally { release(); }
  });
}

test('1, 2: an approved daily proposal on its way keeps its result through an account switch, until the next press', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true }, { writable: true });
  let release = () => {}, sent = 0, reads = 0;
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/lists/targets', (r) => { reads++; return r.fulfill({ json: { ok: true, lists: [], policies: [], redirects: [] } }); });
  await page.route('**/api/lists/never-add', (r) => r.fulfill({ json: { ok: true, sites: [] } }));
  await page.route('**/api/lists/proposals', (r) => r.fulfill({ json: { ok: true, proposals: [{ list_id: 5, list_name: 'vip', proposal: { at: 't-1', add: ['apple.com'], drop: [], unchecked: 0 } }] } }));
  await page.route('**/api/lists/proposal/apply', async (r) => {
    const { dry } = r.request().postDataJSON();
    if (!dry) { sent++; await held; }
    return r.fulfill({ json: { ok: true, fingerprint: 'f', add: { to_add: ['apple.com'] }, drop: [], ...(dry ? { dry_run: true, account: ACCOUNT } : {}) } });
  });
  try {
    await page.goto('/#lists');
    const row = page.locator('[data-proposal="5"]');
    await button(row, 'Preview').click();
    await button(row, 'Make this change').click();
    await expect.poll(() => sent).toBe(1);
    const before = reads;
    await server.switch();
    await page.waitForTimeout(300);
    release();
    await expect(row).toContainText('Done. vip: 1 website added');
    await page.waitForTimeout(300);
    await expect(row).toContainText('Done. vip: 1 website added');
    expect(reads).toBe(before);
    await page.getByRole('radio', { name: 'Paste them in' }).click();
    await expect(page.getByText('Done. vip: 1 website added')).toHaveCount(0);
    await expect.poll(() => reads).toBeGreaterThan(before);
    expect(sent).toBe(1);
  } finally { release(); }
});

test('1, 2: Edit DNS record and its Delete send the account they were checked on, and say so when it has moved', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true }, { writable: true });
  const row = { id: 'dns/record/look', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '10.30.0.9', comment: '' };
  const posts = await boundTo(page, '**/api/dns/records', server.account, (b) => b.dry ? { ok: true, dry_run: true, would_update: { comment: 'new' } } : { ok: true });
  await page.route('**/api/dns/records?*', (r) => r.fulfill({ json: { records: [row] } }));
  const deletes = await boundTo(page, '**/api/made/delete', server.account, (b) => b.dry ? { ok: true, dry_run: true, made: true, label: 'www', confirm: 'checked-code' } : { ok: true });
  await page.goto('/#automate?job=records');
  await pickOption(page.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  const records = page.getByRole('region', { name: 'Records', exact: true });
  await records.getByRole('button', { name: 'Edit', exact: true }).click();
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

// Step 5: the Novice / Advanced switch changes the menu and nothing in a job.
const view = (page: Page, name: 'Novice' | 'Advanced') => page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name, exact: true });
test('3, 9: the Novice / Advanced switch keeps the form, step, review, focus and scroll, and asks nothing again', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 560 });
  await world(page);
  const posts = await record(page, 'branch');
  const box = await details(page, 'branch');
  const name = box.getByRole('textbox', { name: 'Site name' });
  // Pressed by script, so the keyboard stays in the box, as it does for a mouse.
  const both = async () => { for (const to of ['Novice', 'Advanced'] as const) { await view(page, to).evaluate((el: HTMLElement) => el.click()); await expect(view(page, to)).toHaveAttribute('aria-pressed', 'true'); } };
  await name.focus();
  await both();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('lakeside');
  await expectStep(box, 3, 'Name your site');
  await check(box);
  await expect(button(footer(box), SITE)).toBeEnabled();
  await box.locator('[data-write-preview]').evaluate((el) => { (el as HTMLElement & { mark?: string }).mark = 'same review'; });
  await page.evaluate(() => scrollTo(0, 60));
  const place = () => page.evaluate(() => [location.hash, Math.round(scrollY), document.querySelector('.wizard-question')!.scrollTop]);
  const before = await place();
  await both();
  expect(await place()).toEqual(before);
  expect(await box.locator('[data-write-preview]').evaluate((el) => (el as HTMLElement & { mark?: string }).mark)).toBe('same review');
  await expect(button(footer(box), SITE)).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true]);
});

test('2, 4: a change reference typed for one account is not used for the next', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: true, require_ref: true }, { writable: true, require_ref: true });
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await footer(box).getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await expect(button(box, NETWORK)).toBeEnabled();
  await server.switch();
  await expectStep(wizard(page), 1, FIRST.network);
  const again = page.locator('[data-automate-job="network"]:visible');
  await pickBlock(again, SPACE, BLOCK);
  await nextStep(again, 3, 'Name the network');
  await check(again);
  await expect(footer(again).getByLabel('Change reference', { exact: true })).toHaveValue('');
  await expect(again.locator('.wizard-account')).toHaveText(OTHER.label);
  await expect(button(again, NETWORK)).toBeDisabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
});

test('3: a permission that cannot be read is never called allowed, and asks to check again', async ({ page }) => {
  await world(page);
  const server = await accounts(page, { writable: false }, { writable: true });
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(footer(box), OFF)).toBeVisible();
  await server.set(undefined, true);
  await expect(footer(box).getByRole('alert')).toHaveText('Could not check whether this account allows changes.');
  await expect(box.getByText('Changes are allowed now.')).toHaveCount(0);
  await expect(button(box, NETWORK)).toHaveCount(0);
  await page.unroute('**/api/vault/write-target*');
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, writable: true } }));
  await button(footer(box), 'Check again').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  await expect(button(box, NETWORK)).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
});

test('1: the second click of a double-click on Next does nothing', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  const box = await where(page, 'network');
  await button(box, 'Next').dblclick();
  await page.waitForTimeout(300);
  await expectStep(box, 3, 'Name the network');
  expect(posts).toEqual([]);
  await button(box, 'Preview').dblclick();
  await expect(button(box, NETWORK)).toBeEnabled();
  await page.waitForTimeout(300);
  await expectStep(box, 4, 'Check what will be made');
  expect(posts.map((p) => p.dry)).toEqual([true]);
});

test('1: the second tap of a double-tap on Next does nothing', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 393, height: 659 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    await world(page);
    const posts = await record(page, 'network');
    const box = await where(page, 'network');
    await button(box, 'Next').evaluate((el: HTMLElement) => {
      const tap = () => document.querySelector('.wizard-next button')!.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType: 'touch' }));
      tap(); setTimeout(tap, 150); void el;
    });
    // Past the second tap and the 400 ms in which another one counts as its double.
    await page.waitForTimeout(700);
    await expectStep(box, 3, 'Name the network');
    expect(posts).toEqual([]);
    await button(box, 'Preview').tap();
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
  await expectStep(box, 5, resultTitle(id));
  expect(posts.map((p) => p.dry)).toEqual([true, true, true, false]);
  expect(!!sent(posts[3])).toBe(on);
});

test('4, 12: the reference comes before Back for the Tab key too, and a waiting Apply says why', async ({ page }) => {
  await world(page, { writable: true, require_ref: true });
  await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  const foot = footer(box), ref = foot.getByLabel('Change reference', { exact: true }), apply = button(foot, NETWORK);
  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAccessibleDescription('Add a change reference to apply.');
  await ref.fill('CHG0012345');
  await expect(apply).toBeEnabled();
  await expect(apply).toHaveAccessibleDescription('');
  await page.keyboard.press('Tab');
  await expect(button(foot, 'Back')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(apply).toBeFocused();
});

for (const [what, id, target] of [['look only', 'ip', { writable: false }], ['with a change reference', 'network', { writable: true, require_ref: true }]] as const)
  test(`13: on a phone with the browser's bars showing, every change is above Apply, ${what}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 393, height: 659 }, hasTouch: true, isMobile: true });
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
        return { hidden: el.scrollHeight - el.clientHeight, last, nav: nav.top, sideways: document.documentElement.scrollWidth - innerWidth };
      });
      expect(seen.hidden).toBeLessThanOrEqual(1);
      expect(seen.last).toBeLessThanOrEqual(seen.nav + 1);
      expect(seen.sideways).toBeLessThanOrEqual(0);
      const last = button(footer(box), target.writable ? NETWORK : OFF);
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      if (PICTURES) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${PICTURES}/safari-${id}-4-393-light-app.png`, fullPage: true });
      }
    } finally { await context.close(); }
  });

const SIZES = [[1440, 900], [1280, 720], [1000, 900], [390, 844]] as const;
// Pictures for the reviewer: LOOK_08A_PICTURES=<folder>, LOOK_08A_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_08A_PICTURES;
const MOCKUP = process.env.LOOK_08A_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const theme of ['light', 'dark']) for (const [width, height] of SIZES) for (const [id, writable] of [['ip', false], ['branch', true]] as const) {
  test(`13: ${id} keeps Back and the next button in one place at ${width}px in ${theme}`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page, { writable });
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await record(page, id);
    const spots: { back: number[]; next: number[] }[] = [];
    const look = async (step: number, last: string) => {
      const box = wizard(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      // All three in one look: a phone's box still grows while the review draws.
      const parts = [box.locator('.wizard-split'), button(footer(box), step === 5 ? 'Start another' : 'Back'),
        footer(box).getByRole(step === 5 ? 'link' : 'button', { name: last, exact: true })];
      const [frame, back, next] = await page.evaluate((els) => els.map((el) => { const { x, y, width, height } = el!.getBoundingClientRect(); return { x, y, width, height }; }),
        await Promise.all(parts.map((part) => part.elementHandle())));
      // Measured inside the box, because the page itself may be scrolled. A
      // phone's box grows with a long step, so there it is from the box's foot.
      const from = width === 390 ? frame.y + frame.height : frame.y;
      // In a short window the preview is shown whole, so its buttons stand under it.
      const grows = step === 4 && width > 390 && height <= 800;
      if (!grows) spots.push({ back: [back.x - frame.x, back.y - from].map(Math.round), next: [next.x + next.width - frame.x, next.y - from].map(Math.round) });
      const steps = (await box.locator('.wizard-bar').boundingBox())!, question = (await box.locator('.wizard-question').boundingBox())!;
      if (width > 1000) expect(steps.x + steps.width).toBeLessThanOrEqual(question.x);
      else expect(steps.y + steps.height).toBeLessThanOrEqual(question.y);
      expect(question.y + question.height).toBeLessThanOrEqual(back.y);
      // On a computer the footer is on screen without scrolling the page.
      if (width > 390 && !grows) expect(frame.y + frame.height + await page.evaluate(() => scrollY)).toBeLessThanOrEqual(height);
      for (const n of await box.locator('.wizard-num').all()) await expect(n).toBeVisible();
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); });
        for (const to of ['Advanced', 'Novice'] as const) {
          await view(page, to).evaluate((el: HTMLElement) => el.click());
          await expect(view(page, to)).toHaveAttribute('aria-pressed', 'true');
          await page.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}${to === 'Novice' ? '' : '-advanced'}-app.png`, fullPage: true });
        }
      }
    };
    await page.goto(`/#automate?job=${id}`);
    await expectStep(wizard(page), 1, id === 'ip' ? 'Choose a network' : 'Choose an IP space');
    await expect(wizard(page).getByRole('group', { name: id === 'ip' ? 'Network' : 'IP space', exact: true })).toBeVisible();
    await look(1, 'Next');
    let box: Locator;
    if (id === 'ip') {
      box = await where(page, id);
      await button(box, 'Change how many').click();
      await look(2, 'Next');
      await nextStep(box, 3, detailsTitle(id));
      await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    } else {
      box = wizard(page);
      await pickIn(box, 'IP space', SPACE);
      await expectStep(box, 2, 'Choose a template');
      await expect(box.getByRole('group', { name: 'Site template', exact: true })).toBeVisible();
      await look(2, 'Next');
      await pickIn(box, 'Site template', TEMPLATE);
      await expectStep(box, 3, detailsTitle(id));
      await box.getByRole('textbox', { name: 'Site name' }).fill('lakeside');
    }
    await look(3, 'Preview');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await look(4, writable ? SITE : OFF);
    if (writable) {
      await button(box, SITE).click();
      await expectStep(box, 5, 'Site built');
      await look(5, 'Overview');
    }
    for (const spot of spots) expect(spot).toEqual(spots[0]);
    if (PICTURES && MOCKUP) {
      const mock = await context.newPage();
      await mock.setViewportSize({ width, height });
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const step of [1, 2, 3, 4, 5]) {
        await mock.goto(`http://mockup.test/?screen=wizard&job=${id === 'ip' ? 'ip' : 'site'}&step=${step}&mode=novice&theme=${theme}${writable ? '&access=write' : ''}`);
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
    await record(page, 'network');
    const box = await details(page, 'network');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const question = box.locator('.wizard-question');
    expect(await question.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    const q = (await question.boundingBox())!, f = (await footer(box).boundingBox())!;
    expect(q.y + q.height).toBeLessThanOrEqual(f.y + 1);
    for (const name of ['Back', NETWORK]) expect((await button(footer(box), name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const step of await box.locator('.wizard-bar button').all()) {
      const b = (await step.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
    }
  } finally { await context.close(); }
});

for (const theme of ['light', 'dark']) test(`13: step and footer words pass 4.5:1 in ${theme}`, async ({ page }) => {
  await world(page, { writable: false });
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await record(page, 'network');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await details(page, 'network');
    await check(box);
    await expect(button(box, OFF)).toBeVisible();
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
    expect(low).toEqual([]);
  }
});
