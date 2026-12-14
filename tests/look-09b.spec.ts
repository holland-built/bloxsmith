import { mkdirSync, readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, openMenuGroup } from './page-fixtures';
import { pickOption } from './pick-option';
import { chosen, eachLook, expectStep, NETWORK, nextStep, pickBlock, pickIn, pickTemplate, SITE, wizard } from './wizard-helpers';

// New look, step 9b: Build a site and Create a network, from the press that
// names them to what was really made. Numbers in the names are the checks in
// mockups/new-look/checks-9b.md. The request, the cloud sizes and the account
// refusal are also held by automate.spec.ts, wizard.spec.ts, look-08a.spec.ts
// and go/internal/server/desk_account_test.go.
test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const ACCOUNT = 'baseline-tenant/-';
const HQ = 'ipam/ip_space/hq';
const BRANCH = 'ipam/ip_space/branch';
const BLOCK = 'ipam/address_block/b';
const SMALL = 'amer/branch/small-office.yaml';
const LAB = 'emea/lab/site-lab.yaml';
type Body = { job: string; dry: boolean; account?: string; input: Record<string, unknown> };
type World = { spaces?: object[]; writable?: boolean; require_ref?: boolean; reply?: (b: Body) => object };

const SPACES = [
  { id: HQ, name: 'Head office', yours: false, reason: '900 addresses free' },
  { id: BRANCH, name: 'Branch offices', yours: false, reason: '700 addresses free' },
];
const SITE_PARTS = {
  subnets: [{ address: '10.0.50.0/24', name: 'dallas-users', id: '(dry-run)' }, { address: '10.0.51.0/24', name: 'dallas-voice', id: '(dry-run)' }],
  dhcp_ranges: [{ start: '10.0.50.20', end: '10.0.50.200', name: 'users' }], dns_zone_fqdn: 'dallas.example.', dns_zone_created: true, reverse_zones: [], hosts: [],
};
const SITE_MADE = [
  { id: 'ipam/subnet/1', kind: 'subnet', label: 'network 10.0.50.0/24, dallas-users', state: 'created' },
  { id: 'ipam/subnet/2', kind: 'subnet', label: 'network 10.0.51.0/24, dallas-voice', state: 'created' },
  { id: 'dns/auth_zone/1', kind: 'zone', label: 'zone dallas.example', state: 'created' },
];
const NET_MADE = [{ id: 'ipam/subnet/9', kind: 'subnet', label: '10.0.60.0/28', state: 'created' }];
const answer = (b: Body) => b.job === 'network'
  ? b.dry ? { ok: true, dry_run: true, account: ACCOUNT, would_create: { address: '10.0.60.0', cidr: b.input.cidr } } : { ok: true, run: { id: 'r1', objects: NET_MADE }, result: {} }
  : b.dry ? { ok: true, dry_run: true, account: ACCOUNT, ...SITE_PARTS } : { ok: true, run: { id: 'r2', objects: SITE_MADE }, result: SITE_PARTS };

/** Made-up data: two spaces, neither of them usual, so nothing is preselected. */
async function world(page: Page, w: World = {}) {
  const posts: Body[] = [];
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable: w.writable ?? true, require_ref: w.require_ref } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: w.spaces ?? SPACES } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.0.0.0', cidr: 16, name: 'branches' }, { id: 'ipam/address_block/c', address: '10.1.0.0', cidr: 16, name: 'labs' }] } }));
  await page.route('**/api/templates', (r) => r.fulfill({ json: [
    { name: SMALL, site: 'Small office', type: 'site', valid: true, region: 'amer', environment: 'branch' },
    { name: LAB, site: 'Lab', type: 'site', valid: true, region: 'emea', environment: 'lab' },
    { name: 'amer/branch/broken.yaml', site: 'Broken', type: 'site', valid: false }, { name: 'blocks/hub.yaml', type: 'block', valid: true }] }));
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: (w.reply ?? answer)(b) }); });
  return posts;
}
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const foot = (box: Locator, name: string) => button(box.locator('.wizard-nav'), name);
const check = (box: Locator) => nextStep(box, 4, 'Check what will be made');
const JOB = { network: { first: 'Choose an address block', apply: NETWORK, done: 'Network created' }, branch: { first: 'Choose an IP space', apply: SITE, done: 'Site built' } } as const;
type Id = keyof typeof JOB;
const open = async (page: Page, id: Id, query = '') => {
  await page.goto(`/#automate?job=${id}${query}`);
  await expectStep(wizard(page), 1, JOB[id].first);
  return wizard(page);
};
/** Through every question, to the last one before the preview. */
async function answers(page: Page, id: Id) {
  const box = await open(page, id);
  if (id === 'branch') { await pickTemplate(box, BRANCH, SMALL); await box.getByRole('textbox', { name: 'Site name' }).fill('dallas'); } else {
    await pickBlock(box, BRANCH, BLOCK);
    await nextStep(box, 3, 'Name the network');
    await box.getByRole('textbox', { name: 'Name (optional)' }).fill('lab');
  }
  return box;
}
const reviewed = async (page: Page, id: Id) => { const box = await answers(page, id); await check(box); await expect(foot(box, JOB[id].apply)).toBeEnabled(); return box; };
const part = (box: Locator, name: string) => box.locator('.build-part').filter({ has: box.page().getByRole('heading', { name, exact: true }) });
const IDS = ['network', 'branch'] as const;

/** From a result to the first question again, with nothing left of the old answers. */
const another = async (page: Page, id: Id) => { await foot(wizard(page), 'Start another').click(); await expectStep(wizard(page), 1, JOB[id].first); await expect(chosen(wizard(page), 'IP space')).toHaveCount(0); };
/** After Start another: the address names only the job, and the page has read it, so a link set next is a new one. */
const bare = async (page: Page, job: string) => {
  await expect(page).toHaveURL(new RegExp(`#automate\\?job=${job}$`));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};

