import { pickOption } from './pick-option';
import { test, expect, type APIRequestContext, type Page } from './real-views';
import { installFixtures, ALL_PAGES } from './page-fixtures';

// Opening an existing chart in Build a chart, saving changes to a saved one,
// and replacing a built-in panel with a chart and restoring it.
//
// Saved views are real state (page-fixtures.ts passes /api/views through to
// the temporary test server). Only this test owns the charts while it runs.
const VOLUME = 'dns-query-volume-7d';

async function clean(request: APIRequestContext) {
  const views = (await (await request.get('/api/views')).json()).views as { name: string }[];
  for (const v of views.filter((x) => x.name.startsWith('__chart_'))) await request.delete(`/api/views/${v.name}`);
}
const chartViews = async (request: APIRequestContext) =>
  ((await (await request.get('/api/views')).json()).views as { name: string }[]).filter((v) => v.name.startsWith('__chart_'));

test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page, request }) => {
  await clean(request);
  await installFixtures(page, ALL_PAGES);
  await page.route('**/api/chart?*', (route) =>
    route.fulfill({
      json: {
        status: 'ok', endpoint: '/api/cubejs/v1/query', query: { measures: ['DnsActivityV1.total_query_count'] },
        rows: [{ 'DnsActivityV1.timestamp.day': '2026-10-20T00:00:00.000', 'DnsActivityV1.total_query_count': '900' }],
      },
    }),
  );
});
test.afterEach(async ({ request }) => clean(request));

const heading = (page: Page) => page.locator('[data-chart-result] h2');
const saved = (page: Page) => page.locator('[data-panel-id^="saved-"]');

async function openAbout(page: Page, name: string) {
  await page.getByRole('button', { name: `About: ${name}`, exact: true }).click();
}

test('a panel Build a chart can draw opens there on its own picks', async ({ page }) => {
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await openAbout(page, 'Query Volume, 7d');
  await page.getByRole('link', { name: 'Open in Build a chart' }).click();
  await expect(page).toHaveURL(/#chart\?count=dns&split=none&window=7d&over=day$/);
  await expect(heading(page)).toHaveText('DNS queries by day, last 7 days');
  // A panel it can't draw offers neither link.
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Zone details/ }).click();
  await page.getByRole('button', { name: 'About DNS Zones', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open in Build a chart' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Replace this panel' })).toHaveCount(0);
});

test('a copy-only panel can be opened but not replaced', async ({ page }) => {
  await page.goto('/#overview');
  await openAbout(page, 'DNS queries, last 24 hours');
  await expect(page.getByRole('link', { name: 'Open in Build a chart' })).toHaveAttribute('href', '#chart?count=qps&split=none&window=24h&over=hour');
  await expect(page.getByRole('link', { name: 'Replace this panel' })).toHaveCount(0);
});

test('a link with picks that do not fit snaps to ones that do', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/chart') sent.push(u.search);
  });
  await page.goto('/#chart?count=threats&split=domain&window=24h&over=hour&top=999');
  await expect(page.getByLabel('What to count').locator('option:checked')).toHaveText('Security hits');
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent.every((s) => s.startsWith('?count=threats&split=action'))).toBe(true);
});

