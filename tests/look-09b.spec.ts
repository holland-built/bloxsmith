import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { chosen, eachLook, expectStep, NETWORK, nextStep, pickBlock, pickIn, wizard } from './wizard-helpers';

// New look, step 9b: Create a network, from the press that
// names them to what was really made. Numbers in the names are the checks in
// mockups/new-look/checks-9b.md. The request, the cloud sizes and the account
// refusal are also held by automate.spec.ts, wizard.spec.ts, look-08a.spec.ts
// and go/internal/server/desk_account_test.go.
test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const ACCOUNT = 'baseline-tenant/-';
const HQ = 'ipam/ip_space/hq';
const BRANCH = 'ipam/ip_space/branch';
const BLOCK = 'ipam/address_block/b';
type Body = { job: string; dry: boolean; account?: string; input: Record<string, unknown> };
type World = { spaces?: object[]; writable?: boolean; require_ref?: boolean; reply?: (b: Body) => object };

const SPACES = [
  { id: HQ, name: 'Head office', yours: false, reason: '900 addresses free' },
  { id: BRANCH, name: 'Branch offices', yours: false, reason: '700 addresses free' },
];
const NET_MADE = [{ id: 'ipam/subnet/9', kind: 'subnet', label: '10.0.60.0/28', state: 'created' }];
const answer = (b: Body) => b.dry ? { ok: true, dry_run: true, account: ACCOUNT, would_create: { address: '10.0.60.0', cidr: b.input.cidr } } : { ok: true, run: { id: 'r1', objects: NET_MADE }, result: {} };

