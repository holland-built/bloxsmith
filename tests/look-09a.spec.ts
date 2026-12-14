import { mkdirSync, readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { chosen, eachLook, expectStep, nextStep, pickIn, pickNetwork, toDevice, wizard } from './wizard-helpers';

// New look, step 9a: Reserve an IP, from the press that names it to the address
// on screen. Numbers in the names are the checks in mockups/new-look/checks-9a.md.
test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const ACCOUNT = 'baseline-tenant/-';
const HQ = 'ipam/ip_space/hq';
const BRANCH = 'ipam/ip_space/branch';
const DESKS = 'ipam/subnet/desks';
const PRINTERS = 'ipam/subnet/printers';
const ZONE = 'dns/auth_zone/corp';
const MAC = 'aa:bb:cc:dd:ee:01';
type Body = { dry: boolean; count: number } & Record<string, any>;
type World = { spaces?: object[]; networks?: object[]; writable?: boolean; require_ref?: boolean; reply?: (b: Body) => object };

const SPACES = [
  { id: HQ, name: 'Head office', yours: false, reason: '900 addresses free' },
  { id: BRANCH, name: 'Branch offices', yours: false, reason: '700 addresses free' },
];
const NETWORKS = [
  { id: DESKS, address: '10.0.41.0', cidr: 24, name: 'desks', utilization: { free: 90 } },
  { id: PRINTERS, address: '10.0.42.0', cidr: 24, name: 'printers', utilization: { free: 200 } },
];
const answer = (b: Body) => {
  const addresses = Array.from({ length: b.count }, (_, i) => ({ address: `10.0.42.${7 + i}` }));
  const dry = { ...(b.dry ? { dry_run: true } : { ok: true }) };
  return { ok: true, dry_run: b.dry, addresses, ...(b.dhcp ? { fixed_address: { ...dry, address: '10.0.42.7', mac: MAC, name: b.name } } : {}),
    ...(b.dns ? { record: { ...dry, name_in_zone: b.dns.name, type: b.dns.type } } : {}) };
};

/** Made-up data: two spaces, neither of them usual, so nothing is preselected. */
async function world(page: Page, w: World = {}) {
  const posts: Body[] = [];
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable: w.writable ?? true, require_ref: w.require_ref } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: w.spaces ?? SPACES } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: 'ipam/address_block/b', address: '10.0.0.0', cidr: 16, name: 'branches' }] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: w.networks ?? NETWORKS } }));
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { views: [], zones: [{ id: ZONE, fqdn: 'corp.example.' }, { id: 'dns/auth_zone/lab', fqdn: 'lab.example.' }] } }));
  await page.route('**/api/selfservice/allocate', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: (w.reply ?? answer)(b) }); });
  return posts;
}
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const field = (box: Locator, name: string) => box.getByRole('textbox', { name });
const open = async (page: Page, query = '') => {
  await page.goto(`/#automate?job=ip${query}`);
  await expectStep(wizard(page), 1, 'Choose a network');
  return wizard(page);
};
const device = async (page: Page) => { const box = await open(page); await pickNetwork(box, BRANCH, PRINTERS); return box; };
const check = (box: Locator) => nextStep(box, 4, 'Check what will be made');
const reserve = (box: Locator) => button(box.locator('.wizard-nav'), 'Reserve an IP');
const pickZone = (box: Locator) => pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
const live = (posts: Body[]) => posts.filter((p) => p.dry !== true);
const setCount = async (box: Locator, n: string) => {
  await button(box, 'Change how many').click();
  await expectStep(box, 2, 'How many addresses?');
  await box.getByRole('spinbutton', { name: 'How many addresses' }).fill(n);
};

/** From a result to the first question again, with nothing left of the old answers. */
const another = async (page: Page) => {
  await button(wizard(page), 'Start another').click();
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(chosen(wizard(page), 'IP space')).toHaveCount(0);
};

// ---------- 1 and 15: the request, and the review of it ----------
test('1, 15: one address, three and one device each send one preview and one change, with the same body and headers, even on a double press, and the review names what is sent', async ({ page }) => {
  const posts = await world(page);
  const requests: { method: string; path: string; type?: string }[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (r.method() !== 'GET' && u.pathname.includes('selfservice')) requests.push({ method: r.method(), path: u.pathname + u.search, type: r.headers()['content-type'] }); });
  for (const [what, count, mac, sent, apply] of [
    ['one address', '1', '', {}, 'Reserve an IP'],
    ['three addresses', '3', '', {}, 'Reserve 3 IPs'],
    ['one device', '1', MAC, { dhcp: { mac: MAC, name: 'printer-3' } }, 'Reserve an IP'],
  ] as const) await test.step(what, async () => {
    posts.length = 0; requests.length = 0;
    const box = await device(page);
    await field(box, 'Name (optional)').fill('printer-3');
    if (mac) await field(box, 'Device MAC address').fill(mac);
    if (count !== '1') { await setCount(box, count); await nextStep(box, 3, 'Name the device'); }
    expect(posts).toEqual([]);
    await check(box);
    const go = button(box.locator('.wizard-nav'), apply);
    await expect(go).toBeEnabled();
    const base = { subnet_id: PRINTERS, count: Number(count), name: 'printer-3' };
    expect(posts).toEqual([{ ...base, ...sent, dry: true }]);
    // The review names the network, space, device and count it will send.
    const facts = box.locator('.wizard-preview .ip-facts');
    await expect(facts).toBeVisible();
    expect(await facts.locator(':scope > div').evaluateAll((all) => all.map((d) => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]))).toEqual([
      ['Network', expect.stringMatching(/^10\.0\.42\.0\/24.*printers$/)], ['IP space', 'Branch offices'], ['Device name', posts[0].name],
      ...(count === '1' ? [['MAC address', posts[0].dhcp?.mac || 'Any device']] : []), ['Addresses', String(posts[0].count)]]);
    // Above the lines, so what is asked for is read first.
    await expect(box.locator('.ip-offer')).toHaveText(count === '3' ? '10.0.42.7 and 2 more' : '10.0.42.7');
    expect((await facts.boundingBox())!.y).toBeLessThan((await box.locator('[data-write-line="take"]').boundingBox())!.y);
    await go.dblclick();
    await expectStep(box, 5, count === '1' ? 'Address reserved' : 'Addresses reserved');
    expect(posts.slice(1)).toEqual([{ ...base, ...(mac ? { dhcp: { mac, name: 'printer-3', address: '10.0.42.7' } } : {}), dry: false }]);
    const one = { method: 'POST', path: '/api/selfservice/allocate', type: 'application/json' };
    expect(requests).toEqual([one, one]);
    // The result keeps the two ways on in the same two places.
    await expect(button(box.locator('.wizard-nav'), 'Start another')).toBeVisible();
    await expect(box.locator('.wizard-nav').getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '#overview');
    await another(page);
  });
});

