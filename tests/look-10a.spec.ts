import { mkdirSync, readFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { confirmSite, openEvent, siteReview, stubBlockCheck, type BlockCheck } from './block-helpers';
import { eachLook } from './wizard-helpers';
import type { Page } from '@playwright/test';

// New look, step 10a: Block this website in three clicks. The numbers in the
// names are the checks in mockups/new-look/checks-10a.md. Made-up data only.
const SITE = 'watch.baseline.example';
const UNCERTAIN = { ok: false, outcome: 'unverified', error: 'Infoblox did not answer within 12s. The change may already have applied: refresh and re-check before retrying.' };
type Write = { path: string; body: Record<string, unknown>; ref?: string };
type Reply = { status?: number; json?: unknown };

async function world(page: Page, opts: { target?: object; check?: () => BlockCheck; reply?: (n: number) => Reply | Promise<Reply> } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: 't/-', label: 'Baseline Tenant', writable: true, ...opts.target } }));
  const checks = await stubBlockCheck(page, opts.check);
  const writes: Write[] = [];
  await page.route('**/api/*block-domain', async (r) => {
    writes.push({ path: new URL(r.request().url()).pathname, body: r.request().postDataJSON(), ref: r.request().headers()['x-change-ref'] });
    const { status = 200, json = { ok: true, outcome: 'verified' } } = (await opts.reply?.(writes.length)) ?? {};
    return r.fulfill({ status, json });
  });
  return { checks, writes };
}
const card = (page: Page) => page.locator('[data-website-check]');
const press = (page: Page, name: string) => siteReview(page).getByRole('button', { name, exact: true }).click();
async function open(page: Page, site = SITE) {
  await page.goto(`/#dossier?q=${site}`);
  await card(page).getByRole('button', { name: 'Block this website', exact: true }).click();
}
/** Another search and back again: the card starts over, the result does not. */
async function away(page: Page) {
  await page.goto('/#dossier?q=other.baseline.example');
  await expect(card(page).getByRole('button', { name: 'Block this website' })).toBeVisible();
  await page.goBack();
  await expect(card(page)).toHaveAttribute('aria-label', `Website ${SITE}`);
}
/** Keeps every check waiting until the returned function is called. */
async function holdChecks(page: Page) {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/lists/items?id=blocked*', async (r) => { await held; return r.fallback().catch(() => {}); });
  return release;
}
const PART = (page: Page, part: string) => expect(siteReview(page)).toHaveAttribute('data-website-review', part);

test('1, 2: the review names website, list, policies and account, and one confirm sends one change, even on a double press', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const { checks, writes } = await world(page, { reply: async () => { await held; return {}; } });
  await open(page);
  await PART(page, 'ready');
  const box = siteReview(page);
  await expect(box).toContainText(`This adds ${SITE} to the list Blocked websites. Nothing has changed yet.`);
  await expect(box).toContainText('Policies that use this listAll offices, Guests');
  await expect(box).toContainText('AccountBaseline Tenant');
  await expect(box).not.toContainText(/everyone/i);
  expect(checks).toEqual([SITE]);
  expect(writes).toEqual([]);
  try {
    await box.getByRole('button', { name: 'Add it to the list' }).dblclick();
    await PART(page, 'sent-sending');
  } finally { release(); }
  await expect(box).toContainText(`${SITE} is on Blocked websites now.`);
  expect(writes.map((w) => [w.path, w.body])).toEqual([['/api/block-domain', { domain: SITE, account: 't/-', list: '77' }]]);
});