/** Made-up data: two spaces, neither of them usual, so nothing is preselected. */
async function world(page: Page, w: World = {}) {
  const posts: Body[] = [];
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable: w.writable ?? true, require_ref: w.require_ref } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: w.spaces ?? SPACES } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.0.0.0', cidr: 16, name: 'branches' }, { id: 'ipam/address_block/c', address: '10.1.0.0', cidr: 16, name: 'labs' }] } }));
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: (w.reply ?? answer)(b) }); });
  return posts;
}
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const foot = (box: Locator, name: string) => button(box.locator('.wizard-nav'), name);
const check = (box: Locator) => nextStep(box, 4, 'Check what will be made');
const JOB = { network: { first: 'Choose an address block', apply: NETWORK, done: 'Network created' } } as const;
type Id = keyof typeof JOB;
const open = async (page: Page, id: Id, query = '') => {
  await page.goto(`/#automate?job=${id}${query}`);
  await expectStep(wizard(page), 1, JOB[id].first);
  return wizard(page);
};
/** Through every question, to the last one before the preview. */
async function answers(page: Page, id: Id) {
  const box = await open(page, id);
  await pickBlock(box, BRANCH, BLOCK);
  await nextStep(box, 3, 'Name the network');
  await box.getByRole('textbox', { name: 'Name (optional)' }).fill('lab');
  return box;
}
const reviewed = async (page: Page, id: Id) => { const box = await answers(page, id); await check(box); await expect(foot(box, JOB[id].apply)).toBeEnabled(); return box; };
const part = (box: Locator, name: string) => box.locator('.build-part').filter({ has: box.page().getByRole('heading', { name, exact: true }) });
const IDS = ['network'] as const;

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
  const input = { space: BRANCH, block_id: BLOCK, cidr: 28, name: 'lab', ...(code ? { cloud: code } : {}) };
  expect(posts).toEqual([{ job: id, input, dry: true }]);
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
const NOT_SAVED = (labels: string) => `The change was made (${labels}) but Bloxsmith could not save its record, so it cannot be removed from here: write runs.json: no space left on device`;
const DOUBT = 'The last try may have worked. Check before you make it again.';
/** A change in doubt: the warning, and Start another in place of Next, Preview and Build. */
async function stopped(box: Locator, id: Id) {
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  await expect(foot(box, 'Start another')).toBeEnabled();
  for (const name of ['Next', 'Preview', JOB[id].apply]) await expect(foot(box, name)).toHaveCount(0);
}
const LOST = {
  network: { ok: false, error: NOT_SAVED('10.0.60.0/28, lab'), result: { ok: true, subnet: { id: 'ipam/subnet/9', address: '10.0.60.0', cidr: 28, name: 'lab' } } },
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
const USUAL = [{ id: HQ, name: 'Head office', yours: true, reason: 'You built here Dec 2' }, SPACES[1]];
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

// ---------- 7: old addresses ----------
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
    await pickIn(box, 'Address block', BLOCK);
    await nextStep(box, 3, 'Name the network');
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
const PICTURES = process.env.LOOK_09B_PICTURES;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
const LOW = (root: Element) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const behind = (el: Element | null): number[] => { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c[3] === 255) return c; el = el.parentElement; } return [255, 255, 255]; };
  return [...root.querySelectorAll<HTMLElement>('.wizard-body *')].filter((el) => el.offsetParent && !el.matches(':disabled, [aria-hidden=true]') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
    .flatMap((el) => { const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x); const ratio = (a + .05) / (b + .05); return ratio < 4.5 ? [`${el.className} "${el.textContent}" ${ratio.toFixed(2)}`] : []; });
};
for (const id of IDS) for (const [on, sizes] of [['at both sizes', [[1440, 900], [1024, 900]]]] as [string, [number, number][]][]) {
  test(`12: ${id}: every step fits, reads and keeps its buttons in one place ${on}, in light and dark`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page);
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    const spots: Record<string, number[][]> = {};
    const look = (step: number, next: string) => eachLook(page, sizes, async (width, _height, theme) => {
      const box = wizard(page);
      const right = box.locator('.wizard-nav').getByRole(step === 5 ? 'link' : 'button', { name: next, exact: true });
      await expect(right).toBeVisible();
      const b = (await right.boundingBox())!;
      (spots[width] ??= []).push([Math.round(b.x + b.width), Math.round(b.y + await page.evaluate(() => scrollY))]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect(await box.evaluate(LOW), `${width}px in ${theme}`).toEqual([]);
      for (const card of await box.locator('.pick-cards button').all()) await expect(card).toHaveCSS('border-radius', '9px');
      expect(await box.locator('.wizard-body').evaluate((el) => [...el.querySelectorAll<HTMLElement>('button, dd, strong, p, li')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').map((n) => n.textContent))).toEqual([]);
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); scrollTo(0, 0); });
        await page.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-app.png`, fullPage: true });
      }
      // What to do next and how to undo it are on screen without a scroll inside the question.
      if (step === 5 && width === 1440) expect(await box.locator('.wizard-question').evaluate((el) => el.querySelector('a[href="#made"]')!.closest('.ip-next')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
    });
    const box = await open(page, id);
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toBeVisible();
    if (id === 'network') { await pickIn(box, 'IP space', BRANCH); await expect(box.getByRole('group', { name: 'Address block', exact: true })).toBeVisible(); }
    await look(1, 'Next');
    await pickIn(box, 'Address block', BLOCK);
    await expectStep(box, 2, 'How big should it be?');
    await expect(box.locator('[data-size-words]')).toBeVisible();
    await look(2, 'Next');
    await nextStep(box, 3, 'Name the network');
    await box.getByRole('textbox', { name: 'Name (optional)' }).fill('dallas');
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
      for (const spot of spots[width]) expect(spot, `${width}px`).toEqual(spots[width][0]);
    }
  });
}

for (const id of IDS) test(`12: ${id}: at 1024px and on a touch screen nothing scrolls sideways and every target is 44px`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 900 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    await world(page);
    const fits = async () => {
      for (const width of [1024]) {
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
    await pickBlock(box, BRANCH, BLOCK); await expect(box.locator('[data-size-words]')).toBeVisible(); await fits(); await nextStep(box, 3, 'Name the network');
    await fits();
    await check(box);
    await expect(foot(box, JOB[id].apply)).toBeEnabled();
    await fits();
    await foot(box, JOB[id].apply).click();
    await expectStep(box, 5, JOB[id].done);
    await fits();
  } finally { await context.close(); }
});
