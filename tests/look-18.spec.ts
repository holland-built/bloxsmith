import { mkdirSync } from 'node:fs';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { confirmSite, openEvent, siteReview, stubBlockCheck } from './block-helpers';
import { pickOption } from './pick-option';

// Security events leads with the blocked and logged requests (2026-12-13, step
// 18): the shared list beside one event, the other panels on the page in
// Advanced and behind their names in Novice. Numbers in the names are the
// checks in mockups/new-look/checks-18.md, letters those in
// checks-list-pages.md. The words are also pinned without a browser in
// ui/src/lib/securityEvents.test.js. Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

type Event = { qname: string; event_time: string; severity: string; policy_action: string; device: string; network: string; feed_name: string; threat_indicator: string; policy_name?: string };
const SITE = 'watch.baseline.example';
const at = (min: number) => new Date(FIXED_NOW.getTime() - min * 60_000).toISOString();
const ev = (qname: string, min: number, severity: string, policy_action: string, more: Partial<Event> = {}): Event =>
  ({ qname, event_time: at(min), severity, policy_action, device: `device-${min}`, network: 'Office network', feed_name: 'baseline-feed', threat_indicator: `seen-${min}`, ...more });
const NAMES = ['bad', 'watch', 'store', 'account', 'pay', 'downloads', 'links', 'mirror', 'partner', 'office', 'offers', 'guest', 'portal', 'agent', 'share', 'phone', 'alerts', 'bank', 'public', 'files'];
const RISKS = ['HIGH', 'MEDIUM', 'CRITICAL', 'HIGH', 'MEDIUM', 'MEDIUM'];
const TWENTY = NAMES.map((name, i) => ev(`${name}.baseline.example`, i * 2 + 1, RISKS[i] ?? (i < 10 ? 'LOW' : 'INFO'), i % 2 === 0 || i === 5 || i === 11 ? 'BLOCK' : 'LOG'));
const MANY = Array.from({ length: 50 }, (_, i) => ev(`host${i}.baseline.example`, i, 'LOW', 'BLOCK'));
const hub = (events: Event[], more: object = {}) => {
  const of = (s: string) => events.filter((e) => e.severity.toLowerCase() === s).length;
  return { availability: 'ok', complete: true, truncated: false, total: events.length, counted: events.length, returned: events.length, events,
    blocked: events.filter((e) => e.policy_action === 'BLOCK').length, logged: events.filter((e) => e.policy_action === 'LOG').length,
    counts: { critical: of('critical'), high: of('high'), medium: of('medium'), low: of('low') }, ...more };
};
const DEAD = { availability: 'error', reason: 'Threat event information is unavailable', events: [], counts: { critical: 0, high: 0, medium: 0, low: 0 }, blocked: 0, logged: 0, returned: 0, complete: false, truncated: false };

