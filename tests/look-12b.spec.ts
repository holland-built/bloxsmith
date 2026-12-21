import { mkdirSync } from 'node:fs';
import { test, expect } from './fixtures';
import { pickOption } from './pick-option';
import { ACCOUNT, demoWorld, faults, json, KIT, NAME, sse, switchAccount } from './demo-world';
import { eachLook } from './wizard-helpers';
import type { Page } from '@playwright/test';

// New look, step 12b: labs, runs and teardown. Each removal names its account
// and its items first, sends one request, and its result lists what went, what
// was kept and what is left. Numbers are the checks in mockups/new-look/checks-12b.md.
const note = (page: Page) => page.locator('[data-real-account]:visible');
const view = (page: Page, name: 'Novice' | 'Advanced') => page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name, exact: true });
const OTHER = { known: true, tenant: 'other/-', label: 'Other account', writable: true };
const UNKNOWN = { known: false, reason: 'Two keys disagree.' };

const LAB = {
  id: 'acme-lab-1a2b3c', tenant: ACCOUNT, status: 'built', cidr: '10.20.0.0/24', left: [] as string[], aws: { state: 'made' }, input: { customer: 'Acme', size: 24, reserve: [1] },
  items: [{ type: 'networkcontainer', name: '10.20.0.0/16', state: 'made', kept: true }, { type: 'network', name: '10.20.0.0/24', state: 'made' }, { type: 'zone_auth', name: 'acme-lab.test', state: 'made' }],
};
const gone = (b: typeof LAB, status: string, left: string[], stays: string[] = []) => ({ ...b, status, left, aws: { state: 'removed' }, items: b.items.map((i) => (('kept' in i && i.kept) || stays.includes(i.name) ? i : { ...i, state: 'removed' })) });
const REMOVAL = { removes: ['AWS VPC acme-lab (vpc-1)', 'Grid DNS zone acme-lab.test', 'Grid network 10.20.0.0/24'], left: [], keeps: 'The parent block 10.20.0.0/16 stays.' };

async function labs(page: Page, builds: object[] = [LAB], over: Parameters<typeof demoWorld>[1] = {}) {
  const w = await demoWorld(page, over);
  const lab = { builds, sent: [] as { url: string; body: any }[], teardown: (b: any): any => ({ ok: true, build: gone(LAB, 'removed', []), b }), status: 200 };
  await page.route('**/api/lab/**', (r) => {
    const url = new URL(r.request().url()).pathname.replace('/api/lab/', '');
    const body = r.request().method() === 'POST' ? r.request().postDataJSON() : null;
    if (body) lab.sent.push({ url, body });
    if (url === 'teardown' && !body.dry) { const reply = lab.teardown(body); if (reply.build) lab.builds = [reply.build]; return json(r, reply); }
    return json(r, {
      state: { ok: true, why: '', settings: {}, builds: lab.builds, spaces: [{ id: 's1', name: 'default-example' }], tenant: w.target.tenant },
      grid: { ok: true, grid: { networkViews: ['default'], networkView: 'default', dnsViews: [{ name: 'default', networkView: 'default' }], blocks: [] } },
      preflight: { ok: true, checks: [] },
      preview: { ok: true, preview: 'p1', account: w.target.tenant, plan: { input: { customer: 'Acme', size: 24, reserve: [1], dnsView: 'default' }, name: 'acme-lab', zone: 'acme-lab.test', cidr: '10.20.0.0/24', spaceName: 'default-example', awsAccount: '111111111111', items: [], links: {} } },
      build: { ok: true, build: LAB },
      check: { ok: true, links: {}, seen: { nios: { ok: true, says: 'NIOS has it' }, portal: { ok: true, says: 'The Portal has it' }, aws: { ok: true, says: 'AWS has it' } } },
      teardown: { ok: true, dry_run: true, account: w.target.tenant, plan: REMOVAL },
    }[url]);
  });
  return { w, lab };
}
const writes = (lab: { sent: { url: string; body: any }[] }) => lab.sent.filter((s) => s.url !== 'preview' && !s.body.dry);
const openLab = (page: Page) => page.getByRole('button', { name: 'Acme', exact: true }).click();
async function planLab(page: Page) {
  await page.getByLabel('Customer name').fill('Acme');
  await pickOption(page.getByLabel('Grid space'), 's1');
  await page.getByLabel('Parent block').fill('10.20.0.0/16');
  await page.getByLabel('AWS profile').fill('lab');
  await page.getByLabel('AWS region').fill('us-east-1');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
}