test('2: a list whose policies are not known says so, one no policy uses says that, and a failed check offers no change', async ({ page }) => {
  let now: BlockCheck = { policies: null };
  const { writes } = await world(page, { check: () => now });
  await open(page);
  const box = siteReview(page);
  await expect(box).toContainText('Which policies: not known');
  await expect(box).not.toContainText('Policies that use this list');
  await press(page, 'Cancel');
  now = { policies: [] };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box).toContainText('No policy uses this list, so being on it does not block anything yet.');
  await expect(box).not.toContainText('not known');
  await press(page, 'Cancel');
  now = { ok: false, error: 'could not read the list (HTTP 503)' };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box.getByRole('alert')).toContainText('The list could not be read, so nothing can be changed yet.');
  await expect(box.getByRole('button', { name: 'Add it to the list' })).toHaveCount(0);
  now = {};
  await press(page, 'Check again');
  await PART(page, 'ready');
  await press(page, 'Cancel');
  now = { configured: false };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box.getByRole('link', { name: 'Block or allow websites' })).toHaveAttribute('href', '#lists');
  await expect(box.getByRole('button', { name: 'Add it to the list' })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('3: after a timeout or a reply that cannot be trusted it says Infoblox may have added it, and only a check of the list leads on', async ({ page }) => {
  let listed = false, reply: Reply = {};
  const { checks, writes } = await world(page, { check: () => ({ listed }), reply: () => reply });
  for (const [name, next] of [
    ['a timeout', { status: 504, json: UNCERTAIN }],
    ['no readable reply', { status: 502, json: null }],
    ['a reply that does not say it was checked', { status: 200, json: { ok: true } }],
  ] as [string, Reply][]) await test.step(name, async () => {
    reply = next; listed = false; checks.length = 0; writes.length = 0;
    await open(page);
    await confirmSite(page);
    const box = siteReview(page);
    await expect(box.getByRole('alert')).toContainText('Infoblox may have added it. Check the list.');
    await expect(box.getByRole('button')).toHaveText(['Check the list', 'Close']);
    await expect(box).not.toContainText(/is on Blocked websites now/);
    listed = true;
    await press(page, 'Check the list');
    await expect(box).toContainText(`${SITE} is already on Blocked websites, so there is nothing to add.`);
    expect(checks).toHaveLength(2);
    expect(writes).toHaveLength(1);
    await press(page, 'Close');
  });
});

test('4: an account switched after the check drops the approval, and the next check is for the new account', async ({ page }) => {
  let account = 't/-';
  const { writes } = await world(page, { check: () => ({ account }) });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: account, label: account === 't/-' ? 'Baseline Tenant' : 'Other Tenant', writable: true } }));
  await open(page);
  await PART(page, 'ready');
  account = 'other/-';
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  const box = siteReview(page);
  await expect(box).toContainText('The account was switched. Preview again before you change anything.');
  await expect(box.getByRole('button', { name: 'Add it to the list' })).toHaveCount(0);
  await press(page, 'Preview again');
  await expect(box).toContainText('AccountOther Tenant');
  await confirmSite(page);
  await PART(page, 'sent-done');
  expect(writes.map((w) => w.body.account)).toEqual(['other/-']);
});

