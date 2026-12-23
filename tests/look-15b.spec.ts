import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { domOrder, dragOntoRightHalfOf, grabRightEdge, liveText, openPanelMenu, resizeTo, tabToHandle } from './layout-helpers';

// Charts and Details have independent saved layouts. Opening either section
// must not change the user's saved order or widths.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
// The five key numbers were a panel here once, so a saved layout can still name them.
const GONE = 'overview-key-numbers';
const PANELS = ['dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services', 'license-inventory', 'licence-use'];
const fold = (page: Page) => page.locator('.ov-fold summary').first();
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
  await expect(page.locator('.ov-fold summary')).toHaveCount(2);
  for (const summary of await page.locator('.ov-fold summary').all()) await summary.click();
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need', SLOW);
  await expect(rows(page).first()).toBeVisible(SLOW);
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

test('a saved license table width wins over its measured width in Details', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await world(page);
  const name = '__layout_overview-details';
  const saved = { name, order: ['licence-use', 'license-inventory'], layout: { version: 1, spans: { 'license-inventory': 2 }, hidden: [] } };
  const { posts } = await views(page, { [name]: saved });
  await page.route('**/api/csp/license-alerts', r => json(r, { status: 'ok', licenses: [{ name: 'Example network services', sku: 'EXAMPLE-123', quantity: 2500 }] }));
  await open(page);
  await expect(panel(page, 'license-inventory')).toContainText('Example network services');
  await expect.poll(() => domOrder(page)).toEqual([...PANELS.slice(0, 6), ...saved.order]);
  await expect(panel(page, 'license-inventory')).toHaveCSS('grid-column', 'span 2 / span 2');
  expect(posts).toEqual([]);
});

test('Charts and Details each have their own panel order and Arrange button', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await views(page); await open(page);
  expect(await domOrder(page)).toEqual(PANELS);
  await expect(page.locator('[data-layout-arrange]')).toHaveCount(2);
});

