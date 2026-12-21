import { mkdirSync, readFileSync } from 'node:fs';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { eachLook, expectStep, goToWizardStep, nextStep, startJob, wizard } from './wizard-helpers';
import { ACCOUNT, demoWorld, EXAMPLES, faults, json, KIT, NAME, SPACE, sse, STEPS, switchAccount } from './demo-world';
import type { Page } from '@playwright/test';

// New look, step 12a: preparing a demo account is real work, so every page says
// which account it changes, nothing builds by itself, the demo server is off
// until it is ticked, and a run is never started twice.
// Numbers in the names are the checks in mockups/new-look/checks-12a.md.
const SERVER = /Include a demo DNS server/;
const note = (page: Page) => page.locator('[data-real-account]:visible');
const view = (page: Page, name: 'Novice' | 'Advanced') => page.getByRole('banner').getByRole('group', { name: 'View', exact: true }).getByRole('button', { name, exact: true });
const READY = { done: true, dry: true, ready: true, account: ACCOUNT, size: { ram: 4096, cores: 3, disk: '64G' }, checks: [{ ok: true, says: 'The host answers' }], steps: STEPS };
const PAGES = ['#demos', '#automate?job=demo', '#automate?job=demo&more=1', '#demo', '#demo-data', '#demos?show=examples', '#demos?show=runs', '#lab'];

async function kit(page: Page, reply: (b: any) => object = (b) => (b.dry
  ? { ok: true, dry_run: true, account: ACCOUNT, subnets: [{ address: '10.30.1.0/24', name: 'lakeside', id: '(dry-run)' }], ...(b.input.include_server ? { server: { ready: true, ram: 4096, cores: 3, disk: '64G' } } : {}) }
  : { ok: true, run: { id: 'r1', job: 'demo', objects: [] } })) {
  const posts: any[] = [];
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); posts.push(b); return json(r, reply(b)); });
  return posts;
}
async function details(page: Page) {
  const box = await startJob(page, 'demo');
  await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
  await nextStep(box, 3, 'Details');
  await box.getByRole('textbox', { name: 'Customer or call name' }).fill('lakeside');
  return box;
}
const check = (box: ReturnType<typeof wizard>) => nextStep(box, 4, 'Check what will be made');
const INPUT = { space: SPACE, space_name: 'Baseline Space', customer: 'lakeside', region: 'amer' };

// The pages that prepare an account say it makes real changes, and point to the samples.
const PREPARES = ['#demo', '#demo-data', '#demos?show=examples', '#demos?show=runs'];
test('1, 2, 10: opening, reloading, old links and switching the view build nothing, and every page that prepares an account says it makes real changes', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await demoWorld(page, { runs: [KIT], examples: EXAMPLES });
  for (const hash of [...PAGES, '#provision', '#provision?mode=seed', '#automate?job=demo&include_server=true']) {
    // Opened from the page before it, then cold.
    await page.goto(`/${hash}`);
    await expect(page.locator('main h1').first()).toBeVisible();
    for (const to of ['Advanced', 'Novice'] as const) { await view(page, to).click(); await expect(view(page, to)).toHaveAttribute('aria-pressed', 'true'); }
    await page.goto(`/${hash}`);
    await page.reload();
    await expect(page.locator('main h1').first()).toBeVisible();
    if (PREPARES.includes(hash)) {
      await expect(note(page).first(), hash).toContainText('Real changes.');
      await expect(note(page).first(), hash).toContainText('never a customer’s');
      await expect(note(page).first().getByRole('link', { name: 'Present a demo' }), hash).toHaveAttribute('href', 'present.html');
    }
    if (hash === '#automate?job=demo') for (const words of ['Real changes.', 'It uses samples only.']) await expect(wizard(page).locator('[data-real-account]')).toContainText(words);
  }
  for (const hash of PREPARES) expect(PAGES).toContain(hash);
  for (const purpose of ['demo', 'network']) {
    await page.evaluate((p) => localStorage.setItem('purpose', p), purpose);
    await page.goto('/#demos');
    await page.reload();
    await expect(page.locator('[data-page-index="demos"]')).toBeVisible();
  }
  expect(w.changes).toEqual([]);
  expect(w.previews).toEqual([]);
});