// ---------- 1: the request ----------
const CODE = { None: undefined, AWS: 'aws', Azure: 'azure', 'Google Cloud': 'gcp' } as const;
async function sendsOnce(page: Page, posts: Body[], requests: { method: string; path: string; type?: string }[], id: Id, cloud: keyof typeof CODE) {
  posts.length = 0; requests.length = 0;
  const box = await answers(page, id);
  if (cloud !== 'None') {
    await foot(box, 'Back').click();
    await box.getByRole('radio', { name: cloud, exact: true }).check();
    await nextStep(box, 3, 'Name the network');
  }
  expect(posts).toEqual([]);
  await check(box);
  await expect(foot(box, JOB[id].apply)).toBeEnabled();
  const code = CODE[cloud];
  const input = id === 'branch' ? { space: BRANCH, space_name: 'Branch offices', template: SMALL, site: 'dallas' }
    : { space: BRANCH, block_id: BLOCK, cidr: 28, name: 'lab', ...(code ? { cloud: code } : {}) };
  expect(posts).toEqual([{ job: id, input, dry: true }]);
  if (id === 'branch') await expect(page.getByText(/tear down/i)).toHaveCount(0);
  await foot(box, JOB[id].apply).dblclick();
  await expectStep(box, 5, JOB[id].done);
  await page.waitForTimeout(300);
  // The account the preview was made for goes back with the build.
  expect(posts.slice(1)).toEqual([{ job: id, input, dry: false, account: ACCOUNT }]);
  const one = { method: 'POST', path: '/api/desk/run', type: 'application/json' };
  expect(requests.filter((r) => r.path.startsWith('/api/desk/'))).toEqual([one, one]);
  return box;
}
const listen = (page: Page) => {
  const requests: { method: string; path: string; type?: string }[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') { const u = new URL(r.url()); requests.push({ method: r.method(), path: u.pathname + u.search, type: r.headers()['content-type'] }); } });
  return requests;
};
test('1: a network, for each cloud or none, sends one preview and one build, with the body and headers it always sent, even on a double press', async ({ page }) => {
  const posts = await world(page), requests = listen(page);
  for (const cloud of ['None', 'AWS', 'Azure', 'Google Cloud'] as const) await test.step(cloud, async () => {
    await sendsOnce(page, posts, requests, 'network', cloud);
    await another(page, 'network');
  });
});
test('1, 3, 8: a site sends one preview and one build, then lists what was made, what to do next and how to undo it; tear down is only in the full form', async ({ page }) => {
  const posts = await world(page);
  const box = await sendsOnce(page, posts, listen(page), 'branch', 'None');
  await expect(part(box, 'Created').getByRole('listitem')).toHaveText(['Network 10.0.50.0/24, dallas-users', 'Network 10.0.51.0/24, dallas-voice', 'Zone dallas.example']);
  for (const none of ['Skipped', 'May be left behind']) await expect(part(box, none)).toHaveCount(0);
  await expect(box.getByRole('heading', { name: 'How to undo this job' })).toBeVisible();
  await expect(box.getByRole('link', { name: 'Open history' })).toHaveAttribute('href', '#made');
  await expect(page.getByText(/tear down/i)).toHaveCount(0);
  await page.goto('/#automate?job=branch&more=1');
  await expect(page.locator('[data-provision-page]').getByText(/tear down/i).first()).toBeVisible();
});

// ---------- 2: the account ----------
for (const id of IDS) test(`2: ${id}: an account switched after the preview is refused with the reason, and only a fresh preview can build`, async ({ page }) => {
  const why = 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.';
  const posts = await world(page);
  let refuse = true;
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry || !refuse) return r.fallback(); posts.push(b); refuse = false; return r.fulfill({ status: 409, json: { ok: false, error: why } }); });
  const box = await reviewed(page, id);
  await foot(box, JOB[id].apply).click();
  await expect(box.getByRole('alert')).toHaveText(why);
  await expectStep(box, 4, 'Check what will be made');
  await expect(foot(box, JOB[id].apply)).toHaveCount(0);
  await expect(box.getByText('May be left behind')).toHaveCount(0);
  await foot(box, 'Preview').click();
  await foot(box, JOB[id].apply).click();
  await expectStep(box, 5, JOB[id].done);
  expect(posts.map((p) => p.dry)).toEqual([true, false, true, false]);
});