test('2, 5: the lab review names the account, and Build stops when it changed or cannot be told', async ({ page }) => {
  const { w, lab } = await labs(page, []);
  await page.goto('/#lab');
  await expect(note(page).first()).toContainText('Real changes.');
  await expect(note(page).first()).toContainText(`Connection${NAME}`);
  await planLab(page);
  const build = page.getByRole('button', { name: 'Build', exact: true });
  await expect(build).toBeEnabled();
  await expect(page.locator('[data-real-account].is-review')).toContainText('Account2001');
  await switchAccount(page, w, OTHER);
  await expect(build).toBeDisabled();
  await expect(page.locator('[data-lab-wait]')).toContainText('The account changed after this preview.');
  await switchAccount(page, w, UNKNOWN);
  await expect(page.locator('[data-lab-wait]')).toContainText('cannot tell which account this is');
  await expect(build).toBeDisabled();
  expect(writes(lab)).toEqual([]);
  await switchAccount(page, w, { known: true, tenant: ACCOUNT, label: NAME, writable: true });
  await expect(build).toBeEnabled();
  await build.dblclick();
  await expect(page.getByRole('heading', { name: 'Built for Acme' })).toBeVisible();
  expect(writes(lab)).toEqual([{ url: 'build', body: { preview: 'p1' } }]);
});

test('1, 2, 3: a lab tear down lists first, holds its account, sends once and lists what went, stayed and is left', async ({ page }) => {
  const { w, lab } = await labs(page);
  let tries = 0;
  lab.teardown = () => (++tries === 1
    ? { ok: false, error: 'some things were left in place', build: { ...gone(LAB, 'remove-failed', ['Grid network 10.20.0.0/24: it now holds things this build did not make: printer'], ['10.20.0.0/24']), error: 'some things were left in place' } }
    : { ok: true, build: gone(LAB, 'removed', []) });
  await page.goto('/#lab');
  await openLab(page);
  await page.getByRole('button', { name: 'Tear down', exact: true }).click();
  const del = page.getByRole('button', { name: 'Delete these' });
  for (const x of REMOVAL.removes) await expect(page.getByText(x, { exact: true })).toBeVisible();
  await expect(page.locator('[data-real-account].is-review')).toContainText(`Connection${NAME}`);
  await expect(del).toBeEnabled();
  await switchAccount(page, w, OTHER);
  await expect(del).toBeDisabled();
  await switchAccount(page, w, UNKNOWN);
  await expect(del).toBeDisabled();
  await switchAccount(page, w, { known: true, tenant: ACCOUNT, label: NAME, writable: true });
  await expect(del).toBeEnabled();
  expect(writes(lab)).toEqual([]);
  await del.dblclick();
  const result = (mark: string) => page.locator(`[data-lab-result="${mark}"]`);
  await expect(result('deleted')).toContainText('Grid DNS zone acme-lab.test');
  await expect(result('deleted')).not.toContainText('10.20.0.0/24');
  await expect(result('kept')).toContainText('Parent block 10.20.0.0/16');
  await expect(result('left')).toContainText('it now holds things this build did not make: printer');
  await expect(page.getByRole('heading', { name: 'Not finished for Acme' })).toBeVisible();
  expect(writes(lab)).toEqual([{ url: 'teardown', body: { id: LAB.id } }]);
  // The same after a reload, and the retry goes to the same lab.
  await page.reload();
  await openLab(page);
  await expect(result('left')).toContainText('printer');
  await page.getByRole('button', { name: 'Tear down', exact: true }).click();
  await del.click();
  await expect(page.getByRole('heading', { name: 'Removed for Acme' })).toBeVisible();
  await expect(result('left')).toHaveCount(0);
  await expect(result('kept')).toContainText('Parent block 10.20.0.0/16');
  expect(writes(lab)).toHaveLength(2);
});