const panel = (page: Page, id = 'security-triage-inbox') => page.locator(`[data-panel-id="${id}"]`);
const rows = (page: Page) => panel(page).locator('[data-ev-row]');
const names = (page: Page) => rows(page).locator('.ev-name');
const detail = (page: Page) => panel(page).locator('.ev-detail');
const fact = (page: Page, name: string) => detail(page).locator('dt', { hasText: name }).locator('xpath=following-sibling::dd[1]');
const summary = (page: Page) => panel(page).locator('[data-sec-summary]');
const shared = (page: Page) => page.locator('[data-shared-read]');
const fold = (page: Page, name: string) => page.locator('.net-fold > summary').filter({ hasText: name });
// Against the width that was asked for: on a phone innerWidth grows with a page that is too wide.
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
/** A plain press where the button already is: click() first scrolls to reach the fixed page top. */
async function toView(page: Page, view: 'Novice' | 'Advanced') {
  const button = page.getByRole('button', { name: view, exact: true }).first();
  const box = (await button.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

type Answer = { status?: number; json?: unknown };
let asked: string[] = [];
let writes: string[] = [];
let answer: (high: boolean) => Answer | Promise<Answer>;
async function world(page: Page, body: unknown = hub(TWENTY)) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  answer = () => ({ json: body });
  await page.route('**/api/hub/security*', async (r) => {
    const { status = 200, json = {} } = await answer(r.request().url().includes('severity=high'));
    return r.fulfill({ status, json }).catch(() => {});
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    asked.push(u.pathname + u.search);
    if (r.method() !== 'GET') writes.push(`${r.method()} ${u.pathname}`);
  });
}
async function open(page: Page, hash = '#security') {
  await page.goto(`/${hash}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { asked = []; writes = []; });

test('1 B: the list leads, and blocked and logged are told apart in words', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(page.locator('[data-panel-id]').first()).toHaveAttribute('data-panel-id', 'security-triage-inbox');
  await expect(panel(page).getByRole('heading', { name: 'Latest requests' })).toBeVisible();
  await expect(summary(page)).toHaveText('Last hour: 12 blocked · 8 logged · 3 critical or high');
  await expect(panel(page)).toContainText('Blocked requests were stopped. Logged requests went through.');
  await expect(rows(page)).toHaveCount(20);
  await expect(names(page).first()).toHaveText('bad.baseline.example');
  await expect(rows(page).nth(0).locator('.ev-tag')).toHaveText('Blocked');
  await expect(rows(page).nth(1).locator('.ev-tag')).toHaveText('Logged');
  // The list agrees with its own headline.
  await expect(rows(page).locator('.ev-tag').getByText('Blocked', { exact: true })).toHaveCount(12);
  await expect(detail(page).locator('.sec-said')).toHaveText('The request was stopped before the website could open.');
  await openEvent(page, SITE);
  await expect(detail(page).locator('.sec-said')).toHaveText('The request was recorded and went through. It was not stopped.');
});

test('1: an allowed, a redirected and an unreported answer each say what they are', async ({ page }) => {
  await world(page, hub([ev('a.example', 1, 'LOW', 'ALLOW'), ev('r.example', 2, 'LOW', 'REDIRECT'), ev('u.example', 3, '', '')]));
  await open(page);
  for (const [name, word, said] of [['a.example', 'Allowed', 'It was not stopped.'], ['r.example', 'Redirected', 'sent to another page'], ['u.example', 'Not reported', 'did not say what happened']]) {
    await openEvent(page, name);
    await expect(detail(page).locator('.ev-tag')).toHaveText(word);
    await expect(detail(page).locator('.sec-said')).toContainText(said);
  }
  await expect(fact(page, 'Risk')).toHaveText('Not reported');
});

test('2 H: one failed shared read gives one Try again for its own reading, and the others stay', async ({ page }) => {
  await world(page);
  answer = () => ({ json: DEAD });
  await page.goto('/#security');
  await expect(shared(page)).toHaveCount(1);
  await expect(shared(page)).toHaveText(/^Latest requests, Response summary, Threat events by hour and the Critical or high and Blocked numbers could not be read\. Threat event information is unavailable\./);
  // The time beside the page's name does not call a failed read an update.
  await expect(page.locator('[data-updated]').first()).toHaveText('Information is unavailable');
  await expect(page.locator('main').getByRole('button', { name: 'Try again' })).toHaveCount(1);
  await expect(page.locator('[data-not-read]')).toHaveCount(3);
  await expect(page.locator('main')).not.toContainText(/No threat events|Last hour: 0/);
  for (const key of ['attacks', 'blocked']) await expect(page.locator(`[data-key="${key}"] .sec-num`)).toHaveText('Unknown');
  await expect(panel(page, 'security-lookalike-domains')).toContainText('baselíne.example');
  await page.waitForLoadState('networkidle');
  asked = [];
  answer = () => ({ json: hub(TWENTY) });
  await shared(page).getByRole('button', { name: 'Try again' }).click();
  await expect(rows(page)).toHaveCount(20);
  await expect(page.locator('[data-shared-read], [data-not-read]')).toHaveCount(0);
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual(['/api/hub/security']);
});

test('H: a refused read says why, points to Settings and offers no Try again', async ({ page }) => {
  await world(page);
  answer = () => ({ status: 403, json: {} });
  await page.route('**/api/csp/exposures*', (r) => r.fulfill({ status: 403, json: {} }));
  await page.goto('/#security');
  await expect(shared(page)).toContainText("You don't have permission to see this. Check the key in Settings.");
  await expect(panel(page, 'security-exposures')).toContainText('No permission');
  for (const part of [shared(page), panel(page, 'security-exposures')]) await expect(part.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('H: another panel that fails asks again for its own reading only', async ({ page }) => {
  await world(page);
  let down = true;
  for (const path of ['exposures', 'asset-risk']) await page.route(`**/api/csp/${path}*`, (r) => (down ? r.fulfill({ json: { status: 'error', availability: 'error', reason: 'Test reason', data: {} } }) : r.fallback()));
  await open(page);
  await expect(shared(page)).toHaveCount(0);
  await expect(panel(page, 'security-exposures')).toContainText('Test reason');
  await page.waitForLoadState('networkidle');
  down = false;
  asked = [];
  await panel(page, 'security-exposures').getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page, 'security-exposures')).toContainText('No exposures found');
  expect(asked.filter((u) => u.startsWith('/api/csp/'))).toEqual(['/api/csp/exposures']);
  await expect(panel(page, 'security-asset-risk')).toContainText("Couldn't load Device risk information");
});

test('3 A: empty, unknown and capped each have their own words, never 0', async ({ page }) => {
  await world(page, hub([]));
  await page.goto('/#security');
  await expect(panel(page)).toContainText('No threat events in the last hour.');
  // The answer came without its counts: nothing is known, and nothing says none.
  answer = () => ({ json: { availability: 'ok' } });
  await page.reload();
  await expect(summary(page)).toHaveText('Last hour: blocked not known · logged not known · critical or high not known');
  await expect(panel(page)).toContainText('Not every event could be read, so this is not known.');
  await expect(panel(page, 'security-response-summary').getByText('Not known', { exact: true })).toHaveCount(4);
  for (const id of ['security-triage-inbox', 'security-response-summary', 'security-threat-events']) await expect(panel(page, id)).not.toContainText(/No threat events|\b0\b/);
  await page.goto('/#security?severity=high');
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('the critical and high events are not known');
  await expect(panel(page)).not.toContainText(/No critical or high|None in/);
  await page.goto('/#security');
  answer = () => ({ json: hub(MANY, { counted: 5000, total: undefined, complete: false, truncated: true, blocked: 4000, logged: 1000, counts: { critical: 1, high: 4, medium: 0, low: 4995 } }) });
  await page.reload();
  await expect(summary(page)).toHaveText('Newest 5,000 events: 4,000 blocked · 1,000 logged · 5 critical or high');
  await expect(panel(page)).toContainText('Showing the newest 50 of the 5,000 events counted.');
  // What the headline counts and the list leaves out, with a way to all of it.
  await expect(panel(page).locator('[data-sec-left-out]')).toContainText('0 of the 5 critical or high events are in this list.');
  await panel(page).getByRole('button', { name: 'Show all 5', exact: true }).click();
  await expect(page).toHaveURL(/#security\?severity=high$/);
});

test('3 C F: a refresh that fails keeps the events and says when they are from', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  await openEvent(page, 'store.baseline.example');
  await expect(fact(page, 'Last checked')).toHaveText('today, 7:00 AM');
  await page.clock.fastForward(10 * 60_000);
  for (const bad of [{ json: DEAD }, { status: 500, json: {} }]) {
    answer = () => bad;
    await page.getByRole('button', { name: /Refresh now/ }).first().click();
    await expect(shared(page)).toContainText(/^Latest requests, .* numbers could not be refreshed and show the reading from today, 7:00 AM\./);
    await expect(page.locator('[data-updated]').first()).toHaveText(/^Couldn't refresh · /);
    await expect(rows(page)).toHaveCount(20);
    await expect(detail(page).getByRole('heading')).toHaveText('store.baseline.example');
    await expect(fact(page, 'Last checked')).toHaveText('today, 7:00 AM');
  }
});

test('C: new events on top never change the details being read, picked or not, and one that goes says so', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  const refresh = () => page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(detail(page).getByRole('heading')).toHaveText('bad.baseline.example');
  answer = () => ({ json: hub([ev('newer.baseline.example', 0, 'CRITICAL', 'LOG'), ...TWENTY]) });
  await refresh();
  await expect(names(page).first()).toHaveText('newer.baseline.example');
  await expect(detail(page).getByRole('heading')).toHaveText('bad.baseline.example');
  await openEvent(page, SITE);
  answer = () => ({ json: hub(TWENTY.filter((e) => e.qname !== SITE)) });
  await refresh();
  await expect(rows(page)).toHaveCount(19);
  await expect(detail(page)).toHaveText('No longer in this list. Pick another request.');
});

test('C: a picked event that leaves the risk filter says so, and the filter keeps the focus', async ({ page }) => {
  await world(page);
  await open(page);
  const high = panel(page).getByRole('button', { name: 'high', exact: true });
  // Nothing was picked: the first one left is shown.
  await high.click();
  await expect(names(page)).toHaveText(['bad.baseline.example', 'account.baseline.example']);
  await expect(high).toBeFocused();
  await panel(page).getByRole('button', { name: 'all', exact: true }).click();
  await openEvent(page, SITE);
  await high.click();
  await expect(detail(page)).toHaveText('No longer in this list. Pick another request.');
  await panel(page).getByRole('button', { name: 'all', exact: true }).click();
  await expect(detail(page).getByRole('heading')).toHaveText(SITE);
});

test('4: Mark as seen is for this visit, counts down the summary, and sends nothing', async ({ page }) => {
  await world(page);
  await open(page);
  await openEvent(page, 'store.baseline.example');
  const unreviewed = panel(page, 'security-response-summary').getByText('Critical, not yet reviewed').locator('xpath=following-sibling::div[1]');
  await expect(unreviewed).toHaveText('1');
  await page.waitForLoadState('networkidle');
  asked = [];
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  await expect(rows(page).nth(2)).toContainText('Seen');
  await expect(unreviewed).toHaveText('0');
  await expect(detail(page)).toContainText('Seen is for this visit only. It changes nothing in Infoblox and does not block anything.');
  await detail(page).getByRole('button', { name: 'Mark as not seen' }).click();
  await expect(rows(page).nth(2)).not.toContainText('Seen');
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual([]);
  expect(writes).toEqual([]);
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  await page.reload();
  await expect(rows(page).nth(2)).toBeVisible();
  await expect(rows(page).nth(2)).not.toContainText('Seen');
});

test('review 1: of two alike events only the marked one is seen, and the open one stays when the older leaves', async ({ page }) => {
  const twin = ev('twin.example', 5, 'CRITICAL', 'LOG', { device: 'laptop-a' });
  const other = ev('twin.example', 5, 'CRITICAL', 'LOG', { device: 'laptop-b' });
  await world(page, hub([twin, twin, other]));
  await open(page);
  // Rows that look the same say whose request each was.
  await expect(rows(page).nth(1)).toContainText('laptop-a');
  await expect(rows(page).nth(2)).toContainText('laptop-b');
  const unreviewed = panel(page, 'security-response-summary').getByText('Critical, not yet reviewed').locator('xpath=following-sibling::div[1]');
  await expect(unreviewed).toHaveText('3');
  await rows(page).first().click();
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  await expect(unreviewed).toHaveText('2');
  await expect(rows(page).filter({ hasText: 'Seen' })).toHaveCount(1);
  // The critical or high list knows the same event.
  await page.goto('/#security?severity=high');
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('Showing 3 critical or high events');
  await expect(rows(page).filter({ hasText: 'Seen' })).toHaveCount(1);
  await page.goto('/#security');
  await rows(page).first().click();
  // The older of the two alike leaves: the open, seen one is still here.
  answer = () => ({ json: hub([twin, other]) });
  await page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(detail(page).getByRole('button', { name: 'Mark as not seen' })).toBeVisible();
  await expect(unreviewed).toHaveText('1');
  // Another account starts with nothing marked.
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(unreviewed).toHaveText('2');
});

test('recheck: with a new event on top, Back from a look-up and a reload open the same event', async ({ page }) => {
  await world(page);
  await open(page);
  await openEvent(page, SITE);
  answer = () => ({ json: hub([ev('newer.baseline.example', 0, 'LOW', 'LOG'), ...TWENTY]) });
  await page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(names(page).first()).toHaveText('newer.baseline.example');
  await detail(page).getByRole('link', { name: 'Look up this website' }).click();
  await expect(page).toHaveURL(/#dossier/);
  await expect(panel(page)).toHaveCount(0);
  for (const again of [() => page.goBack(), () => page.reload()]) {
    await again();
    await expect(rows(page)).toHaveCount(21);
    await expect(detail(page).getByRole('heading')).toHaveText(SITE);
    await expect(rows(page).filter({ hasText: SITE })).toHaveAttribute('aria-current', 'true');
  }
});

test('review 2: a read that never worked and an older one are each said, with one Try again', async ({ page }) => {
  await world(page);
  answer = (high) => (high ? { json: DEAD } : { json: hub(TWENTY) });
  await open(page);
  await page.goto('/#security?severity=high');
  await expect(shared(page)).toContainText('Latest requests could not be read.');
  answer = () => ({ json: DEAD });
  await page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(shared(page)).toContainText(/Response summary, .* numbers could not be refreshed and show the reading from today, 7:00 AM\./);
  await expect(shared(page)).toContainText('Latest requests could not be read.');
  await expect(shared(page)).toHaveCount(1);
  await expect(shared(page).getByRole('button', { name: 'Try again' })).toHaveCount(1);
});

for (const view of ['novice', 'advanced'] as const) {
  test(`review 4: without Threat Defense a failed read names only what is on the page, in ${view}`, async ({ page }) => {
    await page.addInitScript((v) => localStorage.setItem('bloxsmith.view', v), view);
    await world(page);
    await page.route('**/api/service-inventory', (r) => r.fulfill({ json: { availability: 'ok', service_types: ['dhcp', 'dns'] } }));
    answer = () => ({ json: DEAD });
    await page.goto('/#security');
    await expect(page.getByTestId('hidden-panels')).toContainText('3 panels hidden');
    await expect(page.locator('[data-updated]').first()).toHaveText('Information is unavailable');
    if (view === 'novice') await expect(shared(page)).toHaveCount(0);
    else await expect(shared(page)).toHaveText(/^The Critical or high and Blocked numbers could not be read\./);
  });
}

test('a long name keeps its line on a phone, with the response under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await world(page);
  await open(page);
  await openEvent(page, SITE);
  const title = detail(page).getByRole('heading', { name: SITE });
  expect(await title.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getClientRects().length; })).toBe(1);
  expect((await detail(page).locator('.ev-tag').boundingBox())!.y).toBeGreaterThan((await title.boundingBox())!.y + 20);
});

test('5 9: Block from an event names the website and the list first, and a double press sends once', async ({ page }) => {
  await world(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: 't/-', label: 'Baseline Tenant', writable: true } }));
  const checks = await stubBlockCheck(page);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/*block-domain', async (r) => { await held; return r.fulfill({ json: { ok: true, outcome: 'verified' } }); });
  await open(page);
  // Two presses from the page to the check.
  await openEvent(page, SITE);
  expect(checks).toEqual([]);
  await detail(page).getByRole('button', { name: `Block ${SITE}`, exact: true }).click();
  await expect(siteReview(page)).toContainText(`This adds ${SITE} to the list Blocked websites. Nothing has changed yet.`);
  expect(writes).toEqual([]);
  const send = siteReview(page).getByRole('button', { name: 'Add it to the list' });
  await expect(send).toBeEnabled();
  await send.dblclick({ force: true });
  await expect(siteReview(page)).toHaveAttribute('data-website-review', 'sent-sending');
  // The list is read again while the change is on its way: its result still lands here.
  answer = () => ({ json: hub([ev('newer.baseline.example', 0, 'LOW', 'LOG'), ...TWENTY]) });
  release();
  await expect(siteReview(page)).toContainText(`${SITE} is on Blocked websites now.`);
  expect(writes).toEqual(['POST /api/block-domain']);
  await siteReview(page).getByRole('button', { name: 'Close' }).click();
  await expect(detail(page)).toContainText('On the list');
  await expect(detail(page).getByRole('button', { name: `Unblock ${SITE}` })).toBeFocused();
});

test('5: an event with no website offers no Block and says why', async ({ page }) => {
  await world(page, hub([ev('10.20.30.40', 1, 'HIGH', 'LOG'), ev('', 2, 'HIGH', 'LOG')]));
  await open(page);
  for (const i of [0, 1]) {
    await rows(page).nth(i).click();
    await expect(detail(page)).toContainText('This event has no website name, so there is nothing to block.');
    await expect(detail(page).locator('[data-block-site]')).toHaveCount(0);
  }
  await expect(detail(page).getByRole('heading')).toHaveText('No name in this event');
});

test('6: the device and time are the event\'s own, and looking the device up says now', async ({ page }) => {
  await world(page, hub([ev('same.example', 5, 'HIGH', 'LOG', { device: 'laptop-a', policy_name: 'All offices' }), ev('same.example', 45, 'HIGH', 'BLOCK', { device: 'laptop-b' }), ev('old.example', 60 * 30, 'LOW', 'LOG', { device: '' })]));
  await open(page);
  await expect(fact(page, 'When')).toHaveText('Jan 1, 2026, 6:55 AM');
  await expect(fact(page, 'Device at that time')).toHaveText('laptop-a');
  await expect(fact(page, 'Policy')).toHaveText('All offices');
  await expect(detail(page).getByRole('link', { name: 'Look up the device now' })).toHaveAttribute('href', /^#dossier\?.*q=laptop-a/);
  await expect(detail(page)).toContainText('which may be another device');
  await rows(page).nth(1).click();
  await expect(fact(page, 'Device at that time')).toHaveText('laptop-b');
  await expect(fact(page, 'Policy')).toHaveText('Infoblox did not name one');
  await expect(fact(page, 'When')).toHaveText('Jan 1, 2026, 6:15 AM');
  // Another day shows its date in the list, and no device is not a guess.
  await expect(rows(page).nth(2)).toContainText('Dec 31, 2025');
  await rows(page).nth(2).click();
  await expect(fact(page, 'Device at that time')).toHaveText('Not reported');
  await expect(detail(page).getByRole('link', { name: 'Look up the device now' })).toHaveCount(0);
});

const PANELS = [['Response summary', 'security-response-summary'], ['Threat events by hour', 'security-threat-events'], ['Threat list activity', 'security-threat-feed-activity'],
  ['Threat insights', 'security-soc-insights'], ['Lookalike domains', 'security-lookalike-domains'], ['Axur supplier risk', 'security-axur-incidents'], ['Exposures', 'security-exposures'],
  ['Device risk', 'security-asset-risk'], ['Exposure by severity', 'security-ctem-exposure'], ['Device insights', 'security-asset-insights'], ['Exposed surface', 'security-exposed-surface'],
  ['Devices checked for exposure', 'security-ctem-assets'], ['Security inventory', 'security-inventory']];

test('7: a missing Axur key says how to add it', async ({ page }) => {
  await world(page);
  await page.route('**/api/axur*', (r) => r.fulfill({ json: { configured: false } }));
  await open(page);
  await expect(panel(page, 'security-axur-incidents')).toContainText('Axur needs a key. Add it in Settings > Integrations > Axur (brand protection).');
  await expect(page.locator('[data-key="credentials"] .sec-num')).toHaveText('Not set up');
});

test.describe('Novice', () => {
  test.use({ view: 'novice' });

  test('7 I: every other panel is one named click away, and Advanced has them all', async ({ page }) => {
    await world(page);
    await page.route('**/api/csp/asset-risk*', (r) => r.fulfill({ json: { status: 'error' } }));
    await open(page);
    await expect(summary(page)).toHaveText('Last hour: 12 blocked · 8 logged · 3 critical or high');
    await expect(page.locator('.net-fold > summary')).toHaveText(PANELS.map(([n]) => (n === 'Device risk' ? `${n} Couldn't read it` : n)));
    await expect(panel(page).getByRole('group', { name: 'Show by severity' })).toHaveCount(0);
    for (const [name, id] of PANELS) {
      await expect(panel(page, id)).toHaveCount(0);
      await page.locator('.net-fold > summary').getByText(new RegExp(`^${name}`)).click();
      await expect(panel(page, id)).toBeVisible();
      await noSideways(page);
    }
    await page.getByRole('button', { name: 'switch to Advanced' }).click();
    for (const [, id] of PANELS) await expect(panel(page, id)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Headline numbers' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Arrange panels' })).toBeVisible();
  });

  test('2: the closed names say which of them the failed read hits', async ({ page }) => {
    await world(page);
    answer = () => ({ json: DEAD });
    await page.goto('/#security');
    await expect(shared(page)).toContainText('Latest requests, Response summary and Threat events by hour could not be read.');
    for (const name of ['Response summary', 'Threat events by hour']) await expect(fold(page, name)).toContainText("Couldn't read it");
    await expect(fold(page, 'Lookalike domains')).not.toContainText("Couldn't");
  });
});

