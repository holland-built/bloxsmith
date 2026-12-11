import { tooltipFor } from './tooltip-helpers';
import { test, expect } from './fixtures';
import { HOST_TRIAGE, installFixtures } from './page-fixtures';
import type { Page, Route } from '@playwright/test';
import fs from 'node:fs';

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const panel = (page: Page) => page.locator('[data-panel-id="infra-host-triage"]');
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
  await expect(p.getByRole('row').nth(1)).toContainText('nios-x-dal-2');
  await expect(p.getByRole('note')).toContainText("3 of 4 hosts at Dallas are not online. Check the site's link first.");
  const filters = p.getByRole('group', { name: 'Filter hosts by reason' });
  await filters.getByRole('button', { name: /^Busy/ }).click();
  await expect(p.getByRole('row')).toHaveCount(2);
  await expect(p.getByRole('row').nth(1)).toContainText('CPU 94%');
  await filters.getByRole('button', { name: /^Not online/ }).click();
  await expect(p.getByRole('row')).toHaveCount(4);
  await filters.getByRole('button', { name: /^Review/ }).click();
  await expect(p).toContainText('No hosts match this filter.');
  await expect(p.getByRole('button', { name: /restart|reboot|^run\b/i })).toHaveCount(0);
});

test('empty has its own message', async ({ page }) => {
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, rows: [], total: 0 }));
  await page.goto('/#infra');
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
  const row = panel(page).getByRole('row').nth(1);
  await expect(row).toContainText('Waiting to be set up');
  await expect(row).not.toContainText('Not online');
  await expect(row.locator('.ht-rank')).toHaveText('1');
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

test('dialog is read only, traps focus, handles unchecked load, opens settings and returns focus', async ({ page }) => {
  await page.route('**/api/host-config*', (r) => json(r, { status: 'ok', files: [{ name: 'named.conf', text: 'secret "(hidden)";' }] }));
  await page.goto('/#infra');
  const opener = panel(page).getByRole('button', { name: 'Troubleshoot nios-x-east', exact: true });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Troubleshoot nios-x-east', exact: true });
  await expect(dialog).toBeVisible();
  for (const name of ['About', 'Services on this host', 'Load', 'Settings']) await expect(dialog.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Load' })).toContainText('Not checked.');
  await expect(dialog).toContainText('This panel only reads. Nothing here changes the host.');
  await expect(dialog.getByRole('button', { name: /restart|reboot|^run\b/i })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  const settings = dialog.getByRole('button', { name: 'View settings for this host' });
  await expect(settings).toBeFocused();
  await settings.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Settings on nios-x-east' })).toContainText('(hidden)');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(settings).toBeFocused();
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
      expect(triageBox!.width).toBeGreaterThan(donutBox!.width * 1.5);
      expect(Math.abs(triageBox!.y - donutBox!.y)).toBeLessThan(2);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await panel(page).locator('.ht-body').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    const contrast = await panel(page).evaluate((el) => {
      const luminance = (rgb: string) => {
        const values = (rgb.match(/[\d.]+/g) || []).slice(0, 3).map(Number).map((n) => n / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
      };
      // Use the nearest painted ancestor: a transparent panel would otherwise read as black.
      let node: Element | null = el;
      let paint = getComputedStyle(node).backgroundColor;
      while (node && /rgba\(.*,\s*0\)$|transparent/.test(paint)) { node = node.parentElement; paint = node ? getComputedStyle(node).backgroundColor : 'rgb(255, 255, 255)'; }
      const bg = luminance(paint);
      return ['.ht-down', '.ht-warn', '.ht-link'].map((selector) => {
        const fg = luminance(getComputedStyle(el.querySelector(selector)!).color);
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      });
    });
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    fs.mkdirSync('mockups', { recursive: true });
    await panel(page).scrollIntoViewIfNeeded();
    await panel(page).screenshot({ path: `mockups/host-triage-${width}-${theme}.png` });
    fs.writeFileSync(`mockups/host-triage-contrast-${width}-${theme}.json`, JSON.stringify({ red: contrast[0], amber: contrast[1], link: contrast[2] }, null, 2));
    await panel(page).getByRole('button', { name: 'Troubleshoot nios-x-east', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `mockups/host-triage-dialog-${width}-${theme}.png` });
    await page.keyboard.press('Escape');
  });
}

for (const theme of ['light', 'dark']) {
  test(`Apple-Linear Infra: help control and notice use the house corners in ${theme}`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#infra');
    const tip = panel(page).getByRole('button', { name: 'How hosts are ranked' });
    expect(await tip.evaluate(el => parseFloat(getComputedStyle(el).borderRadius) >= Math.max(el.clientWidth, el.clientHeight) / 2)).toBe(true);
    await expect(panel(page).getByRole('note')).toHaveCSS('border-radius', '12px');
    await tip.hover();
    await expect(await tooltipFor(page, tip)).toBeVisible();
  });
}

test('a long host list scrolls inside the card instead of stretching the page', async ({ page }) => {
  await page.unroute('**/api/csp/host-triage*');
  const base = HOST_TRIAGE.rows.find((h) => h.status !== 'online') ?? HOST_TRIAGE.rows[0];
  const rows = Array.from({ length: 400 }, (_, i) => ({ ...base, id: `infra/host/long-${i}`, name: `long-host-${String(i).padStart(3, '0')}` }));
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: rows.length, rows }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#infra');
  const p = panel(page);
  await expect(p.getByRole('row').nth(1)).toBeVisible();
  // The card stays a fixed size; the table scrolls inside it.
  expect((await p.boundingBox())!.height).toBeLessThan(800);
  const header = p.getByRole('columnheader', { name: 'Host' });
  const last = p.getByRole('row').filter({ hasText: 'long-host-399' });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  // The header row stays in view while the rows scroll.
  await expect(header).toBeInViewport();
  // A new filter starts at the top of its list, not where the old one was scrolled.
  await p.getByRole('group', { name: 'Filter hosts by reason' }).getByRole('button', { name: /^Not online/ }).click();
  await expect(p.getByRole('row').nth(1)).toBeInViewport();
});
