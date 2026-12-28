import { test, expect } from './fixtures';
import { themeColour } from './theme-helpers';
import { installBaselineWorld } from './page-fixtures';
import { allPages, range } from './pager';

// The Value page: Scoreboard on screen, the Monthly report on paper. Every
// /api/ response is faked, so the numbers below are this file's own.
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const days = Array.from({ length: 30 }, (_, i) => ({
  day: `2026-10-${String(i + 1).padStart(2, '0')}`,
  value: i === 4 ? null : i === 9 ? 900 : 100,
}));
const security = { status: 'ok', metrics: {
  blocked: { status: 'ok', value: 3700, covered: true, previous: null, previous_status: 'partial', window_range: ['2026-10-01', '2026-10-30'] },
  zero_day: { status: 'ok', value: 18 },
  sus_to_mal: { status: 'error', value: null },
} };
const platform = { status: 'ok', metrics: {
  queries: { status: 'ok', unit: 'queries', value: 25917716 },
  cache_hit: { status: 'error', unit: 'percent', value: null },
  uptime: { status: 'ok', unit: 'percent', value: 99.5, hosts: [{ host_name: 'dns-1', value: 99.5 }] },
  dhcp_assigned: { status: 'unavailable', unit: 'addresses', value: null, reason: 'Not available: test reason.' },
  roaming: { status: 'empty', unit: 'devices', value: null },
} };

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/value-security', (r) => r.fulfill(json(security)));
  await page.route('**/api/csp/value-platform', (r) => r.fulfill(json(platform)));
  await page.route('**/api/csp/value-daily', (r) => r.fulfill(json({ status: 'ok', days })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: 't', runs: [] })));
  await page.goto('/#value');
  await expect(page.locator('[data-stat="blocked"]').first()).toContainText('3,700');
});

test('opens on Scoreboard and says what the blocked number counts', async ({ page }) => {
  const blocked = page.locator('[data-card-grid] [data-stat="blocked"]');
  await expect(blocked).toContainText('DNS lookups blocked');
  await expect(blocked).toContainText('policy and content rules');
  await expect(blocked).not.toContainText(/threats blocked/i);
  await expect(page.locator('[data-layout-arrange], [data-panel-menu-toggle]')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Preview looks' })).toHaveCount(0);
});

test('an unread number is a word, never a figure', async ({ page }) => {
  for (const key of ['sus_to_mal', 'cache_hit', 'roaming']) {
    await expect(page.locator(`[data-card-grid] [data-stat="${key}"] .vl-num`)).not.toHaveText(/\d/);
  }
  await page.getByText('Each server (1)').click();
  await expect(page.getByText('dns-1:')).toBeVisible();
});

test('a long per-server list comes in pages, and every server can be reached', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const hosts = Array.from({ length: 40 }, (_, i) => ({ host_name: `dns-test-${i}`, value: 99.5 }));
  await withPlatform(page, metric({ uptime: { ...platform.metrics.uptime, hosts } }));
  await page.locator('[data-card-grid]').getByText('Each server (40)').click();
  const list = page.locator('[data-card-grid] [data-stat="uptime"] details');
  await expect(range(list)).toHaveText('1 to 12 of 40 servers');
  const all = await allPages(list, list.locator('li'));
  expect(all.map((t) => t.split(':')[0]).toSorted()).toEqual(hosts.map((h) => h.host_name).toSorted());
});

test('the day chart reads by keyboard and by tap', async ({ page }) => {
  const chart = page.getByRole('slider', { name: /lookups blocked each day/i });
  const readout = page.locator('[data-chart-readout]');
  await expect(readout).toContainText('Peak day. Oct 10: 900 blocked');
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(readout).toContainText('Oct 9: 100 blocked');
  await expect(chart).toHaveAttribute('aria-valuetext', /Oct 9: 100 blocked/);
  await expect(chart.locator('.is-active')).toHaveCSS('outline-style', 'solid');
  await expect(chart.locator('.is-active')).toHaveCSS('outline-width', '2px');
  await expect(chart.locator('.is-peak:not(.is-active)')).toHaveCSS('outline-style', 'dashed');
  await page.keyboard.press('Home');
  await expect(readout).toContainText('Oct 1:');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(readout).toContainText('Oct 5: no reading');
  const box = (await chart.boundingBox())!;
  await page.mouse.click(box.x + box.width * (29.5 / 30), box.y + box.height / 2);
  await expect(readout).toContainText('Oct 30: 100 blocked, may be incomplete');
});