test('2, 4: the server is off until it is ticked, in the steps and under More options', async ({ page }) => {
  await demoWorld(page);
  const posts = await kit(page);
  // A draft from before this change holds the old default, which nobody ticked.
  await page.addInitScript(([key, space]) => localStorage.setItem(key, JSON.stringify({ server: true, space, spaceName: 'Baseline Space', customer: 'old-call', region: 'amer' })),
    [`bloxsmith:wizard:${encodeURIComponent(ACCOUNT)}:job-demo`, SPACE]);
  let box = await details(page);
  await expect(box.getByRole('checkbox', { name: SERVER })).not.toBeChecked();
  await check(box);
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
  await expect(box.locator('[data-write-line="server"]')).toHaveCount(0);
  await box.getByRole('button', { name: 'Build it', exact: true }).click();
  await expectStep(box, 5, 'Built');
  expect(posts).toEqual([{ job: 'demo', dry: true, input: { ...INPUT, include_server: false } }, { job: 'demo', dry: false, account: ACCOUNT, input: { ...INPUT, include_server: false } }]);

  posts.length = 0;
  box = await details(page);
  await box.getByRole('checkbox', { name: SERVER }).check();
  await check(box);
  const line = box.locator('[data-write-line="server"]');
  await expect(line).toContainText('Build a demo DNS server');
  await expect(line).toContainText('4 GB memory, 3 cores, 64 GB disk');
  await expect(line).toContainText('about 15 minutes');
  await expect(line).toContainText('does not know what that costs');
  await box.getByRole('button', { name: 'Build it', exact: true }).click();
  await expectStep(box, 5, 'Built');
  // The result says the server is still being built, not that all is ready.
  await expect(box).toContainText('The demo server is building');
  expect(posts.map((p) => [p.dry, p.input.include_server])).toEqual([[true, true], [false, true]]);

  await page.goto('about:blank');
  await page.goto('/#automate?job=demo&more=1');
  await page.locator('[data-more="fewer"]').click();
  await expect(page.getByRole('checkbox', { name: SERVER })).not.toBeChecked();
});