test('6: a lab being built is shown after leaving and coming back, and cannot be torn down', async ({ page }) => {
  const { lab } = await labs(page, [{ ...LAB, status: 'building', running: true }]);
  await page.goto('/#lab');
  const going = page.locator('[data-lab-going]');
  await expect(going).toContainText('Acme is being built.');
  await page.goto('/#demos');
  await expect(page.locator('[data-page-index="demos"]')).toBeVisible();
  await page.goto('/#lab');
  await going.getByRole('button', { name: 'Open it' }).click();
  await expect(page.getByRole('heading', { name: 'Being built for Acme' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tear down', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
  expect(writes(lab)).toEqual([]);
});

const SITE = { done: true, account: ACCOUNT, result: { site: 'amer-lab', dry_run: true } };
const STEP = (verb: string, dry = '[DRY-RUN] ') => [{ step: `${dry}${verb} network: 10.1.0.0/24  name=users  id=ipam/subnet/1` }, { step: `${dry}${verb} host: printer.amer-lab.test  id=ipam/host/1` }];
async function site(page: Page, live: () => ReturnType<typeof sse>) {
  const w = await demoWorld(page);
  await page.route('**/api/teardown/site/stream?*', (r) => r.fulfill(r.request().url().includes('dry=1') ? sse(...STEP('Deleting'), SITE) : live()));
  await page.goto('/#automate?job=branch&more=1');
  const card = page.locator('[data-panel-id="provision-site-teardown"]');
  return { w, card };
}

test('1, 2, 3: a site tear down needs Preview and the typed name, names each item, and a cut run says what it cannot tell', async ({ page }) => {
  let runs = 0;
  const { w, card } = await site(page, () => (++runs === 1
    ? sse(...STEP('Deleting', ''), { incomplete: true, site: 'amer-lab', failed_step: 'delete hosts', error: 'Infoblox refused', deleted: { subnets_deleted: [{ address: '10.1.0.0/24' }] }, unconfirmed: [{ action: 'delete reverse zone', label: '1.10.in-addr.arpa', id: 'z1', status: 504 }] }, { error: 'Infoblox refused to delete the host.' })
    : sse(...STEP('Deleting', ''))));
  const go = card.getByRole('button', { name: 'Tear down this site', exact: true });
  await expect(go).toHaveCount(0);
  await pickOption(page.locator('[data-panel-id="provision-site-request"] select').filter({ has: page.locator('option[value="amer/lab/look.yaml"]') }), 'amer/lab/look.yaml');
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(card.locator('[data-teardown-items="delete"]')).toContainText('Network 10.1.0.0/24');
  await expect(card.locator('[data-teardown-items="delete"]')).toContainText('Host printer.amer-lab.test');
  await expect(card.locator('[data-real-account]')).toContainText('Account2001');
  await expect(go).toBeDisabled();
  await card.getByRole('textbox').last().fill('amer-lab');
  await expect(go).toBeEnabled();
  expect(w.changes).toEqual([]);
  await go.dblclick();
  const did = card.locator('[data-run-outcome="remove"]');
  await expect(did.locator('[data-teardown-items="before"]')).toContainText('Network 10.1.0.0/24');
  await expect(did.locator('[data-teardown-items="unknown"]')).toContainText(/Result unknown at amer-lab.*Reverse DNS zone 1\.10\.in-addr\.arpa/);
  await expect(card).toContainText('Infoblox refused to delete the host.');
  expect(w.changes).toHaveLength(1);
  expect(w.changes[0]).toContain('confirm=amer-lab');
  expect(w.changes[0]).toContain(`account=${encodeURIComponent(ACCOUNT)}`);
  // Again, and this time the connection drops.
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await card.getByRole('textbox').last().fill('amer-lab');
  await go.click();
  await expect(did).toContainText('it may or may not have been done');
  await expect(did.locator('[data-teardown-items="open"]')).toContainText('Network 10.1.0.0/24');
  await expect(did.locator('[data-outcome="succeeded"]')).toHaveCount(0);
  expect(w.changes).toHaveLength(2);
});

test('2, 3: regional sites are deleted only on the account previewed, and the result lists deleted and kept apart', async ({ page }) => {
  const w = await demoWorld(page);
  await page.route('**/api/teardown/seed-demo/stream?*', (r) => r.fulfill(r.request().url().includes('dry=1')
    ? sse({ step: '[amer/hq.yaml] [DRY-RUN] Deleting network: 10.1.0.0/24  name=users  id=1' }, { step: '[amer/hq.yaml] [DRY-RUN] Keeping reverse DNS zone: 1.10.in-addr.arpa  other networks use it' }, { done: true, dry_run: true, account: w.target.tenant, succeeded: 1, failed: 0, total: 1, summary: {} })
    : sse({ step: '[amer/hq.yaml] Deleting network: 10.1.0.0/24  name=users  id=1' }, { step: '[amer/hq.yaml] Keeping reverse DNS zone: 1.10.in-addr.arpa  other networks use it' }, { template: 'amer/hq.yaml', phase: 'succeeded' }, { done: true, succeeded: 1, failed: 0, total: 1, summary: {} })));
  await page.goto('/#demo-data');
  const card = page.locator('[data-panel-id="provision-seed-teardown"]');
  const go = card.getByRole('button', { name: 'Tear down demo', exact: true });
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(card.locator('[data-teardown-items="delete"]')).toContainText('Network 10.1.0.0/24');
  await expect(card.locator('[data-teardown-items="keep"]')).toContainText('other networks use it');
  await card.getByRole('textbox').last().fill('DELETE');
  await expect(go).toBeEnabled();
  await switchAccount(page, w, OTHER);
  await expect(go).toBeDisabled();
  await switchAccount(page, w, { known: true, tenant: ACCOUNT, label: NAME, writable: true });
  await expect(go).toBeEnabled();
  await go.dblclick();
  const did = card.locator('[data-run-outcome="remove"]');
  await expect(did.locator('[data-outcome="succeeded"]')).toContainText('amer/hq.yaml');
  await expect(did.locator('[data-teardown-items="kept"]')).toContainText('1.10.in-addr.arpa');
  expect(w.changes).toHaveLength(1);
});

test('1, 3: a zone only the demo sites share is not called kept once a later site deletes it', async ({ page }) => {
  const zone = 'reverse DNS zone: 1.10.in-addr.arpa', note = 'This preview checks one site at a time. A reverse DNS zone that only demo sites share shows as kept here, and the real run deletes it with the last site that uses it.';
  await demoWorld(page);
  await page.route('**/api/teardown/seed-demo/stream?*', (r) => r.fulfill(r.request().url().includes('dry=1')
    ? sse({ step: note }, { step: `[amer/hq.yaml] [DRY-RUN] Keeping ${zone}  other networks use it` }, { step: `[amer/lab.yaml] [DRY-RUN] Keeping ${zone}  other networks use it` }, { done: true, dry_run: true, account: ACCOUNT, succeeded: 2, failed: 0, total: 2 })
    : sse({ step: `[amer/hq.yaml] Keeping ${zone}  other networks use it` }, { template: 'amer/hq.yaml', phase: 'succeeded' }, { step: `[amer/lab.yaml] Deleting ${zone}  id=z1` }, { template: 'amer/lab.yaml', phase: 'succeeded' }, { done: true, succeeded: 2, failed: 0, total: 2 })));
  await page.goto('/#demo-data');
  const card = page.locator('[data-panel-id="provision-seed-teardown"]');
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(card.locator('[data-teardown-items="keep"]')).toContainText('Kept, unless only these demo sites use it: 2');
  await expect(card.locator('[data-teardown-note]')).toHaveText(note);
  await card.getByRole('textbox').last().fill('DELETE');
  await card.getByRole('button', { name: 'Tear down demo', exact: true }).click();
  const did = card.locator('[data-run-outcome="remove"]');
  await expect(did.locator('[data-outcome="succeeded"]')).toContainText('amer/lab.yaml');
  await expect(did.locator('[data-teardown-items="kept"]')).toHaveCount(0);
});

test('6: a site being torn down is shown after leaving and coming back, and is not started twice', async ({ page }) => {
  let finish!: () => void;
  const held = new Promise<void>((resolve) => { finish = resolve; });
  const w = await demoWorld(page);
  await page.route('**/api/teardown/site/stream?*', async (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse(...STEP('Deleting'), SITE));
    await held;
    return r.fulfill(sse(...STEP('Deleting', ''), { done: true, result: { site: 'amer-lab', dry_run: false, subnets_deleted: [{}], hosts_deleted: [{}] } }));
  });
  try {
    await page.goto('/#automate?job=branch&more=1');
    const card = page.locator('[data-panel-id="provision-site-teardown"]');
    await pickOption(page.locator('[data-panel-id="provision-site-request"] select').filter({ has: page.locator('option[value="amer/lab/look.yaml"]') }), 'amer/lab/look.yaml');
    await card.getByRole('button', { name: 'Preview', exact: true }).click();
    await card.getByRole('textbox').last().fill('amer-lab');
    await card.getByRole('button', { name: 'Tear down this site', exact: true }).click();
    await expect(card).toContainText(`Deleting amer-lab, in the template's own IP space, on ${NAME}. You can leave this page`);
    await page.evaluate(() => { location.hash = '#demos'; });
    await expect(page.locator('[data-page-index="demos"]')).toBeVisible();
    await page.evaluate(() => { location.hash = '#automate?job=branch&more=1'; });
    await expect(card).toContainText('Deleting amer-lab');
    await expect(card.getByRole('button', { name: 'Running…' })).toBeDisabled();
    finish();
    await expect(card).toContainText('Teardown complete.');
    await expect(card).toContainText('Last run: amer-lab');
    expect(w.changes).toHaveLength(1);
  } finally { finish(); }
});

test('3: a demo server tear down that worked says what was really done, not what was planned', async ({ page }) => {
  await demoWorld(page, { servers: [SERVER] });
  await page.route('**/api/teardown/demo/stream?*', (r) => r.fulfill(r.request().url().includes('dry=1')
    ? sse({ done: true, dry: true, account: ACCOUNT, removes: ['VM 120 (demo) with its disk and seed', 'Its Portal host, if it joined'] })
    : sse({ event: { step: 'remove', note: 'VM 120 already gone' } }, { event: { step: 'remove', note: 'Portal host removed' } }, { event: { step: 'remove', state: 'ok', note: 'Everything this run made is gone. The demo network is kept for the next run.' } }, { done: true })));
  await page.goto('/#demo');
  await page.getByRole('button', { name: 'Tear down', exact: true }).click();
  await expect(page.locator('main')).toContainText('Its Portal host, if it joined');
  await page.getByRole('button', { name: 'Remove these', exact: true }).click();
  // The closing note is about the whole run, so it is not listed as an item.
  await expect(page.locator('[data-removed="gone"] li')).toHaveText(['VM 120 already gone', 'Portal host removed']);
  await expect(page.locator('[data-removed="kept"]')).toContainText('the shared demo network');
});

const SERVER = { change: 'c-20260101-090000', tenant: ACCOUNT, status: 'built', ip: '10.99.0.4' };
test('1, 2, 3: a demo server tear down lists its items and account, sends once, and a cut run keeps what is left', async ({ page }) => {
  const w = await demoWorld(page, { servers: [SERVER] });
  let left = ['Virtual machine 120', 'IP 10.99.0.4'];
  await page.route('**/api/teardown/demo/stream?*', (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse({ done: true, dry: true, account: ACCOUNT, removes: left }));
    left = ['IP 10.99.0.4'];
    return r.fulfill(sse({ event: { step: 'vm', state: 'ok', note: 'Virtual machine 120 removed' } }));
  });
  await page.goto('/#demo');
  await page.getByRole('button', { name: 'Tear down', exact: true }).click();
  const del = page.getByRole('button', { name: 'Remove these', exact: true });
  await expect(page.locator('main')).toContainText('Virtual machine 120');
  await expect(page.locator('[data-real-account].is-review').last()).toContainText('Account2001');
  expect(w.changes).toEqual([]);
  await del.dblclick();
  await expect(page.locator('[data-removal-result]')).toBeVisible();
  await expect(page.locator('[data-removed="left"]')).toContainText('IP 10.99.0.4');
  await expect(page.locator('[data-removed="left"]')).not.toContainText('Virtual machine 120');
  expect(w.changes).toHaveLength(1);
});

test('4: Runs and teardown has its own row, opens each run, and tells unread from none', async ({ page }) => {
  const w = await demoWorld(page, { runs: [KIT] });
  await page.goto('/#demos');
  await page.getByRole('link', { name: /^Runs and teardown/ }).click();
  await expect(page.locator('main h1')).toHaveText('Runs and teardown');
  await expect(page.locator('main')).toContainText('Demo for lakeside');
  for (const href of ['#demo', '#demo-data', '#lab']) await expect(page.locator(`main .demo-view-links a[href="${href}"]`)).toBeVisible();
  w.runs = [];
  await page.reload();
  await expect(page.locator('main')).not.toContainText('Demo for lakeside');
  w.runsStatus = 500;
  await page.reload();
  await expect(page.locator('main')).toContainText("Couldn't load the demos you built");
  expect(w.changes).toEqual([]);
});

test('8, 9: the old addresses still open their pages, and a look-only account deletes nothing', async ({ page }) => {
  const { w, lab } = await labs(page, [LAB], { target: { known: true, tenant: ACCOUNT, label: NAME, writable: false }, runs: [KIT] });
  for (const [hash, title] of [['#lab', 'Build a lab'], ['#demo', 'Demo server'], ['#demo-data', 'Regional sites'], ['#provision?mode=site', ''], [`#automate?run=${KIT.id}`, '']] as const) {
    await page.goto('about:blank');
    await page.goto(`/${hash}`);
    await expect(page.locator('main h1').first(), hash).toBeVisible();
    if (title) await expect(page.locator('main h1').first(), hash).toHaveText(title);
  }
  await page.goto('/#demo-data');
  const card = page.locator('[data-panel-id="provision-seed-teardown"]');
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Tear down demo', exact: true }).and(page.locator(':enabled'))).toHaveCount(0);
  expect([...w.changes, ...writes(lab)]).toEqual([]);
});

// Pictures: LOOK_12B_PICTURES=<folder>.
const PICTURES = process.env.LOOK_12B_PICTURES;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const [on, sizes] of [['on a computer', [[1440, 900], [1000, 900]]], ['on a phone', [[1024, 900]]]] as [string, [number, number][]][]) {
  test(`7, 10: lab and runs read and fit ${on}, in light and dark, with no thick edge`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    const { lab } = await labs(page, [LAB], { runs: [KIT] });
    lab.teardown = () => ({ ok: false, error: 'some things were left in place', build: gone(LAB, 'remove-failed', ['Grid network 10.20.0.0/24: it now holds things this build did not make: printer'], ['10.20.0.0/24']) });
    // No step has one edge thicker than the others.
    const plainSteps = async (where: string) => expect(await page.getByRole('navigation', { name: 'Wizard steps' }).getByRole('button').evaluateAll((els) => els.map((el) => { const s = getComputedStyle(el); return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth]; }).filter((b) => new Set(b).size > 1)), where).toEqual([]);
    const look = (name: string) => eachLook(page, sizes, async (width, _height, theme) => {
      expect(await faults(page, 'main'), `${name} at ${width}px in ${theme}`).toEqual([]);
      if (name === 'lab') await plainSteps(`${width}px in ${theme}`);
      if (!PICTURES) return;
      await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); });
      for (const to of ['Advanced', 'Novice'] as const) {
        await view(page, to).evaluate((el: HTMLElement) => el.click());
        await expect(view(page, to)).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-${to.toLowerCase()}-app.png`, fullPage: true });
      }
    });
    await page.goto('/#demos?show=runs');
    await expect(page.locator('main')).toContainText('Demo for lakeside');
    await look('runs');
    await page.goto('/#lab');
    await expect(note(page).first()).toContainText('Account2001');
    await expect(page.getByRole('navigation', { name: 'Wizard steps' }).locator('[aria-current="step"]')).toHaveText('1 Who and where');
    await look('lab');
    const lines = page.getByRole('button', { name: 'Acme', exact: true });
    await lines.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Tear down', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Delete these' })).toBeEnabled();
    await look('lab-check');
    await page.getByRole('button', { name: 'Delete these' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-lab-result="left"]')).toBeVisible();
    await look('lab-result');
  });
}
