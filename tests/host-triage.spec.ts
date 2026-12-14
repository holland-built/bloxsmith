import { tooltipFor } from './tooltip-helpers';
import { test, expect } from './fixtures';
import { HOST_TRIAGE, installFixtures } from './page-fixtures';
import type { Page, Route } from '@playwright/test';
import fs from 'node:fs';

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const panel = (page: Page) => page.locator('[data-panel-id="infra-host-triage"]');
// Since step 22 (2026-12-13) the panel is the shared list beside one host's details, and lists every host.
const rows = (page: Page) => panel(page).locator('[data-ev-row]');
const detail = (page: Page) => panel(page).getByRole('region', { name: / details$/ });
const SERVICES = [{ name: 'DNS', availability: 'ok', not_running: [
  { name: 'DNS', state: 'stopped', host: 'bloxone-sj-01', ip: '10.20.4.20' },
  { name: 'DHCP', state: 'stopped', host: 'bloxone-ny-04', ip: '10.20.4.21' },
] }];
const METRICS = { availability: 'ok', metrics: [{ host: 'triage-5', host_name: 'bloxone-lon-02', metric_name: 'host_cpu', avg_value: 94 }] };

test.beforeEach(async ({ page }) => {
  await installFixtures(page, 'infra');
  await page.route('**/api/views*', (r) => json(r, { views: [] }));
  await page.route('**/api/csp/host-triage*', (r) => json(r, HOST_TRIAGE));
  await page.route('**/api/hub/health*', (r) => json(r, SERVICES));
  await page.route('**/api/host-metrics*', (r) => json(r, METRICS));
});

test('normal: first panel, donut kept, reasons ranked, filters and location note', async ({ page }) => {
  await page.goto('/#infra');
  const p = panel(page);
  await expect(p).toContainText('7 of 8 hosts need a look');
  await expect(page.locator('[data-card-grid] > [data-panel-id]').first()).toHaveAttribute('data-panel-id', 'infra-host-triage');
  await expect(page.locator('[data-panel-id="infra-host-status"]')).toBeVisible();
  await expect(rows(page)).toHaveCount(8);
  await expect(rows(page).first()).toContainText('nios-x-dal-2');
  await expect(rows(page).last()).toContainText('nios-x-dal-4');
  await expect(detail(page).getByRole('heading', { name: 'nios-x-dal-2' })).toBeVisible();
  // Over the rows, and again in the details of a host at that site.
  for (const where of [p.locator('.ev-list'), detail(page)]) await expect(where.getByRole('note')).toHaveText("3 of 4 hosts at Dallas are not online. Check the site's link first.");
  const filters = p.getByRole('group', { name: 'Filter hosts by reason' });
  await filters.getByRole('button', { name: /^Busy/ }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('CPU 94%');
  await filters.getByRole('button', { name: /^Not online/ }).click();
  await expect(rows(page)).toHaveCount(3);
  await filters.getByRole('button', { name: /^Review/ }).click();
  await expect(p).toContainText('No hosts match this filter.');
  await filters.getByRole('button', { name: /^Needs a look/ }).click();
  await expect(rows(page)).toHaveCount(7);
  await expect(p.getByRole('button', { name: /restart|reboot|^run\b/i })).toHaveCount(0);
});

test('empty has its own message', async ({ page }) => {
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, rows: [], total: 0 }));
  // Services are stopped and no host is listed to have them, so nothing is called clear.
  await page.goto('/#infra');
  await expect(panel(page)).toContainText('2 stopped services could not be matched to a host: DNS, DHCP');
  await expect(panel(page)).not.toContainText('No hosts need attention.');
  await page.route('**/api/hub/health*', (r) => json(r, [{ name: 'DNS', availability: 'ok', not_running: [] }]));
  await page.reload();
  await expect(panel(page)).toContainText('No hosts need attention.');
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
});

test('failed feed shows the reason and never looks empty', async ({ page }) => {
  await page.route('**/api/csp/host-triage*', (r) => json(r, { status: 'error', rows: [], reason: 'Infoblox timed out.' }));
  await page.goto('/#infra');
  await expect(panel(page).getByRole('alert')).toContainText("Couldn't load Hosts to look at first");
  await expect(panel(page)).toContainText('Infoblox timed out.');
  await expect(panel(page)).not.toContainText('No hosts need attention.');
});