test('Print report prints only the report', async ({ page }) => {
  await page.evaluate(() => { (window as any).__printed = 0; window.print = () => { (window as any).__printed++; }; });
  await expect(page.locator('[data-value-report]')).toBeHidden();
  await page.getByRole('button', { name: 'Print report' }).click();
  expect(await page.evaluate(() => (window as any).__printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('[data-value-report]')).toBeVisible();
  await expect(page.locator('[data-card-grid]')).toBeHidden();
  const report = page.locator('[data-value-report]');
  await expect(report.locator('[data-stat="cache_hit"] td')).toHaveText('Not checked');
  await expect(report.locator('[data-report-account]')).toHaveText('Baseline Tenant');
  await expect(report).not.toContainText('baseline-tenant');
  await expect(report.locator('[data-report-gaps]')).toHaveText('No data for 1 day. Dashed bars are not values.');
  await expect(report.locator('[data-stat="dhcp_assigned"]')).toHaveCount(0);
  await expect(report).not.toContainText('test reason');
});

// Infoblox can't give uptime or DHCP addresses today, so a tile that can only
// ever say "Not available" is left out, on screen and on paper alike. Roaming
// can be missing for one account only, so its tile stays and says so.
const metric = (over: object) => ({ ...platform, metrics: { ...platform.metrics, ...over } });
const unavailable = { status: 'unavailable', value: null, reason: 'Not available: test reason.' };
async function withPlatform(page, body: object) {
  await page.route('**/api/csp/value-platform', (r) => r.fulfill(json(body)));
  await page.reload();
  await expect(page.locator('[data-card-grid] [data-stat="queries"]')).toContainText('25.9 million');
}

test('unavailable uptime and DHCP are left out; unavailable roaming stays', async ({ page }) => {
  await withPlatform(page, metric({ uptime: unavailable, dhcp_assigned: unavailable, roaming: unavailable }));
  for (const where of ['[data-card-grid]', '[data-value-report]']) {
    await expect(page.locator(`${where} [data-stat="uptime"]`)).toHaveCount(0);
    await expect(page.locator(`${where} [data-stat="dhcp_assigned"]`)).toHaveCount(0);
    await expect(page.locator(`${where} [data-stat="roaming"]`)).toContainText('Not available');
  }
  const roaming = page.locator('[data-card-grid] [data-stat="roaming"]');
  await expect(roaming.locator('.vl-num')).toHaveText('Not available');
  await expect(roaming.locator('.vl-note')).toHaveCount(0);
});

test('print hides an unavailable uptime on its own and prints a DHCP zero', async ({ page }) => {
  await withPlatform(page, metric({ uptime: unavailable, dhcp_assigned: { status: 'ok', unit: 'addresses', value: 0 } }));
  await expect(page.locator('[data-card-grid] [data-stat="uptime"]')).toHaveCount(0);
  await expect(page.locator('[data-card-grid] [data-stat="dhcp_assigned"] .vl-num')).toHaveText('0');
  await page.emulateMedia({ media: 'print' });
  const report = page.locator('[data-value-report]');
  await expect(report.locator('[data-stat="uptime"]')).toHaveCount(0);
  await expect(report.locator('[data-stat="dhcp_assigned"] td')).toHaveText('0');
});

test('a failed or empty uptime and DHCP reading still shows', async ({ page }) => {
  await withPlatform(page, metric({ uptime: { status: 'error', value: null }, dhcp_assigned: { status: 'empty', unit: 'addresses', value: null } }));
  for (const [where, value] of [['[data-card-grid]', '.vl-num'], ['[data-value-report]', 'td']]) {
    await expect(page.locator(`${where} [data-stat="uptime"] ${value}`)).toHaveText('Not checked');
    await expect(page.locator(`${where} [data-stat="dhcp_assigned"] ${value}`)).toHaveText('No readings');
  }
});

// The screen and the report count the same jobs: this account only, inside the
// whole UTC days the report names (Oct 1 to Oct 30 in this file).
test('the panel and the report show the same job totals', async ({ page }) => {
  const job = (extra: object) => ({ source: 'address', status: 'built', tenant: 't', created: '2026-10-15T12:00:00Z', objects: [{}, {}], ...extra });
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: 't', runs: [
    job({}),
    job({ tenant: '', objects: [{}, {}, {}] }),
    job({ created: '2026-10-31T00:00:00Z', objects: [{}, {}, {}] }),
    job({ created: '2026-09-30T23:59:59Z', objects: [{}, {}, {}] }),
  ] })));
  await page.reload();
  const panel = page.locator('[data-value-work]');
  await expect(panel.locator('[data-stat="jobs"] .vl-num')).toHaveText('1');
  await expect(panel.locator('[data-stat="objects"] .vl-num')).toHaveText('2');
  await expect(panel.locator('[data-stat="hours"] .vl-num')).toHaveText('0.2 hours');
  await expect(panel).not.toContainText('Includes');
  await expect(panel).toContainText('Excludes 1 older job with no account on record.');
  await page.emulateMedia({ media: 'print' });
  const row = page.locator('[data-value-report] [data-stat="work"]');
  await expect(row.locator('td')).toHaveText('1');
  await expect(row).toContainText('2 objects created');
  await expect(row).toContainText('0.2 hours');
});

test('with no report period the panel says Not available', async ({ page }) => {
  const noPeriod = { ...security, metrics: { ...security.metrics, blocked: { status: 'error', value: null } } };
  await page.route('**/api/csp/value-security', (r) => r.fulfill(json(noPeriod)));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ tenant: 't', runs: [{ source: 'address', status: 'built', tenant: 't', created: '2026-10-15T12:00:00Z', objects: [{}] }] })));
  await page.reload();
  const jobs = page.locator('[data-value-work] [data-stat="jobs"]');
  await expect(jobs.locator('.vl-num')).toHaveText('Not available');
  await expect(page.locator('[data-value-work] [data-stat="objects"]')).toHaveCount(0);
});

