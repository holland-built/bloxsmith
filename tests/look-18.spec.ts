import { mkdirSync } from 'node:fs';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { openEvent, siteReview, stubBlockCheck } from './block-helpers';

// Requests group individual events by device or name.
// Numbers in the names are the checks in mockups/new-look/checks-18.md,
// letters those in checks-list-pages.md. The words are also pinned without a
// browser in ui/src/lib/securityEvents.test.js. Every answer is made up.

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

const panel = (page: Page, id?: string) => page.locator(id ? `[data-panel-id="${id}"]` : '[data-sec-list]');
const rows = (page: Page) => panel(page).locator('tr[data-list-row]');
const names = (page: Page) => rows(page).locator('.sec-name');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const detail = (page: Page) => panel(page).locator('aside .sec-open');
const filter = (page: Page) => panel(page).getByLabel('Filter requests');
const fact = (page: Page, name: string) => detail(page).locator('dt', { hasText: name }).locator('xpath=following-sibling::dd[1]');
const summary = (page: Page) => panel(page).locator('[data-sec-summary]');
const shared = (page: Page) => page.locator('[data-shared-read]');
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp('^' + name) });
// Against the width that was asked for: on a phone innerWidth grows with a page that is too wide.
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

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
  await expect(filter(page)).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { asked = []; writes = []; });

// Equal-size device groups follow the severity and time order of their first request.
const ORDER = ['store', 'bad', 'account', 'watch', ...NAMES.slice(4)].map(n => `${n}.baseline.example`);

test('1 B: the list leads, and blocked and logged are told apart in words', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(summary(page)).toHaveText('Last hour: 20 requests, from 20 devices · 3 critical or high');
  await filter(page).fill('baseline');
  await expect(names(page)).toHaveText(ORDER);
  await expect(row(page, 'store.baseline.example')).toContainText('Critical');
  await expect(row(page, 'bad.baseline.example')).toContainText('Blocked');
  await expect(row(page, SITE)).toContainText('Logged');
  await expect(rows(page).filter({ hasText: 'Blocked' })).toHaveCount(12);
  await openEvent(page, 'bad.baseline.example');
  await expect(detail(page).locator('.sec-said')).toHaveText('The request was stopped before the website could open.');
  await openEvent(page, SITE);
  await expect(detail(page)).toHaveCount(1);
  await expect(detail(page).locator('.sec-said')).toHaveText('The request was recorded and went through. It was not stopped.');
});

test('1: an allowed, a redirected and an unreported answer each say what they are', async ({ page }) => {
  await world(page, hub([ev('a.example', 1, 'LOW', 'ALLOW'), ev('r.example', 2, 'LOW', 'REDIRECT'), ev('u.example', 3, '', '')]));
  await open(page);
  await filter(page).fill('example');
  for (const [name, word, said] of [['a.example', 'Allowed', 'It was not stopped.'], ['r.example', 'Redirected', 'sent to another page'], ['u.example', 'Not reported', 'did not say what happened']]) {
    await expect(row(page, name)).toContainText(word);
    await openEvent(page, name);
    await expect(detail(page).locator('.sec-said')).toContainText(said);
  }
  await expect(row(page, 'u.example')).toContainText(/Not reported.*Not reported/);
});

