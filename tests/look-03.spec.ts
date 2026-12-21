import fs from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { HEALTH_REPORT, installBaselineWorld, installFixtures } from './page-fixtures';
import { inBothThemes } from './theme-helpers';

// New look, step 3: two things people misread.
// 1. Overview said "Security not checked" beside real threat counts, because the
//    Security service check and the threat events are two separate readings.
// 2. The Grid health report on a phone split a member from its status, cut off
//    the licence table and printed only 50 of 63 affected names.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const key = (page: Page, name: string) => page.getByRole('region', { name: 'Key numbers' }).locator(`[data-key="${name}"]`);
// In "Also today". The line of a failed reading carries the same words.
const reading = (page: Page) => page.getByRole('region', { name: 'Also today' }).locator('[data-security-reading]');
const report = (page: Page) => page.locator('[data-health-report]');
const problem = (page: Page) => report(page).locator('.hr-problem').filter({ hasText: 'Zones need another name server' });
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// Pictures for the reviewer, only when asked: LOOK03_SHOTS=<folder>.
const SHOTS = process.env.LOOK03_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await inBothThemes(page, async (mode) => { await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, fullPage: true }); });
};

const LONG = 'gm01-primary-grid-master-data-centre-north.corp.baseline.example';
const REPORT = {
  ...HEALTH_REPORT,
  members: { ...HEALTH_REPORT.members, data: [
    { ...HEALTH_REPORT.members.data[0], name: LONG, location: 'Chicago, North Campus, Building 14, Equipment room 2' },
    HEALTH_REPORT.members.data[1],
    { ...HEALTH_REPORT.members.data[1], id: 'third', name: 'dns02.corp.example', status: 'unknown' },
  ] },
};
async function openReport(page: Page, data: unknown = REPORT) {
  const world = await installFixtures(page, 'health-report');
  await page.route('**/api/health-report', r => json(r, data));
  await page.goto('/#health-report');
  await expect(report(page).getByRole('button', { name: 'Print report', exact: true })).toBeEnabled(SLOW);
  return world;
}

test('real threat counts stand beside "Security service status unknown" and their own reading time', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText('Security service status unknown', SLOW);
  await expect(reading(page)).toHaveText(/^Security service status unknown\. Events last read at \d{1,2}:\d{2} [AP]M\.$/);
  await expect(page.locator('main')).not.toContainText('Security not checked');
  // The numbers and the ranking are what they were.
  await expect(key(page, 'services').locator('.ov-key-number')).toHaveText(/^1\s*of 4$/);
  await expect(page.locator('[data-verdict]')).toHaveText('6 need a look');
  const events = page.locator('[data-problem="security"]');
  await expect(events.locator('td.calm-num')).toHaveText('3');
  await events.getByRole('button').click();
  await expect(page.locator('.ov-more')).toContainText('3 critical or high security events');
  await expect(page.locator('.ov-more').getByRole('link', { name: /^View events/ })).toHaveAttribute('href', '#security?severity=high');
  const day = page.locator('[data-panel-id="overview-services"] .ov-service-row').filter({ has: page.getByText('Security', { exact: true }) }).locator('.ov-day').last();
  await expect(day).toHaveClass(/\bcrit\b/);
});

test('an unrelated refresh does not make the event reading look newer', async ({ page }) => {
  // A clock that moves: installBaselineWorld would hold the time still.
  await page.clock.install({ time: new Date('2026-12-13T10:05:00Z') });
  await installFixtures(page, 'overview');
  let failing = false, healthReads = 0;
  await page.route('**/api/hub/security*', r => failing ? json(r, { error: 'down' }, 503) : r.fallback());
  await page.route('**/api/hub/health*', r => { healthReads++; return r.fallback(); });
  await page.goto('/#overview');
  await expect(reading(page)).toContainText('Events last read at', SLOW);
  const at = (await reading(page).textContent())!.match(/\d{1,2}:\d{2} [AP]M/)![0];
  failing = true;
  const before = healthReads;
  // Polls are asked for as time passes, so step through five minutes.
  for (let i = 0; i < 10; i++) { await page.clock.runFor(30_000); }
  await expect.poll(() => healthReads).toBeGreaterThan(before);
  await expect(reading(page)).toContainText('The last check for events failed.', SLOW);
  await expect(reading(page)).toContainText(`Events last read at ${at}.`);
  await expect(page.locator('[data-problem="security"] td.calm-num')).toHaveText('3');
});