// ---------- 3: the result ----------
test('3: a site built in part, or with hosts that were there already, says so in its heading, with what was skipped and why; a large one fits', async ({ page }) => {
  let reply: World['reply'];
  await world(page, { reply: (b) => reply!(b) });
  await test.step('built in part', async () => {
    const result = { ...SITE_PARTS, dns_zone_created: false, dhcp_ranges_skipped: [{ name: 'voice', start: '10.0.51.20', end: '10.0.51.250', reason: 'the network is too small for it' }] };
    reply = (b) => b.dry ? { ...answer(b), dhcp_ranges_skipped: result.dhcp_ranges_skipped } : { ok: true, run: { objects: SITE_MADE.slice(0, 2), note: 'Infoblox did not return an ID for one host, so it cannot be removed from here.' }, result };
    const box = await reviewed(page, 'branch');
    await expect(part(box, 'Will be skipped')).toContainText('voice (10.0.51.20 to 10.0.51.250): the network is too small for it.');
    await foot(box, SITE).click();
    await expectStep(box, 5, 'Site built, but check it');
    await expect(part(box, 'Created').getByRole('listitem')).toHaveCount(2);
    await expect(part(box, 'Skipped').getByRole('listitem')).toHaveText(['voice (10.0.51.20 to 10.0.51.250): the network is too small for it.', 'Zone dallas.example was already there, so it was kept.']);
    await expect(box.getByText('Infoblox did not return an ID for one host')).toBeVisible();
    await another(page, 'branch');
  });
  await test.step('hosts that were there already or never came are named', async () => {
    const at = (fqdn: string, id: string) => ({ fqdn, id, ip: '10.0.50.10' });
    reply = (b) => b.dry ? { ...answer(b), hosts: ['web', 'dns', 'ntp'].map((n) => at(`${n}.dallas.example`, '(dry-run)')) }
      : { ok: true, run: { objects: SITE_MADE }, result: { ...SITE_PARTS, hosts: [at('web.dallas.example', 'ipam/host/1'), at('dns.dallas.example', '(exists)')] } };
    const box = await reviewed(page, 'branch');
    await foot(box, SITE).click();
    await expectStep(box, 5, 'Site built, but check it');
    await expect(part(box, 'Skipped').getByRole('listitem')).toHaveText(['Host dns.dallas.example was already there, so it was not made again.', 'Host ntp.dallas.example was in the preview but was not made.']);
    await another(page, 'branch');
  });
  await test.step('12: what to do next and how to undo a large site are on screen at 1440px without a scroll', async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ id: `ipam/subnet/${i}`, kind: 'subnet', label: `network 10.0.${50 + i}.0/24, dallas-${i}`, state: 'created' }));
    reply = (b) => (b.dry ? answer(b) : { ok: true, run: { id: 'r2', objects: many }, result: SITE_PARTS });
    const box = await reviewed(page, 'branch');
    await foot(box, SITE).click();
    await expectStep(box, 5, 'Site built');
    const q = (await box.locator('.wizard-question').boundingBox())!;
    const cards = await box.locator('.ip-next').all();
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const c = (await card.boundingBox())!;
      expect(c.y).toBeGreaterThanOrEqual(q.y);
      expect(c.y + c.height).toBeLessThanOrEqual(q.y + q.height);
      expect(c.y + c.height).toBeLessThanOrEqual(900);
    }
    await expect(box.getByText('Network 10.0.63.0/24, dallas-13')).toHaveCount(1);
  });
});
test('3: a network whose held address is not certain, or at another address than the preview offered, says to check', async ({ page }) => {
  let live: object = { ok: true, run: { objects: [...NET_MADE, { kind: 'address', label: '10.0.60.1', state: 'error' }], note: 'One address may not be held back.' }, result: {} };
  await world(page, { reply: (b) => b.dry ? answer(b) : live });
  let box = await reviewed(page, 'network');
  await foot(box, NETWORK).click();
  await expectStep(box, 5, 'Network created, but check it');
  await expect(part(box, 'Created').getByRole('listitem')).toHaveText(['10.0.60.0/28']);
  await expect(part(box, 'May be left behind').getByRole('listitem')).toHaveText(['10.0.60.1']);
  await another(page, 'network');
  live = { ok: true, run: { objects: [{ ...NET_MADE[0], label: '10.0.61.0/28, lab' }] }, result: { ok: true, subnet: { id: 'ipam/subnet/9', address: '10.0.61.0', cidr: 28 } } };
  box = await reviewed(page, 'network');
  await foot(box, NETWORK).click();
  await expectStep(box, 5, 'Network created, but check it');
  await expect(box.getByText('The preview offered 10.0.60.0/28. Infoblox gave 10.0.61.0/28 instead.')).toBeVisible();
});
// A failed site is a 502 whose reply carries its own clean-up report (go/internal/server/desk_site.go, desk.go).
const failed = (error: string, rollback: object, run: object = {}) => ({ status: 502, json: { ok: false, error, run: { id: 'r3', status: 'failed', objects: [], ...run }, result: { ok: false, error, rollback: { attempted: 0, deleted: 0, residual: [], ...rollback } } } });
const REFUSED = 'Failed to create network dallas-voice: status 400 map[error:[map[message:The block is full.]]]';
const NO_ANSWER = 'No clear answer to create host web (status 502), so it may or may not have happened. Check it under Create or edit an item before trying again';
const NOTE = 'Cleanup removed 2 object(s) it had created. The last create got no clear answer, so it may exist. Check it under Create or edit an item before trying again.';
const NOT_SAVED = (labels: string) => `The change was made (${labels}) but Bloxsmith could not save its record, so it cannot be removed from here: write runs.json: no space left on device`;
const CLEANED = 'Everything it had made was taken out again.', UNDO = 'Check it under Undo a job', BY_HAND = 'Check it under Create or edit an item', NOBODY = /did not get an answer/;
const DOUBT = 'The last try may have worked. Check before you make it again.';
/** A change in doubt: the warning, and Start another in place of Next, Preview and Build. */
async function stopped(box: Locator, id: Id) {
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  await expect(foot(box, 'Start another')).toBeEnabled();
  for (const name of ['Next', 'Preview', JOB[id].apply]) await expect(foot(box, name)).toHaveCount(0);
}
const FAILED: [string, object | null, (string | RegExp)[], (string | RegExp)[], boolean][] = [
  ['a failed clean-up', failed(REFUSED, { outcome: 'incomplete', attempted: 2, deleted: 0, residual: [{ id: 'ipam/subnet/1' }, { label: 'zone dallas.example' }] }, { objects: [SITE_MADE[0]], note: 'Some parts could not be taken out again.' }),
    [REFUSED, 'May be left behind', 'Network 10.0.50.0/24, dallas-users', 'Zone dallas.example', 'Some parts could not be taken out again.', UNDO], [CLEANED, NOBODY], false],
  ['a full clean-up', failed(REFUSED, { outcome: 'complete', attempted: 1, deleted: 1 }), [REFUSED, CLEANED], ['May be left behind', UNDO, NOBODY], false],
  ['a site that made nothing', failed('IP space not found: Branch offices', { outcome: 'not_needed' }), ['IP space not found: Branch offices'], ['May be left behind', CLEANED, UNDO, NOBODY], false],
  ['a last part with no clear answer', failed(NO_ANSWER, { outcome: 'unknown', attempted: 2, deleted: 2, note: NOTE }), [NO_ANSWER, NOTE, BY_HAND], [CLEANED, UNDO], true],
  ['a clean-up that was not recorded', { status: 500, json: { ok: false, error: NOT_SAVED('10.0.50.0/24'), result: { ok: false, error: REFUSED, rollback: { outcome: 'incomplete', attempted: 1, deleted: 0, residual: [{ kind: 'subnet', id: 'ipam/subnet/1', label: '10.0.50.0/24' }] } } } },
    [REFUSED, 'May be left behind', '10.0.50.0/24', BY_HAND], [CLEANED, UNDO, 'The change was made'], false],
  ['a cut connection', null, [/may or may not have happened/, UNDO], [CLEANED], true],
  ['an answer cut short', { status: 200, body: '{"ok":tr', contentType: 'application/json' }, [/may or may not have happened/, UNDO], [CLEANED], true],
];
for (const doubt of [false, true]) test(`3: a build that failed ${doubt ? 'with no clear answer' : 'and says how it ended'} is never called built, and says what is known`, async ({ page }) => {
  await world(page);
  let sent = 0, reply: object | null = null;
  await page.route('**/api/desk/run', (r) => { if (r.request().postDataJSON().dry) return r.fallback(); sent++; return reply ? r.fulfill(reply) : r.abort(); });
  const box = await reviewed(page, 'branch');
  for (const [what, answered, says, never, unclear] of FAILED.filter((f) => f[4] === doubt)) await test.step(what, async () => {
    reply = answered; sent = 0;
    await foot(box, SITE).click();
    for (const text of says) await expect(box.getByText(text).first()).toBeVisible();
    for (const text of [...never, 'Site built', 'is built']) await expect(box.getByText(text)).toHaveCount(0);
    await expectStep(box, 4, 'Check what will be made');
    await expect(foot(box, SITE)).toHaveCount(0);
    expect(sent).toBe(1);
    // What may already be made is never offered again until Start another, also after a reload.
    if (unclear) {
      await stopped(box, 'branch');
      await page.reload();
      await stopped(box, 'branch');
      expect(sent).toBe(1);
      await another(page, 'branch');
      await reviewed(page, 'branch');
      return;
    }
    await expect(box.getByText(DOUBT)).toHaveCount(0);
    // A new preview is a new start: the old failure leaves with it.
    await foot(box, 'Preview').click();
    await expect(foot(box, SITE)).toBeEnabled();
    await expect(box.getByText('May be left behind')).toHaveCount(0);
    await expect(box.getByText(DOUBT)).toHaveCount(0);
    expect(sent).toBe(1);
  });
});
const LOST = {
  network: { ok: false, error: NOT_SAVED('10.0.60.0/28, lab'), result: { ok: true, subnet: { id: 'ipam/subnet/9', address: '10.0.60.0', cidr: 28, name: 'lab' } } },
  branch: { ok: false, error: NOT_SAVED('network 10.0.50.0/24, dallas-users'), result: { ok: true, ...SITE_PARTS, subnets: SITE_PARTS.subnets.map((n, i) => ({ ...n, id: `ipam/subnet/${i + 1}` })) } },
};
for (const id of IDS) test(`7: ${id}: one that was made but not recorded is sent once, through a double press and then Back, a reload or Start another`, async ({ page }) => {
  const posts = await world(page);
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fallback(); posts.push(b); return r.fulfill({ status: 500, json: LOST[id] }); });
  for (const then of ['Back', 'a reload', 'Start another'] as const) await test.step(then, async () => {
    posts.length = 0;
    const box = await reviewed(page, id);
    await foot(box, JOB[id].apply).dblclick();
    await expectStep(box, 5, `${JOB[id].done}, but check it`);
    await expect(box.getByText(LOST[id].error)).toBeVisible();
    await expect(part(box, 'Created').getByRole('listitem').first()).toHaveText(id === 'network' ? 'Network 10.0.60.0/28, lab' : 'Network 10.0.50.0/24, dallas-users');
    await expect(box.locator('a[href="#made"]')).toHaveCount(0);
    await expect(box.getByRole('link', { name: 'Open Create or edit an item' })).toHaveAttribute('href', '#automate?job=edit');
    if (then === 'Back') await page.goBack(); else if (then === 'a reload') await page.reload(); else await foot(box, then).click();
    await expectStep(wizard(page), 1, JOB[id].first);
    // Nothing of the old answers is left to send again.
    await expect(chosen(box, 'IP space')).toHaveCount(0);
    await expect(foot(box, 'Next')).toBeDisabled();
    expect(posts.map((p) => p.dry)).toEqual([true, false]);
  });
});
test('7: Build a demo that was made but not recorded says so, with no way back through History', async ({ page }) => {
  const posts = await world(page);
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fallback(); posts.push(b); return r.fulfill({ status: 500, json: LOST.branch }); });
  await page.goto('/#automate?job=demo');
  const box = wizard(page);
  await expectStep(box, 2, 'Where');
  await pickOption(box.getByRole('combobox', { name: 'IP space' }), { value: BRANCH });
  await nextStep(box, 3, 'Details');
  await box.getByRole('textbox', { name: 'Customer or call name' }).fill('acme');
  await check(box);
  await foot(box, 'Build it').dblclick();
  await expectStep(box, 5, 'Built');
  await expect(box.getByText(LOST.branch.error)).toBeVisible();
  await expect(box.locator('a[href="#made"]')).toHaveCount(0);
  await expect(box.getByRole('link', { name: 'Open Create or edit an item' })).toBeVisible();
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