test('2 H: one failed shared read gives one Try again for its own reading, and the others stay', async ({ page }) => {
  await world(page);
  answer = () => ({ json: DEAD });
  await page.goto('/#security');
  await expect(shared(page)).toHaveCount(1);
  await expect(shared(page)).toHaveText(/^Latest requests and Threat events by hour could not be read\. Threat event information is unavailable\./);
  // The time beside the page's name does not call a failed read an update.
  await expect(page.locator('[data-updated]').first()).toHaveText('Information is unavailable');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  await expect(page.locator('main').getByRole('button', { name: 'Try again' })).toHaveCount(1);
  await expect(page.locator('[data-not-read]')).toHaveCount(2);
  await expect(page.locator('main')).not.toContainText(/No threat events|Last hour: 0/);
  await expect(panel(page, 'security-lookalike-domains')).toContainText('baselíne.example');
  await page.waitForLoadState('networkidle');
  asked = [];
  answer = () => ({ json: hub(TWENTY) });
  await shared(page).getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page).locator('.group-bar')).toContainText('20 requests');
  await expect(page.locator('[data-shared-read], [data-not-read]')).toHaveCount(0);
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual(['/api/hub/security']);
});
test('H: a refused read says why, points to Settings and offers no Try again', async ({ page }) => {
  await world(page);
  answer = () => ({ status: 403, json: {} });
  await page.route('**/api/csp/exposures*', (r) => r.fulfill({ status: 403, json: {} }));
  await page.goto('/#security');
  await expect(shared(page)).toContainText("You don't have permission to see this. Check the key in Settings.");
  await page.getByRole('tab', { name: /^Exposure/ }).click();
  await expect(panel(page, 'security-exposures')).toContainText('No permission');
  for (const part of [shared(page), panel(page, 'security-exposures')]) await expect(part.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('H: another panel that fails asks again for its own reading only', async ({ page }) => {
  await world(page);
  let down = true;
  for (const path of ['exposures', 'asset-risk']) await page.route(`**/api/csp/${path}*`, (r) => (down ? r.fulfill({ json: { status: 'error', availability: 'error', reason: 'Test reason', data: {} } }) : r.fallback()));
  await open(page);
  await expect(shared(page)).toHaveCount(0);
  await page.getByRole('tab', { name: /^Exposure/ }).click();
  await expect(panel(page, 'security-exposures')).toContainText('Test reason');
  await page.waitForLoadState('networkidle');
  down = false;
  asked = [];
  await panel(page, 'security-exposures').getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page, 'security-exposures')).toContainText('No exposures found');
  expect(asked.filter((u) => u.startsWith('/api/csp/'))).toEqual(['/api/csp/exposures']);
  await page.getByRole('tab', { name: /^Devices/ }).click();
  await expect(panel(page, 'security-asset-risk')).toContainText("Couldn't load Device risk information");
});

test('3 A: empty, unknown and capped each have their own words, never 0', async ({ page }) => {
  await world(page, hub([]));
  await page.goto('/#security');
  await expect(panel(page)).toContainText('No threat events in the last hour.');
  // The answer came without its counts: nothing is known, and nothing says none.
  answer = () => ({ json: { availability: 'ok' } });
  await page.reload();
  await expect(summary(page)).toHaveText('Request count not known · critical or high not known');
  await expect(panel(page)).toContainText('Not every event could be read, so this is not known.');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  for (const id of [undefined, 'security-threat-events']) await expect(panel(page, id)).not.toContainText(/No threat events|\b0\b/);
  await page.goto('/#security?severity=high');
  await expect(panel(page)).toContainText('the critical and high events are not known');
  await expect(panel(page)).not.toContainText(/No critical or high|None in/);
  await page.goto('/#security');
  answer = () => ({ json: hub(MANY, { counted: 5000, total: undefined, complete: false, truncated: true, blocked: 4000, logged: 1000, counts: { critical: 1, high: 4, medium: 0, low: 4995 } }) });
  await page.reload();
  await expect(summary(page)).toHaveText('Newest 5,000 requests · 5 critical or high');
  await expect(panel(page)).toContainText('Showing the newest 50 of the 5,000 events counted.');
  // What the headline counts and the list leaves out, with a way to all of it.
  await expect(panel(page).locator('[data-sec-left-out]')).toContainText('0 of the 5 critical or high events are in this list.');
  await panel(page).getByRole('button', { name: 'Show all 5 critical or high events', exact: true }).click();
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
    await expect(shared(page)).toContainText(/^Latest requests and Threat events by hour could not be refreshed and show the reading from today, 7:00 AM\./);
    await expect(page.locator('[data-updated]').first()).toHaveText(/^Couldn't refresh · /);
    await expect(row(page, 'store.baseline.example')).toBeVisible();
    await expect(detail(page).getByRole('heading')).toHaveText('store.baseline.example');
    await expect(fact(page, 'Last checked')).toHaveText('today, 7:00 AM');
  }
});

test('C: new events on top never change the details being read, and one that goes takes its details with it', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  const refresh = () => page.getByRole('button', { name: /Refresh now/ }).first().click();
  await filter(page).fill('baseline');
  await openEvent(page, SITE);
  answer = () => ({ json: hub([ev('newer.baseline.example', 0, 'CRITICAL', 'LOG'), ...TWENTY]) });
  await refresh();
  await expect(names(page).first()).toHaveText('newer.baseline.example');
  await expect(detail(page).getByRole('heading')).toHaveText(SITE);
  answer = () => ({ json: hub(TWENTY.filter((e) => e.qname !== SITE)) });
  await refresh();
  await expect(row(page, SITE)).toHaveCount(0);
  await expect(detail(page)).toHaveCount(0);
});