// The server answers HTTP 200 with availability "error" when Infoblox refuses the events.
const EVENTS_ERROR = { availability: 'error', counts: {}, events: [], returned: 0, truncated: false, complete: false, reason: 'Threat event information is unavailable' };
const securityDay = (page: Page) => page.locator('[data-panel-id="overview-services"] .ov-service-row').filter({ has: page.getByText('Security', { exact: true }) }).locator('.ov-day').last();
const readTime = async (page: Page) => (await reading(page).textContent())!.match(/\d{1,2}:\d{2} [AP]M/)![0];

test('a refresh answered 200 with an error keeps the last good events, but not for another account', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-13T10:05:00Z') });
  await installFixtures(page, 'overview');
  let failing = false, failed = 0;
  await page.route('**/api/hub/security*', r => { if (!failing) return r.fallback(); failed++; return json(r, EVENTS_ERROR); });
  await page.goto('/#overview');
  await expect(reading(page)).toContainText('Events last read at', SLOW);
  await page.clock.runFor(16_000);
  const at = await readTime(page);
  failing = true;
  for (let i = 0; i < 10; i++) await page.clock.runFor(30_000);
  await expect.poll(() => failed).toBeGreaterThan(0);
  await expect(reading(page)).toHaveText(`Security service status unknown. Events last read at ${at}. The last check for events failed.`, SLOW);
  await expect(page.locator('[data-problem="security"] td.calm-num')).toHaveText('3');
  await expect(securityDay(page)).toHaveClass(/\bcrit\b/);
  // The same line as any other reading: which one, why, and one retry.
  const line = page.locator('[data-failed-source="security"]');
  await expect(line).toHaveAttribute('data-state', 'stale');
  await expect(line).toContainText('Security could not be refreshed');
  await expect(line).toContainText('Threat event information is unavailable');
  await expect(line.locator('[data-security-reading]')).toHaveCount(1);
  await expect(line.getByRole('button', { name: 'Try again: Security' })).toBeVisible();
  // Another tab switched accounts: these events belong to the account before.
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(page.locator('[data-failed-source="security"]')).toContainText('Security could not be read');
  await expect(page.locator('[data-problem="security"]')).toHaveCount(0);
  await expect(reading(page)).toHaveText('Security service status unknown.');
});