test('4: a late check of an older website or account never arms the button', async ({ page }) => {
  const { writes } = await world(page);
  const held: (() => void)[] = [];
  await page.route('**/api/lists/items?id=blocked*', async (r) => {
    await new Promise<void>((done) => { held.push(done); });
    await r.fallback();
  });
  await open(page);
  await expect.poll(() => held.length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await PART(page, 'again');
  held[0]();
  await page.waitForTimeout(300);
  await PART(page, 'again');
  await press(page, 'Preview again');
  await expect.poll(() => held.length).toBe(2);
  await page.goto('/#dossier?q=other.baseline.example');
  await expect(card(page).getByRole('heading', { name: 'other.baseline.example' })).toBeVisible();
  held[1]();
  await page.waitForTimeout(300);
  await expect(card(page).getByRole('button')).toHaveText(['Block this website']);
  expect(writes).toEqual([]);
});

test('4: a change the server refuses for another account says nothing was sent and asks for a new check', async ({ page }) => {
  const why = 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.';
  const { writes } = await world(page, { reply: (n) => (n === 1 ? { status: 409, json: { ok: false, outcome: 'not-sent', error: why } } : {}) });
  await open(page);
  await confirmSite(page);
  await expect(siteReview(page).getByRole('alert')).toHaveText(why);
  await press(page, 'Preview again');
  await PART(page, 'ready');
  expect(writes).toHaveLength(1);
});

test('a change on its way, and its result, are still there after another search', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let listed = false;
  const { writes } = await world(page, { check: () => ({ listed }), reply: async () => { await held; return {}; } });
  await open(page);
  await confirmSite(page);
  await PART(page, 'sent-sending');
  await away(page);
  await PART(page, 'sent-sending');
  release();
  await PART(page, 'sent-done');
  listed = true;
  await away(page);
  await PART(page, 'sent-done');
  // Unblock opens its own review, and Cancel goes back to the result.
  await press(page, 'Unblock this website');
  await PART(page, 'ready');
  await expect(siteReview(page)).toContainText(`This takes ${SITE} off the list Blocked websites. Nothing has changed yet.`);
  await press(page, 'Cancel');
  await PART(page, 'sent-done');
  await expect(siteReview(page)).toContainText(`${SITE} is on Blocked websites now.`);
  expect(writes).toHaveLength(1);
  await press(page, 'Unblock this website');
  await confirmSite(page, 'unblock');
  await expect(siteReview(page)).toContainText(`${SITE} is off Blocked websites now.`);
  expect(writes.map((w) => w.path)).toEqual(['/api/block-domain', '/api/unblock-domain']);
});

test('"may have added it" stays until a new check has answered, also after another search', async ({ page }) => {
  const { writes } = await world(page, { check: () => ({ listed: false }), reply: () => ({ status: 504, json: UNCERTAIN }) });
  await open(page);
  await confirmSite(page);
  await PART(page, 'sent-unsure');
  await away(page);
  const release = await holdChecks(page);
  for (const leave of [() => press(page, 'Cancel'), () => page.keyboard.press('Escape'), () => away(page)]) {
    await press(page, 'Check the list');
    await PART(page, 'checking');
    await leave();
    await PART(page, 'sent-unsure');
    await expect(siteReview(page)).toContainText('Infoblox may have added it. Check the list.');
  }
  await press(page, 'Check the list');
  release();
  await PART(page, 'ready');
  await expect(siteReview(page)).toContainText(`This adds ${SITE} to the list Blocked websites.`);
  // The check said it is not on the list, so nothing is left to go back to.
  await press(page, 'Cancel');
  await expect(card(page).getByRole('button', { name: 'Block this website' })).toBeFocused();
  expect(writes).toHaveLength(1);
});

test('5: a look-only account previews, says why it stops, and Allow changes asks for a new preview', async ({ page }) => {
  let writable = false;
  const { writes } = await world(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: 't/-', label: 'Baseline Tenant', writable } }));
  await page.route('**/api/vault/tenant-writable', (r) => { writable = true; return r.fulfill({ json: { ok: true } }); });
  await open(page);
  const box = siteReview(page);
  await expect(box).toContainText('All offices, Guests');
  await expect(box.getByRole('button', { name: 'Preview only, changes are off' })).toBeDisabled();
  await expect(box).toContainText('Look only. To continue, allow changes for Baseline Tenant and preview again.');
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await press(page, 'Yes, allow changes');
  await expect(box).toContainText('Changes are allowed now. Preview again before you change anything.');
  await press(page, 'Preview again');
  await expect(box.getByRole('button', { name: 'Add it to the list' })).toBeEnabled();
  expect(writes).toEqual([]);
});

