import fs from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { HEALTH_REPORT, installBaselineWorld, installFixtures } from './page-fixtures';

// New look, step 3: two things people misread.
// 1. Overview said "Security not checked" beside real threat counts, because the
//    Security service check and the threat events are two separate readings.
// 2. The Grid health report on a phone split a member from its status, cut off
//    the licence table and printed only 50 of 63 affected names.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const key = (page: Page, name: string) => page.getByRole('region', { name: 'Key numbers' }).locator(`[data-key="${name}"]`);
const reading = (page: Page) => page.locator('[data-security-reading]');
const report = (page: Page) => page.locator('[data-health-report]');
const problem = (page: Page) => report(page).locator('.hr-problem').filter({ hasText: 'Zones need another name server' });
const theme = (page: Page, mode: string) => page.addInitScript(t => localStorage.setItem('theme', t), mode);
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const SHOTS = 'mockups/look-03';
const shot = async (page: Page, name: string) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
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
  await expect(page.locator('[data-verdict]')).toHaveText('Needs action');
  const events = page.locator('[data-problem="security"]');
  await expect(events).toContainText('3 critical or high security events');
  await expect(events.getByRole('link', { name: /^View events/ })).toHaveAttribute('href', '#security?severity=high');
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
  await expect(page.locator('[data-problem="security"]')).toContainText('3 critical or high security events');
});

test('a failed event read says Security could not be read, and Try again recovers it', async ({ page }) => {
  await installBaselineWorld(page);
  let fail = true;
  await page.route('**/api/hub/security*', r => fail ? json(r, { availability: 'error', counts: {}, events: [] }) : r.fallback());
  await page.goto('/#overview');
  const row = page.locator('.br-unread');
  await expect(row).toContainText('Security could not be read', SLOW);
  await expect(reading(page)).toHaveText('Security service status unknown.');
  fail = false;
  await row.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-problem="security"]')).toContainText('3 critical or high security events', SLOW);
  await expect(row).toHaveCount(0);
});

for (const mode of ['light', 'dark']) {
  for (const width of [1440, 1000, 390]) test(`${mode} ${width}px pages fit and are photographed`, async ({ page }) => {
    await theme(page, mode);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await openReport(page);
    expect(await noSidewaysScroll(page)).toBe(true);
    // Short values stay in one piece when a long name needs the room.
    const address = report(page).getByRole('cell', { name: '10.0.0.1', exact: true }).locator('span');
    expect((await address.evaluate(el => el.getClientRects().length))).toBe(1);
    await shot(page, `report-${width}-${mode}`);
    await installBaselineWorld(page);
    await page.goto('/#overview');
    await expect(page.locator('[data-problem="security"]')).toBeVisible(SLOW);
    await expect(page.locator('[data-panel-id="overview-services"]')).toBeVisible();
    await shot(page, `overview-${width}-${mode}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await expect(reading(page)).toBeVisible();
  });

  test(`${mode} phone report keeps each member beside its status and the licence table inside`, async ({ page }) => {
    await theme(page, mode);
    await page.setViewportSize({ width: 390, height: 844 });
    await openReport(page);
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
    await expect(report(page).getByRole('table', { name: 'Portal licences' }).getByRole('cell').last()).toContainText('2027-12-10');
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

  test(`${mode} phone print has all 63 names once and the passed checks, on white, with nothing opened`, async ({ page }) => {
    await theme(page, mode);
    await page.setViewportSize({ width: 390, height: 844 });
    await openReport(page);
    const reads: string[] = [];
    page.on('request', r => { if (/health-report|topology/.test(r.url())) reads.push(r.url()); });
    await page.emulateMedia({ media: 'print' });
    const paper = await report(page).evaluate(el => (el as HTMLElement).innerText);
    const names = paper.match(/zone-\d+\.example/g) ?? [];
    expect(names).toEqual(Array.from({ length: 63 }, (_, i) => `zone-${i + 1}.example`));
    expect(paper).not.toMatch(/and \d+ more/);
    for (const words of ['1 check passed', 'Members have names and addresses', LONG, '✓ Online', '▲ offline', '2027-12-10', 'What this report could not see']) expect(paper).toContain(words);
    for (const part of [page.locator('body'), report(page), problem(page)]) await expect(part).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.pdf({ path: `${SHOTS}/report-print-${mode}.pdf`, preferCSSPageSize: true, printBackground: true });
    expect(reads).toEqual([]);
  });

  test(`${mode} a long affected list starts folded and opens by keyboard to the first 50`, async ({ page }) => {
    await theme(page, mode);
    await page.setViewportSize({ width: 390, height: 844 });
    await openReport(page);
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
    expect(await control.evaluate(el => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; })).toBe(true);
    await page.keyboard.press('Enter');
    await expect(fold).toHaveAttribute('open', '');
    await expect(fold.locator('li')).toHaveText(Array.from({ length: 50 }, (_, i) => `zone-${i + 1}.example · One name server`));
    await expect(fold.locator('li').last()).toBeVisible();
    await expect(fold.getByText('and 13 more', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(fold).not.toHaveAttribute('open');
    await expect(control).toBeFocused();
  });
}