for (const view of ['novice', 'advanced'] as const) {
  test(`8 G: severity=high lands on the same events, also with Back, in ${view}`, async ({ page }) => {
    await page.addInitScript((v) => localStorage.setItem('bloxsmith.view', v), view);
    await world(page);
    const serious = hub(TWENTY, { events: TWENTY.filter((e) => /HIGH|CRITICAL/.test(e.severity)), returned: 3 });
    answer = (high) => ({ json: high ? serious : hub(TWENTY) });
    await open(page, '#security?severity=high');
    const line = panel(page).locator('[data-landing-filter]');
    await expect(line).toContainText('Showing 3 critical or high events, critical first.');
    const three = ['store.baseline.example', 'bad.baseline.example', 'account.baseline.example'];
    await expect(names(page)).toHaveText(three);
    await line.getByRole('button', { name: 'Show all' }).click();
    await expect(rows(page)).toHaveCount(20);
    await expect(names(page).first()).toHaveText('bad.baseline.example');
    await page.goBack();
    await expect(names(page)).toHaveText(three);
  });
}

test('D E: a view switch keeps the event, find text, filters, order, focus and place, and reads nothing', async ({ page }) => {
  await world(page, hub(MANY));
  await open(page);
  await panel(page).getByRole('button', { name: 'low', exact: true }).click();
  await panel(page).getByRole('searchbox').fill('baseline');
  await pickOption(panel(page).getByLabel('Sort by'), { label: 'Time: oldest first' });
  await expect(names(page).first()).toHaveText('host49.baseline.example');
  await rows(page).nth(12).click();
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  const name = await detail(page).getByRole('heading').textContent();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.querySelector('[data-ev-row][aria-current]')!.scrollIntoView({ block: 'center' }));
  const top = () => page.evaluate(() => Math.round(document.querySelector('[data-ev-row][aria-current]')!.getBoundingClientRect().top));
  const before = await top();
  asked = [];
  for (const view of ['Novice', 'Advanced'] as const) {
    await toView(page, view);
    await page.waitForTimeout(700);
    await expect(detail(page).getByRole('heading')).toHaveText(name!);
    await expect(detail(page).getByRole('button', { name: 'Mark as not seen' })).toBeVisible();
    await expect(panel(page).getByRole('searchbox')).toHaveValue('baseline');
    await expect(panel(page).getByRole('button', { name: 'low', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page).getByLabel('Sort by')).toContainText('Time: oldest first');
    await expect(names(page).first()).toHaveText('host49.baseline.example');
    expect(Math.abs(await top() - before), `${view}: the open row stays where it was`).toBeLessThanOrEqual(2);
  }
  // Picking rows reads nothing either.
  await rows(page).nth(3).click();
  await rows(page).nth(4).click();
  await page.waitForTimeout(300);
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual([]);
  expect(writes).toEqual([]);
});