for (const view of ['novice', 'advanced'] as const) test.describe(view === 'novice' ? 'opened by its name' : 'open on arrival', () => {
  test.use({ view });
  const ready = async (page: Page) => {
    if (view === 'advanced') await page.addInitScript(() => localStorage.setItem('overview.Charts', 'open'));
    await page.goto('/#overview');
    if (view === 'novice') {
      await expect(panel(page, 'dns-hero')).toHaveCount(0);
      await fold(page).click();
    }
    await expect(panel(page, 'dns-hero')).toBeVisible();
    await page.waitForTimeout(500);
  };

  test('a layout saved before opens as it was, also one that names a panel that is gone, and nothing is written', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const order = [GONE, 'overview-services', 'dns-hero', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-hosts'];
    const saved = { name: '__layout_overview', order, layout: { version: 1, spans: { 'dns-hero': 4, 'overview-subnets': 3 }, hidden: ['overview-hosts'] } };
    const { posts, held } = await views(page, { __layout_overview: saved });
    await ready(page);
    await expect.poll(() => domOrder(page)).toEqual(order.filter((id) => id !== 'overview-hosts' && id !== GONE));
    expect(await panel(page, 'dns-hero').evaluate((e) => (e as HTMLElement).style.gridColumn)).toContain('span 4');
    expect(posts).toEqual([]);
    expect(held.__layout_overview).toEqual(saved);
    // The next change keeps every saved choice and puts the hidden panel back.
    await page.locator('[data-layout-arrange]').click();
    await page.locator('[data-arrange-dialog]').getByRole('button', { name: 'Put back on the page: Hosts' }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].layout).toMatchObject({ spans: saved.layout.spans, hidden: [] });
    // What was hidden has no place of its own in what is saved, and is on the page again.
    expect(posts[0].order.filter((id: string) => id !== GONE && id !== 'overview-hosts')).toEqual(order.filter((id) => id !== GONE && id !== 'overview-hosts'));
    await expect(panel(page, 'overview-hosts')).toHaveCount(1);
  });

  test('a panel moves, resizes, hides and comes back by keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 2400 });
    await world(page); const { posts } = await views(page);
    await ready(page);
    await tabToHandle(page, 'dns-hero');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    expect(await liveText(page)).toBe('Moved to position 2 of 6');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].order.slice(0, 2)).toEqual(['overview-hosts', 'dns-hero']);
    expect(posts[0].layout.spans['dns-hero']).toBeGreaterThan(0);
    // Escape puts a half-made move back and saves nothing.
    await page.keyboard.press('Escape');
    await tabToHandle(page, 'dns-hero');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    expect((await domOrder(page)).slice(0, 2)).toEqual(['overview-hosts', 'dns-hero']);
    expect(posts).toHaveLength(1);
    await openPanelMenu(page, 'dns-hero');
    await panel(page, 'dns-hero').locator('[data-layout-hide]').focus();
    await page.keyboard.press('Enter');
    await expect(panel(page, 'dns-hero')).toHaveCount(0);
    await expect.poll(() => posts.at(-1).layout.hidden).toEqual(['dns-hero']);
    await page.locator('[data-layout-arrange]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-arrange-dialog]').getByRole('button', { name: 'Put back on the page: DNS queries, last 24 hours' }).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page, 'dns-hero')).toHaveCount(1);
    await expect.poll(() => posts.at(-1).layout.hidden).toEqual([]);
  });

  test('panels drag and resize with the mouse', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 2400 });
    await world(page); const { posts } = await views(page);
    await ready(page);
    await dragOntoRightHalfOf(page, 'dns-hero', 2);
    await expect.poll(() => domOrder(page)).toEqual(['overview-hosts', 'overview-subnets', 'dns-hero', ...PANELS.slice(3, 6)]);
    // The cards glide to their new places first.
    await page.waitForTimeout(600);
    const before = (await panel(page, 'overview-hosts').boundingBox())!.width;
    const g = await grabRightEdge(page, 'overview-hosts');
    await page.mouse.move(g.box.left + g.box.width * 1.6, g.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => posts.at(-1).layout.spans['overview-hosts']).toBeGreaterThan(0);
    await expect.poll(async () => (await panel(page, 'overview-hosts').boundingBox())!.width).toBeGreaterThan(before);
  });

  test('a saved chart that took a panel\'s place is there, opens in the builder, and can be removed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const chart = { name: '__chart_abc', chart: { v: 1, title: 'My own chart', tab: 'overview', picks: { count: 'dns', split: 'none', window: '7d', over: 'day' }, replaces: 'overview-dns-days' } };
    await page.route('**/api/chart?*', (r) => json(r, { status: 'ok', endpoint: '/api/cubejs/v1/query', query: {}, rows: [{ 'DnsActivityV1.timestamp.day': '2025-12-30T00:00:00.000', 'DnsActivityV1.total_query_count': '900' }] }));
    await views(page, { __chart_abc: chart, __layout_overview: { name: '__layout_overview', order: PANELS, layout: { version: 1, spans: {}, hidden: ['overview-dns-days'] } } });
    await ready(page);
    await expect(panel(page, 'saved-abc')).toContainText('My own chart', SLOW);
    await expect(panel(page, 'overview-dns-days')).toHaveCount(0);
    await page.getByRole('button', { name: 'About: My own chart', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Open in Build a chart' })).toHaveAttribute('href', /saved=abc/);
    await page.getByRole('button', { name: 'Restore original' }).click();
    await expect(panel(page, 'saved-abc')).toHaveCount(0, SLOW);
    await expect(panel(page, 'overview-dns-days')).toBeVisible();
  });
});

test('Charts and Details remember independent choices across reloads', async ({ page }) => {
  await world(page); await views(page);
  await page.goto('/#overview');
  await expect(page.locator('.ov-fold summary')).toHaveCount(2);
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