for (const feed of ['csp/host-triage', 'hub/health', 'host-metrics']) {
  test(`loading ${feed} never flashes error or empty`, async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`**/api/${feed}*`, async (r) => { await held; return json(r, feed === 'csp/host-triage' ? HOST_TRIAGE : feed === 'hub/health' ? SERVICES : METRICS); });
    await page.goto('/#infra');
    await expect(panel(page)).toContainText('Checking hosts...');
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
    await expect(panel(page)).not.toContainText('No hosts need attention.');
    release();
    await expect(panel(page)).toContainText('7 of 8 hosts need a look');
  });
}

test('truncated counts describe checked hosts, with the unread total', async ({ page }) => {
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, truncated: true, total: 1240 }));
  await page.goto('/#infra');
  await expect(panel(page)).toContainText('Showing the first 8 of 1,240 hosts; others not checked.');
  await expect(panel(page)).toContainText('7 of 8 checked hosts need a look');
});

test('pending waits for setup in the first rank, without an offline claim', async ({ page }) => {
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, rows: [{ ...HOST_TRIAGE.rows[0], status: 'pending' }], total: 1 }));
  await page.goto('/#infra');
  const row = rows(page).first();
  await expect(row).toContainText('Waiting to be set up');
  await expect(row).not.toContainText(/not online|offline/i);
  await expect(panel(page).getByRole('region', { name: / details$/ })).not.toContainText(/not online|offline/i);
  await expect(panel(page).getByRole('button', { name: /^Not online/ })).toHaveText('Not online 0');
});

test('ranking tip opens by hover, keyboard and tap, then Escape dismisses it', async ({ page }) => {
  await page.goto('/#infra');
  const tip = panel(page).getByRole('button', { name: 'How hosts are ranked' });
  const text = await tooltipFor(page, tip);
  await tip.hover();
  await expect(text).toBeVisible();
  await page.mouse.move(0, 0);
  await tip.focus();
  await expect(text).toBeVisible();
  await tip.press('Escape');
  await expect(text).toBeHidden();
  await tip.click();
  await expect(text).toBeVisible();
  await tip.press('Escape');
  await expect(text).toBeHidden();
});

test('the details beside the list are read only and handle unchecked load; settings trap focus and give it back', async ({ page }) => {
  await page.route('**/api/host-config*', (r) => json(r, { status: 'ok', files: [{ name: 'named.conf', text: 'secret "(hidden)";' }] }));
  await page.goto('/#infra');
  await rows(page).filter({ hasText: 'nios-x-east' }).press('Enter');
  const beside = detail(page);
  await expect(beside.getByRole('heading', { name: 'nios-x-east', exact: true })).toBeFocused();
  await expect(beside.getByRole('region', { name: 'Services on this host' })).toBeVisible();
  for (const fact of ['Location', 'IP address', 'NAT IP', 'Version', 'Last checked']) await expect(beside.getByText(fact, { exact: true })).toBeVisible();
  await beside.getByText('Load and settings', { exact: true }).click();
  await expect(beside.getByRole('region', { name: 'Load' })).toContainText('Not checked');
  await expect(beside.getByRole('region', { name: 'Load' })).not.toContainText(/\b0%/);
  await expect(beside).toContainText('Nothing here changes the host.');
  await expect(beside.getByRole('button', { name: /restart|reboot|^run\b/i })).toHaveCount(0);
  const opener = beside.getByRole('button', { name: 'View settings for this host' });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings on nios-x-east' });
  await expect(dialog).toContainText('(hidden)');
  // Tab goes round inside the window, both ways.
  for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
    await page.keyboard.press(key);
    // Polled: a button that arrives late redraws the window, and the focus follows it.
    await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement)), { message: key }).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
  test(`${width}px ${theme}: no sideways scroll, readable text, screenshot`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
    await page.goto('/#infra');
    await expect(panel(page)).toContainText('7 of 8 hosts need a look');
    await page.evaluate(() => document.fonts.ready);
    if (width === 1440) {
      const triageBox = await panel(page).boundingBox();
      const donutBox = await page.locator('[data-panel-id="infra-host-status"]').boundingBox();
      // The list and its details take the whole row, above every other panel.
      expect(triageBox!.width).toBeGreaterThan(donutBox!.width * 1.5);
      expect(triageBox!.y + triageBox!.height).toBeLessThanOrEqual(donutBox!.y);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await panel(page).locator('.ev').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    const contrast = await panel(page).evaluate((el) => {
      const luminance = (rgb: string) => {
        const values = (rgb.match(/[\d.]+/g) || []).slice(0, 3).map(Number).map((n) => n / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
      };
      // Each against the nearest painted ancestor: a transparent one would otherwise read as black.
      return ['.ev-row .ev-tag[data-tone="crit"]', '.ht-note', '.ev-row:not([aria-current]) .ev-note'].map((selector) => {
        const target = [...el.querySelectorAll(selector)].find((x) => (x as HTMLElement).offsetParent !== null);
        if (!target) return null;
        let node: Element | null = target;
        let paint = getComputedStyle(node).backgroundColor;
        while (node && /rgba\(.*,\s*0\)$|transparent/.test(paint)) { node = node.parentElement; paint = node ? getComputedStyle(node).backgroundColor : 'rgb(255, 255, 255)'; }
        const [fg, bg] = [luminance(getComputedStyle(target).color), luminance(paint)];
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      });
    });
    expect(contrast.map((c) => c !== null)).toEqual([true, true, true]);
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    fs.mkdirSync('mockups', { recursive: true });
    await panel(page).scrollIntoViewIfNeeded();
    await panel(page).screenshot({ path: `mockups/host-triage-${width}-${theme}.png` });
    fs.writeFileSync(`mockups/host-triage-contrast-${width}-${theme}.json`, JSON.stringify({ red: contrast[0], amber: contrast[1], note: contrast[2] }, null, 2));
    await rows(page).filter({ hasText: 'nios-x-east' }).click();
    await expect(detail(page).getByRole('note')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `mockups/host-triage-details-${width}-${theme}.png` });
  });
}