test('SEC-07: the list sorts by time, risk, name and response, and filters by response', async ({ page }) => {
  await world(page);
  await open(page);
  for (const [label, first] of [['Time: oldest first', 'files'], ['Risk: most serious first', 'store'], ['Name: A to Z', 'account'], ['Response: Z to A', 'watch']]) {
    await pickOption(panel(page).getByLabel('Sort by'), { label });
    await expect(names(page).first()).toHaveText(`${first}.baseline.example`);
  }
  await pickOption(panel(page).getByLabel('All responses'), 'Logged');
  await expect(rows(page)).toHaveCount(8);
  await expect(rows(page).locator('.ev-tag').getByText('Blocked', { exact: true })).toHaveCount(0);
  await panel(page).getByRole('searchbox').fill('device-3');
  await expect(names(page).first()).toBeVisible();
});

test('J: the list works from the keyboard', async ({ page }) => {
  await world(page);
  await open(page);
  await rows(page).nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('heading')).toHaveText('store.baseline.example');
  await expect(detail(page).getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(2)).toBeFocused();
});

test('J: on a phone an event opens as a page, with Block on it, and Back returns to its row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await world(page);
  await open(page);
  await expect(detail(page)).toBeHidden();
  await expect(rows(page).nth(9)).toContainText(/Low/);
  await rows(page).nth(9).click();
  await expect(rows(page).first()).toBeHidden();
  await expect(detail(page).getByRole('button', { name: 'Block office.baseline.example' })).toBeVisible();
  await page.goBack();
  await expect(rows(page).nth(9)).toBeFocused();
});