test('5: a refusal keeps its reason and claims nothing, and a change reference is asked for beside the button', async ({ page }) => {
  const why = `Infoblox refused to block ${SITE} (HTTP 403). Nothing was changed.`;
  const { writes } = await world(page, { target: { require_ref: true }, reply: () => ({ status: 502, json: { ok: false, outcome: 'rejected', error: why } }) });
  await open(page);
  const box = siteReview(page);
  const add = box.getByRole('button', { name: 'Add it to the list' });
  const ref = box.getByLabel('Change reference', { exact: true });
  await expect(ref).toBeVisible();
  await expect(add).toBeDisabled();
  await expect(box).toContainText('Add a change reference to block.');
  await ref.fill('CHG0012345');
  await add.click();
  await expect(box.getByRole('alert')).toHaveText(why);
  await expect(box).not.toContainText(/may have|is on Blocked/);
  expect(writes.map((w) => w.ref)).toEqual(['CHG0012345']);
});

test('6: a website already on the list says so and offers Unblock, and one you never add is warned about', async ({ page }) => {
  let now: BlockCheck = { listed: true };
  const { writes } = await world(page, { check: () => now });
  await open(page);
  const box = siteReview(page);
  await expect(box).toContainText(`${SITE} is already on Blocked websites, so there is nothing to add.`);
  await expect(box.getByRole('button')).toHaveText(['Unblock this website', 'Close']);
  await press(page, 'Unblock this website');
  await expect(box).toContainText(`This takes ${SITE} off the list Blocked websites. Nothing has changed yet.`);
  expect(writes).toEqual([]);
  await press(page, 'Cancel');
  now = { never_add: true };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box).toContainText(`${SITE} matches your list of websites never to add.`);
  await press(page, 'Cancel');
  now = { never_add: undefined, listed: null };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box).toContainText('could not tell whether');
  await expect(box).toContainText('Your list of websites never to add could not be read, so it was not checked.');
});

test('7: the result offers Unblock with its own check and confirm, and links to History', async ({ page }) => {
  let listed = false;
  const { checks, writes } = await world(page, { check: () => ({ listed }) });
  await open(page);
  await confirmSite(page);
  listed = true;
  const box = siteReview(page);
  await expect(box.getByRole('link', { name: 'See it in History' })).toHaveAttribute('href', '#audit');
  await press(page, 'Unblock this website');
  await PART(page, 'ready');
  expect(writes).toHaveLength(1);
  await confirmSite(page, 'unblock');
  await expect(box).toContainText(`${SITE} is off Blocked websites now.`);
  expect(writes.map((w) => w.path)).toEqual(['/api/block-domain', '/api/unblock-domain']);
  expect(checks).toHaveLength(2);
});

test.describe('a first visit', () => {
  test.use({ view: null });
  test('8: from Overview on a first visit the check shows the website on its list in four presses', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { writes } = await world(page);
    await page.goto('/');
    let presses = 0;
    await page.getByRole('banner').getByRole('button', { name: 'Search', exact: true }).click(); presses++;
    const search = page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox');
    await search.fill(SITE); presses++;
    await search.press('Enter'); presses++;
    const start = card(page).getByRole('button', { name: 'Block this website', exact: true });
    await expect(start).toBeInViewport();
    await start.click(); presses++;
    await expect(siteReview(page)).toContainText(`This adds ${SITE} to the list Blocked websites.`);
    await expect(siteReview(page).getByRole('button', { name: 'Add it to the list' })).toBeInViewport();
    expect(presses).toBeLessThanOrEqual(4);
    expect(writes).toEqual([]);
  });
});