// ---------- 2: permission and reference ----------
test('2: a look-only account previews, cannot reserve, and needs a fresh preview once changes are allowed', async ({ page }) => {
  const posts = await world(page, { writable: false });
  const allowed: unknown[] = [];
  let writable = false;
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable } }));
  await page.route('**/api/vault/tenant-writable', (r) => { allowed.push(r.request().postDataJSON()); writable = true; return r.fulfill({ json: { ok: true } }); });
  const box = await device(page);
  await check(box);
  await expect(button(box, 'Preview only, changes are off')).toBeDisabled();
  await expect(reserve(box)).toHaveCount(0);
  await button(box, 'Allow changes for Baseline Tenant').click();
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await button(box, 'Cancel').click();
  expect(allowed).toEqual([]);
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await button(box, 'Yes, allow changes').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  await expect(reserve(box)).toHaveCount(0);
  expect(allowed).toEqual([{ id: ACCOUNT, writable: true }]);
  await button(box.locator('.wizard-nav'), 'Preview').click();
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(posts.map((p) => p.dry)).toEqual([true, true, false]);
});

test('2: a change reference is asked for, checked, and sent with the address', async ({ page }) => {
  const posts = await world(page, { require_ref: true });
  const refs: (string | undefined)[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/selfservice/allocate') && !r.postDataJSON().dry) refs.push(r.headers()['x-change-ref']); });
  const box = await device(page);
  await check(box);
  await expect(reserve(box)).toBeDisabled();
  const ref = box.getByLabel('Change reference', { exact: true });
  await ref.fill('CHG 12');
  await ref.blur();
  await expect(reserve(box)).toBeDisabled();
  expect(live(posts)).toEqual([]);
  await ref.fill('CHG0012345');
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(refs).toEqual(['CHG0012345']);
});

// ---------- 3: stale approval ----------
// The count comes last, because two addresses are not asked for a DNS name.
const CHANGES: Record<string, (page: Page, box: Locator) => Promise<void>> = {
  'another IP space': (_, box) => pickIn(box, 'IP space', HQ),
  // The pick moves on by itself; the step is read once it has.
  'another network': async (_, box) => { await pickIn(box, 'Network', DESKS); await expectStep(box, 3, 'Name the device'); },
  'another address block': async (_, box) => { await box.getByText('Show one address block only').click(); await pickOption(box.getByRole('combobox', { name: 'Address block' }), 'ipam/address_block/b'); },
  'another name': async (_, box) => { await toDevice(box); await field(box, 'Name (optional)').fill('copier-1'); },
  'another MAC address': async (_, box) => { await toDevice(box); await field(box, 'Device MAC address').fill('aa:bb:cc:dd:ee:02'); },
  'another link': (page) => page.evaluate((id) => { location.hash = `#automate?job=ip&space=${encodeURIComponent(id)}`; }, HQ),
  'a DNS name': async (_, box) => { await toDevice(box); await box.getByRole('checkbox', { name: 'Also give it a DNS name' }).check(); },
  'another count': async (page, box) => { await nextStep(box, 2, 'How many addresses?'); await box.getByRole('spinbutton').fill('2'); },
};
test('3: a check still on its way when another answer is chosen cannot bring the old review back', async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  let release = () => {}, answered = false, held = Promise.resolve();
  await page.route('**/api/selfservice/allocate', async (r) => { const b = r.request().postDataJSON(); posts.push(b); await held; await r.fulfill({ json: answer(b) }); answered = true; });
  const first = async () => { await page.evaluate(() => { location.hash = '#automate?job=ip&step=1'; }); await expectStep(wizard(page), 1, 'Choose a network'); };
  try {
    const box = await open(page);
    for (const [what, change] of Object.entries(CHANGES)) await test.step(what, async () => {
      await pickIn(box, 'IP space', BRANCH);
      await pickIn(box, 'Network', PRINTERS);
      // The pick moves on to the first question not answered yet, or to the next one.
      await expect(box.locator('.wizard-count strong')).toHaveText(/^[23] of 5$/);
      if ((await box.locator('.wizard-count strong').innerText()).startsWith('2')) await nextStep(box, 3, 'Name the device');
      await box.getByRole('checkbox', { name: 'Also give it a DNS name' }).uncheck();
      posts.length = 0; answered = false;
      held = new Promise<void>((done) => { release = done; });
      await check(box);
      await expect.poll(() => posts.length).toBe(1);
      await first();
      await change(page, box);
      const at = await wizard(page).locator('.wizard-count strong').innerText();
      release();
      await expect.poll(() => answered).toBe(true);
      await page.waitForTimeout(300);
      await expect(wizard(page).locator('.wizard-count strong')).toHaveText(at);
      await expect(page.locator('[data-write-preview]')).toHaveCount(0);
      await expect(wizard(page).locator('.wizard-nav').getByRole('button', { name: /^Reserve / })).toHaveCount(0);
      expect(posts.map((p) => p.dry)).toEqual([true]);
      await first();
    });
  } finally { release(); }
});

test('3: another account starts afresh, and the old answers stay out of its draft', async ({ page }) => {
  const posts = await world(page);
  let account = ACCOUNT;
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: account, tenants: [] } }));
  const box = await device(page);
  await field(box, 'Name (optional)').fill('printer-3');
  await check(box);
  await expect(reserve(box)).toBeEnabled();
  account = 'other-tenant/-';
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(reserve(wizard(page))).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('bloxsmith:wizard:other-tenant%2F-:job-ip') || '')).not.toContain('printer');
  expect(live(posts)).toEqual([]);
});

// ---------- 4 and 5: refusals and what really happened ----------
test('4: a device that already has an address, and a duplicate check that failed, are named in the preview, which offers nothing to press; an address taken since is refused, and only a fresh preview can reserve', async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  const errors = [`${MAC} already has a reservation: 10.0.42.40 (old-printer). Use that one, or remove it first`,
    'Infoblox could not say whether this device already has a reservation. Nothing was changed.'];
  let taken = true, error = errors[0];
  await page.route('**/api/selfservice/allocate', (r) => {
    const b = r.request().postDataJSON(); posts.push(b);
    if (error) return r.fulfill({ status: 409, json: { ok: false, error } });
    return !b.dry && taken ? r.fulfill({ status: 409, json: { ok: false, error: '10.0.42.7 was taken after the preview. Nothing was changed. Preview again.' } }) : r.fulfill({ json: answer(b) });
  });
  const box = await device(page);
  await field(box, 'Device MAC address').fill(MAC);
  await check(box);
  for (const said of errors) {
    if (said !== error) { error = said; await button(box.locator('.wizard-nav'), 'Preview').click(); }
    await expect(box.getByRole('alert')).toContainText(said);
    await expect(reserve(box)).toHaveCount(0);
  }
  error = ''; posts.length = 0;
  await button(box.locator('.wizard-nav'), 'Preview').click();
  await reserve(box).click();
  await expect(box.getByRole('alert')).toContainText('10.0.42.7 was taken after the preview.');
  await page.waitForTimeout(400);
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
  await expect(reserve(box)).toHaveCount(0);
  taken = false;
  await button(box.locator('.wizard-nav'), 'Preview').click();
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(posts.map((p) => p.dry)).toEqual([true, false, true, false]);
});