for (const theme of ['light', 'dark']) {
  test(`Apple-Linear Infra: help control and notice use the house corners in ${theme}`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#infra');
    const tip = panel(page).getByRole('button', { name: 'How hosts are ranked' });
    expect(await tip.evaluate(el => parseFloat(getComputedStyle(el).borderRadius) >= Math.max(el.clientWidth, el.clientHeight) / 2)).toBe(true);
    for (const note of await panel(page).getByRole('note').all()) await expect(note).toHaveCSS('border-radius', '6px');
    await expect(panel(page).getByRole('note')).toHaveCount(2);
    await tip.hover();
    await expect(await tooltipFor(page, tip)).toBeVisible();
  });
}

test('a long host list shows 25 at a time, every host can be found, and a filter starts at the top', async ({ page }) => {
  await page.unroute('**/api/csp/host-triage*');
  const base = HOST_TRIAGE.rows.find((h) => h.status !== 'online') ?? HOST_TRIAGE.rows[0];
  const hosts = Array.from({ length: 400 }, (_, i) => ({ ...base, id: `infra/host/long-${i}`, name: `long-host-${String(i).padStart(3, '0')}` }));
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: hosts.length, rows: hosts }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#infra');
  const p = panel(page);
  await expect(rows(page)).toHaveCount(25);
  await expect(p.locator('[data-ev-count]')).toHaveText('25 of 400');
  await p.getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows(page)).toHaveCount(50);
  // A host far past the rows drawn is found like any other.
  await p.getByRole('searchbox', { name: 'Find a host or IP' }).fill('long-host-399');
  await expect(rows(page)).toHaveCount(1);
  await rows(page).first().click();
  await expect(detail(page).getByRole('heading', { name: 'long-host-399' })).toBeVisible();
  await p.getByRole('searchbox', { name: 'Find a host or IP' }).fill('');
  // A new filter starts at the top of its list, and the button pressed keeps the focus.
  const filter = p.getByRole('group', { name: 'Filter hosts by reason' }).getByRole('button', { name: /^Not online/ });
  await filter.click();
  await expect(filter).toBeFocused();
  await expect(rows(page)).toHaveCount(25);
  await expect(rows(page).first()).toBeInViewport();
  await expect(detail(page).getByRole('heading', { name: 'long-host-000' })).toBeVisible();
});