for (const [how, status, body] of [['200 with an error', 200, EVENTS_ERROR], ['503', 503, { error: 'down' }]] as const) {
  test(`a quiet hour kept after a failed check (${how}) is not a green day, and can be tried again`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-13T10:05:00Z') });
    await installFixtures(page, 'overview');
    let failing = false, failed = 0;
    await page.route('**/api/hub/security*', r => { if (failing) { failed++; return json(r, body, status); } return json(r, { availability: 'ok', complete: true, counts: { critical: 0, high: 0 }, events: [], returned: 0, truncated: false }); });
    await page.route('**/api/hub/health*', r => json(r, ['DNS', 'DHCP', 'Security'].map(name => ({ name, status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' }))));
    await page.goto('/#overview');
    await expect(securityDay(page)).toHaveClass(/\bok\b/, SLOW);
    await expect(reading(page)).toHaveCount(0);
    failing = true;
    for (let i = 0; i < 10; i++) await page.clock.runFor(30_000);
    await expect.poll(() => failed).toBeGreaterThan(0);
    await expect(reading(page)).toHaveText(/^Events last read at \d{1,2}:\d{2} [AP]M\. The last check for events failed\.$/, SLOW);
    await expect(securityDay(page)).toHaveClass(/\bnone\b/);
    await expect(page.getByRole('region', { name: 'Also today' }).locator('.ov-fact', { hasText: 'Not fully checked' })).toContainText('Security');
    failing = false;
    await page.locator('[data-failed-source="security"]').getByRole('button', { name: 'Try again: Security' }).click();
    await expect(reading(page)).toHaveCount(0);
    await expect(securityDay(page)).toHaveClass(/\bok\b/);
  });
}

test('the reading time moves on after a successful read with an identical reply', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-13T10:05:00Z') });
  await installFixtures(page, 'overview');
  let reads = 0;
  await page.route('**/api/hub/security*', r => { reads++; return r.fallback(); });
  await page.goto('/#overview');
  await expect(reading(page)).toContainText('Events last read at', SLOW);
  const at = await readTime(page), before = reads;
  for (let i = 0; i < 20; i++) await page.clock.runFor(30_000);
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect.poll(async () => { await page.clock.runFor(16_000); return readTime(page); }).not.toBe(at);
  await expect(reading(page)).not.toContainText('failed');
});

test('a failed event read says Security could not be read, and Try again recovers it', async ({ page }) => {
  await installBaselineWorld(page);
  let fail = true;
  await page.route('**/api/hub/security*', r => fail ? json(r, { availability: 'error', counts: {}, events: [] }) : r.fallback());
  await page.goto('/#overview');
  const row = page.locator('[data-failed-source="security"]');
  await expect(row).toContainText('Security could not be read', SLOW);
  await expect(reading(page)).toHaveText('Security service status unknown.');
  fail = false;
  await row.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-problem="security"] td.calm-num')).toHaveText('3', SLOW);
  await expect(row).toHaveCount(0);
});

async function twoAccounts(page: Page) {
  await installFixtures(page, 'health-report');
  const state = { account: 'A', late: [] as Route[] };
  await page.route('**/api/vault/write-target', r => json(r, { known: true, tenant: `account-${state.account}/-`, label: `Account ${state.account}`, writable: false, health_report: true }));
  // The page reads the account again when its tab comes back to the front.
  const switchTo = async (account: string) => { state.account = account; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); };
  return { state, switchTo };
}
const named = (zone: string) => ({ ...REPORT, summary: { ...REPORT.summary, sentence: `Verdict for ${zone}.` } });

test('a report read for one account never shows or prints under another', async ({ page }) => {
  const { state, switchTo } = await twoAccounts(page);
  await page.route('**/api/health-report', r => state.account === 'A' ? json(r, named('account A')) : void state.late.push(r));
  await page.goto('/#health-report');
  await expect(report(page)).toContainText('Verdict for account A.', SLOW);
  // Every state the page passes through, not only where it ends up.
  await page.evaluate(() => {
    const seen: string[] = []; (window as any).mixed = seen;
    const look = () => {
      const el = document.querySelector('[data-health-report]') as HTMLElement | null;
      if (!el?.textContent?.includes('Account B')) return;
      if (el.textContent.includes('Verdict for account A')) seen.push('report');
      if (!(el.querySelector('.hr-primary') as HTMLButtonElement).disabled) seen.push('print');
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await switchTo('B');
  await expect(report(page)).toContainText('Account B');
  await expect(report(page).getByRole('button', { name: 'Print report' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).mixed)).toEqual([]);
  await expect.poll(() => state.late.length).toBe(1);
  await json(state.late[0], named('account B'));
  await expect(report(page)).toContainText('Verdict for account B.');
});

test('a late report or map from the account before is ignored', async ({ page }) => {
  const { state, switchTo } = await twoAccounts(page);
  let hold = false; const maps: Route[] = [];
  await page.route('**/api/health-report', r => hold && state.account === 'A' ? void state.late.push(r) : json(r, named(`account ${state.account}`)));
  await page.route('**/api/topology?format=drawio', r => void maps.push(r));
  await page.goto('/#health-report');
  await expect(report(page)).toContainText('Verdict for account A.', SLOW);
  let downloads = 0; page.on('download', () => downloads++);
  await report(page).getByRole('button', { name: 'Download network map (.drawio)' }).click();
  await expect.poll(() => maps.length).toBe(1);
  await switchTo('B');
  await expect(report(page)).toContainText('Verdict for account B.');
  await maps[0].fulfill({ contentType: 'application/xml', body: '<mxfile/>' });
  await expect(report(page).getByRole('button', { name: 'Download network map (.drawio)' })).toBeEnabled();
  await page.waitForTimeout(500);
  expect(downloads).toBe(0);
  hold = true;
  await switchTo('A');
  await expect.poll(() => state.late.length).toBe(1);
  await switchTo('B');
  await expect(report(page)).toContainText('Verdict for account B.');
  await json(state.late[0], named('account A')).catch(() => {}); // the page may have cancelled it
  await page.waitForTimeout(300);
  await expect(report(page)).toContainText('Verdict for account B.');
  await expect(report(page)).not.toContainText('Verdict for account A.');
});

for (const mode of ['light', 'dark'] as const) for (const width of [1440, 1024]) test(`${mode} ${width}px pages fit`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: mode });
  await page.setViewportSize({ width, height: 900 });
  await openReport(page);
  expect(await noSidewaysScroll(page)).toBe(true);
  // Short values stay in one piece when a long name needs the room.
  const address = report(page).getByRole('cell', { name: '10.0.0.1', exact: true }).locator('span');
  expect((await address.evaluate(el => el.getClientRects().length))).toBe(1);
  await shot(page, `report-${width}`);
  await installBaselineWorld(page);
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="security"]')).toBeVisible(SLOW);
  await expect(page.locator('[data-panel-id="overview-services"]')).toBeVisible();
  await shot(page, `overview-${width}`);
  expect(await noSidewaysScroll(page)).toBe(true);
  await expect(reading(page)).toBeVisible();
});