// ---------- a change that was sent and has no clear answer ----------
/** Live posts held until let go, so the page can be left while one is on its way. */
async function held(page: Page, posts: Body[]) {
  let letGo = (_made: boolean) => {};
  const until = new Promise<boolean>((done) => { letGo = done; });
  await page.route('**/api/desk/run', async (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fallback();
    posts.push(b);
    if (await until) await r.fulfill({ json: answer(b) }).catch(() => {}); else await r.abort().catch(() => {});
  });
  return letGo;
}
const live = (posts: Body[]) => posts.filter((p) => !p.dry).length;
for (const id of IDS) test(`13: ${id}: a reload during the send never offers it again, until Start another`, async ({ page }) => {
  const posts = await world(page);
  await held(page, posts);
  const box = await reviewed(page, id);
  await foot(box, JOB[id].apply).click();
  await expect.poll(() => live(posts)).toBe(1);
  await page.reload();
  await stopped(box, id);
  // Neither another step, nor a fresh visit, nor the full form gets past it.
  await page.goto('/#overview');
  await page.goto(`/#automate?job=${id}`);
  await stopped(box, id);
  await page.goto(`/#automate?job=${id}&more=1`);
  const form = page.locator(`[data-automate-job="${id}"]`);
  await expect(form.locator('[data-job-stop]:visible')).toContainText(DOUBT);
  await expect(form.locator('[data-panel-id$="-request"]').getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
  await page.goto(`/#automate?job=${id}`);
  await foot(box, 'Start another').click();
  await expectStep(box, 1, JOB[id].first);
  await expect(box.getByText(DOUBT)).toHaveCount(0);
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  expect([posts.length, live(posts)]).toEqual([2, 1]);
});
test('13: another job opened during the send, then back: with no answer, then made, and each sent once', async ({ page }) => {
  const posts = await world(page);
  for (const made of [false, true]) await test.step(made ? 'made' : 'no answer', async () => {
    posts.length = 0;
    const letGo = await held(page, posts);
    const box = await reviewed(page, 'network');
    await foot(box, NETWORK).click();
    await expect.poll(() => live(posts)).toBe(1);
    await page.goto('/#automate?job=branch');
    await expectStep(box, 1, JOB.branch.first);
    await expect(foot(box, 'Next')).toHaveCount(1);
    await page.goto('/#automate?job=network');
    await stopped(box, 'network');
    const ended = page.waitForEvent(made ? 'requestfinished' : 'requestfailed', (r) => r.url().includes('/api/desk/run'));
    letGo(made);
    await ended;
    await page.reload();
    if (made) {
      await expectStep(box, 1, JOB.network.first);
      await expect(chosen(box, 'IP space')).toHaveCount(0);
      await expect(box.getByText(DOUBT)).toHaveCount(0);
    } else await stopped(box, 'network');
    expect([posts.length, live(posts)]).toEqual([2, 1]);
    if (!made) await another(page, 'network');
  });
});
test('13: a second tab that was already reviewed cannot send the same one', async ({ page, context }) => {
  const posts = await world(page);
  await held(page, posts);
  const box = await reviewed(page, 'network');
  const other = await context.newPage();
  const otherPosts = await world(other);
  const otherBox = await reviewed(other, 'network');
  await foot(box, NETWORK).click();
  await expect.poll(() => live(posts)).toBe(1);
  await stopped(otherBox, 'network');
  expect(live(posts) + live(otherPosts)).toBe(1);
});
test('13: with no room to save the mark it is sent once, and the next try says to check first', async ({ page }) => {
  await page.addInitScript(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k.includes('bloxsmith:wizard')) throw new DOMException('full', 'QuotaExceededError'); put.call(this, k, v); };
  });
  const posts = await world(page);
  (await held(page, posts))(false);
  const box = await reviewed(page, 'network');
  await foot(box, NETWORK).click();
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  await foot(box, 'Preview').click();
  await expect(foot(box, NETWORK)).toBeEnabled();
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  expect(live(posts)).toBe(1);
});
for (const how of ['no clear answer', 'no record'] as const) test(`14: the one-page form after ${how} warns and offers only Start another`, async ({ page }) => {
  const posts = await world(page);
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fallback(); posts.push(b); return how === 'no record' ? r.fulfill({ status: 500, json: LOST.network }) : r.abort(); });
  await page.goto('/#automate?job=network&more=1');
  const job = page.locator('[data-automate-job="network"]');
  await job.getByRole('button', { name: 'Fewer options' }).click();
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), { value: BRANCH });
  await pickOption(job.getByRole('combobox', { name: 'Address block' }), { value: BLOCK });
  const press = (name: string) => job.getByRole('button', { name, exact: true }).filter({ visible: true });
  await press('Preview').click();
  await press('Make this change').click();
  const stop = job.locator('[data-job-stop]:visible');
  await expect(stop).toContainText(how === 'no record' ? LOST.network.error : DOUBT);
  if (how === 'no record') await expect(stop.getByRole('link', { name: 'Open Create or edit an item' })).toHaveAttribute('href', '#automate?job=edit');
  for (const name of ['Preview', 'Make this change']) await expect(press(name)).toHaveCount(0);
  await expect(job.getByRole('status').filter({ hasText: 'could not save its record' })).toHaveCount(0);
  if (how === 'no clear answer') {
    await page.goto('/#automate?job=network');
    await stopped(wizard(page), 'network');
    await page.goBack();
    await expect(stop).toContainText(DOUBT);
  }
  await press('Start another').click();
  await expect(stop).toHaveCount(0);
  await expect(press('Preview').first()).toBeVisible();
  expect([posts.length, live(posts)]).toEqual([2, 1]);
});

