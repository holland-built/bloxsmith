import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { HEALTH_REPORT, installFixtures } from './page-fixtures';
import fs from 'node:fs';
test.use({ timezoneId: 'UTC', locale: 'en-US' });
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
async function world(page: Page, { on = true, health = true } = {}) {
  await installFixtures(page, 'health-report');
  let enabled = on, calls = 0;
  const writes: unknown[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('bloxsmith.nav.full', '1');
    localStorage.setItem('bloxsmith.nav.open', '["dashboard"]');
  });
  await page.route('**/api/vault/status*', r => json(r, { exists: true, ready: true, unlocked: true, vaultMode: false, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }], groups: { product: true, health, demo: true } }));
  await page.route('**/api/vault/write-target', r => json(r, { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: enabled }));
  await page.route('**/api/vault/tenant-health-report', r => {
    const body = r.request().postDataJSON(); writes.push(body); enabled = body.health_report;
    return json(r, { ok: true, changed: true });
  });
  await page.route('**/api/accounts', r => json(r, { accounts: [], active: '' }));
  await page.route('**/api/health-report', r => { calls++; return json(r, HEALTH_REPORT); });
  return { calls: () => calls, writes };
}
const report = (p: Page) => p.locator('[data-health-report]');
const print = (p: Page) => report(p).getByRole('button', { name: 'Print report', exact: true });
const map = (p: Page) => report(p).getByRole('button', { name: 'Download network map (.drawio)', exact: true });
for (const groupOff of [false, true]) test(`off (${groupOff ? 'group' : 'account'}) hides menu and names its switch without a data call`, async ({ page }) => {
  const w = await world(page, { on: groupOff, health: !groupOff });
  await page.goto('/#health-report');
  await expect(report(page)).toContainText(groupOff ? 'Turn on the “Health check” group' : 'Turn on “Show the Health Check report”');
  await expect(page.locator('a[href="#health-report"]')).toHaveCount(0);
  await expect(print(page)).toBeDisabled(); expect(w.calls()).toBe(0);
});
test('ready follows Best practices in the existing status menu, with problems highest first and first 50 items', async ({ page }) => {
  await world(page); await page.goto('/#health-report'); await expect(print(page)).toBeEnabled();
  const nav = page.getByRole('navigation', { name: 'Pages', exact: true });
  await expect(nav.locator('a[href="#health-report"]')).toBeVisible();
  const ids = await nav.locator('a').evaluateAll(links => links.map(a => a.getAttribute('href')));
  expect(ids.indexOf('#health-report')).toBe(ids.indexOf('#best-practices') + 1);
  await expect(report(page).locator('.hr-problem').first()).toContainText('The Grid has no standby');
  await expect(report(page).locator('.hr-problem').nth(1).locator('li')).toHaveCount(50);
  await expect(report(page)).toContainText('and 13 more');
  await expect(report(page)).toContainText(HEALTH_REPORT.summary.sentence);
  await expect(report(page).locator('.hr-tiles > li')).toHaveCount(5);
  await expect(report(page).locator('.hr-passed')).not.toHaveAttribute('open');
  await expect(report(page)).toContainText('What this report could not see');
  await expect(report(page)).toContainText('Dallas');
  fs.mkdirSync('mockups', { recursive: true });
  fs.writeFileSync('mockups/health-report.aria.yml', await page.locator('main').ariaSnapshot());
});
test('loading shows placeholders and disables print and map', async ({ page }) => {
  await world(page); await page.route('**/api/health-report', () => new Promise(() => {}));
  await page.goto('/#health-report'); await expect(report(page)).toContainText('Reading your Infoblox Portal');
  await expect(print(page)).toBeDisabled(); await expect(map(page)).toBeDisabled();
  await expect(report(page).locator('.hr-tiles')).toBeVisible();
});
test('empty explains why the map is disabled', async ({ page }) => {
  await world(page); await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, grids: { status: 'ok', data: [] } }));
  await page.goto('/#health-report'); await expect(report(page)).toContainText('No NIOS grids are connected to this account');
  await expect(map(page)).toBeDisabled(); await expect(report(page).locator('#hr-no-map')).toContainText('no grid to draw');
  await expect(print(page)).toBeEnabled();
});
test('error shows the reason and Try again reads a new report', async ({ page }) => {
  await world(page); let fail = true;
  await page.route('**/api/health-report', r => fail ? json(r, { error: '403 Forbidden: grids cannot be read' }, 403) : json(r, HEALTH_REPORT));
  await page.goto('/#health-report'); await expect(report(page).getByRole('alert')).toContainText('403 Forbidden');
  await expect(print(page)).toBeDisabled(); fail = false;
  await report(page).getByRole('button', { name: 'Try again' }).click(); await expect(print(page)).toBeEnabled();
});
test('one failed section says Not read alone and preserves the rest', async ({ page }) => {
  await world(page); await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, services: { status: 'error', reason: 'Failed feed', data: [{ name: 'stale service' }] } }));
  await page.goto('/#health-report');
  await expect(report(page).getByRole('region', { name: 'Service rollup', exact: true }).locator('p')).toHaveText('Not read');
  await expect(report(page)).not.toContainText('stale service'); await expect(report(page)).toContainText('gm01.corp.example');
  await expect(print(page)).toBeEnabled();
});
test('read-only account can flip the setting using the keyboard', async ({ page }) => {
  const w = await world(page, { on: false }); await page.goto('/#health-report');
  await expect(report(page)).toContainText('Turn on “Show');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Write access', exact: true }).click();
  const toggle = dialog.getByRole('switch', { name: 'Show the Health Check report' });
  await expect(toggle).toBeVisible(); await expect(dialog).toContainText('Read-only');
  await toggle.focus(); await page.keyboard.press('Space'); await expect(toggle).toBeChecked();
  await expect(dialog).toContainText('On: the Health Check report page shows in the menu.');
  expect(w.writes).toEqual([{ health_report: true }]);
  await toggle.click(); await expect(toggle).not.toBeChecked();
  expect(w.writes).toEqual([{ health_report: true }, { health_report: false }]);
});
test('network map downloads the drawio export', async ({ page }) => {
  await world(page); await page.route('**/api/topology?format=drawio', r => r.fulfill({ contentType: 'application/xml', body: '<mxfile><diagram name="Network"/></mxfile>' }));
  await page.goto('/#health-report'); await expect(map(page)).toBeEnabled();
  const downloaded = page.waitForEvent('download'); await map(page).click();
  expect((await downloaded).suggestedFilename()).toBe('network-map.drawio');
});
for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) test(`${theme} ${width}px has no sideways page scroll and readable text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 }); await world(page); await page.goto('/#health-report');
    await expect(print(page)).toBeEnabled(); await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const contrast = await report(page).evaluate(el => {
      const lum = (rgb: string) => (rgb.match(/[\d.]+/g) || []).slice(0, 3).map(Number).map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4).reduce((sum, x, i) => sum + x * [.2126, .7152, .0722][i], 0);
      return [...el.querySelectorAll('.hr-crit, .hr-warn, .hr-ok, .hr-link, .hr-muted, .hr-primary')].map(node => {
        let parent: Element | null = node;
        while (parent && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)') parent = parent.parentElement;
        const [lo, hi] = [lum(getComputedStyle(node).color), lum(parent ? getComputedStyle(parent).backgroundColor : 'rgb(255,255,255)')].sort((a, b) => a - b);
        return { text: node.textContent, ratio: (hi + .05) / (lo + .05) };
      });
    });
    expect(contrast.filter(pair => pair.ratio < 4.5)).toEqual([]);
    expect(await report(page).evaluate(el => [...el.querySelectorAll('p, td, th, button, dt, dd')].every(node => parseFloat(getComputedStyle(node).fontSize) >= 14))).toBe(true);
    fs.mkdirSync('mockups', { recursive: true }); await page.screenshot({ path: `mockups/health-report-${width}-${theme}.png`, fullPage: true });
  });
  test(`${theme} print shows only the report on white and expands passed checks`, async ({ page }) => {
    await world(page); await page.goto('/#health-report'); await expect(print(page)).toBeEnabled();
    await page.evaluate(t => document.documentElement.dataset.theme = t, theme); await page.emulateMedia({ media: 'print' });
    await expect(report(page)).toBeVisible(); await expect(print(page)).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).not.toBeVisible();
    await expect(report(page).locator('.hr-passed-print')).toBeVisible();
    await expect(report(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    fs.mkdirSync('mockups', { recursive: true }); await page.screenshot({ path: `mockups/health-report-print-${theme}.png`, fullPage: true });
  });
}

test('baseline fixtures enable the new page and cover every required request', async ({ page }) => {
  const fixture = await installFixtures(page, 'health-report');
  await page.goto('/#health-report');
  await expect(print(page)).toBeEnabled();
  expect(fixture.unmatched()).toEqual([]);
  expect(fixture.neverCalled()).toEqual([]);
  await expect(page.locator('main')).toMatchAriaSnapshot(fs.readFileSync('tests/page-baseline.spec.ts-snapshots/health-report.aria.yml', 'utf8'));
});

// The local brief supplies the reference in mockups/. CI still runs every
// product check above when that review-only file is absent.
test('capture the approved mockup beside the built page', async ({ page }) => {
  test.skip(!fs.existsSync('mockups/health-report-spec.html'), 'The approved local mockup is not shipped.');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await world(page); await page.goto('/#health-report'); await expect(print(page)).toBeEnabled();
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  const width = Math.round((await report(page).boundingBox())!.width);
  await report(page).screenshot({ path: 'mockups/health-report-built.png' });
  await page.setContent(fs.readFileSync('mockups/health-report-spec.html', 'utf8'));
  await page.locator('.top').evaluate(el => (el as HTMLElement).style.position = 'static');
  await page.locator('#frame').evaluate((el, width) => { (el as HTMLElement).style.width = `${width}px`; (el as HTMLElement).style.flex = 'none'; }, width);
  await page.locator('#frame').screenshot({ path: 'mockups/health-report-approved.png' });
});

test('an enabled report becomes available after unlocking the vault', async ({ page }) => {
  await world(page);
  let unlocked = false;
  await page.route('**/api/vault/status*', r => json(r, { exists: true, ready: true, unlocked, vaultMode: true, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }], groups: { product: true, health: true, demo: false } }));
  await page.route('**/api/vault/write-target', r => json(r, { known: unlocked, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: unlocked }));
  await page.route('**/api/vault/unlock', r => { unlocked = true; return json(r, { ok: true }); });
  await page.goto('/#health-report');
  await page.getByLabel('Passphrase', { exact: true }).fill('synthetic-test-passphrase');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(print(page)).toBeEnabled();
});