test('9: Security offers it on a logged website only: not on an IP, a nameless event or one already blocked', async ({ page }) => {
  const { writes } = await world(page);
  const event = (qname: string, policy_action = 'log') => ({ qname, policy_action, severity: 'high', event_time: `2026-12-10T10:00:0${qname.length % 10}Z` });
  let events = [event(SITE), event('10.20.30.40'), event(''), event('stopped.baseline.example', 'block')];
  await page.route('**/api/hub/security*', (r) => r.fulfill({ json: { availability: 'ok', complete: true, total: 4, counted: 4, counts: { high: 4 }, events } }));
  await page.goto('/#security');
  const inbox = page.locator('[data-sec-list]');
  await expect(inbox.locator('tr[data-sec-row]')).toHaveCount(4);
  // Each event opened in turn: only the logged website has a Block.
  const offered: string[] = [];
  for (const name of [SITE, '10.20.30.40', 'No name in this event', 'stopped.baseline.example']) {
    await openEvent(page, name);
    offered.push(...await inbox.locator('[data-block-site]').evaluateAll((all) => all.map((b) => (b as HTMLElement).dataset.blockSite!)));
  }
  expect(offered).toEqual([SITE]);
  await openEvent(page, SITE);
  const block = inbox.getByRole('button', { name: `Block ${SITE}` });
  await block.click();
  const side = page.getByRole('dialog', { name: `Block ${SITE}` });
  await expect(side).toContainText('Policies that use this listAll offices, Guests');
  await page.keyboard.press('Escape');
  await expect(side).toHaveCount(0);
  await expect(block).toBeFocused();
  expect(writes).toEqual([]);
  await block.click();
  await confirmSite(page);
  await expect(side).toContainText(`${SITE} is on Blocked websites now.`);
  await press(page, 'Close');
  // The row keeps the result when the list is read again with more events above it.
  events = [event('newer.baseline.example'), ...events];
  await expect(inbox.getByRole('button', { name: `Unblock ${SITE}` })).toBeFocused();
  expect(writes).toHaveLength(1);
  for (const q of ['10.20.30.40', 'printer02']) {
    await page.goto(`/#dossier?q=${q}`);
    const toggle = page.locator('#sr-lookup .sr-fold button');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await expect(page.locator('[data-threat-lookup]')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  }
});

test('9: a Security row keeps what it knows when Unblock or Check the list is cancelled, and takes over what the check says', async ({ page }) => {
  let listed: boolean | null = false, reply: Reply = {};
  const { writes } = await world(page, { check: () => ({ listed }), reply: () => reply });
  const logged = { qname: SITE, policy_action: 'log', severity: 'high', event_time: '2026-12-10T10:00:00Z' };
  await page.route('**/api/hub/security*', (r) => r.fulfill({ json: { availability: 'ok', complete: true, total: 1, counted: 1, counts: { high: 1 }, events: [logged] } }));
  await page.goto('/#security');
  const row = await openEvent(page, SITE);
  const go = (label: string) => row.getByRole('button', { name: `${label} ${SITE}`, exact: true }).click();
  const cancelled = async (label: string, part: string) => {
    await go(label);
    await PART(page, part);
    await press(page, 'Cancel');
    await expect(siteReview(page)).toHaveCount(0);
  };
  reply = { status: 504, json: UNCERTAIN };
  await go('Block');
  await confirmSite(page);
  await PART(page, 'sent-unsure');
  await press(page, 'Close');
  await expect(row).toContainText('Not confirmed');
  const release = await holdChecks(page);
  await cancelled('Check the list', 'checking');
  await expect(row).toContainText('Not confirmed');
  release();
  // Bloxsmith could not tell, so the row does not either.
  listed = null;
  await cancelled('Check the list', 'ready');
  await expect(row).toContainText('Not confirmed');
  // The check found it on the list: there is nothing to add, and the row says so.
  listed = true;
  await go('Check the list');
  await expect(siteReview(page)).toContainText(`${SITE} is already on Blocked websites, so there is nothing to add.`);
  await press(page, 'Close');
  await expect(row).toContainText('On the list');
  await cancelled('Unblock', 'ready');
  await expect(row).toContainText('On the list');
  await expect(row.getByRole('button', { name: `Block ${SITE}`, exact: true })).toHaveCount(0);
  // Taken off by someone else since: the check says so, and Block is right again.
  listed = false;
  await go('Unblock');
  await expect(siteReview(page)).toContainText(`${SITE} is not on Blocked websites, so there is nothing to remove.`);
  await press(page, 'Close');
  await expect(row.getByRole('button', { name: `Block ${SITE}`, exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
});

test('the review says it covers every name under it, and names the entry above it, also after unblocking', async ({ page }) => {
  let check: BlockCheck = {};
  await world(page, { check: () => check });
  await open(page);
  const box = siteReview(page);
  await expect(box).toContainText('This also covers every name under it.');
  await expect(box).not.toContainText('baseline.example is');
  await press(page, 'Cancel');
  check = { covered_by: 'baseline.example' };
  await card(page).getByRole('button', { name: 'Block this website' }).click();
  await expect(box).toContainText(`baseline.example is already on this list, and it covers ${SITE} too.`);
  await confirmSite(page);
  check = { listed: true, covered_by: 'baseline.example' };
  await press(page, 'Unblock this website');
  const still = `baseline.example is on this list too, so ${SITE} stays covered.`;
  await expect(box).toContainText(still);
  await expect(box).not.toContainText('This also covers every name under it.');
  await expect(box).not.toContainText('come off too');
  await confirmSite(page, 'unblock');
  await PART(page, 'sent-done');
  await expect(box).toContainText(`${SITE} is off Blocked websites now.`);
  await expect(box).toContainText(still);
});

test('unblocking says what happens to the names under the website', async ({ page }) => {
  let check: BlockCheck = {};
  await world(page, { check: () => check });
  await open(page);
  await confirmSite(page);
  check = { listed: true };
  await press(page, 'Unblock this website');
  await expect(siteReview(page)).toContainText('Names under it come off too, unless they have their own entry on the list.');
  await expect(siteReview(page)).not.toContainText('This also covers every name under it.');
});

test('10: the long page is still at its old address with its parts', async ({ page }) => {
  await world(page);
  await page.goto('/#lists');
  await expect(page.getByRole('heading', { name: 'Block or allow websites', level: 1 })).toBeVisible();
  for (const name of [/Top sites|Top websites/, /CSV file/, /Paste/]) await expect(page.getByRole('radio', { name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Daily proposals' })).toBeVisible();
});

test('11: opening a search result or Security asks nothing about the list', async ({ page }) => {
  const { checks, writes } = await world(page);
  const lists: string[] = [];
  page.on('request', (r) => { if (/\/api\/(lists\/|mcp\/write-status)/.test(r.url())) lists.push(r.url()); });
  await page.goto(`/#dossier?q=${SITE}`);
  await expect(card(page).getByRole('button', { name: 'Block this website' })).toBeVisible();
  const toggle = page.locator('#sr-lookup .sr-fold button');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(page.locator('[data-threat-lookup]')).toBeVisible();
  await page.goto('/#security');
  await openEvent(page, SITE);
  await expect(page.locator('[data-block-site]').first()).toBeVisible();
  expect([checks, lists, writes]).toEqual([[], [], []]);
});

test('12: the keyboard goes into the box and back to its button, and Escape sends nothing', async ({ page }) => {
  const { writes } = await world(page);
  await page.goto(`/#dossier?q=${SITE}`);
  const start = card(page).getByRole('button', { name: 'Block this website' });
  await start.focus();
  await page.keyboard.press('Enter');
  await PART(page, 'ready');
  await expect(siteReview(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(siteReview(page)).toHaveCount(0);
  await expect(start).toBeFocused();
  await page.keyboard.press('Enter');
  await PART(page, 'ready');
  await page.keyboard.press('Tab');
  await expect(siteReview(page).getByRole('button', { name: 'Add it to the list' })).toBeFocused();
  await page.keyboard.press('Enter');
  await PART(page, 'sent-done');
  await expect(siteReview(page)).toBeFocused();
  expect(writes).toHaveLength(1);
});

test('12: at 1024 wide nothing scrolls sideways with a long name, and every button is in reach', async ({ page }) => {
  const long = `${'a-very-long-name-'.repeat(3)}x.${'another-long-part-'.repeat(3)}x.baseline.example`;
  await world(page, { check: () => ({ name: 'Blocked-websites-'.repeat(8), policies: ['Policy-'.repeat(12)] }) });
  await page.setViewportSize({ width: 1024, height: 900 });
  await open(page, long);
  await PART(page, 'ready');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const c = (await card(page).boundingBox())!;
  expect(c.x + c.width).toBeLessThanOrEqual(1024);
  const inside = async () => {
    const all = await siteReview(page).getByRole('button').all();
    expect(all.length).toBeGreaterThanOrEqual(2);
    for (const b of all) { const at = (await b.boundingBox())!; expect(at.x >= 0 && at.x + at.width <= 1024).toBe(true); }
  };
  await inside();
  // Security's side panel opens without the Search card's own styles.
  await page.goto('/#security');
  await page.reload();
  await openEvent(page, SITE);
  await page.locator('[data-block-site]').first().click();
  await PART(page, 'ready');
  await inside();
});

// Pictures for the reviewer: LOOK_10_PICTURES=<folder>, LOOK_10_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_10_PICTURES && `${process.env.LOOK_10_PICTURES}/10a`;
const MOCKUP = process.env.LOOK_10_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const [on, sizes] of [['at both sizes', [[1440, 900], [1024, 900]]]] as [string, [number, number][]][]) {
  test(`12: text on the card and its review has enough contrast ${on}, in light and dark`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    let now: BlockCheck = {};
    await world(page, { check: () => now });
    const contrast = () => card(page).evaluate((root) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const px = (c: string, under = [255, 255, 255]) => { ctx.fillStyle = `rgb(${under.join(' ')})`; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const behind = (el: Element | null): number[] => (el ? px(getComputedStyle(el).backgroundColor, behind(el.parentElement)) : [255, 255, 255]);
      return [...root.querySelectorAll('h2, h3, p, dt, dd, a, span, button:not(:disabled)')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((el) => {
        const bg = behind(el), [a, b] = [lum(px(getComputedStyle(el).color, bg)), lum(bg)];
        return { text: el.textContent!.slice(0, 40), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
      }).filter((x) => x.ratio < 4.5);
    });
    const look = (name: string) => eachLook(page, sizes, async (width, _height, theme) => {
      // Security's pictures are of another page, without the card.
      if (name !== 'security') expect(await contrast(), `${name} at ${width}px in ${theme}`).toEqual([]);
      if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-app.png`, fullPage: true });
    });
    await page.goto(`/#dossier?q=${SITE}`);
    await expect(card(page).getByRole('button', { name: 'Block this website' })).toBeVisible();
    const toggle = page.locator('#sr-lookup .sr-fold button');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await expect(page.locator('[data-threat-lookup]')).toBeVisible();
    await look('search');
    now = { policies: null, never_add: true };
    await card(page).getByRole('button', { name: 'Block this website' }).click();
    await PART(page, 'ready');
    await look('not-known');
    await press(page, 'Cancel');
    now = {};
    await card(page).getByRole('button', { name: 'Block this website' }).click();
    await PART(page, 'ready');
    await look('review');
    await confirmSite(page);
    await PART(page, 'sent-done');
    await look('result');
    if (!PICTURES) return;
    await page.goto('/#security');
    await page.reload(); // the result made above would still be on its row
    await page.locator('[data-block-site]').first().click();
    await PART(page, 'ready');
    await look('security');
    if (!MOCKUP) return;
    const mock = await context.newPage();
    await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
    for (const [width, height] of sizes) for (const theme of ['light', 'dark']) for (const [name, at] of [['search', 'screen=search'], ['review', 'screen=wizard&job=block&step=4&access=write'], ['result', 'screen=wizard&job=block&step=5&access=write']]) {
      await mock.setViewportSize({ width, height });
      await mock.goto(`http://mockup.test/?${at}&mode=novice&theme=${theme}`);
      await mock.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-mockup.png`, fullPage: true });
    }
    await mock.close();
  });
}
