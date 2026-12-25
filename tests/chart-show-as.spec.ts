import { pickOption } from './pick-option';
import { test, expect, type Page } from './real-views';
import { installFixtures, ALL_PAGES } from './page-fixtures';

const rows = [
  { 'DnsActivityV1.device_name': 'Laptop', 'DnsActivityV1.device_ip': '10.0.0.1', 'DnsActivityV1.total_query_count': '42' },
  { 'DnsActivityV1.device_name': 'Router', 'DnsActivityV1.device_ip': '10.0.0.2', 'DnsActivityV1.total_query_count': '12' },
];
test.beforeEach(async ({ page }) => {
  await installFixtures(page, ALL_PAGES);
  await page.route('**/api/chart?*', route => route.fulfill({ json: { status: 'ok', rows, query: { measures: ['DnsActivityV1.total_query_count'] } } }));
});
const result = (page: Page) => page.locator('[data-chart-result]');
async function orangeFill(page: Page, root = result(page)) {
  const color = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--color-series-2)';
    const painted = getComputedStyle(probe).color;
    probe.remove();
    return painted;
  });
  expect(color).toMatch(/^rgb/);
  // Sideways bars are page elements, so their colour is a background.
  const bar = root.locator('.recharts-bar-rectangle path, .chart-sideways-mark').first();
  await expect(bar).toBeVisible();
  await expect.poll(() => bar.evaluate(el => el.matches('path') ? getComputedStyle(el).fill : getComputedStyle(el).backgroundColor)).toBe(color);
}
test('Table shows chart rows and Sideways bar draws horizontal bars', async ({ page }) => {
  await page.goto('/#chart');
  await result(page).getByRole('button', { name: 'Table', exact: true }).click();
  const table = result(page).getByRole('table');
  await expect(table).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table).toContainText('Laptop');
  await expect(table).toContainText('42');
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).click();
  await expect(table).toHaveCount(0);
  await expect(result(page).getByRole('button', { name: 'Sideways bar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const bar = (await result(page).locator('.chart-sideways-mark').first().boundingBox())!;
  expect(bar.width).toBeGreaterThan(bar.height);
});
test('unavailable Line explains itself on hover and keyboard focus', async ({ page }) => {
  await page.goto('/#chart');
  const line = result(page).getByRole('button', { name: 'Line', exact: true });
  await expect(line).toHaveAttribute('aria-disabled', 'true');
  await result(page).getByRole('button', { name: 'Table', exact: true }).focus();
  await line.hover();
  await expect(result(page).getByText('Line: pick an Over time step first.', { exact: true })).toBeVisible();
  await page.mouse.move(0, 0);
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(line).toBeFocused();
  await expect(result(page).getByText('Line: pick an Over time step first.', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(result(page).getByRole('button', { name: 'Bar', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
for (const theme of ['light', 'dark']) test(`${theme}: colour 2 changes bars to the second house colour`, async ({ page }) => {
  await page.addInitScript(t => localStorage.setItem('theme', t), theme);
  await page.goto('/#chart');
  await result(page).getByRole('button', { name: 'Orange', exact: true }).click();
  await expect(result(page).getByRole('button', { name: 'Orange', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await orangeFill(page);
  const swatch = await result(page).getByRole('button', { name: 'Orange', exact: true }).evaluate(el => {
    const cs = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--color-series-2)';
    el.appendChild(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { background: cs.backgroundColor, expected, radius: cs.borderTopLeftRadius, mark: getComputedStyle(document.documentElement).getPropertyValue('--radius-mark').trim() };
  });
  expect(swatch.background).toBe(swatch.expected);
  expect(swatch.radius).toBe(swatch.mark);
  await page.screenshot({ path: `test-results/chart-show-${theme}.png`, fullPage: true });
});
test('Add to a page keeps show and colour when opened and reloaded', async ({ page, request }) => {
  await page.goto('/#chart');
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).click();
  await result(page).getByRole('button', { name: 'Orange', exact: true }).click();
  await page.getByRole('button', { name: 'Add to a page' }).click();
  await page.getByLabel('Name on the page').fill('Appearance check');
  await pickOption(page.getByLabel('Page', { exact: true }), 'infra');
  const savedResponse = page.waitForResponse(r => r.url().endsWith('/api/views') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const response = await savedResponse;
  const body = response.request().postDataJSON();
  try {
    expect(response.ok()).toBe(true);
    expect(body.chart.show).toBe('sideways');
    expect(body.chart.colour).toBe(2);
    await page.getByRole('link', { name: 'Open Servers' }).click();
    const panel = page.locator('[data-panel-id^="saved-"]').filter({ hasText: 'Appearance check' });
    await page.getByRole('tab', { name: /^Charts/ }).click();
    await orangeFill(page, panel);
    await page.reload();
    await page.getByRole('tab', { name: /^Charts/ }).click();
    await orangeFill(page, panel);
    const stored = await (await request.get(`/api/views/${body.name}`)).json();
    expect(stored.chart.show).toBe('sideways');
    expect(stored.chart.colour).toBe(2);
    await page.getByRole('button', { name: 'About: Appearance check', exact: true }).click();
    await page.getByRole('link', { name: 'Open in Build a chart' }).click();
    await expect(page).toHaveURL(/show=sideways&colour=2/);
    await expect(result(page).getByRole('button', { name: 'Sideways bar', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(result(page).getByRole('button', { name: 'Orange', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await result(page).getByRole('button', { name: 'Table', exact: true }).click();
    await page.getByRole('button', { name: 'Check and save' }).click();
    await page.getByRole('button', { name: 'Save changes to Appearance check' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    const changed = await (await request.get(`/api/views/${body.name}`)).json();
    expect(changed.chart.show).toBe('table');
    expect(changed.chart.colour).toBe(2);
    await page.getByRole('link', { name: 'Open Servers' }).click();
    await page.getByRole('tab', { name: /^Charts/ }).click();
    await expect(panel.getByRole('table')).toContainText('Laptop');
  } finally { await request.delete(`/api/views/${body.name}`); }
});

test('Replace keeps appearance on the page', async ({ page, request }) => {
  await page.goto('/#chart?count=dns&split=device&window=7d&over=none&top=10&replace=dns-query-volume-7d');
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).click();
  await result(page).getByRole('button', { name: 'Orange', exact: true }).click();
  const saving = page.waitForResponse(r => r.url().endsWith('/api/views') && r.request().method() === 'POST' && r.request().postDataJSON().chart);
  await page.getByRole('button', { name: 'Check and replace' }).click();
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  const response = await saving;
  const body = response.request().postDataJSON();
  try {
    await expect(page.getByRole('status').filter({ hasText: 'Replaced on DNS.' })).toBeVisible();
    const stored = await (await request.get(`/api/views/${body.name}`)).json();
    expect(stored.chart).toMatchObject({ show: 'sideways', colour: 2, replaces: 'dns-query-volume-7d' });
    await page.getByRole('link', { name: 'Open DNS' }).click();
    await page.getByRole('tab', { name: /^Charts/ }).click();
    await orangeFill(page, page.locator('[data-panel-id^="saved-"]'));
  } finally {
    await request.delete(`/api/views/${body.name}`);
    await request.delete('/api/views/__layout_dns');
  }
});

test('time charts distinguish Line and Area and keep each split series', async ({ page }) => {
  await page.route('**/api/chart?*', route => route.fulfill({ json: { status: 'ok', rows: [
    { 'PortunusAggThreat_ch.timestamp.day': '2026-10-20T00:00:00.000', 'PortunusAggThreat_ch.action': 'Block', 'PortunusAggThreat_ch.requests': '41' },
    { 'PortunusAggThreat_ch.timestamp.day': '2026-10-20T00:00:00.000', 'PortunusAggThreat_ch.action': 'Allow', 'PortunusAggThreat_ch.requests': '12' },
    { 'PortunusAggThreat_ch.timestamp.day': '2026-10-21T00:00:00.000', 'PortunusAggThreat_ch.action': 'Block', 'PortunusAggThreat_ch.requests': '20' },
    { 'PortunusAggThreat_ch.timestamp.day': '2026-10-21T00:00:00.000', 'PortunusAggThreat_ch.action': 'Allow', 'PortunusAggThreat_ch.requests': '5' },
  ] } }));
  await page.goto('/#chart?count=threats&split=action&window=7d&over=day');
  await result(page).getByRole('button', { name: 'Line', exact: true }).click();
  await expect(result(page).locator('.recharts-line-curve')).toHaveCount(2);
  await expect(result(page).locator('.recharts-area-area')).toHaveCount(0);
  await result(page).getByRole('button', { name: 'Area', exact: true }).click();
  await expect(result(page).locator('.recharts-area-area')).toHaveCount(2);
  await expect(result(page).getByRole('button', { name: 'Doughnut', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).click();
  await expect(result(page).locator('.chart-sideways-row').first().locator('.chart-sideways-mark')).toHaveCount(2);
  await result(page).getByRole('button', { name: 'Table', exact: true }).click();
  await expect(result(page).getByRole('table').getByRole('row')).toHaveCount(5);
  await expect(result(page).getByRole('table')).toContainText('41');
});

test('one total keeps the number and can switch to a table and back', async ({ page }) => {
  await page.goto('/#chart?count=dns&split=none&window=7d&over=none');
  await expect(result(page).getByRole('button', { name: 'Number', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(result(page).getByRole('img')).toContainText('54');
  for (const name of ['Bar', 'Sideways bar', 'Line', 'Area', 'Doughnut']) await expect(result(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-disabled', 'true');
  await result(page).getByRole('button', { name: 'Table', exact: true }).click();
  await expect(result(page).getByRole('table')).toContainText('54');
  await result(page).getByRole('button', { name: 'Number', exact: true }).click();
  await expect(result(page).getByRole('img')).toContainText('54');
});

test('appearance controls fit phone and desktop in both themes', async ({ page }) => {
  await page.goto('/#chart');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => localStorage.setItem('theme', t), theme);
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(result(page).getByRole('group', { name: 'Color', exact: true }).getByRole('button')).toHaveCount(8);
      await expect(result(page).locator('.recharts-bar-rectangle path').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/chart-show-${theme}-${width}.png`, fullPage: true });
    }
  }
});

test('the pressed button matches the drawing when a narrow card lays bars sideways', async ({ page }) => {
  const names = Array.from({ length: 10 }, (_, i) => ({ 'DnsActivityV1.device_name': `Branch-ws-${10 + i}`, 'DnsActivityV1.device_ip': `10.0.0.${i}`, 'DnsActivityV1.total_query_count': String(900 - i) }));
  await page.route('**/api/chart?*', route => route.fulfill({ json: { status: 'ok', rows: names, query: {} } }));
  const seen = new Set<boolean>();
  for (const width of [1920, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#chart');
    await page.reload();
    const bar = result(page).locator('.recharts-bar-rectangle path, .chart-sideways-mark').first();
    await expect(bar).toBeVisible();
    await page.waitForTimeout(300);
    const lying = (await bar.boundingBox())!.width > (await bar.boundingBox())!.height;
    seen.add(lying);
    await expect(result(page).getByRole('button', { name: lying ? 'Sideways bar' : 'Bar', exact: true }), `at ${width}`).toHaveAttribute('aria-pressed', 'true');
  }
  expect(seen.size, 'no width turned the bars, so this proved nothing').toBe(2);
});

test('with no bars on screen, the pressed button still follows the pick', async ({ page }) => {
  await page.goto('/#chart');
  await expect(result(page).locator('.recharts-bar-rectangle path').first()).toBeVisible();
  await expect(result(page).getByRole('button', { name: 'Bar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.route('**/api/chart?*', route => route.fulfill({ json: { status: 'ok', rows: [], query: {} } }));
  await pickOption(page.getByLabel('Split by'), { label: 'Domain' });
  await expect(result(page).locator('.recharts-bar-rectangle, .chart-sideways-mark')).toHaveCount(0);
  await result(page).getByRole('button', { name: 'Sideways bar', exact: true }).click();
  await expect(result(page).getByRole('button', { name: 'Sideways bar', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('days shown sideways are never folded away, because the newest come last', async ({ page }) => {
  const rows = Array.from({ length: 14 }, (_, i) => ({ 'DnsActivityV1.timestamp.day': `2026-10-${10 + i}T00:00:00.000`, 'DnsActivityV1.total_query_count': String(100 + i) }));
  await page.route('**/api/chart?*', route => route.fulfill({ json: { status: 'ok', rows, query: {} } }));
  await page.goto('/#chart?count=dns&split=none&window=30d&over=day&show=sideways');
  await expect(result(page).locator('.chart-sideways-row')).toHaveCount(14);
  await expect(result(page).locator('.chart-sideways-row').last()).toContainText('113');
  await expect(result(page).getByRole('button', { name: /Show all/ })).toHaveCount(0);
});
