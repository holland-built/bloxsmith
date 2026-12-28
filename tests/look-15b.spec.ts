import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { domOrder, resizeTo } from './layout-helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
// The five key numbers were a panel here once, so a saved layout can still name them.
const GONE = 'overview-key-numbers';
const PANELS = ['dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services', 'incidents-soc-queue', 'incidents-action-volume', 'license-inventory', 'licence-use'];
const fold = (page: Page) => page.locator('.ov-fold summary', { hasText: /^Charts/ });
const folds = (page: Page) => page.locator('.ov-fold summary', { hasText: /^(Charts|Details)/ });
const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);
const rows = (page: Page) => page.locator('[data-problem]');


async function world(page: Page) {
  const w = await installBaselineWorld(page);
  await page.route('**/api/incidents', (r) => json(r, { signals: [], signals_degraded: false, signals_truncated: false, incidents: [
    { key: 'dns-three-days', category: 'dns-three-days', severity: 'medium', count: 1, message: 'A zone stopped updating', first_detected_at: FIXED_NOW.getTime() / 1000 - 3 * 86_400 }] }));
  return w;
}
async function open(page: Page) {
  await page.goto('/#overview');
  await expect(page.locator('.ov-calm > .ov-fold > summary')).toHaveCount(2);
  for (const summary of await folds(page).all()) await summary.click();
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need', SLOW);
  await expect(rows(page).first()).toBeVisible(SLOW);
  // Wait for both sections above the licenses before measuring positions.
  await expect(page.locator('.ov-recent')).not.toContainText('Checking…', SLOW);
  await expect(panel(page, 'incidents-soc-queue')).toContainText('Baseline suspicious domain', SLOW);
}
/** Saved views held here, so no test writes another's layout. */
async function views(page: Page, start: Record<string, object> = {}) {
  const held: Record<string, any> = { ...start };
  const posts: any[] = [];
  await page.route('**/api/views', (r) => {
    if (r.request().method() === 'GET') return json(r, { views: Object.keys(held).map((name) => ({ name })) });
    const body = r.request().postDataJSON();
    posts.push(body); held[body.name] = body;
    return json(r, { ok: true });
  });
  await page.route('**/api/views/*', (r) => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop()!);
    if (r.request().method() === 'DELETE') { delete held[name]; return json(r, { ok: true }); }
    return held[name] ? json(r, { folder: '', saved_at: '2026-01-01T00:00:00Z', widgets: {}, ...held[name] }) : json(r, { error: 'not found' }, 404);
  });
  return { posts, held };
}

test('Details ignores saved widths and order', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await world(page);
  const name = '__layout_overview-details';
  const saved = { name, order: ['licence-use', 'license-inventory'], layout: { version: 1, spans: { 'license-inventory': 4 }, hidden: [] } };
  const { held, posts } = await views(page);
  await page.route('**/api/csp/license-alerts', r => json(r, { status: 'ok', licenses: [{ name: 'Example network services', sku: 'EXAMPLE-123', quantity: 2500 }] }));
  await open(page);
  const inventory = panel(page, 'license-inventory');
  await expect(inventory).toContainText('Example network services');
  // Four tracks are declared, but this table needs two after measurement.
  await expect(inventory).toHaveCSS('grid-column', 'span 2 / span 2');
  const use = panel(page, 'licence-use');
  expect((await inventory.boundingBox())!.y).toBe((await use.boundingBox())!.y);
  const width = (await inventory.boundingBox())!.width;
  held[name] = saved;
  await page.reload();
  await expect(inventory).toContainText('Example network services');
  await expect.poll(() => domOrder(page)).toEqual(PANELS);
  await expect(inventory).toHaveCSS('grid-column', 'span 2 / span 2');
  expect((await inventory.boundingBox())!.width).toBe(width);
  expect(held[name]).toEqual(saved);
  expect(posts).toEqual([]);
});

test('Charts and Details use built-in order without arrangement controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await views(page); await open(page);
  expect(await domOrder(page)).toEqual(PANELS);
  await expect(page.locator('[data-layout-arrange], [data-panel-menu-toggle]')).toHaveCount(0);
});