test('12: a card under the mouse does not look picked, in light or dark', async ({ page }) => {
  await world(page);
  const box = await open(page, 'network');
  const cards = box.getByRole('group', { name: 'IP space', exact: true }).getByRole('button');
  await cards.nth(0).click();
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await eachLook(page, [[1440, 900]], async (_w, _h, theme) => {
    const look = (n: number) => cards.nth(n).evaluate((e) => getComputedStyle(e).backgroundColor);
    await cards.nth(1).hover();
    expect(await look(1), theme).not.toBe(await look(0));
    await page.mouse.move(0, 0);
    const rest = await look(1);
    await cards.nth(1).hover();
    expect(await look(1), `the mouse still shows in ${theme}`).not.toBe(rest);
  });
});

// ---------- 4: permission and reference ----------
for (const id of IDS) test(`4: ${id}: a look-only account previews, cannot build, and needs a fresh preview once changes are allowed`, async ({ page }) => {
  const posts = await world(page);
  let writable = false;
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable } }));
  await page.route('**/api/vault/tenant-writable', (r) => { writable = true; return r.fulfill({ json: { ok: true } }); });
  const box = await answers(page, id);
  await check(box);
  const off = foot(box, 'Preview only, changes are off');
  await expect(off).toBeDisabled();
  await expect(off).toHaveAccessibleDescription('This account is look only. Allow changes for Baseline Tenant');
  await expect(foot(box, JOB[id].apply)).toHaveCount(0);
  await foot(box, 'Allow changes for Baseline Tenant').click();
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await button(box, 'Yes, allow changes').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  await expect(foot(box, JOB[id].apply)).toHaveCount(0);
  await foot(box, 'Preview').click();
  await foot(box, JOB[id].apply).click();
  await expectStep(box, 5, JOB[id].done);
  expect(posts.map((p) => p.dry)).toEqual([true, true, false]);
});
test('4: a change reference is asked for, checked, and sent with the site', async ({ page }) => {
  const posts = await world(page, { require_ref: true });
  const refs: (string | undefined)[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/desk/run') && r.method() === 'POST' && !r.postDataJSON().dry) refs.push(r.headers()['x-change-ref']); });
  const box = await answers(page, 'branch');
  await check(box);
  await expect(foot(box, SITE)).toBeDisabled();
  const ref = box.getByLabel('Change reference', { exact: true });
  await ref.fill('CHG 12');
  await ref.blur();
  await expect(foot(box, SITE)).toBeDisabled();
  await ref.fill('CHG0012345');
  await foot(box, SITE).click();
  await expectStep(box, 5, 'Site built');
  expect(refs).toEqual(['CHG0012345']);
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

// ---------- 5: the IP space ----------
const USUAL = [{ id: HQ, name: 'Head office', yours: true, reason: 'You built here Dec 2' }, SPACES[1]];
test('5: the only space is picked, the usual one says why, and two others are left to the person', async ({ page }) => {
  await world(page, { spaces: [SPACES[0]] });
  let box = await open(page, 'branch');
  await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', HQ);
  await expect(box.getByText('Picked for you: it is your only IP space.')).toBeVisible();
  await world(page, { spaces: USUAL });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  box = wizard(page);
  await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', HQ);
  await expect(box.getByText('Picked for you: You built here Dec 2.')).toBeVisible();
  await world(page);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(box.getByRole('group', { name: 'IP space', exact: true }).getByRole('button')).toHaveCount(2);
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  await expect(foot(box, 'Next')).toBeDisabled();
});
test('5: the space a link means wins over the usual one, even when its blocks answer late', async ({ page }) => {
  await world(page, { spaces: USUAL });
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/ipam/blocks*', async (r) => { await held; return r.fallback(); });
  try {
    const box = await open(page, 'network', `&space=${encodeURIComponent(BRANCH)}&block=10.0.0.0/16`);
    await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
    await expect(foot(box, 'Next')).toBeDisabled();
    release();
    await expect(chosen(box, 'Address block')).toHaveAttribute('data-value', BLOCK);
    await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
    await expect(box.getByText(/Picked for you/)).toHaveCount(0);
    await nextStep(box, 2, 'How big should it be?');
  } finally { release(); }
});
test('5: a link to a space or a block that is not here says so and picks nothing', async ({ page }) => {
  await world(page, { spaces: USUAL });
  for (const [query, says] of [['&space=nowhere', 'The IP space in the link could not be found in this account.'], [`&space=${BRANCH}&block=10.9.0.0/16`, 'The address block in the link could not be found in this account.']] as const) await test.step(says, async () => {
    const box = await open(page, 'network', query);
    await expect(box.getByText(says)).toBeVisible();
    await expect(chosen(box, query.includes('block') ? 'Address block' : 'IP space')).toHaveCount(0);
    await expect(foot(box, 'Next')).toBeDisabled();
  });
});
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `ipam/ip_space/${i}`, name: `Site ${i}`, yours: false, reason: '' }));
test('5: six spaces are cards, and seven are one box to search', async ({ page }) => {
  await world(page, { spaces: many(6) });
  let box = await open(page, 'branch');
  const group = box.getByRole('group', { name: 'IP space', exact: true });
  await expect(group.getByRole('button')).toHaveCount(6);
  await expect(group.getByRole('combobox')).toHaveCount(0);
  await world(page, { spaces: many(7) });
  await page.reload();
  await expect(group.getByRole('combobox')).toHaveCount(1);
  await expect(group.getByRole('button')).toHaveCount(0);
  await group.getByRole('combobox').focus();
  await page.keyboard.type('Site 6');
  await page.keyboard.press('Enter');
  await expectStep(wizard(page), 2, 'Choose a template');
});
test('5: failed lists are not called empty', async ({ page }) => {
  await world(page);
  await page.route('**/api/templates', (r) => r.fulfill({ status: 500, json: { error: 'The folder could not be read' } }));
  const box = await open(page, 'branch');
  await pickIn(box, 'IP space', BRANCH);
  await expect(box.getByText(/Could not load site templates/)).toBeVisible();
  await expect(box.getByText(/No site templates are ready/)).toHaveCount(0);
  await page.route('**/api/templates', (r) => r.fulfill({ json: [] }));
  await page.reload();
  await expect(box.getByText(/No site templates are ready/)).toBeVisible();
  await expect(box.getByText(/Could not load site templates/)).toHaveCount(0);
});

// ---------- 6: sizes ----------
test('6: AWS keeps its smallest size and its three addresses, and a block with no room offers both ways on', async ({ page }) => {
  const posts = await world(page, { reply: () => ({ ok: true, dry_run: true, account: ACCOUNT, would_create: { address_preview: 'none-available' } }) });
  const box = await open(page, 'network');
  await pickBlock(box, BRANCH, BLOCK);
  const devices = box.getByRole('spinbutton', { name: 'How many devices need an address?' });
  await devices.fill('1');
  await expect(box.locator('[data-size-words]')).toHaveText('8 addresses, 6 usable by devices');
  await box.getByRole('radio', { name: 'AWS', exact: true }).check();
  await expect(box.locator('[data-size-words]')).toHaveText('16 addresses, 11 usable by devices after 3 held back');
  await expect(box.getByText('AWS does not allow a network smaller than /28')).toBeVisible();
  await nextStep(box, 3, 'Name the network');
  await check(box);
  await expect(box.getByText('This block has no free network of that size. Pick a smaller size or another block.')).toBeVisible();
  await expect(foot(box, NETWORK)).toHaveCount(0);
  await button(box, 'Change the size').click();
  await expectStep(box, 2, 'How big should it be?');
  expect(posts.map((p) => [p.dry, p.input.cidr, p.input.cloud])).toEqual([[true, 28, 'aws']]);
});