test('asset manage, unmanage and undo count under their own work labels', async ({ page }) => {
  await page.route('**/api/audit/log*', r => r.fulfill(json({ entries: [
    ...['asset-manage', 'asset-unmanage', 'asset-undo'].map((event, i) => ({ event, ts: '2026-10-15T12:00:00Z', detail: { tenant: 't', plan_id: `plan-${i}`, count: i + 1, outcome: 'verified', change_ref: 'CHG42' } })),
    { event: 'asset-manage', ts: '2026-10-15T12:00:00Z', detail: { tenant: 'other-account', plan_id: 'other', count: 99, outcome: 'verified' } },
    { event: 'asset-manage', ts: '2026-10-15T12:00:00Z', detail: { tenant: 't', plan_id: 'rejected', count: 0, outcome: 'rejected' } },
  ], truncated: false })));
  await page.reload();
  const panel = page.locator('[data-value-work]');
  await expect(panel.locator('[data-stat="jobs"] .vl-num')).toHaveText('3');
  await expect(panel.locator('[data-stat="objects"] .vl-num')).toHaveText('0');
  await expect(panel.locator('[data-stat="assets"] .vl-num')).toHaveText('6');
  await expect(panel).toContainText('Devices managed: 1 job, 1 device');
  await expect(panel).toContainText('Devices unmanaged: 1 job, 2 devices');
  await expect(panel).toContainText('Device changes undone: 1 job, 3 devices');
});

for (const theme of ['light', 'dark']) test(`house print colours stay light from ${theme}`, async ({ page }) => {
  await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
  await page.emulateMedia({ media: 'print' });
  const report = page.locator('[data-value-report]');
  await expect(report).toHaveCSS('color', 'rgb(23, 23, 23)');
  await expect(report).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(report.locator('h3').first()).toHaveCSS('border-bottom-color', 'rgb(125, 125, 125)');
  await expect(report.locator('tr + tr').first()).toHaveCSS('border-top-color', 'rgb(125, 125, 125)');
  await expect(report.locator('header')).toHaveCSS('border-bottom-color', 'rgb(125, 125, 125)');
  await expect(report.locator('.vl-bar:not(.is-missing)').first()).toHaveCSS('background-color', 'rgb(0, 112, 243)');
  await expect(report.locator('.vl-bar.is-missing').first()).toHaveCSS('border-color', 'rgb(125, 125, 125)');
});

for (const theme of ['light', 'dark']) test(`Print button has house hover and pressed colours in ${theme}`, async ({ page }) => {
  await page.evaluate(t => localStorage.setItem('theme', t), theme);
  await page.reload();
  const button = page.locator('.vl-print');
  await button.hover();
  await expect(button).toHaveCSS('background-color', await themeColour(page, '--color-accent-hover'));
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', await themeColour(page, '--color-accent-pressed'));
  await page.mouse.move(0, 0);
  await page.mouse.up();
});

for (const theme of ['light', 'dark']) test(`shared primary utilities have house states in ${theme}`, async ({ page }) => {
  await page.evaluate(t => {
    document.documentElement.dataset.theme = t;
    const button = document.createElement('button');
    button.id = 'primary-proof'; button.className = 'bg-accent text-on-accent'; button.textContent = 'Test primary';
    button.style.cssText = 'position:fixed;top:10px;left:10px;z-index:9999;padding:20px'; document.body.append(button);
  }, theme);
  const button = page.locator('#primary-proof');
  await button.hover();
  await expect(button).toHaveCSS('background-color', await themeColour(page, '--color-accent-hover'));
  await page.mouse.down();
  await expect(button).toHaveCSS('background-color', await themeColour(page, '--color-accent-pressed'));
  await page.mouse.up();
  await button.evaluate(el => el.classList.add('hover:bg-fill-row-hover'));
  await expect(button).toHaveCSS('background-color', await themeColour(page, '--color-fill-row-hover'));
});

// UX round 1, item 13: one failed security read put "Could not load security
// results" over the whole panel, beside numbers that had been read. Only the
// missing number says it could not be read, beside itself.
test('one failed figure is named beside itself, not over the panel', async ({ page }) => {
  const grid = page.locator('[data-card-grid]');
  const panel = grid.locator('[data-panel-id="value-security"]');
  await expect(panel.locator('[data-panel-missed]')).toHaveCount(0);
  const missed = panel.locator('[data-stat="sus_to_mal"] [data-stat-missed]');
  await expect(missed).toContainText('Infoblox did not answer.');
  await expect(missed.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(panel.locator('[data-stat-missed]')).toHaveCount(1);
  await expect(grid.locator('[data-panel-id="value-platform"] [data-panel-missed]')).toHaveCount(0);
  await expect(grid.locator('[data-panel-id="value-platform"] [data-stat="cache_hit"] [data-stat-missed]')).toBeVisible();
});