test('5: addresses that differ from the preview are the ones shown, and a reservation kept after its DNS name was refused claims no name', async ({ page }) => {
  let made: object = { ok: true, _via: { mcp: 1, api: 0 }, addresses: [{ address: '10.0.42.90' }, { address: '10.0.42.91' }] };
  await world(page, { reply: (b) => (b.dry ? answer(b) : made) });
  const box = await device(page);
  await setCount(box, '2');
  await nextStep(box, 3, 'Name the device');
  await check(box);
  await button(box, 'Reserve 2 IPs').click();
  await expectStep(box, 5, 'Addresses reserved');
  await expect(box.locator('.ip-got')).toHaveText('10.0.42.90, 10.0.42.91');
  await expect(box).toContainText('The preview offered 10.0.42.7, 10.0.42.8. Infoblox gave 10.0.42.90, 10.0.42.91 instead.');
  await expect(box.getByText('Made through the Infoblox MCP')).toBeVisible();

  await another(page);
  made = { ok: true, addresses: [{ address: '10.0.42.7' }], fixed_address: { ok: true, address: '10.0.42.7', mac: MAC }, record: { ok: false }, warning: 'The DNS name could not be made' };
  await pickNetwork(box, BRANCH, PRINTERS);
  await field(box, 'Name (optional)').fill('printer-3');
  await field(box, 'Device MAC address').fill(MAC);
  await box.getByRole('checkbox', { name: 'Also give it a DNS name' }).check();
  await pickZone(box);
  await check(box);
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  await expect(box.locator('.wizard-body').getByRole('status')).toContainText(`Done. 10.0.42.7 is reserved for the device ${MAC}. Note: The DNS name could not be made.`);
  await expect(box.locator('.ip-facts')).not.toContainText('DNS name');
});

test('5: an address that was released, left behind or unclear is told as it is, with no result page and no second try', async ({ page }) => {
  await world(page);
  let sent = 0, reply: object | null = null;
  await page.route('**/api/selfservice/allocate', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fulfill({ json: answer(b) }); sent++; return reply ? r.fulfill(reply) : r.abort(); });
  const box = await device(page);
  await check(box);
  for (const [what, answered, words] of [
    ['released', { status: 502, json: { ok: false, released: ['10.0.42.7'], error: 'dns record creation failed; reserved address(es) released' } }, 'reserved address(es) released'],
    ['left behind', { status: 409, json: { ok: false, orphaned: ['10.0.42.7'], error: 'Infoblox handed out 10.0.42.7, but it is inside a DHCP range. 1 address(es) could not be released; remove them under Create or edit an item' } }, '1 address(es) could not be released'],
    ['unclear', null, 'this may or may not have happened'],
  ] as const) await test.step(what, async () => {
    reply = answered; sent = 0;
    await reserve(box).click();
    await expect(box.getByRole('alert')).toContainText(new RegExp(words.replace(/[()]/g, '\\$&'), 'i'));
    await page.waitForTimeout(400);
    await expectStep(box, 4, 'Check what will be made');
    await expect(box.locator('.ip-got')).toHaveCount(0);
    await expect(reserve(box)).toHaveCount(0);
    expect(sent).toBe(1);
    // A known end can be previewed again; the unclear one comes last, because it cannot.
    if (reply) { await button(box.locator('.wizard-nav'), 'Preview').click(); await expect(reserve(box)).toBeEnabled(); }
  });
});

// ---------- 6: optional changes ----------
for (const [type, address, cidr, got] of [['A', '10.0.42.0', 24, '10.0.42.7'], ['AAAA', '2001:db8:42::', 64, '2001:db8:42::7']] as const) {
  test(`6: a DNS name on ${type === 'A' ? 'an IPv4' : 'an IPv6'} network is reviewed and sent as ${type}, and leaves with its tick`, async ({ page }) => {
    const posts = await world(page, { networks: [{ id: PRINTERS, address, cidr, name: 'printers', utilization: { free: 20 } }],
      reply: (b) => ({ ...answer(b), addresses: [{ address: got }] }) });
    const box = await device(page);
    await field(box, 'Name (optional)').fill('printer-3');
    await box.getByRole('checkbox', { name: 'Also give it a DNS name' }).check();
    await expect(button(box, 'Preview')).toBeDisabled();
    await pickZone(box);
    await check(box);
    const review = box.locator('[data-write-preview]');
    await expect(review).toContainText('printer-3.corp.example');
    await expect(review).toContainText(got);
    await expect(review.locator('[data-write-line="dns"]')).toContainText(`An ${type} record in corp.example`);
    const tick = review.locator('[data-write-line="dns"]').getByRole('checkbox');
    await expect(tick).toBeChecked();
    await expect(review.locator('[data-write-line="ptr"]').getByRole('checkbox')).not.toBeChecked();
    await tick.uncheck();
    await reserve(box).click();
    await expectStep(box, 5, 'Address reserved');
    const base = { subnet_id: PRINTERS, count: 1, name: 'printer-3' };
    expect(posts).toEqual([{ ...base, dns: { zone_id: ZONE, name: 'printer-3', type }, dry: true }, { ...base, dry: false }]);
  });
}

test('6: more than 64 addresses, part of one, and a bad MAC address are stopped before any check', async ({ page }) => {
  const posts = await world(page);
  const box = await device(page);
  await field(box, 'Device MAC address').fill('aa:bb');
  await expect(box.getByText('Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.')).toBeVisible();
  await expect(button(box, 'Preview')).toBeDisabled();
  await setCount(box, '65');
  await expect(box.getByText('ask for 64 addresses or fewer')).toBeVisible();
  for (const n of ['65', '1.5', '0', '']) { await box.getByRole('spinbutton').fill(n); await expect(button(box, 'Next')).toBeDisabled(); }
  await box.getByRole('spinbutton').fill('64');
  await expect(button(box, 'Next')).toBeEnabled();
  expect(posts).toEqual([]);
});