// ---------- 7: old addresses, and 8: teardown ----------
test('7: old addresses open the right question, and more=1 the full form with its log, warnings and contents', async ({ page }) => {
  const posts = await world(page);
  for (const id of IDS) for (const step of ['', '&step=1', '&step=2', '&step=3', '&step=4', '&step=5']) {
    await page.goto('/#overview');
    await open(page, id, step);
  }
  await page.goto('/#provision');
  await expect(page).toHaveURL(/#automate\?job=network&more=1$/);
  for (const id of IDS) {
    await page.goto(`/#automate?job=${id}&more=1`);
    const form = page.locator(`[data-automate-job="${id}"] [data-provision-page]`);
    await expect(form).toBeVisible();
    await expect(form.getByText('Live log').first()).toBeVisible();
  }
  expect(posts).toEqual([]);
});
test('7: More options takes what was typed, and Back comes back to it', async ({ page }) => {
  await world(page);
  const box = await answers(page, 'network');
  await box.getByRole('link', { name: 'More options', exact: true }).click();
  const form = page.locator('[data-provision-page]');
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('lab');
  await page.goBack();
  await expect(wizard(page).getByRole('textbox', { name: 'Name (optional)' })).toHaveValue('lab');
});

// ---------- 10: presses ----------
// The counter of mockups/new-look/zz-tasks.spec.ts: a press is 1, typing in one box is 1.
class Counter {
  presses = 0;
  async click(target: Locator) { await target.click(); this.presses++; }
  async type(target: Locator, text: string) { await target.fill(text); this.presses++; }
}
test('10: a branch office from a template takes five presses to the preview and six to the result, on a computer and on a phone', async ({ page }) => {
  await world(page);
  for (const [width, height] of [[1440, 900], [390, 844]]) await test.step(`${width}px`, async () => {
    await page.setViewportSize({ width, height });
    await page.goto('/#overview');
    await expect(page.locator('main h1').first()).toHaveText('Overview');
    const c = new Counter();
    await c.click(page.getByRole('navigation', { name: 'Start a job' }).getByRole('link', { name: 'Build a site', exact: true }));
    const box = wizard(page);
    await expectStep(box, 1, 'Choose an IP space');
    await c.click(box.getByRole('button', { name: /Branch offices/ }));
    await c.click(box.getByRole('button', { name: /Small office/ }));
    await c.type(box.getByRole('textbox', { name: 'Site name' }), 'dallas');
    await c.click(foot(box, 'Preview'));
    await expect(box.locator('[data-write-preview]')).toContainText('Make network 10.0.50.0/24 named dallas-users');
    expect(c.presses).toBe(5);
    await c.click(foot(box, SITE));
    await expect(part(box, 'Created')).toContainText('10.0.50.0/24');
    expect(c.presses).toBe(6);
  });
});

// ---------- 11: a sentence fills the same steps ----------
for (const [id, given, at] of [['network', { name: 'lab-7' }, 'Choose an address block'], ['branch', { site: 'leeds', region: 'emea' }, 'Choose an IP space']] as const) test(`11: Describe a job fills ${id}, and the same steps, preview and press still follow`, async ({ page }) => {
  const posts = await world(page);
  await page.route('**/api/desk/plan', (r) => r.fulfill({ json: { jobs: [{ job: id, answers: given, says: 'A job' }] } }));
  await page.goto('/#automate?job=describe');
  await page.getByRole('textbox', { name: 'Describe the job' }).fill('something for the office');
  await page.getByRole('button', { name: 'Plan it' }).click();
  await page.locator('[data-plan]').getByRole('button', { name: 'Open this job' }).click();
  const box = wizard(page);
  await expectStep(box, 1, at);
  if (id === 'branch') {
    await pickIn(box, 'IP space', BRANCH);
    await expectStep(box, 2, 'Choose a template');
    await expect(chosen(box, 'Site template')).toHaveAttribute('data-value', LAB);
    await nextStep(box, 3, 'Name your site');
    await expect(box.getByRole('textbox', { name: 'Site name' })).toHaveValue('leeds');
  } else {
    await pickBlock(box, BRANCH, BLOCK);
    await nextStep(box, 3, 'Name the network');
    await expect(box.getByRole('textbox', { name: 'Name (optional)' })).toHaveValue('lab-7');
  }
  expect(posts).toEqual([]);
  await check(box);
  await expect(foot(box, JOB[id].apply)).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true]);
});