test('the phone report: members beside their status, all of it on paper, and a long list that opens by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openReport(page);

  await test.step('each member is beside its status and the licence table is inside', async () => {
    const members = report(page).getByRole('table', { name: 'corp-grid members', exact: true }).getByRole('row');
    for (const [name, status] of [[LONG, 'Online'], ['dns01.corp.example', 'offline'], ['dns02.corp.example', "Couldn't tell"]]) {
      const row = members.filter({ hasText: name });
      const [a, b] = [await row.getByRole('cell').filter({ hasText: name }).boundingBox(), await row.getByRole('cell').filter({ hasText: status }).boundingBox()];
      expect(Math.abs(a!.y - b!.y), `${name} and its status start on one line`).toBeLessThanOrEqual(1);
      expect(a!.x + a!.width, `${name} sits left of its status`).toBeLessThanOrEqual(b!.x);
      for (const value of ['9.0.', '10.0.0.']) await expect(row.getByRole('cell').filter({ hasText: value }).first()).toBeVisible();
    }
    await expect(members.filter({ hasText: LONG })).toContainText('Equipment room 2');
    // Every cell of every table, the licence expiry included, is inside the report.
    await expect(report(page).getByRole('table', { name: 'Portal licenses' }).getByRole('cell').last()).toContainText('2027-12-10');
    const outside = await report(page).evaluate(el => {
      const edge = el.getBoundingClientRect();
      return [...el.querySelectorAll('td')].filter(td => {
        const range = document.createRange(); range.selectNodeContents(td);
        return [td.getBoundingClientRect(), range.getBoundingClientRect()].some(box => box.left < edge.left || box.right > edge.right);
      }).map(td => td.textContent);
    });
    expect(outside).toEqual([]);
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  await test.step('print has all 63 names once and the passed checks, on white in both themes, with nothing opened', async () => {
    const reads: string[] = [];
    page.on('request', r => { if (/health-report|topology/.test(r.url())) reads.push(r.url()); });
    await page.emulateMedia({ media: 'print' });
    await inBothThemes(page, async (mode) => {
      const paper = await report(page).evaluate(el => (el as HTMLElement).innerText);
      const names = paper.match(/zone-\d+\.example/g) ?? [];
      expect(names).toEqual(Array.from({ length: 63 }, (_, i) => `zone-${i + 1}.example`));
      expect(paper).not.toMatch(/and \d+ more/);
      for (const words of ['1 check passed', 'Members have names and addresses', LONG, '✓ Online', '▲ offline', '2027-12-10', 'What this report could not see']) expect(paper).toContain(words);
      await expect(problem(page), 'a problem shows the paper through').toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      for (const part of [page.locator('body'), report(page)]) await expect(part).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.pdf({ path: `${SHOTS}/report-print-${mode}.pdf`, preferCSSPageSize: true, printBackground: true });
      }
    });
    expect(reads).toEqual([]);
    await page.emulateMedia({ media: null, colorScheme: 'light' });
  });

  await test.step('a long affected list starts folded and opens by keyboard to the first 50', async () => {
    const fold = problem(page).locator('details');
    const control = fold.locator('summary');
    await expect(problem(page)).toContainText('Medium');
    await expect(problem(page)).toContainText('A single server can stop answering.');
    await expect(control).toHaveText('63 affected (open to see them)');
    await expect(fold.getByText('zone-1.example')).not.toBeVisible();
    // A short finding needs no opening.
    await expect(report(page).locator('.hr-problem').first().getByText('No candidate found')).toBeVisible();
    for (let i = 0; i < 80 && !(await control.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    await inBothThemes(page, async () => { expect(await control.evaluate(el => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; })).toBe(true); });
    const requests: string[] = [];
    page.on('request', r => { if (/health-report|topology/.test(r.url()) || r.method() !== 'GET') requests.push(`${r.method()} ${r.url()}`); });
    await page.keyboard.press('Enter');
    await expect(fold).toHaveAttribute('open', '');
    await expect(fold.locator('li')).toHaveText(Array.from({ length: 50 }, (_, i) => `zone-${i + 1}.example · One name server`));
    await expect(fold.locator('li').last()).toBeVisible();
    await expect(fold.getByText('and 13 more', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(fold).not.toHaveAttribute('open');
    await expect(control).toBeFocused();
    expect(requests).toEqual([]);
    // Passed is the next stop, and opens the same way.
    const passed = report(page).locator('.hr-passed');
    await page.keyboard.press('Tab');
    await expect(passed.locator('summary')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(passed.getByText('Members have names and addresses')).toBeVisible();
  });
});