// ---------- 7: the right space and network ----------
test('7: the space a link means wins over the usual one, even when its lookup answers last', async ({ page }) => {
  const posts = await world(page, { spaces: [{ ...SPACES[0], yours: true, reason: 'You built here Dec 2' }, SPACES[1]] });
  // Both spaces hold the same address range.
  await page.route('**/api/ipam/subnets*', (r) => { const b = r.request().url().includes(encodeURIComponent(BRANCH)); return r.fulfill({ json: { subnets: [{ ...NETWORKS[1], id: b ? PRINTERS : 'ipam/subnet/hq-printers' }] } }); });
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/item/network?**', async (r) => { await held; await r.fulfill({ json: { availability: 'ok', rows: [{ id: PRINTERS, address: '10.0.42.0', cidr: 24, space: BRANCH }] } }); });
  try {
    const box = await open(page, '&network=10.0.42.0%2F24');
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toBeVisible();
    await expect(chosen(box, 'IP space')).toHaveCount(0);
    await expect(button(box, 'Next')).toBeDisabled();
    release();
    await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
    await expect(chosen(box, 'Network')).toHaveAttribute('data-value', PRINTERS);
    await expect(box.getByText(/Picked for you/)).toHaveCount(0);
    await toDevice(box);
    await check(box);
    expect(posts.map((p) => p.subnet_id)).toEqual([PRINTERS]);
  } finally { release(); }
});

test('7: the only space is picked with its reason; two spaces are left to the person; the usual one says why', async ({ page }) => {
  await world(page, { spaces: [SPACES[1]] });
  let box = await open(page);
  await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
  await expect(box.getByText('Picked for you: it is your only IP space.')).toBeVisible();
  for (const [yours, id, why] of [[false, '', ''], [true, HQ, 'Picked for you: You built here Dec 2.']] as const) {
    await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ ...SPACES[0], yours, reason: yours ? 'You built here Dec 2' : SPACES[0].reason }, SPACES[1]] } }));
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    box = wizard(page);
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toBeVisible();
    if (id) { await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', id); await expect(box.getByText(why)).toBeVisible(); }
    else { await expect(chosen(box, 'IP space')).toHaveCount(0); await expect(box.getByText(/Picked for you/)).toHaveCount(0); }
  }
});

test('7: any network with room is the network the review named, and none with room says so', async ({ page }) => {
  const posts = await world(page, { networks: [{ ...NETWORKS[0], utilization: { free: 0 } }, NETWORKS[1]] });
  const box = await open(page);
  await pickIn(box, 'IP space', BRANCH);
  await expect(box.getByRole('group', { name: 'Network', exact: true }).getByRole('button', { name: /Any network with room/ })).toContainText('now 10.0.42.0/24');
  await box.getByRole('button', { name: /Any network with room/ }).click();
  await check(box);
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(posts.map((p) => [p.dry, p.subnet_id])).toEqual([[true, PRINTERS], [false, PRINTERS]]);
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: NETWORKS.map((n) => ({ ...n, utilization: { free: 0 } })) } }));
  await page.evaluate(() => localStorage.clear());
  await page.goto('/#overview');
  await page.reload();
  const again = await open(page);
  await pickIn(again, 'IP space', BRANCH);
  await expect(again.getByRole('group', { name: 'Network', exact: true })).toContainText('0 free');
  await expect(again.getByRole('button', { name: /Any network with room/ })).toHaveCount(0);
  await expect(button(again, 'Next')).toBeDisabled();
});

test('7: networks that could not be read, and none at all, are told apart', async ({ page }) => {
  await world(page);
  await page.route('**/api/ipam/subnets*', (r) => r.request().url().includes(encodeURIComponent(HQ)) ? r.fulfill({ json: { subnets: [] } }) : r.fulfill({ status: 502, json: { error: 'upstream failed' } }));
  const box = await open(page);
  await pickIn(box, 'IP space', HQ);
  await expect(box.getByText('You have no networks in this IP space yet.')).toBeVisible();
  await expect(box.getByRole('alert')).toHaveCount(0);
  await pickIn(box, 'IP space', BRANCH);
  await expect(box.getByRole('alert')).toBeVisible();
  await expect(box.getByText('You have no networks')).toHaveCount(0);
  await expect(button(box, 'Next')).toBeDisabled();
});

// ---------- 8: old links and drafts ----------
test('8: old addresses open the network question, cold and through Back, and more=1 keeps the full form', async ({ page }) => {
  await world(page);
  await page.goto('/#selfservice');
  await expectStep(wizard(page), 1, 'Choose a network');
  await page.goto('/#overview');
  await expect(page.locator('main h1').first()).toHaveText('Overview');
  await page.goBack();
  await expectStep(wizard(page), 1, 'Choose a network');
  await open(page, `&space=${encodeURIComponent('Branch offices')}&subnet=${encodeURIComponent(PRINTERS)}&reserve=1`);
  await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', BRANCH);
  await toDevice(wizard(page));
  await expect(wizard(page).getByText('This address is for one device, so its MAC address is needed.')).toBeVisible();
  await expect(button(wizard(page), 'Preview')).toBeDisabled();
  await page.goto('/#automate?job=ip&more=1');
  await expect(page.locator('[data-automate-job="ip"]:visible').getByRole('combobox', { name: 'Network' })).toBeVisible();
});