// ---------- faults found in earlier steps ----------
for (const id of IDS) test(`14: ${id}: another link, Back and a second press while it is being made do not hide the result, and Start another follows the link`, async ({ page }) => {
  const posts = await world(page);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/desk/run', async (r) => { if (!r.request().postDataJSON().dry) await held; return r.fallback(); });
  try {
    const box = await reviewed(page, id);
    await foot(box, JOB[id].apply).click();
    await expect(foot(box, 'Working…')).toBeVisible();
    await expect(foot(box, 'Back')).toBeDisabled();
    await expect(box.getByRole('link', { name: 'More options' })).toHaveCount(0);
    await page.evaluate(([job, space]) => { location.hash = `#automate?job=${job}&space=${encodeURIComponent(space)}`; }, [id, HQ]);
    await page.waitForTimeout(400);
    await expectStep(box, 4, 'Check what will be made');
    await expect(foot(box, 'Working…')).toBeVisible();
    release();
    await expectStep(box, 5, JOB[id].done);
    await expect(part(box, 'Created')).toBeVisible();
    await page.waitForTimeout(300);
    await expectStep(box, 5, JOB[id].done);
    await foot(box, 'Start another').click();
    await expectStep(wizard(page), 1, JOB[id].first);
    await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', HQ);
    expect(posts.map((p) => p.dry)).toEqual([true, false]);
  } finally { release(); }
  await test.step('after Start another, the same link is followed again', async () => {
    const box = await answers(page, id);
    await page.evaluate((h) => { location.hash = h; }, `#automate?job=${id}&space=${encodeURIComponent(BRANCH)}`);
    await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', BRANCH);
    if (id === 'network') { await pickIn(box, 'Address block', BLOCK); await nextStep(box, 3, 'Name the network'); } else { await nextStep(box, 2, 'Choose a template'); await pickIn(box, 'Site template', SMALL); await box.getByRole('textbox', { name: 'Site name' }).fill('dallas'); }
    await check(box);
    await foot(box, JOB[id].apply).click();
    await expectStep(box, 5, JOB[id].done);
    await foot(box, 'Start another').click();
    await expectStep(wizard(page), 1, JOB[id].first);
    await bare(page, id);
    await expect(chosen(wizard(page), 'IP space')).toHaveCount(0);
    await page.evaluate((h) => { location.hash = h; }, `#automate?job=${id}&space=${encodeURIComponent(BRANCH)}`);
    await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', BRANCH);
  });
});
test('14: Add a DNS record: after Start another, the same link is followed again', async ({ page }) => {
  await world(page);
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { views: [], zones: [{ id: 'dns/auth_zone/a', fqdn: 'a.example.' }, { id: 'dns/auth_zone/b', fqdn: 'b.example.' }] } }));
  await page.route('**/api/dns/records', (r) => r.fulfill({ json: { ok: true, record: { type: 'A' } } }));
  const link = '#automate?job=dns&zone=b.example';
  await page.goto(`/${link}`);
  const box = wizard(page), zone = () => wizard(page).getByRole('combobox', { name: 'Zone', exact: true });
  await nextStep(box, 2, 'Where');
  await expect(zone()).toHaveValue('dns/auth_zone/b');
  await nextStep(box, 3, 'Details');
  await box.getByRole('textbox', { name: 'Name', exact: true }).fill('www');
  await box.getByRole('textbox', { name: 'Value', exact: true }).fill('192.0.2.10');
  await check(box);
  await foot(box, 'Create').click();
  await expectStep(box, 5, 'Built');
  await foot(box, 'Start another').click();
  await expectStep(wizard(page), 1, 'What do you want to do');
  await bare(page, 'dns');
  await page.evaluate((h) => { location.hash = h; }, link);
  await nextStep(wizard(page), 2, 'Where');
  await expect(zone()).toHaveValue('dns/auth_zone/b');
});
test('14: a late refresh that drops the picked space says so, voids the review and swaps in nothing', async ({ page }) => {
  let spaces: object[] = USUAL;
  const posts = await world(page);
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces } }));
  const box = await answers(page, 'branch');
  spaces = [USUAL[0]];
  await page.reload();
  await expectStep(wizard(page), 1, 'Choose an IP space');
  await expect(box.getByText('Branch offices is no longer in this account’s list. Pick another one.')).toBeVisible();
  await expect(chosen(box, 'IP space')).toHaveCount(0);
  expect(posts).toEqual([]);
});
test('14: the second click of a double-click on a card presses nothing on the next question', async ({ page }) => {
  await world(page);
  const box = await open(page, 'branch');
  await box.locator(`[data-value="${BRANCH}"]`).dblclick();
  await page.waitForTimeout(400);
  await expectStep(box, 2, 'Choose a template');
  await expect(chosen(box, 'Site template')).toHaveCount(0);
});
test('14: the older Reserve an IP form reads the IP space list once', async ({ page }) => {
  await world(page);
  let reads = 0;
  await page.route('**/api/ipam/spaces*', (r) => { reads++; return r.fallback(); });
  await page.goto('/#automate?job=ip&more=1');
  await expect(page.locator('[data-automate-job="ip"]').getByRole('combobox', { name: 'IP space' })).toBeEnabled();
  await page.waitForLoadState('networkidle');
  expect(reads).toBe(1);
});