test('4: Mark as seen is for this visit, and sends nothing', async ({ page }) => {
  await world(page);
  await open(page);
  await openEvent(page, 'store.baseline.example');
  await page.waitForLoadState('networkidle');
  asked = [];
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  await expect(row(page, 'store.baseline.example')).toContainText('Seen');
  await expect(detail(page)).toContainText('Seen is for this visit only. It changes nothing in Infoblox and does not block anything.');
  await detail(page).getByRole('button', { name: 'Mark as not seen' }).click();
  await expect(row(page, 'store.baseline.example')).not.toContainText('Seen');
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual([]);
  expect(writes).toEqual([]);
  await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
  await page.reload();
  await expect(row(page, 'store.baseline.example')).toBeVisible();
  await expect(row(page, 'store.baseline.example')).not.toContainText('Seen');
});

test('review 1: identical requests have separate Seen marks across views, refresh and account changes', async ({ page }) => {
  const twin = ev('twin.example', 5, 'CRITICAL', 'LOG', { device: 'laptop-a' });
  const other = { ...twin, device: 'laptop-b' };
  await world(page, hub([twin, twin, other]));
  await open(page);
  await panel(page).getByLabel('Group by').selectOption({ label: 'Name' });
  await panel(page).getByRole('button', { name: 'twin.example', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await rows(page).nth(i).getByRole('button').click();
    await expect(fact(page, 'Device at that time')).toHaveText(i < 2 ? 'laptop-a' : 'laptop-b');
    await detail(page).getByRole('button', { name: 'Mark as seen' }).click();
    await expect(rows(page).filter({ hasText: 'Seen' })).toHaveCount(i + 1);
  }
  await page.goto('/#security?severity=high');
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('Critical or high only: 3 events');
  await filter(page).fill('twin');
  await expect(rows(page).filter({ hasText: 'Seen' })).toHaveCount(3);
  await page.goto('/#security');
  await filter(page).fill('twin');
  await rows(page).first().getByRole('button').click();
  answer = () => ({ json: hub([twin, other]) });
  await page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(detail(page).getByRole('button', { name: 'Mark as not seen' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(filter(page)).toHaveValue('');
  await expect(detail(page)).toHaveCount(0);
  await filter(page).fill('twin');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: 'Seen' })).toHaveCount(0);
});

test('review 4: a device search opens that device\'s request, and each other request opens in its place', async ({ page }) => {
  const laptop = ev('shared.example', 5, 'HIGH', 'BLOCK', { device: 'laptop-a', policy_name: 'All offices' });
  const printer = ev('shared.example', 30, 'LOW', 'LOG', { device: 'printer-b', network: 'Lab network', policy_name: 'Lab' });
  await world(page, hub([laptop, printer]));
  await open(page);
  await expect(panel(page).getByRole('button', { name: 'printer-b' })).toHaveAttribute('aria-expanded', 'false');
  await filter(page).fill('printer-b');
  await expect(rows(page)).toHaveCount(1);
  await openEvent(page, 'shared.example');
  await expect(fact(page, 'Device at that time')).toHaveText('printer-b');
  await expect(fact(page, 'Policy')).toHaveText('Lab');
  await expect(fact(page, 'Network')).toHaveText('Lab network');
  await detail(page).locator('.sec-others button', { hasText: 'laptop-a' }).click();
  await expect(filter(page)).toHaveValue('');
  await expect(fact(page, 'Device at that time')).toHaveText('laptop-a');
  await expect(fact(page, 'Policy')).toHaveText('All offices');
  await expect(fact(page, 'Matched on')).toHaveText('seen-5');
});

test('review 7: the critical or high count under the table counts what the table shows', async ({ page }) => {
  await world(page, hub(TWENTY, { counts: { critical: 1, high: 9, medium: 3, low: 4 } }));
  await open(page);
  const leftOut = panel(page).locator('[data-sec-left-out]');
  await expect(leftOut).toContainText('3 of the 10 critical or high events are in this list.');
  await panel(page).getByLabel('Filter requests').fill('store');
  await expect(rows(page)).toHaveCount(1);
  await expect(leftOut).toContainText('1 of the 10 critical or high events is in this list.');
  await panel(page).getByLabel('Filter requests').fill('nothing-matches-this');
  await expect(leftOut).toContainText('0 of the 10 critical or high events are in this list.');
  // Show all clears the search, so the list it opens is not empty.
  await panel(page).getByRole('button', { name: 'Show all 10 critical or high events', exact: true }).click();
  await expect(page).toHaveURL(/#security\?severity=high$/);
  await expect(panel(page).getByLabel('Filter requests')).toHaveValue('');
  await expect(panel(page).locator('tbody button').first()).toBeVisible();
});

test('review 2: a read that never worked and an older one are each said, with one Try again', async ({ page }) => {
  await world(page);
  answer = (high) => (high ? { json: DEAD } : { json: hub(TWENTY) });
  await open(page);
  await page.goto('/#security?severity=high');
  await expect(shared(page)).toContainText('Latest requests could not be read.');
  answer = () => ({ json: DEAD });
  await page.getByRole('button', { name: /Refresh now/ }).first().click();
  await expect(shared(page)).toContainText(/Threat events by hour could not be refreshed and show the reading from today, 7:00 AM\./);
  await expect(shared(page)).toContainText('Latest requests could not be read.');
  await expect(shared(page)).toHaveCount(1);
  await expect(shared(page).getByRole('button', { name: 'Try again' })).toHaveCount(1);
});

{
  test(`review 4: without Threat Defense a failed read names only what is on the page`, async ({ page }) => {
    await world(page);
    await page.route('**/api/service-inventory', (r) => r.fulfill({ json: { availability: 'ok', service_types: ['dhcp', 'dns'] } }));
    answer = () => ({ json: DEAD });
    await page.goto('/#security');
    await expect(page.getByTestId('hidden-panels')).toContainText('2 panels hidden');
    await expect(page.locator('[data-updated]').first()).toHaveText('Information is unavailable');
    await expect(shared(page)).toHaveCount(0);
  });
}

test('hidden devices stay hidden during a search and reset on account change', async ({ page }) => {
  await world(page, hub([ev('a.example', 1, 'HIGH', 'BLOCK'), ev('b.example', 2, 'LOW', 'LOG')]));
  await open(page);
  const device = panel(page).getByRole('button', { name: 'device-1', exact: true });
  await expect(device).toHaveAttribute('aria-expanded', 'true');
  await panel(page).getByRole('button', { name: 'Hide this device from the list' }).click();
  await expect(device).toHaveCount(0);
  await filter(page).fill('device-1');
  await expect(rows(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('1 device hidden');
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(filter(page)).toHaveValue('');
  await expect(device).toBeVisible();
  await expect(panel(page)).not.toContainText('1 device hidden');
  expect(writes).toEqual([]);
});

test('an open Block review keeps its website when a filter removes its row', async ({ page }) => {
  await world(page);
  await stubBlockCheck(page, () => ({ account: 'baseline-tenant/-' }));
  await open(page);
  await openEvent(page, SITE);
  await detail(page).getByRole('button', { name: `Block ${SITE}`, exact: true }).click();
  await expect(siteReview(page)).toContainText(SITE);
  // Simulate a filter update behind the modal without bypassing the send guard.
  await filter(page).evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'no-match');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(rows(page)).toHaveCount(0);
  await expect(detail(page)).toHaveCount(0);
  await expect(siteReview(page)).toContainText(SITE);
  await page.keyboard.press('Escape');
  await expect(siteReview(page)).toHaveCount(0);
  expect(writes).toEqual([]);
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
  for (const name of ['10.20.30.40', 'No name in this event']) {
    await openEvent(page, name);
    await expect(detail(page).getByRole('heading')).toHaveText(name);
    await expect(detail(page)).toContainText('This event has no website name, so there is nothing to block.');
    await expect(detail(page).locator('[data-block-site]')).toHaveCount(0);
  }
});

test('6: the device and time are the event\'s own, and looking the device up says now', async ({ page }) => {
  await world(page, hub([ev('same.example', 5, 'HIGH', 'LOG', { device: 'laptop-a', policy_name: 'All offices' }), ev('same.example', 45, 'HIGH', 'BLOCK', { device: 'laptop-b' }), ev('old.example', 60 * 30, 'LOW', 'LOG', { device: '' })]));
  await open(page);
  await filter(page).fill('example');
  await expect(row(page, 'same.example')).toHaveCount(2);
  await expect(row(page, 'same.example').first()).toContainText('Logged');
  await expect(row(page, 'same.example').last()).toContainText('Blocked');
  await row(page, 'same.example').first().getByRole('button').click();
  await expect(fact(page, 'When')).toHaveText('Jan 1, 2026, 6:55 AM');
  await expect(fact(page, 'Device at that time')).toHaveText('laptop-a');
  await expect(fact(page, 'Policy')).toHaveText('All offices');
  await expect(fact(page, 'Other requests for this name')).toHaveText('6:15 AM (blocked, laptop-b)');
  await expect(detail(page).getByRole('link', { name: 'Look up the device now' })).toHaveAttribute('href', /^#dossier\?.*q=laptop-a/);
  await expect(detail(page)).toContainText('which may be another device');
  // Another day shows its date in the list, and no device is not a guess.
  await expect(row(page, 'old.example')).toContainText('Dec 31, 2025');
  await openEvent(page, 'old.example');
  await expect(fact(page, 'Device at that time')).toHaveText('Not reported');
  await expect(detail(page).getByRole('link', { name: 'Look up the device now' })).toHaveCount(0);
});

const PANELS = {
  // The insights waiting on a review lead (UX round 2).
  Threats: ['threat-insights', 'soc-insights', 'threat-events', 'threat-feed-activity', 'lookalike-domains', 'axur-incidents'],
  Exposure: ['exposures', 'ctem-exposure', 'exposed-surface'],
  Devices: ['asset-risk', 'asset-insights', 'ctem-assets'],
  Setup: ['inventory'],
};

test('7: a missing Axur key says how to add it', async ({ page }) => {
  await world(page);
  await page.route('**/api/axur*', (r) => r.fulfill({ json: { configured: false } }));
  await open(page);
  await page.getByRole('tab', { name: /^Threats/ }).click();
  await expect(panel(page, 'security-axur-incidents')).toContainText('Axur needs a key. Add it in Settings > Integrations > Axur (brand protection).');
  await expect(page.locator('[data-sec-other]')).not.toContainText('credentials');
});

test.describe('page tabs', () => {

  test('7 I: each tab opens its panels in order without layout controls', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    // The hourly chart needs three populated hours. Earlier insights now sit inside Threat insights.
    await world(page, hub(TWENTY.map((e, i) => ({ ...e, event_time: at(i * 7) }))));
    await page.route('**/api/csp/asset-risk*', (r) => r.fulfill({ json: { status: 'error' } }));
    await open(page);
    await expect(summary(page)).toHaveText('Last hour: 20 requests, from 20 devices · 3 critical or high');
    await expect(page.getByRole('tablist', { name: 'Security' }).getByRole('tab')).toHaveText(['Requests', 'Threats', 'Exposure', "Devices Couldn't read it", 'Website suggestions', 'Setup']);
    for (const [name, ids] of Object.entries(PANELS)) {
      for (const id of ids) await expect(panel(page, 'security-' + id)).toHaveCount(0);
      await tab(page, name).click();
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
      const cards = page.getByRole('tabpanel').locator('[data-panel-id]');
      await expect(cards).toHaveCount(ids.length);
      for (const [i, id] of ids.entries()) {
        await expect(cards.nth(i)).toHaveAttribute('data-panel-id', 'security-' + id);
        await expect(cards.nth(i)).toBeVisible();
      }
      await noSideways(page);
    }
    await expect(page.locator('main [data-panel-menu], main [data-layout-arrange], main .net-fold')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Arrange panels' })).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('show every panel');
  });

  test('7: the numbers with no page of their own open their panel', async ({ page }) => {
    await world(page);
    await open(page);
    const other = page.locator('[data-sec-other]');
    await expect(other).toHaveText('1 suspicious lookalike · No exposures reported · 9 exposed credentials from 2 suppliers');
    await other.getByRole('button', { name: '9 exposed credentials from 2 suppliers' }).click();
    await expect(panel(page, 'security-axur-incidents')).toBeVisible();
    await expect(tab(page, 'Threats')).toHaveAttribute('aria-selected', 'true');
    await tab(page, 'Requests').click();
    await other.getByRole('button', { name: /exposed credentials/ }).click();
    await expect(panel(page, 'security-axur-incidents')).toBeFocused();
    await expect(panel(page, 'security-axur-incidents')).toBeInViewport();
  });

  test('2: the tabs flag which views the failed read hits', async ({ page }) => {
    await world(page);
    answer = () => ({ json: DEAD });
    await page.goto('/#security');
    await expect(shared(page)).toContainText('Latest requests and Threat events by hour could not be read.');
    for (const name of ['Requests', 'Threats']) await expect(tab(page, name)).toContainText("Couldn't read it");
    await expect(tab(page, 'Exposure')).not.toContainText("Couldn't");
  });
});

{
  test(`8 G: severity=high lands on the same events, also with Back,`, async ({ page }) => {
    await world(page);
    const serious = hub(TWENTY, { events: TWENTY.filter((e) => /HIGH|CRITICAL/.test(e.severity)), returned: 3 });
    answer = (high) => ({ json: high ? serious : hub(TWENTY) });
    await open(page, '#security?severity=high');
    const line = panel(page).locator('[data-landing-filter]');
    await expect(line).toContainText('Critical or high only: 3 events');
    const three = ['store.baseline.example', 'bad.baseline.example', 'account.baseline.example'];
    await filter(page).fill('baseline');
    await expect(names(page)).toHaveText(three);
    await line.getByRole('button', { name: 'Show all' }).click();
    await filter(page).fill('baseline');
    await expect(names(page)).toHaveText(ORDER);
    await page.goBack();
    await expect(names(page)).toHaveText(three);
  });
}

test('D E: the filter stays with the open row, and picking rows reads nothing', async ({ page }) => {
  await world(page);
  await open(page);
  await panel(page).getByRole('textbox', { name: 'Filter requests' }).fill('baseline');
  await openEvent(page, SITE);
  await page.waitForLoadState('networkidle');
  asked = [];
  await tab(page, 'Requests').focus();
  for (const [key, name] of [['ArrowRight', 'Threats'], ['End', 'Setup'], ['ArrowRight', 'Requests'], ['ArrowLeft', 'Setup'], ['Home', 'Requests']]) {
    await page.keyboard.press(key);
    await expect(tab(page, name)).toBeFocused();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, name)).toHaveCSS('outline-style', 'solid');
    await expect(page.getByRole('tabpanel', { name })).toBeVisible();
  }
  {
    await expect(detail(page).getByRole('heading')).toHaveText(SITE);
    await expect(panel(page).getByRole('textbox', { name: 'Filter requests' })).toHaveValue('baseline');
  }
  await openEvent(page, 'bad.baseline.example');
  await openEvent(page, 'store.baseline.example');
  await page.waitForTimeout(300);
  expect(asked.filter((u) => !u.startsWith('/api/vault') && u !== '/api/data')).toEqual([]);
  expect(writes).toEqual([]);
});

test('SEC-07: the filter box finds a name or a device', async ({ page }) => {
  await world(page);
  await open(page);
  const box = panel(page).getByRole('textbox', { name: 'Filter requests' });
  await box.fill('device-39');
  await expect(names(page)).toHaveText(['files.baseline.example']);
  await box.fill('PAY.');
  await expect(names(page)).toHaveText(['pay.baseline.example']);
  await box.fill('nothing-like-this');
  await expect(panel(page)).toContainText('No names match “nothing-like-this”.');
});

test('J: the list works from the keyboard', async ({ page }) => {
  await world(page);
  await open(page);
  await filter(page).fill('baseline');
  const button = row(page, 'bad.baseline.example').getByRole('button');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(detail(page).getByRole('heading')).toHaveText('bad.baseline.example');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

for (const theme of ['light', 'dark'] as const) test(`J: pictures, no sideways scroll, 4.5:1 text and no button under 24px ${theme}`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1024, height: 900 }, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.addInitScript(t => localStorage.setItem('theme', t), theme);
  await world(page);
  await open(page);
  const out = process.env.LOOK18_SHOTS;
  if (out) mkdirSync(out, { recursive: true });
  const shot = async (name: string) => {
    if (!out) return;
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.screenshot({ path: `${out}/${name}-${theme}.png`, fullPage: true });
  };
  for (const width of [1000, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForTimeout(100);
    await noSideways(page);
  }
  await page.setViewportSize({ width: 1024, height: 900 });
  const faults = () => page.evaluate(() => {
    const scope = [...document.querySelectorAll('.sec-requests, .sec-other, .page-tabs, .sec-read')];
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
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.sec-requests tbody tr, .sec-requests td > button, [role=tab], .sec-actions > a, .sec-actions button')])) {
      if (el.offsetHeight && el.offsetHeight < 24) bad.push(`${el.offsetHeight}px ${el.textContent!.trim().slice(0, 30)}`);
    }
    return bad;
  });
  expect(await faults()).toEqual([]);
  await openEvent(page, SITE);
  await noSideways(page);
  expect(await faults()).toEqual([]);
  answer = () => ({ json: DEAD });
  await page.reload();
  await expect(shared(page)).toBeVisible({ timeout: 20_000 });
  await noSideways(page);
  expect(await faults()).toEqual([]);
  if (out) {
    await shot('security-error-1024');
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot('security-error-1440');
    answer = () => ({ json: hub(TWENTY) });
    await page.reload();
    await expect(filter(page)).toBeVisible({ timeout: 20_000 });
    for (const width of [1440, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await shot(`security-${width}`);
    }
  }
  await ctx.close();
});
