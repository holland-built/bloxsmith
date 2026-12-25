import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { eachLook, expectStep, nextStep, pickNetwork, wizard } from './wizard-helpers';

// New look, step 9b. It was Create a network, which moved to Proxblox
// (see moved-pages.spec.ts). What it checked for every job stays here, on
// Reserve an IP and Add a DNS record: the look of a picked card, a change sent
// with no clear answer, and a link followed again. Numbers in the names are the
// checks in mockups/new-look/checks-9b.md. The rest of Reserve an IP is in
// look-09a.spec.ts.
test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const ACCOUNT = 'baseline-tenant/-';
const HQ = 'ipam/ip_space/hq';
const BRANCH = 'ipam/ip_space/branch';
const PRINTERS = 'ipam/subnet/printers';
const URL_ALLOCATE = '**/api/selfservice/allocate';
type Body = { dry: boolean } & Record<string, unknown>;

const SPACES = [
  { id: HQ, name: 'Head office', yours: false, reason: '900 addresses free' },
  { id: BRANCH, name: 'Branch offices', yours: false, reason: '700 addresses free' },
];
const answer = (b: Body) => ({ ok: true, dry_run: b.dry, account: ACCOUNT, addresses: [{ address: '10.0.42.7' }] });

/** Made-up data: two spaces, neither of them usual, so nothing is preselected. */
async function world(page: Page) {
  const posts: Body[] = [];
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable: true } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: SPACES } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: PRINTERS, address: '10.0.42.0', cidr: 24, name: 'printers', utilization: { free: 200 } }] } }));
  await page.route(URL_ALLOCATE, (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: answer(b) }); });
  return posts;
}
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const foot = (box: Locator, name: string) => button(box.locator('.wizard-nav'), name);
const RESERVE = 'Reserve an IP';
const FIRST = 'Choose a network';
const CHECK = 'Check what will be made';
const DOUBT = 'The last try may have worked. Check before you make it again.';
const live = (posts: Body[]) => posts.filter((p) => !p.dry).length;
/** After Start another: the address names only the job, and the page has read it, so a link set next is a new one. */
const bare = async (page: Page, job: string) => {
  await expect(page).toHaveURL(new RegExp(`#automate\\?job=${job}$`));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};

test('12: a card under the mouse does not look picked, in light or dark', async ({ page }) => {
  await world(page);
  await page.goto('/#automate?job=ip');
  await expectStep(wizard(page), 1, FIRST);
  const cards = wizard(page).getByRole('group', { name: 'IP space', exact: true }).getByRole('button');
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

test('13: with no room to save the mark it is sent once, and the next try says to check first', async ({ page }) => {
  await page.addInitScript(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k.includes('bloxsmith:wizard')) throw new DOMException('full', 'QuotaExceededError'); put.call(this, k, v); };
  });
  const posts = await world(page);
  await page.route(URL_ALLOCATE, (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fallback(); posts.push(b); return r.abort(); });
  await page.goto('/#automate?job=ip');
  const box = wizard(page);
  await expectStep(box, 1, FIRST);
  await pickNetwork(box, BRANCH, PRINTERS);
  await nextStep(box, 3, CHECK);
  await foot(box, RESERVE).click();
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  await foot(box, 'Preview').click();
  await expect(foot(box, RESERVE)).toBeEnabled();
  await expect(box.locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  expect(live(posts)).toBe(1);
});

test('14: the one-page form after a clear refusal can be tried again, and after no clear answer offers only Start another', async ({ page }) => {
  const posts = await world(page);
  const refused = '10.0.42.7 was taken after the preview. Nothing was changed. Preview again.';
  let clear = true;
  await page.route(URL_ALLOCATE, (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fallback();
    posts.push(b);
    return clear ? r.fulfill({ status: 409, json: { ok: false, error: refused } }) : r.abort();
  });
  await page.goto('/#automate?job=ip&more=1');
  const job = page.locator('[data-automate-job="ip"]:visible');
  const press = (name: string) => job.getByRole('button', { name, exact: true }).filter({ visible: true });
  const stop = job.locator('[data-job-stop]:visible');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), { value: BRANCH });
  await press('Preview').click();
  await press('Make this change').click();
  await expect(job.getByRole('alert')).toContainText(refused);
  // It is known that nothing was made, so nothing is remembered as in doubt.
  await expect(stop).toHaveCount(0);
  await expect(press('Make this change')).toHaveCount(0);

  clear = false;
  await press('Preview').click();
  await press('Make this change').click();
  await expect(stop).toContainText(DOUBT);
  for (const name of ['Preview', 'Make this change']) await expect(press(name)).toHaveCount(0);
  // The step-by-step form of the same job will not send it either.
  await page.goto('/#automate?job=ip');
  await expect(wizard(page).locator('.wizard-nav').getByText(DOUBT)).toHaveCount(1);
  for (const name of ['Next', 'Preview', RESERVE]) await expect(foot(wizard(page), name)).toHaveCount(0);
  await page.goBack();
  await expect(stop).toContainText(DOUBT);
  await press('Start another').click();
  await expect(stop).toHaveCount(0);
  await expect(press('Preview').first()).toBeVisible();
  expect(posts.map((p) => p.dry)).toEqual([true, false, true, false]);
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
  await nextStep(box, 4, CHECK);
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