// ---------- 13: parts fetched later ----------
for (const [name, at] of [['BuildJob', 1], ['BuildSteps', 2], ['BuildReview', 4]] as const) test(`13: when ${name} cannot be downloaded the page says so, with Reload and the menu still there, and the answers come back`, async ({ page }) => {
  const posts = await world(page);
  let blocked = true;
  await page.route(new RegExp(`/assets/${name}-[^/]+\\.js$`), (r) => (blocked ? r.abort('failed') : r.fallback()));
  if (at === 4) { const box = await answers(page, 'branch'); await foot(box, 'Preview').click(); } else {
    await page.goto('/#automate?job=branch');
    if (at === 2) await pickIn(wizard(page), 'IP space', BRANCH);
  }
  await expect(page.getByText(/could not load/i).first()).toBeVisible({ timeout: 20_000 });
  const reload = page.getByRole('button', { name: /Reload/ });
  await expect(reload).toBeVisible();
  await expect(page.locator('nav[data-job-rail]').getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
  expect(posts.filter((p) => !p.dry)).toEqual([]);
  blocked = false;
  await reload.click();
  await expect(wizard(page).locator('.wizard-count strong')).toHaveText(`${at} of 5`, { timeout: 20_000 });
  if (at === 4) await expect(foot(wizard(page), SITE)).toBeEnabled();
});

// ---------- 12: keyboard and how it looks ----------
test('12: the whole job works from the keyboard, and focus goes to each heading', async ({ page }) => {
  await world(page);
  const box = await open(page, 'branch');
  const heading = (name: string) => expect(box.getByRole('heading', { level: 2, name, exact: true })).toBeFocused();
  await box.locator(`[data-value="${HQ}"]`).focus();
  await page.keyboard.press('ArrowDown');
  await expect(box.locator(`[data-value="${BRANCH}"]`)).toBeFocused();
  await expectStep(box, 1, 'Choose an IP space');
  await page.keyboard.press('Enter');
  await heading('Choose a template');
  await box.locator(`[data-value="${SMALL}"]`).focus();
  await page.keyboard.press('Space');
  await heading('Name your site');
  await box.getByRole('textbox', { name: 'Site name' }).focus();
  await page.keyboard.type('Dallas');
  await expect(box.getByRole('textbox', { name: 'Site name' })).toHaveValue('dallas');
  await foot(box, 'Preview').focus();
  await page.keyboard.press('Enter');
  await heading('Check what will be made');
  await expect(foot(box, SITE)).toBeEnabled();
  await foot(box, SITE).focus();
  await page.keyboard.press('Enter');
  await heading('Site built');
});

// Pictures for the reviewer: LOOK_09B_PICTURES=<folder>, LOOK_09B_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_09B_PICTURES;
const MOCKUP = process.env.LOOK_09B_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
const LOW = (root: Element) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const behind = (el: Element | null): number[] => { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === 255) return c; el = el.parentElement; } return [255, 255, 255]; };
  return [...root.querySelectorAll<HTMLElement>('.wizard-body *')].filter((el) => el.offsetParent && !el.matches(':disabled, [aria-hidden=true]') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
    .flatMap((el) => { const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x); const ratio = (a + .05) / (b + .05); return ratio < 4.5 ? [`${el.className} "${el.textContent}" ${ratio.toFixed(2)}`] : []; });
};
for (const id of IDS) for (const [on, sizes] of [['on a computer', [[1440, 900], [1000, 900]]], ['on a phone', [[390, 844]]]] as [string, [number, number][]][]) {
  test(`12: ${id}: every step fits, reads and keeps its buttons in one place ${on}, in light and dark`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page);
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    const view = (name: string) => page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name, exact: true });
    const spots: Record<string, number[][]> = {};
    const look = (step: number, next: string) => eachLook(page, sizes, async (width, _height, theme) => {
      const box = wizard(page);
      const right = box.locator('.wizard-nav').getByRole(step === 5 ? 'link' : 'button', { name: next, exact: true });
      await expect(right).toBeVisible();
      const b = (await right.boundingBox())!;
      (spots[width] ??= []).push([Math.round(b.x + b.width), Math.round(b.y + await page.evaluate(() => scrollY))]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect(await box.evaluate(LOW), `${width}px in ${theme}`).toEqual([]);
      for (const card of await box.locator('.pick-cards button').all()) await expect(card).toHaveCSS('border-radius', '10px');
      expect(await box.locator('.wizard-body').evaluate((el) => [...el.querySelectorAll<HTMLElement>('button, dd, strong, p, li')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').map((n) => n.textContent))).toEqual([]);
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); scrollTo(0, 0); });
        for (const to of ['Advanced', 'Novice']) {
          await view(to).evaluate((el: HTMLElement) => el.click());
          await expect(view(to)).toHaveAttribute('aria-pressed', 'true');
          await page.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}${to === 'Novice' ? '' : '-advanced'}-app.png`, fullPage: true });
        }
      }
      // What to do next and how to undo it are on screen without a scroll inside the question.
      if (step === 5 && width === 1440) expect(await box.locator('.wizard-question').evaluate((el) => el.querySelector('a[href="#made"]')!.closest('.ip-next')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
    });
    const box = await open(page, id);
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toBeVisible();
    if (id === 'network') { await pickIn(box, 'IP space', BRANCH); await expect(box.getByRole('group', { name: 'Address block', exact: true })).toBeVisible(); }
    await look(1, 'Next');
    await pickIn(box, id === 'network' ? 'Address block' : 'IP space', id === 'network' ? BLOCK : BRANCH);
    await expectStep(box, 2, id === 'network' ? 'How big should it be?' : 'Choose a template');
    await expect(box.locator(id === 'network' ? '[data-size-words]' : '.pick-cards')).toBeVisible();
    await look(2, 'Next');
    if (id === 'network') await nextStep(box, 3, 'Name the network'); else { await pickIn(box, 'Site template', SMALL); await expectStep(box, 3, 'Name your site'); }
    await box.getByRole('textbox', { name: id === 'network' ? 'Name (optional)' : 'Site name' }).fill('dallas');
    await look(3, 'Preview');
    await check(box);
    await expect(foot(box, JOB[id].apply)).toBeEnabled();
    await look(4, JOB[id].apply);
    await foot(box, JOB[id].apply).click();
    await expectStep(box, 5, JOB[id].done);
    await expect(part(box, 'Created')).toBeVisible();
    await look(5, 'Overview');
    for (const [width] of sizes) {
      expect(spots[width]).toHaveLength(10);
      if (width > 390) for (const spot of spots[width]) expect(spot, `${width}px`).toEqual(spots[width][0]);
    }
    // The mockup draws Build a site only.
    if (PICTURES && MOCKUP && id === 'branch') {
      const mock = await context.newPage();
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const [width, height] of sizes) for (const theme of ['light', 'dark']) for (const step of [1, 2, 3, 4, 5]) {
        await mock.setViewportSize({ width, height });
        await mock.goto(`http://mockup.test/?screen=wizard&job=site&step=${step}&mode=novice&theme=${theme}&access=write`);
        await mock.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-mockup.png`, fullPage: true });
      }
      await mock.close();
    }
  });
}

for (const id of IDS) test(`12: ${id}: at 320px and on a touch phone nothing scrolls sideways and every target is 44px`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    await world(page);
    const fits = async () => {
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 800 });
        expect(await page.evaluate(() => innerWidth)).toBe(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        const small = await wizard(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>('.wizard-body button, .wizard-body input:not([type=checkbox]):not([type=radio]), .wizard-body summary, .wizard-body label.ip-tick, .wizard-nav button')].filter((n) => n.offsetParent && n.getBoundingClientRect().height < 43.5).map((n) => `${n.textContent || n.getAttribute('aria-label')} ${n.getBoundingClientRect().height}`));
        expect(small, `${width}px`).toEqual([]);
      }
    };
    const box = await open(page, id);
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toBeVisible();
    await fits();
    if (id === 'network') { await pickBlock(box, BRANCH, BLOCK); await expect(box.locator('[data-size-words]')).toBeVisible(); await fits(); await nextStep(box, 3, 'Name the network'); } else {
      await pickIn(box, 'IP space', BRANCH); await expect(box.getByRole('group', { name: 'Site template', exact: true })).toBeVisible(); await fits();
      await pickIn(box, 'Site template', SMALL); await expectStep(box, 3, 'Name your site');
      await box.getByRole('textbox', { name: 'Site name' }).fill('dallas');
    }
    await fits();
    await check(box);
    await expect(foot(box, JOB[id].apply)).toBeEnabled();
    await fits();
    await foot(box, JOB[id].apply).click();
    await expectStep(box, 5, JOB[id].done);
    await fits();
  } finally { await context.close(); }
});

test('15: Build a demo opens on its own first question from the Demos page, the menu and search, and only Make a change asks which job', async ({ page }) => {
  const posts = await world(page);
  const rail = page.locator('[data-job-rail]');
  const ways: Record<string, () => Promise<void>> = {
    'the Demos page': async () => {
      await page.goto('/#demos');
      await page.locator('main [data-page-index] a[href="#automate?job=demo"]').click();
    },
    'the menu': async () => {
      await page.goto('/#overview');
      await openMenuGroup(page, 'Demos');
      await rail.getByRole('link', { name: 'Build a demo', exact: true }).click();
    },
    search: async () => {
      await page.goto('/#overview');
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByRole('dialog').getByRole('combobox').fill('Build a demo');
      await page.getByRole('dialog').getByRole('option', { name: /Build a demo/ }).first().click();
    },
  };
  for (const [way, go] of Object.entries(ways)) await test.step(way, async () => {
    await go();
    await expect(page).toHaveURL(/#automate\?job=demo$/);
    const box = wizard(page);
    await expectStep(box, 2, 'Where');
    await expect(box.getByRole('combobox', { name: 'IP space', exact: true })).toBeVisible();
    await expect(box.getByRole('radio')).toHaveCount(0);
    // Back still reaches the list of jobs, and stays there.
    await foot(box, 'Back').click();
    await expectStep(box, 1, 'What do you want to do');
    await expect(box.getByRole('radio', { name: 'Build a demo', exact: true })).toBeChecked();
  });
  await page.goto('/#overview');
  await page.goto('/#automate');
  await expectStep(wizard(page), 1, 'What do you want to do');
  expect(posts).toEqual([]);
});
test('15: the menu link after a finished demo starts a new one, with nothing left from the last', async ({ page }) => {
  const posts = await world(page);
  await page.goto('/#automate?job=demo');
  const box = wizard(page), name = () => wizard(page).getByRole('textbox', { name: 'Customer or call name' });
  await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), BRANCH);
  await nextStep(box, 3, 'Details');
  await name().fill('acme-bank');
  await check(box);
  await foot(box, 'Build it').click();
  await expectStep(box, 5, 'Built');
  expect(posts.map((p) => [p.job, p.dry])).toEqual([['demo', true], ['demo', false]]);
  await openMenuGroup(page, 'Demos');
  await page.locator('[data-job-rail]').getByRole('link', { name: 'Build a demo', exact: true }).click();
  await expectStep(wizard(page), 2, 'Where');
  await pickOption(wizard(page).getByRole('combobox', { name: 'IP space', exact: true }), BRANCH);
  await nextStep(wizard(page), 3, 'Details');
  await expect(name()).toHaveValue('');
  expect(posts).toHaveLength(2);
});