test('3: Build a demo names the connection and account, and stops when it cannot tell or it changed', async ({ page }) => {
  const w = await demoWorld(page);
  const posts = await kit(page);
  const box = await details(page);
  await page.goBack();
  await expect(note(page)).toContainText(`Connection${NAME}`);
  await expect(note(page)).toContainText('Account2001');
  await page.goForward();
  await check(box);
  const build = box.getByRole('button', { name: 'Build it', exact: true });
  await expect(build).toBeEnabled();
  await expect(note(page)).toContainText(`Connection${NAME}`);
  // Switched after Preview: the review goes, and is made again for the new one.
  await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other account', writable: true });
  await expect(build).toHaveCount(0);
  // Not readable: there is nothing to press but Check again.
  await switchAccount(page, w, { known: false, reason: 'Two keys disagree.' });
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(note(page)).toContainText('cannot tell which account this is');
  await expect(build).toHaveCount(0);
  await expect(box.locator('.wizard-nav').getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
  expect(posts.filter((p) => !p.dry)).toEqual([]);
});

test('3, 4, 6: the demo server review has the shared layout, the account and the size, and one Build it', async ({ page }) => {
  const w = await demoWorld(page);
  await page.route('**/api/provision/demo/stream?*', (r) => r.fulfill(r.request().url().includes('dry=1') ? sse(READY) : sse({ event: { step: 'vm', state: 'ok', note: 'Server made' } }, { done: true })));
  await page.goto('/#demo');
  const box = wizard(page);
  await goToWizardStep(page, 4);
  await expectStep(box, 4, 'Check what will be made');
  const footer = box.locator('.wizard-nav');
  await expect(footer.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(1);
  await expect(box.locator('.wizard-account')).toHaveText(NAME);
  const review = box.locator('.wizard-preview');
  for (const words of [`Connection${NAME}`, 'Account2001', '4 GB memory, 3 cores, 64 GB disk', 'Build the demo server on Proxmox', 'The host answers']) await expect(review).toContainText(words);
  expect(w.changes).toEqual([]);
  await footer.getByRole('button', { name: 'Build it', exact: true }).dblclick();
  await expectStep(box, 5, 'Built');
  await expect(box).toContainText('The demo server is built.');
  await expect(box).toContainText('vm: Server made');
  expect(w.changes).toEqual([`GET /api/provision/demo/stream?dry=0&account=${encodeURIComponent(ACCOUNT)}`]);
});

test('3: the demo server is not built after a switch of account, or when the account is unknown', async ({ page }) => {
  const w = await demoWorld(page);
  await page.route('**/api/provision/demo/stream?*', (r) => r.fulfill(sse({ ...READY, account: w.target.tenant ?? '' })));
  await page.goto('/#demo');
  const box = wizard(page);
  const build = box.getByRole('button', { name: 'Build it', exact: true });
  await goToWizardStep(page, 4);
  await expect(build).toBeEnabled();
  await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other account', writable: true });
  await expect(build).toHaveCount(0);
  await switchAccount(page, w, { known: false, reason: 'Two keys disagree.' });
  await expect(note(page).first()).toContainText('cannot tell which account this is');
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box.locator('.wizard-nav').getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
  await expect(build).toHaveCount(0);
  expect(w.changes).toEqual([]);
});

const REGIONS = 'regions=amer%2Cemea%2Capac';
const seedPreview = { done: true, account: ACCOUNT, succeeded: 2, failed: 0, skipped: 0, total: 2, summary: {} };
const seedCard = (page: Page) => page.locator('[data-panel-id="provision-seed-request"]');

test('3, 4: regional sites send the same choices, name the account, and stop when it is unknown', async ({ page }) => {
  const w = await demoWorld(page);
  await page.route('**/api/provision/seed-demo/stream?*', (r) => r.fulfill(sse(r.request().url().includes('dry=1') ? seedPreview : { ...seedPreview, account: undefined })));
  await page.goto('/#demo-data');
  const card = seedCard(page), make = card.getByRole('button', { name: 'Make demo data', exact: true });
  await expect(note(page).first()).toContainText(`Connection${NAME}`);
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(make).toBeEnabled();
  await expect(card.locator('[data-real-account].is-review')).toContainText('Account2001');
  await make.click();
  await expect(card.getByText('Demo data made.')).toBeVisible();
  expect(w.previews).toEqual([`GET /api/provision/seed-demo/stream?dry=1&${REGIONS}`]);
  expect(w.changes).toEqual([`GET /api/provision/seed-demo/stream?dry=0&${REGIONS}&account=${encodeURIComponent(ACCOUNT)}`]);
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(make).toBeEnabled();
  await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other account', writable: true });
  await expect(make).toBeDisabled();
  await expect(card).toContainText('The account changed after this preview.');
  await switchAccount(page, w, { known: false, reason: 'Two keys disagree.' });
  await expect(card).toContainText('cannot tell which account this is');
  await expect(make).toBeDisabled();
  expect(w.changes).toHaveLength(1);
});

test('5: Personal examples has its own row, and adding, using again and removing still work', async ({ page }) => {
  const w = await demoWorld(page);
  await page.goto('/#demos');
  const real = page.getByRole('region', { name: 'Prepare a demo account' });
  await expect(real.getByRole('link', { name: /^Runs and teardown/ })).toBeVisible();
  expect(await real.locator('a strong').allTextContents()).toEqual(['Personal examples', 'Regional sites', 'Demo server', 'Build a demo', 'Build a lab', 'Runs and teardown']);
  await real.getByRole('link', { name: /^Personal examples/ }).click();
  await expect(page.locator('main h1')).toHaveText('Personal examples');
  await expect(note(page).first()).toContainText(`Connection${NAME}`);
  const row = page.locator('[data-demo-data]');
  await row.getByRole('button', { name: 'Set up demo data' }).click();
  await expect(row).toContainText('Make IP space bloxsmith-demo-jsmith');
  await expect(row.locator('[data-real-account]')).toContainText('Account2001');
  expect(w.changes).toEqual([]);
  await row.getByRole('button', { name: 'Make this change' }).click();
  await expect(row).toContainText('Your demo data is ready.');
  await page.reload();
  await expect(row).toContainText('jsmith.bloxsmith-demo.test');
  await row.getByRole('button', { name: 'Remove demo data' }).click();
  await row.getByRole('button', { name: 'Make this change' }).click();
  await expect(row).toContainText('Your demo data is deleted.');
  expect(w.changes).toEqual(['POST /api/demo-data {"dry":false,"confirm":"make-code"}', 'POST /api/demo-data/remove {"dry":false,"confirm":"remove-code"}']);
  await page.getByRole('link', { name: 'Back to Demos' }).click();
  await expect(page.locator('[data-page-index="demos"]')).toBeVisible();
});

test('7: a regional run stays on screen after leaving and coming back, and cannot start twice', async ({ page }) => {
  const w = await demoWorld(page);
  let finish!: () => void;
  const held = new Promise<void>((resolve) => { finish = resolve; });
  await page.route('**/api/provision/seed-demo/stream?*', async (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse(seedPreview));
    await held;
    return r.fulfill(sse({ template: 'amer/hq.yaml', phase: 'succeeded' }, { template: 'amer/lab.yaml', phase: 'skipped' }, { done: true, succeeded: 1, failed: 0, skipped: 1, total: 2 }));
  });
  try {
    await page.goto('/#demo-data');
    const card = seedCard(page), make = card.getByRole('button', { name: 'Make demo data', exact: true });
    await card.getByRole('button', { name: 'Preview', exact: true }).click();
    await make.dblclick();
    await expect(card).toContainText(`Making demo data for Americas, Europe, Asia Pacific, in the template's own IP space, on ${NAME}.`);
    await page.evaluate(() => { location.hash = '#demos'; });
    await expect(page.locator('[data-page-index="demos"]')).toBeVisible();
    await page.evaluate(() => { location.hash = '#demo-data'; });
    await expect(card).toContainText('Making demo data for Americas');
    await expect(card.getByRole('button', { name: 'Running…' })).toBeDisabled();
    await expect(make).toHaveCount(0);
    // Deleting them at the same time is off too, with the reason.
    const down = page.locator('[data-panel-id="provision-seed-teardown"]');
    await expect(down.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
    await expect(down).toContainText('wait until the demo data for Americas');
    expect(w.changes).toHaveLength(1);
    finish();
    const did = card.locator('[data-run-outcome]');
    await expect(did.locator('[data-outcome="succeeded"]')).toContainText('amer/hq.yaml');
    await expect(did.locator('[data-outcome="skipped"]')).toContainText('amer/lab.yaml');
    expect(w.changes).toHaveLength(1);
  } finally { finish(); }
});

test('7: a demo still being built is shown, and neither page offers a second build', async ({ page }) => {
  const w = await demoWorld(page, { runs: [{ ...KIT, status: 'building' }], servers: [{ change: 'c-20260101-090000', tenant: ACCOUNT, status: 'building', ip: '10.99.0.4' }] });
  await kit(page);
  await page.route('**/api/provision/demo/stream?*', (r) => r.fulfill(sse(READY)));
  await page.goto('/#demo');
  const box = wizard(page);
  await goToWizardStep(page, 4);
  await expect(box.locator('[data-demo-going]')).toContainText('Demo server 10.99.0.4 is still being built.');
  await expect(box.locator('.wizard-preview')).toContainText('4 GB memory');
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  await page.goto('about:blank');
  const job = await details(page);
  await check(job);
  await expect(job.locator('[data-demo-wait]')).toContainText('Demo for lakeside is still being built.');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  expect(w.changes).toEqual([]);
});

test('7: a demo whose server is still being built or removed holds the next build, wherever it is recorded', async ({ page }) => {
  const server = { change: 'c-20260101-090000', tenant: ACCOUNT, status: 'building', ip: '10.99.0.4' };
  // The run itself says built as soon as its server has started.
  const w = await demoWorld(page, { runs: [{ ...KIT, objects: [...KIT.objects, { id: server.change, kind: 'demo_server', label: 'demo server', state: 'created' }] }], kits: { [server.change]: server } });
  await kit(page);
  let job = await details(page);
  await check(job);
  await expect(job.locator('[data-demo-wait]')).toContainText('Demo server 10.99.0.4 is still being built.');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  Object.assign(w, { runs: [], kits: {}, older: [{ ...server, status: 'removing' }] });
  await page.goto('about:blank');
  job = await details(page);
  await check(job);
  await expect(job.locator('[data-demo-wait]')).toContainText('Demo server 10.99.0.4 is still being removed.');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  w.older = [];
  await page.goto('about:blank');
  job = await details(page);
  await check(job);
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
  expect(w.changes).toEqual([]);
});

test('7: after a reload the running regional job is shown, nothing starts beside it, and then its result', async ({ page }) => {
  const job = { running: true, kind: 'make', regions: ['amer', 'emea'], started: '2026-01-01T09:00:00Z', ended: null as string | null, frames: [{ step: '[amer/hq.yaml] Creating subnet' }, { template: 'amer/hq.yaml', phase: 'succeeded' }] as object[] };
  const w = await demoWorld(page, { job });
  await page.route('**/api/provision/seed-demo/stream?*', (r) => r.fulfill(sse(seedPreview)));
  const said = page.locator('[data-regional-job]');
  for (const at of ['/#demos?show=runs', '/#demo-data']) {
    await page.goto(at);
    await expect(said).toContainText("Making regional sites for Americas, Europe, in the template's own IP space. It is still running, with 1 finished so far.");
  }
  for (const panel of ['provision-seed-request', 'provision-seed-teardown']) {
    const card = page.locator(`[data-panel-id="${panel}"]`);
    await expect(card.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
    await expect(card).toContainText('wait for this to finish');
  }
  Object.assign(job, { running: false, ended: '2026-01-01T09:05:00Z', frames: [...job.frames, { template: 'emea/lab.yaml', error: 'Infoblox refused the network.', rollback: { outcome: 'incomplete', deleted: 1, attempted: 2, residual: [{ kind: 'subnet', label: '10.40.1.0/24', status: 500 }] } }, { done: true, succeeded: 1, failed: 1, skipped: 0, total: 2 }] });
  for (const at of ['/#demo-data', '/#demos?show=runs']) {
    await page.goto('about:blank');
    await page.goto(at);
    await expect(said.locator('[data-outcome="succeeded"]')).toContainText('amer/hq.yaml');
    await expect(said.locator('[data-outcome="failed"]')).toContainText('10.40.1.0/24');
    await expect(said).toContainText('Before you try again, tear down emea/lab.yaml');
    // Told in the past, and never as made when part of it was not.
    await expect(said).toContainText("Tried to make regional sites for Americas, Europe, in the template's own IP space. It ended at");
    // The buttons it names are on Regional sites.
    await expect(said.getByRole('link', { name: 'Regional sites', exact: true })).toHaveCount(at === '/#demo-data' ? 0 : 1);
    expect(await faults(page, '[data-regional-job]'), at).toEqual([]);
  }
  w.job = null; // another account: the server says nothing about it
  await page.reload();
  await expect(page.locator('main')).toContainText('No regional sites have been made or deleted on this account');
  await expect(said).toHaveCount(0);
  expect(w.changes).toEqual([]);
});

test('7: someone who cannot run the regional job is told only that one runs or has ended', async ({ page }) => {
  const w = await demoWorld(page, { job: { running: true, hidden: true } });
  const said = page.locator('[data-regional-job]');
  await page.goto('/#demos?show=runs');
  await expect(said).toHaveText('A regional job is running on this account. Only someone who can run it sees the details.');
  await page.goto('/#demo-data');
  await expect(said).toContainText('A regional job is running on this account.');
  await expect(page.locator('[data-panel-id="provision-seed-request"]').getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
  w.job = { running: false, hidden: true };
  await page.reload();
  await expect(said).toHaveText('The last regional job on this account has ended. Only someone who can run it sees the details.');
});

test('7: a token removed in another tab takes a finished job off this one', async ({ page }) => {
  const frames = [{ template: 'amer/hq.yaml', phase: 'succeeded' }, { done: true }];
  const w = await demoWorld(page, { job: { running: false, kind: 'remove', regions: ['amer'], started: '2026-01-01T09:00:00Z', ended: '2026-01-01T09:05:00Z', frames } });
  const said = page.locator('[data-regional-job]');
  await page.goto('/#demos?show=runs');
  await page.evaluate(() => localStorage.setItem('dashToken', 'made-up-token'));
  await expect(said).toContainText('amer/hq.yaml');
  const other = await page.context().newPage();
  await other.route('**/other-tab', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Other tab</title>' }));
  await other.goto(new URL('/other-tab', page.url()).href);
  w.job = { running: false, hidden: true }; // what the server sends without the token
  await other.evaluate(() => localStorage.removeItem('dashToken'));
  await expect(said).toHaveText('The last regional job on this account has ended. Only someone who can run it sees the details.');
  await expect(page.getByText('amer/hq.yaml')).toHaveCount(0);
});

test('8: a cut regional run says nothing about trying again while the server is still running it', async ({ page }) => {
  const w = await demoWorld(page);
  const job = { running: true, kind: 'make', regions: ['amer'], started: '2026-01-01T09:00:00Z', ended: null as string | null, frames: [{ step: '[amer/hq.yaml] Creating subnet' }] };
  await page.route('**/api/provision/seed-demo/stream?*', (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse(seedPreview));
    w.job = job;
    return r.fulfill(sse({ step: '[amer/hq.yaml] Creating subnet' }));
  });
  await page.goto('/#demo-data');
  const card = seedCard(page);
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await card.getByRole('button', { name: 'Make demo data', exact: true }).click();
  await expect(page.locator('[data-regional-job="running"]')).toContainText('It is still running.');
  await expect(card.locator('[data-run-outcome]')).toContainText('Nothing was confirmed before the connection closed');
  await expect(card.locator('[data-run-again]')).toHaveCount(0);
  Object.assign(job, { running: false, ended: '2026-01-01T09:05:00Z' });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:token-changed')));
  await expect(page.locator('[data-regional-job="ended"]')).toBeVisible();
  // Said by the server's record and by what this page saw, the same way.
  await expect(card.locator('[data-run-again]')).toContainText(Array(2).fill('Before you try again, tear down amer/hq.yaml'));
  expect(w.changes).toHaveLength(1);
});

test('3: one network and one site from a template are not made after a switch of account', async ({ page }) => {
  const w = await demoWorld(page);
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [{ id: 'ipam/address_block/look', address: '10.10.0.0', cidr: 16, name: 'look-block' }] }));
  await page.route('**/api/provision/stream?*', (r) => r.fulfill(sse({ done: true, account: ACCOUNT, subnet: { id: null, address: '10.10.1.0', cidr: 24 } })));
  await page.route('**/api/provision/site/stream?*', (r) => r.fulfill(sse({ done: true, account: ACCOUNT, result: { site: 'amer-lab', dry_run: true, subnets: [{ address: '10.1.0.0/24', name: 'users' }] } })));
  const back = { known: true, tenant: ACCOUNT, label: NAME, writable: true };
  for (const [at, panel, make, sent] of [['/#automate?job=network&more=1', 'provision-subnet-request', 'Create network', '/api/provision/stream?'], ['/#automate?job=branch&more=1', 'provision-site-request', 'Build site', '/api/provision/site/stream?']] as const) {
    w.changes.length = 0;
    await page.goto('about:blank');
    await page.goto(at);
    const card = page.locator(`[data-panel-id="${panel}"]`);
    if (make === 'Create network') {
      await pickOption(card.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
      await pickOption(card.getByRole('combobox', { name: 'Address block', exact: true }), 'ipam/address_block/look');
    } else await pickOption(card.locator('select').filter({ has: page.locator('option[value="amer/lab/look.yaml"]') }), 'amer/lab/look.yaml');
    await card.getByRole('button', { name: 'Preview', exact: true }).click();
    const go = card.getByRole('button', { name: /^(Make|Create network|Build)/ }).last();
    await expect(go).toBeEnabled();
    await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other account', writable: true });
    await expect(go).toBeDisabled();
    await expect(card).toContainText('The account changed after this preview.');
    await switchAccount(page, w, back);
    await expect(go).toBeEnabled();
    await go.click();
    await expect.poll(() => w.changes.length).toBe(1);
    expect(w.changes[0]).toContain(sent);
    expect(w.changes[0]).toContain(`&account=${encodeURIComponent(ACCOUNT)}`);
  }
});

test('8: a failed regional run lists what was made and what is left, and the retry sends the same request', async ({ page }) => {
  const w = await demoWorld(page);
  let runs = 0;
  await page.route('**/api/provision/seed-demo/stream?*', (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse(seedPreview));
    runs++;
    if (runs === 1) return r.fulfill(sse({ template: 'amer/hq.yaml', phase: 'succeeded' }, { template: 'emea/lab.yaml', error: 'Infoblox refused the network.', rollback: { outcome: 'incomplete', deleted: 1, attempted: 2, residual: [{ kind: 'subnet', label: '10.40.1.0/24', status: 500 }] } },
      { done: true, succeeded: 1, failed: 1, skipped: 0, total: 2 }));
    // The connection drops with no last word.
    return r.fulfill(sse({ template: 'amer/hq.yaml', phase: 'skipped' }, { step: '[emea/lab.yaml] Creating subnet' }));
  });
  await page.goto('/#demo-data');
  const card = seedCard(page), did = card.locator('[data-run-outcome="make"]');
  const go = async () => { await card.getByRole('button', { name: 'Preview', exact: true }).click(); await card.getByRole('button', { name: 'Make demo data', exact: true }).click(); };
  await go();
  await expect(did.locator('[data-outcome="succeeded"]')).toHaveText(/Made: 1\s*amer\/hq\.yaml/);
  await expect(did.locator('[data-outcome="failed"]')).toContainText('emea/lab.yaml: Infoblox refused the network.');
  await expect(did.locator('[data-outcome="failed"]')).toContainText('10.40.1.0/24');
  // The server skips a site with anything left in it, so a half-made one goes first.
  await expect(did.locator('[data-run-again]')).toHaveText('Before you try again, tear down emea/lab.yaml. It may be half made, and a site with anything left in it is skipped as already there. Then press Preview, and Make demo data.');
  await go();
  await expect(did.locator('[data-outcome="skipped"]')).toContainText('amer/hq.yaml');
  await expect(did).toContainText('Anything not listed here has no answer');
  await expect(did.locator('[data-run-again]')).toContainText('tear down emea/lab.yaml');
  await expect(card.getByText('Demo data made.')).toHaveCount(0);
  expect(new Set(w.changes).size).toBe(1);
  expect(w.changes).toHaveLength(2);
});

test('3, 11: a refusal from the server is shown as it is, with nothing listed as made', async ({ page }) => {
  const w = await demoWorld(page);
  const why = 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.';
  await page.route('**/api/provision/seed-demo/stream?*', (r) => r.fulfill(sse(r.request().url().includes('dry=1') ? seedPreview : { error: why, outcome: 'not-sent' })));
  await page.goto('/#demo-data');
  const card = seedCard(page);
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  await card.getByRole('button', { name: 'Make demo data', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText(why);
  await expect(card.locator('[data-run-outcome]')).toHaveCount(0);
  expect(w.changes).toHaveLength(1);
});

test('11: on a look-only account nothing can be built, and a needed change reference holds the button', async ({ page }) => {
  const w = await demoWorld(page, { target: { known: true, tenant: ACCOUNT, label: NAME, writable: false } });
  await kit(page);
  await page.route('**/api/provision/demo/stream?*', (r) => r.fulfill(sse(READY)));
  const box = await details(page);
  await check(box);
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Preview only, changes are off' })).toBeDisabled();
  await page.goto('about:blank');
  await page.goto('/#demo');
  await goToWizardStep(page, 4);
  await expect(wizard(page).getByRole('button', { name: 'Preview only, changes are off' })).toBeDisabled();
  await switchAccount(page, w, { known: true, tenant: ACCOUNT, label: NAME, writable: true, require_ref: true });
  await wizard(page).getByRole('button', { name: 'Preview', exact: true }).click();
  const build = wizard(page).getByRole('button', { name: 'Build it', exact: true });
  await expect(build).toBeDisabled();
  await wizard(page).getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await expect(build).toBeEnabled();
  expect(w.changes).toEqual([]);
});

// Pictures: LOOK_12A_PICTURES=<folder>, LOOK_12_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_12A_PICTURES;
const MOCKUP = process.env.LOOK_12_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const [on, sizes] of [['on a computer', [[1440, 900], [1000, 900]]], ['on a phone', [[1024, 900]]]] as [string, [number, number][]][]) {
  test(`12: the pages read and fit ${on}, in light and dark, by keyboard too`, async ({ page, context }) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    await demoWorld(page, { examples: EXAMPLES });
    await kit(page);
    await page.route('**/api/provision/demo/stream?*', (r) => r.fulfill(sse(READY)));
    await page.route('**/api/provision/seed-demo/stream?*', (r) => r.fulfill(sse(seedPreview)));
    const look = (name: string, within = 'main') => eachLook(page, sizes, async (width, _height, theme) => {
      expect(await faults(page, within), `${name} at ${width}px in ${theme}`).toEqual([]);
      if (!PICTURES) return;
      await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); });
      for (const to of ['Advanced', 'Novice'] as const) {
        await view(page, to).evaluate((el: HTMLElement) => el.click());
        await expect(view(page, to)).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-${to.toLowerCase()}-app.png`, fullPage: true });
      }
    });
    await page.goto('/#demos');
    await expect(page.getByRole('link', { name: /^Runs and teardown/ })).toBeVisible();
    await look('demos');
    await page.goto('/#demos?show=examples');
    await expect(page.locator('[data-demo-state="ready"]')).toBeVisible();
    await expect(note(page).first()).toContainText('Account2001');
    const links = [page.getByRole('link', { name: 'Back to Demos' }), page.getByRole('link', { name: 'Present a demo' }).last(), page.getByRole('button', { name: 'Remove demo data' })];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await links[0].focus();
      for (const next of links.slice(1)) { await page.keyboard.press('Tab'); await expect(next).toBeFocused(); expect(await next.evaluate((el) => { const s = getComputedStyle(el); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1) || s.boxShadow !== 'none'; })).toBe(true); }
    }
    await look('examples');
    await page.goto('/#demo');
    await goToWizardStep(page, 4);
    await expect(wizard(page).getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
    await look('server-check', '[data-wizard]');
    await page.goto('/#demo-data');
    await seedCard(page).getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(seedCard(page).getByRole('button', { name: 'Make demo data', exact: true })).toBeEnabled();
    await look('regional-check', '[data-panel-id="provision-seed-request"]');
    const box = await details(page);
    await box.getByRole('checkbox', { name: SERVER }).check();
    await look('build-details', '[data-wizard]:not([hidden])');
    await check(box);
    await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
    await look('build-check', '[data-wizard]:not([hidden])');
    if (PICTURES && MOCKUP) {
      const mock = await context.newPage();
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const [width, height] of sizes) for (const theme of ['light', 'dark']) for (const mode of ['novice', 'advanced']) {
        await mock.setViewportSize({ width, height });
        await mock.goto(`http://mockup.test/?screen=demos&mode=${mode}&theme=${theme}`);
        await mock.screenshot({ path: `${PICTURES}/demos-${width}-${theme}-${mode}-mockup.png`, fullPage: true });
      }
      await mock.close();
    }
  });
}