test('8: a link to a later step stops at the first question with no answer, and a link to nothing says so', async ({ page }) => {
  const posts = await world(page);
  for (const step of [2, 4, 5]) {
    await page.goto('/#overview');
    await page.goto(`/#automate?job=ip&step=${step}`);
    await expectStep(wizard(page), 1, 'Choose a network');
  }
  await page.goto('/#automate?job=ip&space=gone');
  await expect(wizard(page).getByText('What the link points to could not be found in this account. Pick a network below.')).toBeVisible();
  await expect(chosen(wizard(page), 'IP space')).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('8: a reload keeps the answers and no approval, and Start another clears them', async ({ page }) => {
  const posts = await world(page);
  let box = await device(page);
  await field(box, 'Name (optional)').fill('printer-3');
  await page.reload();
  box = wizard(page);
  await expectStep(box, 3, 'Name the device');
  await expect(field(box, 'Name (optional)')).toHaveValue('printer-3');
  await check(box);
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  await button(box, 'Start another').click();
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(chosen(wizard(page), 'IP space')).toHaveCount(0);
  await pickNetwork(wizard(page), BRANCH, PRINTERS);
  await expect(field(wizard(page), 'Name (optional)')).toHaveValue('');
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

// ---------- a link, and what came before it ----------
const linkTo = (space: string, net: string) => `#automate?job=ip&space=${encodeURIComponent(space)}&subnet=${encodeURIComponent(net)}`;
const follow = (page: Page, to: string) => page.evaluate((hash) => { location.hash = hash; }, to);
const finishJob = async (box: Locator) => { await field(box, 'Name (optional)').fill('printer-3'); await check(box); await reserve(box).click(); await expectStep(box, 5, 'Address reserved'); };
const picked = async (page: Page, space: string, net: string) => {
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', space);
  await expect(chosen(wizard(page), 'Network')).toHaveAttribute('data-value', net);
};
test('14: after a finished job, a network link opened from another page or from the result starts a fresh job on that network', async ({ page }) => {
  const posts = await world(page, { spaces: [{ ...SPACES[1], yours: true, reason: 'You built here Dec 2' }, SPACES[0]] });
  const box = await open(page);
  await pickIn(box, 'Network', PRINTERS);
  for (const [from, space, net] of [['another page', HQ, DESKS], ['the result', BRANCH, PRINTERS]] as const) await test.step(from, async () => {
    posts.length = 0;
    await finishJob(box);
    if (from === 'another page') { await follow(page, '#overview'); await expect(page.locator('main h1').first()).toHaveText('Overview'); }
    await follow(page, linkTo(space, net));
    await picked(page, space, net);
    await toDevice(wizard(page));
    await expect(field(wizard(page), 'Name (optional)')).toHaveValue('');
    expect(posts.map((p) => p.dry)).toEqual([true, false]);
  });
});

test('14: the same link again on the result, and after Start another, is followed', async ({ page }) => {
  await world(page);
  await open(page, linkTo(BRANCH, PRINTERS).slice('#automate?job=ip'.length));
  await picked(page, BRANCH, PRINTERS);
  await toDevice(wizard(page));
  for (const way of ['on the result', 'after Start another']) await test.step(way, async () => {
    await finishJob(wizard(page));
    if (way === 'after Start another') await another(page);
    await follow(page, linkTo(BRANCH, PRINTERS));
    await picked(page, BRANCH, PRINTERS);
    await toDevice(wizard(page));
    await expect(field(wizard(page), 'Name (optional)')).toHaveValue('');
  });
});

test('14: another link while the address is being reserved does not hide the result', async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/selfservice/allocate', async (r) => { const b = r.request().postDataJSON(); posts.push(b); if (!b.dry) await held; await r.fulfill({ json: answer(b) }); });
  try {
    const box = await device(page);
    await check(box);
    await reserve(box).click();
    await expect.poll(() => posts.length).toBe(2);
    await follow(page, linkTo(HQ, DESKS));
    await page.waitForTimeout(400);
    await expectStep(wizard(page), 4, 'Check what will be made');
    release();
    await expectStep(wizard(page), 5, 'Address reserved');
    await expect(wizard(page).locator('.ip-facts')).toContainText('10.0.42.0/24');
    await page.waitForTimeout(400);
    await expectStep(wizard(page), 5, 'Address reserved');
    expect(posts.map((p) => p.dry)).toEqual([true, false]);
    await follow(page, linkTo(HQ, DESKS));
    await picked(page, HQ, DESKS);
  } finally { release(); }
});

for (const [how, bad] of [['fails and is asked again', { status: 503, json: { error: 'upstream failed' } }], ['answers that Infoblox did not', { json: { availability: 'error', reason: 'Infoblox did not answer. Try again in a moment.', rows: [] } }]] as const)
test(`14: a link whose lookup ${how} is not called missing, and the later answer is used`, async ({ page }) => {
  await world(page);
  let up = false;
  await page.route('**/api/item/network?**', (r) => r.fulfill(up ? { json: { availability: 'ok', rows: [{ id: PRINTERS, address: '10.0.42.0', cidr: 24, space: BRANCH }] } } : bad as object));
  const box = await open(page, '&network=10.0.42.0%2F24');
  await expect(box.getByText('Could not check where the link points, so nothing is picked yet.')).toBeVisible();
  await expect(box.getByText('could not be found in this account')).toHaveCount(0);
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  up = true;
  if (!('status' in bad)) await button(box, 'Check the link again').click();
  await expect(chosen(box, 'Network')).toHaveAttribute('data-value', PRINTERS, { timeout: 20_000 });
  await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
  await expect(box.getByText('Could not check where the link points')).toHaveCount(0);
});

test('14: a link to a range that is in two IP spaces says so and leaves the pick to the person', async ({ page }) => {
  await world(page);
  await page.route('**/api/item/network?**', (r) => r.fulfill({ json: { availability: 'ok', rows: [{ id: PRINTERS, space: BRANCH }, { id: 'ipam/subnet/hq-printers', space: HQ }] } }));
  const box = await open(page, '&network=10.0.42.0%2F24');
  await expect(box.getByText('The network in the link is in more than one IP space. Pick the IP space, then the network.')).toBeVisible();
  await expect(box.getByText('could not be found')).toHaveCount(0);
  await expect(chosen(box, 'IP space')).toHaveCount(0);
});

// ---------- 15: the review and the result ----------
test('15: a check that finds none, one or two of three addresses says so and offers nothing to press', async ({ page }) => {
  let left = 0;
  const posts = await world(page, { reply: (b) => ({ ...answer(b), would_allocate: b.count, addresses: answer(b).addresses.slice(0, b.subnet_id === PRINTERS ? left : 9) }) });
  const box = await device(page);
  await setCount(box, '3');
  for (const [free, words] of [[0, 'This network has no free address. Nothing was reserved.'], [1, 'Only 1 of the 3 addresses you asked for is free in this network. Nothing was reserved.'], [2, 'Only 2 of the 3 addresses you asked for are free in this network. Nothing was reserved.']] as const) await test.step(`${free} left`, async () => {
    left = free;
    await nextStep(box, 3, 'Name the device');
    await check(box);
    await expect(box.getByText(words)).toBeVisible();
    await expect(box.locator('.wizard-nav').getByRole('button', { name: /^Reserve/ })).toHaveCount(0);
    await expect(box.locator('[data-write-preview]')).toHaveCount(0);
    await expect(box.getByText(/Run this from/)).toHaveCount(0);
    await expect(button(box, 'Change how many')).toHaveCount(left ? 1 : 0);
    await button(box, 'Pick another network').click();
    await expectStep(box, 1, 'Choose a network');
    await pickIn(box, 'Network', DESKS);
    await expectStep(box, 2, 'How many addresses?');
    await nextStep(box, 3, 'Name the device');
    await check(box);
    await expect(button(box.locator('.wizard-nav'), 'Reserve 3 IPs')).toBeEnabled();
    // Back to the network with too few, for the next number.
    await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button').nth(0).click();
    await expectStep(box, 1, 'Choose a network');
    await pickIn(box, 'Network', PRINTERS);
    await expectStep(box, 2, 'How many addresses?');
  });
  expect(live(posts)).toEqual([]);
});

test('15: a name that Infoblox refused or left unclear is not listed in the result', async ({ page }) => {
  let note = '';
  await world(page, { reply: (b) => (b.dry ? answer(b) : { ok: true, addresses: [{ address: '10.0.42.7' }], warning: `the address is reserved, but the name "printer-3" ${note}. Check it under Create or edit an item` }) });
  for (const next of ['could not be set on 1 of them', 'may or may not have been set on 1 of them']) await test.step(next, async () => {
    note = next;
    const box = await device(page);
    await finishJob(box);
    await expect(box.locator('.wizard-body').getByRole('status')).toContainText(note);
    await expect(box.locator('.ip-facts dt')).toHaveText(['Network', 'IP space']);
    await another(page);
  });
});

// ---------- 17: a change that was sent and has no clear answer ----------
const DOUBT = 'The last try may have worked. Check before you make it again.';
async function stopped(box: Locator) {
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  for (const name of ['Next', 'Preview', 'Reserve an IP']) await expect(button(box.locator('.wizard-nav'), name)).toHaveCount(0);
}
for (const when of ['during the send', 'after an unclear answer'] as const) test(`17: a reload ${when} never offers the address again, in any form or tab, until Start another`, async ({ page, context }) => {
  const posts = await world(page);
  let sent = 0;
  await page.route('**/api/selfservice/allocate', (r) => { if (r.request().postDataJSON().dry) return r.fallback(); sent++; return when === 'during the send' ? new Promise(() => {}) : r.abort(); });
  const box = await device(page);
  await check(box);
  const other = await context.newPage();
  const otherPosts = await world(other);
  const otherBox = await device(other);
  await check(otherBox);
  await expect(reserve(otherBox)).toBeEnabled();
  await reserve(box).click();
  await expect.poll(() => sent).toBe(1);
  if (when !== 'during the send') await stopped(box);
  await stopped(otherBox);
  await page.reload();
  await stopped(box);
  await page.goto('/#automate?job=ip&more=1');
  const form = page.locator('[data-automate-job="ip"]');
  await expect(form.locator('[data-job-stop]')).toContainText(DOUBT);
  await expect(button(form, 'Preview')).toHaveCount(0);
  await page.goto('/#automate?job=ip');
  await button(box.locator('.wizard-nav'), 'Start another').click();
  await expectStep(box, 1, 'Choose a network');
  await expect(box.getByText(DOUBT)).toHaveCount(0);
  expect([sent, live(posts).length, live(otherPosts).length]).toEqual([1, 0, 0]);
});

// ---------- 16: the pick ----------
test('16: a picked space that leaves the list voids the review, is named, and is not swapped for the usual one', async ({ page }) => {
  const usual = { ...SPACES[0], yours: true, reason: 'You built here Dec 2' };
  const posts = await world(page);
  let spaces = [usual, SPACES[1]];
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces } }));
  const box = await device(page);
  await check(box);
  await expect(reserve(box)).toBeEnabled();
  spaces = [usual];
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expectStep(box, 1, 'Choose a network');
  await expect(box.getByText('Branch offices is no longer in this account’s list of IP spaces. Pick another one.')).toBeVisible();
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  await expect(button(box, 'Next')).toBeDisabled();
  await pickNetwork(box, HQ, DESKS);
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await check(box);
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  expect(posts.map((p) => [p.dry, p.subnet_id])).toEqual([[true, PRINTERS], [true, DESKS], [false, DESKS]]);
});

