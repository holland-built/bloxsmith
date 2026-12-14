import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { ACCOUNT, demoWorld, json, SPACE, sse, type World } from './demo-world';
import { wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

// New look, step 9c: a change sent from the full form under More options is
// remembered like one sent from the step-by-step form, so a stream that breaks
// off is never followed by a second one. Made-up data only.
const DOUBT = 'The last try may have worked. Check before you make it again.';
const SITE = { site: 'amer-lab', subnets: [{ id: 'ipam/subnet/1', address: '10.1.0.0/24', name: 'users' }] };
const SUBNET = { id: 'ipam/subnet/9', address: '10.10.1.0', cidr: 24 };
const JOBS = {
  network: { path: '/api/provision/stream', panel: 'provision-subnet-request', make: 'Create network', plan: { subnet: { ...SUBNET, id: null } }, end: { done: true, subnet: SUBNET }, record: null },
  branch: { path: '/api/provision/site/stream', panel: 'provision-site-request', make: 'Build site', plan: { result: { ...SITE, dry_run: true } }, end: { done: true, result: SITE }, record: { site: 'amer-lab' } },
  demo: { path: '/api/provision/seed-demo/stream', panel: 'provision-seed-request', make: 'Make demo data', plan: { succeeded: 1, failed: 0, skipped: 0, total: 1 }, end: { done: true, succeeded: 1, failed: 0, skipped: 0, total: 1 }, record: { regions: ['amer', 'emea', 'apac'] } },
} as const;
type Id = keyof typeof JOBS;
const IDS = Object.keys(JOBS) as Id[];
const STEP = { step: 'Creating subnet' };

/** The live stream answers with these frames and then the connection closes. */
async function world(page: Page, id: Id, frames: object[], onLive = (_w: World) => {}) {
  const w = await demoWorld(page);
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [{ id: 'ipam/address_block/look', address: '10.10.0.0', cidr: 16, name: 'look-block' }] }));
  await page.route(`**${JOBS[id].path}?*`, (r) => {
    if (r.request().url().includes('dry=1')) return r.fulfill(sse({ done: true, account: ACCOUNT, ...JOBS[id].plan }));
    onLive(w);
    const live = sse(...frames);
    return r.fulfill({ ...live, body: `retry: 100\n\n${live.body}` });
  });
  return w;
}
const fresh = async (page: Page, at: string) => { await page.goto('about:blank'); await page.goto(at); };
const card = (page: Page, id: Id) => page.locator(`[data-automate-job="${id}"] [data-panel-id="${JOBS[id].panel}"]`);
async function reviewed(page: Page, id: Id) {
  await fresh(page, `/#automate?job=${id}&more=1`);
  const box = card(page, id);
  if (id === 'network') {
    await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
    await pickOption(box.getByRole('combobox', { name: 'Address block', exact: true }), 'ipam/address_block/look');
  } else if (id === 'branch') await pickOption(box.locator('select').filter({ has: page.locator('option[value="amer/lab/look.yaml"]') }), 'amer/lab/look.yaml');
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  const go = box.getByRole('button', { name: /^(Make|Create network|Build)/ }).last();
  await expect(go).toBeEnabled();
  return { box, go };
}
/** The step-by-step form of the job, opened afresh: whether it offers anything. */
async function steps(page: Page, id: Id, offered: boolean) {
  await fresh(page, `/#automate?job=${id}`);
  const foot = wizard(page).locator('.wizard-nav');
  await expect(foot.getByRole('button', { name: offered ? 'Next' : 'Start another', exact: true })).toHaveCount(1);
  await expect(foot.getByText(DOUBT)).toHaveCount(offered ? 0 : 1);
  if (!offered) for (const name of ['Next', 'Preview', 'Build it', 'Create network', 'Build site and networks']) await expect(foot.getByRole('button', { name, exact: true })).toHaveCount(0);
}