for (const view of ['novice', 'advanced'] as const) for (const theme of ['light', 'dark'] as const) test(`J: pictures, no sideways scroll, 4.5:1 text and 44px targets, ${view} ${theme}`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.addInitScript(([v, t]) => { localStorage.setItem('bloxsmith.view', v); localStorage.setItem('theme', t); }, [view, theme]);
  await world(page);
  await open(page);
  const out = process.env.LOOK18_SHOTS;
  if (out) mkdirSync(out, { recursive: true });
  const shot = async (name: string) => {
    if (!out) return;
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.screenshot({ path: `${out}/${name}-${theme}-${view}.png`, fullPage: true });
  };
  for (const width of [320, 720, 390, 1000, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForTimeout(100);
    await noSideways(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const faults = () => page.evaluate(() => {
    const scope = [...document.querySelectorAll('.sec-list, .net-folds, .sec-read')];
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const px = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
    const lum = (p: number[]) => { const [r, g, b] = p.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bad: string[] = [];
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('*')])) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.offsetHeight || getComputedStyle(el).clipPath !== 'none' || el.closest('.sr-only')) continue;
      let up: HTMLElement | null = el; let bg = [0, 0, 0, 0];
      while (up && (bg = px(getComputedStyle(up).backgroundColor))[3] < 255) up = up.parentElement;
      const [a, b] = [lum(px(getComputedStyle(el).color)), lum(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) bad.push(`${ratio.toFixed(2)} ${el.textContent!.trim().slice(0, 30)}`);
    }
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.ev-row, summary, .sec-severity button, .item-actions > a, .item-actions button')])) {
      if (el.offsetHeight && el.offsetHeight < 44) bad.push(`${el.offsetHeight}px ${el.textContent!.trim().slice(0, 30)}`);
    }
    return bad;
  });
  // A full-page picture ends the touch emulation, so every measure comes first.
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  expect(await faults()).toEqual([]);
  await openEvent(page, SITE);
  await noSideways(page);
  expect(await faults()).toEqual([]);
  answer = () => ({ json: DEAD });
  await page.reload();
  await expect(shared(page)).toBeVisible({ timeout: 20_000 });
  await noSideways(page);
  expect(await faults()).toEqual([]);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  if (out) {
    await shot('security-error-390');
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot('security-error-1440');
    answer = () => ({ json: hub(TWENTY) });
    await page.reload();
    await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
    for (const width of [1440, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await shot(`security-${width}`);
    }
    // The event opened before the reload is open again, which on a phone is its page.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(detail(page).getByRole('heading')).toHaveText(SITE);
    await shot('security-detail-390');
    await detail(page).getByRole('button', { name: 'Back to the list' }).click();
    await expect(rows(page).first()).toBeVisible();
    await shot('security-390');
  }
  await ctx.close();
});