test('16: the second click of a double-click on a network presses nothing on the next question', async ({ page }) => {
  await world(page);
  const box = await open(page);
  await pickIn(box, 'IP space', BRANCH);
  await pickIn(box, 'Network', PRINTERS);
  await expectStep(box, 3, 'Name the device');
  const spot = (await button(box, 'Change how many').boundingBox())!;
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(300);
  await expectStep(box, 3, 'Name the device');
  // The next press counts again.
  await button(box, 'Change how many').click();
  await expectStep(box, 2, 'How many addresses?');
});

for (const n of [2, 7]) test(`16: with ${n} networks, any network with room can be chosen again`, async ({ page }) => {
  const networks = Array.from({ length: n }, (_, i) => ({ id: `ipam/subnet/${i}`, address: `10.7.${i}.0`, cidr: 24, name: `floor-${i}`, utilization: { free: 10 + i } }));
  const posts = await world(page, { networks });
  const box = await open(page);
  await pickIn(box, 'IP space', BRANCH);
  await pickIn(box, 'Network', 'ipam/subnet/0');
  await expectStep(box, 3, 'Name the device');
  await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button').nth(0).click();
  await expectStep(box, 1, 'Choose a network');
  const group = box.getByRole('group', { name: 'Network', exact: true });
  if (n === 7) { await group.getByRole('combobox').click(); await page.getByRole('option', { name: `Any network with room (now 10.7.${n - 1}.0/24)`, exact: true }).click(); }
  else await group.getByRole('button', { name: /Any network with room/ }).click();
  await expectStep(box, 3, 'Name the device');
  await check(box);
  await expect(reserve(box)).toBeEnabled();
  expect(posts.map((p) => p.subnet_id)).toEqual([`ipam/subnet/${n - 1}`]);
});

// ---------- 9: presses ----------
// The counter of mockups/new-look/zz-tasks.spec.ts: a press is 1, typing in one box is 1.
class Counter {
  presses = 0;
  async click(target: Locator) { await target.click(); this.presses++; }
  async type(target: Locator, text: string) { await target.fill(text); this.presses++; }
}
const finish = async (c: Counter, box: Locator) => {
  await c.type(field(box, 'Name (optional)'), 'printer-3');
  await c.type(field(box, 'Device MAC address'), MAC);
  await c.click(button(box, 'Preview'));
  await expect(box.locator('[data-write-line="take"]')).toBeVisible();
  await c.click(reserve(box));
  await expect(box.locator('.ip-got')).toBeVisible();
};
test('9: an address for a printer takes seven presses from Overview, on a computer and on a phone', async ({ page }) => {
  await world(page);
  for (const [width, height] of [[1440, 900], [390, 844]]) await test.step(`${width}px`, async () => {
    await page.setViewportSize({ width, height });
    await page.goto('/#overview');
    await expect(page.locator('main h1').first()).toHaveText('Overview');
    const c = new Counter();
    await c.click(page.getByRole('navigation', { name: 'Start a job' }).getByRole('link', { name: 'Reserve an IP', exact: true }));
    const box = wizard(page);
    await expectStep(box, 1, 'Choose a network');
    await c.click(box.getByRole('button', { name: /Branch offices/ }));
    await c.click(box.getByRole('button', { name: /printers/ }));
    await expectStep(box, 3, 'Name the device');
    // One address was not asked about, and can still be changed.
    await expect(box.getByText('1 address from 10.0.42.0/24')).toBeVisible();
    await expect(button(box, 'Change how many')).toBeVisible();
    await finish(c, box);
    await expect(box.locator('.ip-got')).toHaveText('10.0.42.7');
    await expect(box.getByRole('heading', { name: 'What to do next' })).toBeVisible();
    await expect(box.getByRole('link', { name: 'Open history' })).toHaveAttribute('href', '#made');
    expect(c.presses).toBe(7);
  });
});