test('replace hides the original, survives a reload, and restore brings it back', async ({ page, request }) => {
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toBeVisible();
  await openAbout(page, 'Query Volume, 7d');
  await page.getByRole('link', { name: 'Replace this panel' }).click();
  // The other-data view has no way to save, so it is not offered here.
  await expect(page.getByRole('button', { name: 'Chart other Infoblox data' })).toHaveCount(0);
  await pickOption(page.getByLabel('When'), { label: 'Last 30 days' });
  await page.getByRole('button', { name: 'Check and replace' }).click();
  await expect(page.getByText('Replace Query Volume, 7d on DNS')).toBeVisible();
  await page.getByLabel('Name on the page').fill('Queries, last 30 days');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Replaced on DNS.' })).toBeVisible();

  await page.getByRole('link', { name: 'Open DNS' }).click();
  await page.getByRole('tab', { name: /^Charts/ }).click();
  await expect(saved(page).locator('h2')).toHaveText('Queries, last 30 days');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: /^Charts/ }).click();
  await expect(saved(page)).toHaveCount(1);
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toHaveCount(0);

  await page.getByRole('tab', { name: /^Charts/ }).click();
  await openAbout(page, 'Queries, last 30 days');
  await page.getByRole('button', { name: 'Restore original' }).click();
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Charts' })).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Charts' })).toHaveCount(0);
  expect(await chartViews(request)).toEqual([]);
});

test('cancel on replace writes nothing', async ({ page, request }) => {
  const writes: string[] = [];
  page.on('request', r => {
    if (r.url().includes('/api/views') && r.method() !== 'GET') writes.push(r.url());
  });
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await openAbout(page, 'Query Volume, 7d');
  await page.getByRole('link', { name: 'Replace this panel' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/#dns$/);
  expect(await chartViews(request)).toEqual([]);
  expect(writes).toEqual([]);
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(`[data-panel-id="${VOLUME}"]`)).toBeVisible();
});

test('a saved chart opens in the builder and Save changes it in place', async ({ page, request }) => {
  const id = 'k3x9q2m7ab12';
  await request.post('/api/views', {
    data: { name: `__chart_${id}`, chart: { v: 1, title: 'Top domains', tab: 'infra', picks: { count: 'dns', split: 'domain', window: '7d', over: 'none', top: 10 } } },
  });
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Charts/ }).click();
  await openAbout(page, 'Top domains');
  await page.getByRole('link', { name: 'Open in Build a chart' }).click();
  await expect(page).toHaveURL(new RegExp(`saved=${id}`));
  await expect(heading(page)).toHaveText('Top 10 domains by DNS queries, last 7 days');
  await expect(page.getByRole('button', { name: 'Check and save' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Chart other Infoblox data' })).toHaveCount(0);
  await pickOption(page.getByLabel('How many'), { label: 'Top 5' });
  await page.getByRole('button', { name: 'Check and save' }).click();
  await page.getByRole('button', { name: 'Save changes to Top domains' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  const views = await chartViews(request);
  expect(views.map((v) => v.name)).toEqual([`__chart_${id}`]);
  const rec = await (await request.get(`/api/views/__chart_${id}`)).json();
  expect(rec.chart).toMatchObject({ title: 'Top domains', tab: 'infra', picks: { split: 'domain', top: 5 } });
});

// Exercise the panels with their sections already open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
  });
});

test('an old layout stays unchanged on the server and cannot hide or reorder panels', async ({ page, request }) => {
  const name = '__layout_overview';
  const data = { name, order: ['overview-services', 'dns-hero'], layout: { version: 1, spans: { 'dns-hero': 6 }, hidden: ['overview-hosts'] } };
  expect((await request.post('/api/views', { data })).ok()).toBeTruthy();
  const read = async () => (await request.get(`/api/views/${name}`)).json();
  const before = await read();
  expect(before).toMatchObject(data);
  expect(Object.keys(before).sort()).toEqual(['folder', 'layout', 'name', 'order', 'saved_at', 'widgets']);
  const calls: string[] = [];
  page.on('request', r => { if (r.url().includes('__layout_')) calls.push(r.url()); });
  await page.goto('/#overview');
  const panels = page.locator('[data-card-grid] [data-panel-id]');
  await expect(panels).toHaveCount(6);
  expect(await panels.evaluateAll(els => els.map(el => el.getAttribute('data-panel-id')))).toEqual([
    'dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services',
  ]);
  await expect(panels.nth(1)).toBeVisible();
  expect(calls).toEqual([]);
  expect(await read()).toEqual(before);
});