for (const id of IDS) {
  test(`1: ${id}: a live stream that breaks off or ends without a clear word is sent once, and no form offers it again until Start another`, async ({ page }) => {
    const frames: object[] = [STEP];
    const w = await world(page, id, frames);
    const { box, go } = await reviewed(page, id);
    await go.dblclick();
    await expect(box.locator('[data-job-stop]')).toContainText(DOUBT);
    await expect(box.getByRole('alert').filter({ hasText: 'may or may not have happened' })).toHaveCount(1);
    await expect(box.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
    // A browser opens a broken stream again by itself, unless the page has closed it: after 3 seconds, or the 0.1 this stream asks for.
    await page.waitForTimeout(1000);
    expect(w.changes).toHaveLength(1);
    await steps(page, id, false);
    await fresh(page, `/#automate?job=${id}&more=1`);
    await expect(box.locator('[data-job-stop]')).toContainText(DOUBT);
    await box.getByRole('button', { name: 'Start another', exact: true }).click();
    await expect(box.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(1);
    await steps(page, id, true);
    expect(w.changes).toHaveLength(1);

    // An end that is not clear keeps the mark the same way.
    frames.push(id === 'network' ? { error: 'the network allocation got no clear answer (status 502), so a network may or may not have been created.' }
      : { error: 'No clear answer to create host web.', rollback: { outcome: 'unknown', attempted: 1, deleted: 1, residual: [], note: 'The last create got no clear answer, so it may exist.' } });
    w.changes.length = 0;
    await (await reviewed(page, id)).go.click();
    await expect(box.locator('[data-job-stop]')).toContainText(DOUBT);
    await steps(page, id, false);
    expect(w.changes).toHaveLength(1);
  });
  test(`1: ${id}: a clear end leaves no mark`, async ({ page }) => {
    const ends: Record<string, object[]> = {
      made: [STEP, JOBS[id].end],
      refused: [{ error: 'This was previewed on another Infoblox account, so nothing was made.', outcome: 'not-sent' }],
      failed: [STEP, id === 'network' ? { error: 'the network allocation was refused: the block is full — nothing was created' } : { error: 'Infoblox refused the network.', rollback: { outcome: 'complete', attempted: 1, deleted: 1, residual: [] } }],
    };
    const frames: object[] = [];
    const w = await world(page, id, frames);
    for (const [how, sent] of Object.entries(ends)) {
      frames.splice(0, 9, ...sent);
      w.changes.length = 0;
      const { box, go } = await reviewed(page, id);
      await go.click();
      await expect(box.getByRole(how === 'made' ? 'status' : 'alert').filter({ hasText: how === 'made' ? /made|Created network|Site built\./i : /nothing was|refused/ }).first()).toBeVisible();
      await expect(box.locator('[data-job-stop]'), how).toHaveCount(0);
      await steps(page, id, true);
      expect(w.changes, how).toHaveLength(1);
    }
  });
}
test('1: a second tab that had already previewed the same network cannot send it too', async ({ page, context }) => {
  const w = await world(page, 'network', [STEP]);
  const one = await reviewed(page, 'network');
  const other = await context.newPage();
  const w2 = await world(other, 'network', [STEP]);
  const two = await reviewed(other, 'network');
  await one.go.click();
  await expect(two.box.locator('[data-job-stop]')).toContainText(DOUBT);
  await expect(two.box.getByRole('button', { name: /^(Make|Create network|Build|Preview)/ })).toHaveCount(0);
  // The mark is saved just before the change goes out, so the send can land after it.
  await expect.poll(() => w.changes.length + w2.changes.length).toBe(1);
});
for (const id of ['branch', 'demo'] as const) test(`2: ${id}: a build the server is still running is shown as running, and its end takes the mark or leaves it`, async ({ page }) => {
  const job = { running: true, kind: 'make', ...JOBS[id].record, started: '', ended: null as string | null, frames: [STEP] as object[] };
  const w = await world(page, id, [STEP], (at) => { job.started = new Date().toISOString(); at.job = job; });
  const said = page.locator('[data-regional-job]:visible').first();
  const { box, go } = await reviewed(page, id);
  await go.click();
  for (const again of [false, true]) {
    if (again) await fresh(page, `/#automate?job=${id}&more=1`);
    await expect(said).toContainText('It is still running');
    await expect(box).toContainText('wait for this to finish');
    await expect(box.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
    await expect(box.locator('[data-job-stop]')).toHaveCount(0);
  }
  await steps(page, id, false);
  // It ended with no last word: nobody knows, so the mark stays.
  Object.assign(job, { running: false, ended: new Date().toISOString() });
  await fresh(page, `/#automate?job=${id}&more=1`);
  await expect(said).toContainText('It ended at');
  await expect(box.locator('[data-job-stop]')).toContainText(DOUBT);
  // It ended clearly: the mark goes, on a page that shows that end.
  job.frames.push(id === 'demo' ? { template: 'amer/hq.yaml', phase: 'succeeded' } : STEP, JOBS[id].end);
  await fresh(page, id === 'demo' ? '/#demos?show=runs' : `/#automate?job=${id}&more=1`);
  await expect(said).toContainText(/^Made /);
  await expect(page.locator('[data-job-stop]')).toHaveCount(0);
  await steps(page, id, true);
  expect(w.changes).toHaveLength(1);
});
test('2: the end of an older job never takes the mark of a later one', async ({ page }) => {
  const w = await world(page, 'branch', [STEP], (at) => { at.job = { running: false, kind: 'make', site: 'amer-lab', started: '2026-01-01T09:00:00Z', ended: '2026-01-01T09:05:00Z', frames: [JOBS.branch.end] }; });
  const { box, go } = await reviewed(page, 'branch');
  await go.click();
  await expect(page.locator('[data-regional-job="ended"]').first()).toBeVisible();
  await expect(box.locator('[data-job-stop]')).toContainText(DOUBT);
  await steps(page, 'branch', false);
  expect(w.changes).toHaveLength(1);
});