test('9: the shortcut on a network opens the job with that network picked, in ten presses from Overview', async ({ page }) => {
  await world(page, { spaces: [SPACES[0], { id: 'ipam/ip_space/baseline-1', name: 'Baseline Space', yours: false }],
    networks: [{ id: 'ipam/subnet/baseline-3', address: '10.30.0.0', cidr: 24, name: 'baseline-net-c', utilization: { free: 5 } }] });
  await page.goto('/#overview');
  const c = new Counter();
  // The menu's groups start closed, so opening Investigate is a press of its own.
  await c.click(page.locator('nav[data-job-rail]').getByRole('button', { name: 'Investigate pages', exact: true }));
  await c.click(page.locator('nav[data-job-rail]').getByRole('link', { name: 'Networks and DHCP', exact: true }));
  await c.click(page.locator('.net-list [data-ev-row]', { hasText: '10.30.0.0' }));
  await c.click(page.locator('.net-list .ev-detail').getByRole('link', { name: 'Reserve an IP', exact: true }));
  const box = wizard(page);
  await expect(chosen(box, 'Network')).toHaveAttribute('data-value', 'ipam/subnet/baseline-3');
  await c.click(button(box, 'Next'));
  await expectStep(box, 2, 'How many addresses?');
  await c.click(button(box, 'Next'));
  await expectStep(box, 3, 'Name the device');
  await finish(c, box);
  // It was 12 before the new look.
  expect(c.presses).toBe(10);
});

// ---------- 10: keyboard ----------
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `ipam/ip_space/${i}`, name: `Site ${String(i).padStart(3, '0')}`, yours: false, reason: '' }));
test('10: six spaces are cards, and seven are one box to search', async ({ page }) => {
  await world(page, { spaces: many(6) });
  let box = await open(page);
  const group = () => box.getByRole('group', { name: 'IP space', exact: true });
  await expect(group().getByRole('button')).toHaveCount(6);
  await expect(group().getByRole('combobox')).toHaveCount(0);
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: many(7) } }));
  await page.reload();
  box = wizard(page);
  await expect(group().getByRole('combobox')).toHaveCount(1);
  await expect(group().getByRole('button')).toHaveCount(0);
});