for (const initiallyOpen of [false, true]) test.describe(!initiallyOpen ? 'opened by its name' : 'open on arrival', () => {
  const ready = async (page: Page) => {
    if (initiallyOpen) await page.addInitScript(() => localStorage.setItem('overview.Charts', 'open'));
    await page.goto('/#overview');
    if (!initiallyOpen) {
      await expect(panel(page, 'dns-hero')).toHaveCount(0);
      await fold(page).click();
    }
    await expect(panel(page, 'dns-hero')).toBeVisible();
    await page.waitForTimeout(500);
  };

  test('an old layout with a missing and a hidden panel is ignored', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const order = [GONE, 'overview-services', 'dns-hero', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-hosts'];
    const saved = { name: '__layout_overview', order, layout: { version: 1, spans: { 'dns-hero': 4, 'overview-subnets': 3 }, hidden: ['overview-hosts'] } };
    const { posts, held } = await views(page, { __layout_overview: saved });
    await ready(page);
    await expect.poll(() => domOrder(page)).toEqual(PANELS.slice(0, 6));
    const hero = panel(page, 'dns-hero');
    expect(await hero.evaluate(e => (e as HTMLElement).style.gridColumn)).toBe('');
    expect(await hero.evaluate(el => Math.round(el.closest('[data-card-grid]')!.clientWidth / (el as HTMLElement).offsetWidth))).toBe(3);
    await expect(hero).not.toHaveAttribute('data-grown', /./);
    expect(posts).toEqual([]);
    expect(held.__layout_overview).toEqual(saved);
  });

  test('an unreadable chart leaves the built-in panel visible', async ({ page }) => {
    await world(page);
    await views(page, { __chart_abc: {}, __layout_overview: { layout: { hidden: ['overview-dns-days'] } } });
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/views/__chart_abc', async r => { await wait; await json(r, {}, 500); });
    const failed = page.waitForResponse(r => r.url().endsWith('/__chart_abc') && r.status() === 500);
    await ready(page);
    await expect(panel(page, 'overview-dns-days')).toBeVisible();
    release();
    await failed;
    await expect(panel(page, 'overview-dns-days')).toBeVisible();
    await expect(panel(page, 'saved-abc')).toHaveCount(0);
  });

  test('a saved chart that took a panel\'s place is there, opens in the builder, and can be removed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const chart = { name: '__chart_abc', chart: { v: 1, title: 'My own chart', tab: 'overview', picks: { count: 'dns', split: 'none', window: '7d', over: 'day' }, replaces: 'overview-dns-days' } };
    await page.route('**/api/chart?*', (r) => json(r, { status: 'ok', endpoint: '/api/cubejs/v1/query', query: {}, rows: [{ 'DnsActivityV1.timestamp.day': '2025-12-30T00:00:00.000', 'DnsActivityV1.total_query_count': '900' }] }));
    const old = { name: '__layout_overview', order: PANELS, layout: { version: 1, spans: {}, hidden: ['overview-dns-days', 'saved-abc'] } };
    const other = { name: '__chart_def', chart: { ...chart.chart, title: 'Another chart', replaces: undefined } };
    const { held, posts } = await views(page, { __chart_abc: chart, __chart_def: other, __layout_overview: old });
    await ready(page);
    await expect(panel(page, 'saved-abc')).toContainText('My own chart', SLOW);
    await expect(panel(page, 'overview-dns-days')).toHaveCount(0);
    await page.getByRole('button', { name: 'About: My own chart', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Open in Build a chart' })).toHaveAttribute('href', /saved=abc/);
    // Restoring one panel must leave the other chart alone, even offline
    // for subsequent reads of the list.
    await page.route('**/api/views', r => json(r, {}, 500));
    await page.getByRole('button', { name: 'Restore original' }).click();
    await expect(panel(page, 'saved-abc')).toHaveCount(0, SLOW);
    await expect(panel(page, 'saved-def')).toContainText('Another chart');
    expect(held).toEqual({ __layout_overview: old, __chart_def: other });
    expect(posts).toEqual([]);
    await expect(panel(page, 'overview-dns-days')).toBeVisible();
  });
});

test('Charts and Details remember independent choices across reloads', async ({ page }) => {
  await world(page); await views(page);
  await page.goto('/#overview');
  await expect(page.locator('.ov-calm > .ov-fold > summary')).toHaveCount(2);
  await expect(page.locator('[data-panel-id]')).toHaveCount(0);
  await fold(page).click();
  await expect(panel(page, 'dns-hero')).toBeVisible();
  await page.reload();
  await expect(panel(page, 'dns-hero')).toBeVisible();
  await expect(panel(page, 'license-inventory')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) test(`the open section fits at every width, ${theme}`, async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await world(page); await views(page); await open(page);
  await expect(panel(page, 'licence-use')).toContainText('12,480', SLOW);
  for (const width of [1440, 1024]) await test.step(`${width} wide`, async () => {
    await resizeTo(page, width, 900);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.LOOK15_SHOTS) await page.screenshot({ path: `${process.env.LOOK15_SHOTS}/section-${width}-${theme}.png`, fullPage: true });
  });
});

test('an empty license list takes only its own room, no other panel moves, and it spells License one way', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await views(page); await open(page);
  const inventory = panel(page, 'license-inventory'); const use = panel(page, 'licence-use');
  await expect(inventory).toContainText('No licenses found'); await expect(use).toContainText('12,480');
  const boxes = () => Promise.all(PANELS.filter((id) => id !== 'license-inventory').map((id) => panel(page, id).boundingBox()));
  const [a, b] = [(await inventory.boundingBox())!, (await use.boundingBox())!];
  expect(a.height).toBeLessThan(220);
  expect(a.y).toBe(b.y);
  const now = await boxes();
  await inventory.evaluate((el) => { (el as HTMLElement).style.alignSelf = 'stretch'; });
  expect(await boxes()).toEqual(now);
  expect((await inventory.boundingBox())!.height).toBe(b.height);
  await expect(use.getByRole('heading', { name: 'License use' })).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(/licence/i);
});

test('Threat lookups: a part of 0 has no number on its bar, and no two numbers touch', async ({ page }) => {
  await world(page); await open(page);
  const numbers = panel(page, 'overview-threat-lookups').locator('.chart-number-label');
  await expect(numbers).toHaveText(['120', '0']);
  const boxes = await Promise.all((await numbers.all()).map(async (n) => (await n.boundingBox())!));
  expect(boxes[0].x + boxes[0].width).toBeLessThan(boxes[1].x);
});
