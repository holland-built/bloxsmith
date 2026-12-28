import type { Page, Route } from '@playwright/test';
import { test, expect, openSettings } from './fixtures';
import { allPages, range } from './pager';
import { HEALTH_REPORT, installFixtures } from './page-fixtures';
import fs from 'node:fs';
test.use({ timezoneId: 'UTC', locale: 'en-US' });
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
async function world(page: Page, { on = true, health = true } = {}) {
  await installFixtures(page, 'health-report');
  let enabled = on, calls = 0;
  const writes: unknown[] = [];
  await page.route('**/api/vault/status*', r => json(r, { exists: true, ready: true, unlocked: true, vaultMode: false, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }], groups: { dashboard: true, automation: true, reports: health } }));
  await page.route('**/api/vault/write-target', r => json(r, { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: enabled }));
  await page.route('**/api/vault/tenant-health-report', r => {
    const body = r.request().postDataJSON(); writes.push(body); enabled = body.health_report;
    return json(r, { ok: true, changed: true });
  });
  await page.route('**/api/whoami', r => json(r, { role: 'admin' }));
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
  await expect(report(page)).toContainText(groupOff ? 'Tick Reports in Settings > General.' : 'Turn on “Show the Grid health report”');
  await expect(page.locator('a[href="#health-report"]')).toHaveCount(0);
  await expect(print(page)).toBeDisabled(); await expect(map(page)).toBeDisabled(); expect(w.calls()).toBe(0);
});
test('ready is listed with the other reports, with problems highest first and every affected item in pages', async ({ page }) => {
  await world(page); await page.goto('/#health-report'); await expect(print(page)).toBeEnabled();
  const nav = page.getByRole('tablist', { name: 'Reports' });
  await expect(nav.getByRole('tab', { name: 'Grid health' })).toBeVisible();
  await expect(nav.getByRole('tab', { name: 'Setup check' })).toBeVisible();
  await expect(report(page).locator('.hr-problem').first()).toContainText('The Grid has no standby');
  // A long list starts folded under its count, then comes in pages.
  const long = report(page).locator('.hr-problem').nth(1).locator('.hr-affected');
  await expect(long.locator('summary')).toHaveText('63 affected (open to see them)');
  await expect(long.locator('li').first()).not.toBeVisible();
  await long.locator('summary').click();
  await expect(range(long)).toHaveText('1 to 12 of 63 affected items');
  expect(new Set(await allPages(long, long.locator('li'))).size).toBe(63);
  await expect(long.locator('li').last()).toBeVisible();
  await expect(report(page)).toContainText(HEALTH_REPORT.summary.sentence);
  await expect(report(page).locator('.hr-tiles > li')).toHaveCount(5);
  await expect(report(page).locator('.hr-passed')).not.toHaveAttribute('open');
  await expect(report(page)).toContainText('What this report could not see');
  // Its durations are fixed when it is read, so it says when that was.
  await expect(report(page).locator('[data-report-facts]')).toContainText(/Last read ?Dec 10, 2026, 11:42 AM/);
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
  await page.route('**/api/health-report', r => fail ? json(r, { error: 'Infoblox did not answer: grids cannot be read' }, 502) : json(r, HEALTH_REPORT));
  await page.goto('/#health-report'); await expect(report(page).getByRole('alert')).toContainText('grids cannot be read');
  await expect(print(page)).toBeDisabled(); fail = false;
  await report(page).getByRole('button', { name: 'Try again' }).click(); await expect(print(page)).toBeEnabled();
});
test('a refused report gives the reason and points to Settings, with no Try again', async ({ page }) => {
  await world(page);
  await page.route('**/api/health-report', r => json(r, { error: '403 Forbidden: grids cannot be read' }, 403));
  await page.goto('/#health-report'); await expect(report(page).getByRole('alert')).toContainText('403 Forbidden');
  await expect(print(page)).toBeDisabled();
  await expect(report(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await report(page).getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});
test('one failed section gives its reason alone and preserves the rest', async ({ page }) => {
  await world(page); await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, services: { status: 'error', reason: 'Failed feed', data: [{ name: 'stale service' }] } }));
  await page.goto('/#health-report');
  await page.getByRole('button', { name: /^More facts/ }).click();
  await expect(report(page).getByRole('region', { name: 'Service summary', exact: true }).locator('p')).toHaveText("Couldn't tell: Failed feed");
  await expect(report(page)).not.toContainText('stale service'); await expect(report(page)).toContainText('gm01.corp.example');
  await expect(print(page)).toBeEnabled();
});
test('read-only account can flip the setting using the keyboard', async ({ page }) => {
  const w = await world(page, { on: false }); await page.goto('/#health-report');
  await expect(report(page)).toContainText('Turn on “Show');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Allow changes', exact: true }).click();
  const toggle = dialog.getByRole('switch', { name: 'Show the Grid health report' });
  await expect(toggle).toBeVisible(); await expect(dialog).toContainText('Look only');
  await toggle.focus(); await page.keyboard.press('Space'); await expect(toggle).toBeChecked();
  await expect(dialog).toContainText('On: the Grid health report page shows in the menu.');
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
  for (const width of [1440]) test(`${theme} ${width}px has no sideways page scroll and readable text`, async ({ page }) => {
    // Set the app's mode so the root and Astryx wrapper agree.
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.setViewportSize({ width, height: 1000 }); await world(page); await page.goto('/#health-report');
    await expect(print(page)).toBeEnabled();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('#root > [data-astryx-theme]')).toHaveAttribute('data-theme', theme);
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
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await world(page); await page.goto('/#health-report'); await expect(print(page)).toBeEnabled();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('#root > [data-astryx-theme]')).toHaveAttribute('data-theme', theme);
    await page.emulateMedia({ media: 'print' });
    await expect(report(page)).toBeVisible(); await expect(print(page)).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh now', exact: true })).not.toBeVisible();
    await expect(page.locator('.calm-top')).toBeHidden();
    await expect(page.locator('.calm-side')).toBeHidden();
    await expect(page.locator('.calm-more')).not.toBeVisible();
    await expect(page.locator('.frame-foot')).not.toBeVisible();
    await expect(page.locator('[data-tab-live]')).not.toBeVisible();
    await expect(report(page)).toHaveCSS('color', 'rgb(23, 23, 23)');
    await expect(report(page).locator('.hr-muted').first()).toHaveCSS('color', 'rgb(77, 77, 77)');
    await expect(report(page).locator('.hr-grid')).toHaveCSS('break-inside', 'auto');
    await expect(report(page).locator('.hr-problem').first()).toHaveCSS('break-inside', 'avoid');
    await expect(report(page).locator('tr').first()).toHaveCSS('break-inside', 'avoid');
    await expect(report(page).getByText('Dec 10, 2026, 11:42 AM')).toBeVisible();
    expect(await report(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(report(page).locator('.hr-passed-print')).toBeVisible();
    await expect(report(page).locator('.hr-affected')).not.toBeVisible();
    await expect(report(page).locator('.hr-affected-print li')).toHaveCount(63);
    await expect(report(page).locator('.hr-affected-print li').last()).toBeVisible();
    await expect(report(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    // The parts of the report have no fill of their own, so they print on that white.
    await expect(report(page).locator('.hr-card').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(report(page).locator('.hr-card').first()).toHaveCSS('border-top-color', 'rgb(125, 125, 125)');
    await expect(report(page).locator('.hr-table th').first()).toHaveCSS('border-bottom-color', 'rgb(125, 125, 125)');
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
  // The standalone mockup has inline styles and scripts. Give it its own blank
  // document instead of inheriting the app server's Content Security Policy.
  const reference = await page.context().newPage();
  await reference.setViewportSize({ width: 1440, height: 1000 });
  await reference.setContent(fs.readFileSync('mockups/health-report-spec.html', 'utf8'));
  await reference.locator('.top').evaluate(el => (el as HTMLElement).style.position = 'static');
  await reference.locator('#frame').evaluate((el, width) => { (el as HTMLElement).style.width = `${width}px`; (el as HTMLElement).style.flex = 'none'; }, width);
  await reference.locator('#frame').screenshot({ path: 'mockups/health-report-approved.png' });
  await reference.close();
});

test('an enabled report becomes available after unlocking the vault', async ({ page }) => {
  await world(page);
  let unlocked = false;
  await page.route('**/api/vault/status*', r => json(r, { exists: true, ready: true, unlocked, vaultMode: true, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }], groups: { dashboard: true, automation: true, reports: true } }));
  await page.route('**/api/vault/write-target', r => json(r, { known: unlocked, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: unlocked }));
  await page.route('**/api/vault/unlock', r => { unlocked = true; return json(r, { ok: true }); });
  await page.goto('/#health-report');
  await page.getByLabel('Passphrase', { exact: true }).fill('synthetic-test-passphrase');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(print(page)).toBeEnabled();
});

for (const status of ['unknown', 'partial', 'error']) {
  test(`unread checks ${status} show Not read in all five tiles`, async ({ page }) => {
    await world(page);
    await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, checks_status: status }));
    await page.goto('/#health-report');
    await expect(print(page)).toBeEnabled();
    await expect(report(page).locator('.hr-tiles .hr-number')).toHaveText(['—', '—', '—', '—', '—']);
    await expect(report(page).locator('.hr-tiles').getByText('Not read', { exact: true })).toHaveCount(5);
    await expect(report(page).locator('.hr-verdict')).toHaveText('Checks could not be read.');
    await expect(report(page).locator('.hr-problem, .hr-passed')).toHaveCount(0);
    if (status === 'unknown') await report(page).screenshot({ path: 'mockups/health-report-not-read.png' });
  });
  for (const section of ['grids', 'members']) test(`${section} ${status} replaces rows with the reason`, async ({ page }) => {
    await world(page);
    await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, [section]: { status, reason: 'Incomplete host list', data: HEALTH_REPORT[section].data } }));
    await page.goto('/#health-report');
    await expect(print(page)).toBeEnabled();
    await page.getByRole('button', { name: /^Your Grid/ }).click();
    const grid = report(page).locator('section').filter({ has: page.getByRole('heading', { name: /^Your Grid/ }) });
    await expect(grid).toContainText("Couldn't tell: Incomplete host list");
    await expect(grid.locator('table')).toHaveCount(0);
    await expect(grid).not.toContainText('gm01.corp.example');
  });
}
test('null unread grid data preserves independent facts', async ({ page }) => {
  await world(page);
  await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, grids: { status: 'unknown', reason: 'No consistent total', data: null } }));
  await page.goto('/#health-report');
  await expect(print(page)).toBeEnabled(); await expect(map(page)).toBeDisabled();
  await expect(report(page)).toContainText("Couldn't tell: No consistent total");
});
for (const role of ['viewer', 'operator']) test(`${role} cannot change the report setting`, async ({ page }) => {
  const w = await world(page, { on: false });
  await page.route('**/api/whoami', r => json(r, { role }));
  await page.goto('/#health-report');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Allow changes', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Show the Grid health report' })).toBeDisabled();
  await expect(dialog).toContainText('Only an admin can change this');
  expect(w.writes).toEqual([]);
});