test('10: cards work from the keyboard: arrows move, Escape goes back to the pick, Enter picks and focus follows', async ({ page }) => {
  const posts = await world(page);
  const box = await open(page);
  await expect(box.getByRole('heading', { name: 'Choose a network', exact: true })).toBeFocused();
  const space = (name: RegExp) => box.getByRole('group', { name: 'IP space', exact: true }).getByRole('button', { name });
  await expect(space(/Head office/)).toBeVisible();
  for (let i = 0; i < 12 && !await space(/Head office/).evaluate((el) => el === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(space(/Head office/)).toBeFocused();
  expect(await space(/Head office/).evaluate((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; })).toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect(space(/Branch offices/)).toBeFocused();
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(space(/Branch offices/)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(space(/Head office/)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(space(/Branch offices/)).toBeFocused();
  await expect(box.getByRole('button', { name: /printers/ })).toBeVisible(); // the networks of that space have come
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await expect(box.getByRole('button', { name: /printers/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expectStep(box, 3, 'Name the device');
  await expect(box.getByRole('heading', { name: 'Name the device', exact: true })).toBeFocused();
  await field(box, 'Name (optional)').press('Enter');
  expect(posts).toEqual([]);
  await check(box);
  await reserve(box).press('Enter');
  await expect(box.getByRole('heading', { name: 'Address reserved', exact: true })).toBeFocused();
  await expect(box.locator('.wizard-body').getByRole('status')).toHaveText('Done. 10.0.42.7 is yours.');
});

test('10: in a long list typing finds a network past the first rows, Enter picks it, Escape keeps the pick, and nothing is sent', async ({ page }) => {
  const networks = Array.from({ length: 120 }, (_, i) => ({ id: `ipam/subnet/${i}`, address: `10.7.${i}.0`, cidr: 24, name: `floor-${i}`, utilization: { free: 9 } }));
  const posts = await world(page, { spaces: many(9), networks });
  const box = await open(page);
  const space = box.getByRole('combobox', { name: 'IP space' });
  await space.focus();
  await page.keyboard.type('site 008');
  await page.keyboard.press('Enter');
  await expect(space).toHaveValue('Site 008');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(space).toHaveValue('Site 008');
  const net = box.getByRole('combobox', { name: 'Network' });
  await net.focus();
  await page.keyboard.type('floor-117');
  await page.keyboard.press('Enter');
  await expectStep(box, 3, 'Name the device');
  await expect(box.getByText('1 address from 10.7.117.0/24')).toBeVisible();
  expect(posts).toEqual([]);
});

// ---------- 11 and 12: ways in, details and recovery ----------
test('11: Make a change still asks what to do, and its Reserve an IP opens the network question', async ({ page }) => {
  await world(page);
  await page.goto('/#automate');
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await box.getByRole('radio', { name: 'Create a network', exact: true }).click();
  await expectStep(wizard(page), 1, 'Choose an address block');
  await page.goto('/#automate?job=dns&step=1');
  await expectStep(wizard(page), 1, 'What do you want to do');
  await wizard(page).getByRole('radio', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(wizard(page), 1, 'Choose a network');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog');
  await search.getByRole('combobox').fill('get an address');
  await search.getByRole('option', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(wizard(page), 1, 'Choose a network');
});

test('12: a plain address offers its recipes, one locked to a device does not, and the finished job is read again', async ({ page }) => {
  await world(page, { reply: (b) => ({ ...answer(b), checked: { networks: 2, age_seconds: 5 }, skipped: [{ candidate: '10.0.42.6', reason: 'already used' }], warnings: [{ candidate: '10.0.42.7', object: 'host', space: 'Head office' }] }) });
  let runs = 0;
  await page.route('**/api/desk/runs*', (r) => { runs++; return r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }); });
  const box = await device(page);
  await check(box);
  const review = box.locator('[data-write-preview]');
  await expect(review).toContainText('Skipped 10.0.42.6 because already used.');
  await expect(review).toContainText('Also used in another IP space');
  for (const tool of ['Ansible', 'Terraform']) await expect(box.getByText(`Run this from ${tool} instead`)).toBeVisible();
  await button(box, 'Change the form').click();
  await field(box, 'Device MAC address').fill(MAC);
  await check(box);
  await expect(reserve(box)).toBeEnabled();
  await expect(box.getByText(/Run this from/)).toHaveCount(0);
  const before = runs;
  await reserve(box).click();
  await expectStep(box, 5, 'Address reserved');
  await expect.poll(() => runs).toBeGreaterThan(before);
});

// ---------- 13: how it looks ----------
// Pictures for the reviewer: LOOK_09A_PICTURES=<folder>, LOOK_09A_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_09A_PICTURES;
const MOCKUP = process.env.LOOK_09A_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
const LOW = (root: Element) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const behind = (el: Element | null): number[] => { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === 255) return c; el = el.parentElement; } return [255, 255, 255]; };
  return [...root.querySelectorAll<HTMLElement>('.wizard-body *')].filter((el) => el.offsetParent && !el.matches(':disabled, [aria-hidden=true]') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
    .flatMap((el) => { const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x); const ratio = (a + .05) / (b + .05); return ratio < 4.5 ? [`${el.className} "${el.textContent}" ${ratio.toFixed(2)}`] : []; });
};
for (const [on, sizes] of [['on a computer', [[1440, 900], [1000, 900]]], ['on a phone', [[390, 844]]]] as [string, [number, number][]][]) {
  test(`13: every step fits, reads and keeps its buttons in one place ${on}, in light and dark`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page);
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    const view = (name: string) => page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name, exact: true });
    const spots: Record<string, number[][]> = {};
    const look = (step: number, next: string) => eachLook(page, sizes, async (width, _height, theme) => {
      const box = wizard(page);
      const foot = box.locator('.wizard-nav');
      const right = foot.getByRole(step === 5 ? 'link' : 'button', { name: next, exact: true });
      await expect(right).toBeVisible();
      for (const n of await box.locator('.wizard-num').all()) await expect(n).toBeVisible();
      const list = (await box.getByRole('list', { name: 'Steps', exact: true }).boundingBox())!, q = (await box.locator('.wizard-question').boundingBox())!;
      if (width < 1440) expect(list.y + list.height).toBeLessThanOrEqual(q.y);
      const b = (await right.boundingBox())!;
      (spots[width] ??= []).push([Math.round(b.x + b.width), Math.round(b.y + await page.evaluate(() => scrollY))]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect(await box.evaluate(LOW), `${width}px in ${theme}`).toEqual([]);
      // A choice is a card with the house corners, not a pill.
      for (const card of await box.locator('.pick-cards button').all()) await expect(card).toHaveCSS('border-radius', '10px');
      // No word is cut off by its own box.
      expect(await box.locator('.wizard-body').evaluate((el) => [...el.querySelectorAll<HTMLElement>('button, dd, strong, p')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').map((n) => n.textContent))).toEqual([]);
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); scrollTo(0, 0); });
        for (const to of ['Advanced', 'Novice']) {
          await view(to).evaluate((el: HTMLElement) => el.click());
          await expect(view(to)).toHaveAttribute('aria-pressed', 'true');
          await page.screenshot({ path: `${PICTURES}/ip-${step}-${width}-${theme}${to === 'Novice' ? '' : '-advanced'}-app.png`, fullPage: true });
        }
      }
      // The address about to be reserved is in view beside its button, unscrolled.
      if (step === 4) expect(await box.locator('.ip-offer').evaluate((el) => el.closest('.wizard-question')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom)).toBeGreaterThan(0);
      // What to do next and how to undo it are on screen without a scroll inside the question.
      if (step === 5 && width === 1440) expect(await box.locator('.wizard-question').evaluate((el) => el.querySelector('a[href="#made"]')!.closest('.ip-next')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
    });
    const box = await open(page);
    await pickIn(box, 'IP space', BRANCH);
    await expect(box.getByRole('group', { name: 'Network', exact: true })).toBeVisible();
    await look(1, 'Next');
    await pickIn(box, 'Network', PRINTERS);
    await expectStep(box, 3, 'Name the device');
    await button(box, 'Change how many').click();
    await expectStep(box, 2, 'How many addresses?');
    await look(2, 'Next');
    await nextStep(box, 3, 'Name the device');
    await field(box, 'Name (optional)').fill('printer-3');
    await field(box, 'Device MAC address').fill(MAC);
    await look(3, 'Preview');
    await check(box);
    await expect(reserve(box)).toBeEnabled();
    await look(4, 'Reserve an IP');
    await reserve(box).click();
    await expectStep(box, 5, 'Address reserved');
    await look(5, 'Overview');
    for (const [width] of sizes) {
      expect(spots[width]).toHaveLength(10);
      if (width > 390) for (const spot of spots[width]) expect(spot, `${width}px`).toEqual(spots[width][0]);
    }
    if (PICTURES && MOCKUP) {
      const mock = await context.newPage();
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const [width, height] of sizes) for (const theme of ['light', 'dark']) for (const step of [1, 2, 3, 4, 5]) {
        await mock.setViewportSize({ width, height });
        await mock.goto(`http://mockup.test/?screen=wizard&job=ip&step=${step}&mode=novice&theme=${theme}&access=write`);
        await mock.screenshot({ path: `${PICTURES}/ip-${step}-${width}-${theme}-mockup.png`, fullPage: true });
      }
      await mock.close();
    }
  });
}

test('13: at 200% zoom on a touch screen nothing scrolls sideways and every target is 44px', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 720, height: 450 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    await world(page);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      const small = await wizard(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>('.wizard-body button, .wizard-body input:not([type=checkbox]), .wizard-body summary, .wizard-body label.ip-tick, .wizard-nav button')].filter((n) => n.offsetParent && n.getBoundingClientRect().height < 43.5).map((n) => `${n.textContent || n.getAttribute('aria-label')} ${n.getBoundingClientRect().height}`));
      expect(small).toEqual([]);
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().duration) > 50).length)).toBe(0);
    };
    const box = await open(page);
    await pickIn(box, 'IP space', BRANCH);
    await expect(box.getByRole('group', { name: 'Network', exact: true })).toBeVisible();
    await fits();
    await pickIn(box, 'Network', PRINTERS);
    await expectStep(box, 3, 'Name the device');
    await fits();
    await check(box);
    await expect(reserve(box)).toBeEnabled();
    await reserve(box).click();
    await expectStep(box, 5, 'Address reserved');
    await fits();
  } finally { await context.close(); }
});