// The server answers "admin" only when X-Auth-Token matches DASHBOARD_TOKEN
// (httpx.ResolveRole), so whoami must carry the token. Settings is the only
// reader of the role since Create a network moved to Proxblox.
for (const when of ['saved before', 'typed in Settings'] as const) test(`with a dashboard token ${when}, the admin can change the report setting`, async ({ page }) => {
  await world(page, { on: false });
  await page.route('**/api/whoami', r => json(r, { role: r.request().headers()['x-auth-token'] === 's3cret' ? 'admin' : 'viewer' }));
  if (when === 'saved before') await page.addInitScript(() => localStorage.setItem('dashToken', 's3cret'));
  await page.goto('/#health-report');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const area = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  await area('Allow changes');
  const toggle = dialog.getByRole('switch', { name: 'Show the Grid health report' });
  if (when === 'typed in Settings') {
    await expect(dialog).toContainText('Only an admin can change this');
    await expect(toggle).toBeDisabled();
    await area('Security');
    await dialog.getByLabel('Dashboard token').fill('s3cret');
    await area('Allow changes');
  }
  await expect(toggle).toBeEnabled();
  await expect(dialog).not.toContainText('Only an admin can change this');
});

test('Open Settings selects the relevant settings area', async ({ page }) => {
  await world(page, { on: false }); await page.goto('/#health-report');
  await report(page).getByRole('button', { name: 'Open Settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('switch', { name: 'Show the Grid health report' })).toBeVisible();
});
const factSections = ['services', 'service_inventory', 'portal_licences', 'overlaps', 'ip_space_utilization', 'fullest_subnets'];
const factNames = ['Service summary', 'Service inventory', 'Portal licenses', 'Overlapping address space', 'IP space use', 'Fullest networks'];
for (const status of ['unknown', 'partial', 'error']) test(`More facts ${status} hides incomplete data independently`, async ({ page }) => {
  await world(page);
  const data = structuredClone(HEALTH_REPORT);
  for (const key of factSections) data[key] = { ...data[key], status, reason: `${key} failed` };
  await page.route('**/api/health-report', r => json(r, data));
  await page.goto('/#health-report');
  await page.getByRole('button', { name: /^More facts/ }).click();
  for (const [i, name] of factNames.entries()) {
    const part = report(page).getByRole('region', { name, exact: true });
    await expect(part).toContainText(`Couldn't tell: ${factSections[i]} failed`);
    await expect(part.locator('table')).toHaveCount(0);
  }
  await expect(report(page)).toContainText('gm01.corp.example');
});
test('More facts presents each backend shape, keeps zero, and labels missing use', async ({ page }) => {
  await world(page); await page.goto('/#health-report');
  await expect(print(page)).toBeEnabled();
  await page.getByRole('button', { name: /^More facts/ }).click();
  const expected = ['DNS', 'dns', 'DDI licence', 'Production', 'Production', 'Office'];
  for (const [i, name] of factNames.entries()) {
    const part = report(page).getByRole('region', { name, exact: true });
    await expect(part.locator('table')).toBeVisible();
    await expect(part).toContainText(expected[i]);
  }
  await expect(report(page).getByRole('region', { name: 'IP space use', exact: true })).toContainText('0%');
  await expect(report(page).getByRole('region', { name: 'Fullest networks', exact: true })).toContainText('Not reported');
  const headings = await report(page).locator('h2').allTextContents();
  expect(headings.indexOf('More facts')).toBeGreaterThan(headings.indexOf('1 check passed'));
  expect(headings.indexOf('More facts')).toBeLessThan(headings.indexOf('What this report could not see'));
});

test('only a picked connected Grid is read, with partial results on paper', async ({ page }) => {
  await world(page);
  const grids = [
    { key: 'one|192.0.2.1', name: 'one', gridmaster_ip: '192.0.2.1', connected: true },
    { key: 'two|192.0.2.2', name: 'two', gridmaster_ip: '192.0.2.2', connected: false },
  ];
  const requests: string[] = [];
  await page.route('**/api/health-report', r => json(r, { ...HEALTH_REPORT, grids: { status: 'ok', data: grids } }));
  await page.route('**/api/grid-health?*', r => {
    const query = new URL(r.request().url()).searchParams;
    requests.push(query.get('grid') || '');
    expect(query.get('auto')).toBe('0');
    return json(r, { rows: [
      { where: 'Grid', check: 'Backup schedule', value: 'Not read — the Grid refused this read.', severity: 'unknown' },
      { where: 'a.example', check: 'Database used', value: '43%' },
    ], read: { 'Capacity and database percent': true } });
  });
  await page.goto('/#health-report');
  const picker = report(page).getByRole('combobox', { name: 'Read one Grid' });
  await expect(picker).toBeVisible();
  await expect(picker.locator('option').last()).toHaveJSProperty('disabled', true);
  await expect(picker.locator('option').last()).toContainText('Not connected');
  expect(requests).toEqual([]);
  await picker.press('End');
  await expect(picker).toHaveValue(grids[0].key);
  const table = report(page).getByRole('table', { name: 'Grid checks' });
  await expect(table).toContainText('43%');
  await expect(table).toContainText('Not read — the Grid refused');
  await expect(report(page).locator('.hr-limits')).not.toContainText('Capacity and database percent');
  await expect(report(page).locator('.hr-limits')).toContainText('Backup schedule');
  expect(requests).toEqual([grids[0].key]);
  await page.emulateMedia({ media: 'print' });
  await expect(picker).toBeHidden();
  await expect(table.getByText('43%')).toBeVisible();
  await expect(table.getByText(/Not read — the Grid refused/)).toBeVisible();
  await expect(report(page).getByRole('heading', { name: /Grid checks · one/ })).toBeVisible();
});

test('a single connected Grid reads automatically', async ({ page }) => {
  await world(page);
  const request = page.waitForRequest(r => new URL(r.url()).searchParams.has('grid'));
  await page.goto('/#health-report');
  const query = new URL((await request).url()).searchParams;
  expect(query.get('auto')).toBe('1');
  expect(query.get('grid')).toBe(HEALTH_REPORT.grids.data[0].key);
  await expect(report(page).getByRole('table', { name: 'Grid checks' })).toContainText('Scheduled backups');
  await expect(report(page)).toContainText('Different NIOS versions');
});
