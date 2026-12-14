import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { domOrder, dragOntoRightHalfOf, grabRightEdge, liveText, openPanelMenu, resizeTo, tabToHandle } from './layout-helpers';

// New look, step 15b: Overview in Advanced. The key numbers are a panel like the
// others, the list has a filter and trends, and Novice reaches all of it in one
// click. Switching the view never moves, loses or reads anything.

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const json = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const NUMBERS = 'overview-key-numbers';
const OLD = ['dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services', 'license-inventory', 'licence-use'];
const list = (page: Page) => page.locator('[data-evidence="overview"]');
const lines = (page: Page) => list(page).locator('[data-problem]');
const line = (page: Page, key: string) => list(page).locator(`[data-problem="${key}"] .ev-row`);
const filter = (page: Page) => list(page).getByRole('combobox', { name: 'Filter the list' });
const filtered = (page: Page) => list(page).locator('[data-filtered]');
const toTools = (page: Page) => list(page).getByRole('button', { name: 'Filter and trends in Advanced' });
const fold = (page: Page) => page.getByRole('button', { name: 'Charts, licenses and saved panels' });
const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);
// A press with the mouse itself: Playwright's click() scrolls the page first.
const press = async (page: Page, name: 'Novice' | 'Advanced') => {
  const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
};
const NETWORK = 'network:ipam/subnet/baseline-3';
const nowS = FIXED_NOW.getTime() / 1000;
const DAY = 86_400;

const INCIDENTS = (extra: object[] = []) => ({ signals: [], signals_degraded: false, signals_truncated: false, incidents: [
  { key: 'dns-three-days', category: 'dns-three-days', severity: 'medium', count: 1, message: 'A zone stopped updating', first_detected_at: nowS - 3 * DAY },
  { key: 'dhcp-undated', category: 'dhcp-undated', severity: 'info', count: 1, message: 'A lease looks odd' }, ...extra] });

async function world(page: Page) {
  const w = await installBaselineWorld(page);
  await page.route('**/api/incidents', (r) => json(r, INCIDENTS()));
  return w;
}
async function open(page: Page) {
  await page.goto('/#overview');
  await expect(list(page).locator('.ev-title')).toBeVisible(SLOW);
  await expect(list(page).locator('[data-verdict]')).not.toHaveText('Checking', SLOW);
  await expect(lines(page).first()).toBeVisible(SLOW);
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
const calls = (page: Page) => {
  const sent: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) sent.push(`${r.method()} ${u.pathname}${u.search}`); });
  return sent;
};
const places = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main h1, .ev-head, [data-ev-row], .br-fold h2, #ov-charts-title, [data-panel-id]')]
  .filter((e) => (e as HTMLElement).offsetHeight).map((e) => `${e.tagName} ${Math.round(e.getBoundingClientRect().top + scrollY)}`));

test('on a fresh page the five key numbers are the first panel, across the whole grid', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await views(page); await open(page);
  expect(await domOrder(page)).toEqual([NUMBERS, ...OLD]);
  await expect(page.getByRole('heading', { name: 'Panels', exact: true })).toBeVisible();
  await expect(panel(page, NUMBERS).getByRole('heading')).toHaveText('Five key numbers');
  await expect(panel(page, NUMBERS).locator('[data-key]')).toHaveCount(5);
  const [box, grid] = [(await panel(page, NUMBERS).boundingBox())!, (await page.locator('.ov-charts [data-card-grid]').boundingBox())!];
  expect(Math.abs(box.width - grid.width)).toBeLessThanOrEqual(1);
  // Arrange panels is on the heading's own line, at its end, on a phone too.
  for (const width of [390, 1440]) {
  await page.setViewportSize({ width, height: 900 });
  const [h, b] = [(await page.locator('#ov-charts-title').boundingBox())!, (await page.locator('[data-layout-arrange]').boundingBox())!];
  expect(b.y).toBeGreaterThanOrEqual(h.y); expect(b.y + b.height).toBeLessThanOrEqual(h.y + h.height);
  expect(Math.abs(b.x + b.width - (h.x + h.width))).toBeLessThanOrEqual(1);
  }
});

for (const view of ['novice', 'advanced'] as const) test.describe(`in ${view}`, () => {
  test.use({ view });
  const ready = async (page: Page) => {
    await open(page);
    if (view === 'novice') { await expect(panel(page, NUMBERS)).toBeHidden(); await fold(page).click(); }
    await expect(panel(page, NUMBERS)).toBeVisible();
    await page.waitForTimeout(500);
  };

  test('a layout saved before this version opens as it was, with the key numbers after it, and nothing is written', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const order = ['licence-use', 'overview-services', 'dns-hero', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'license-inventory', 'overview-hosts'];
    const saved = { name: '__layout_overview', order, layout: { version: 1, spans: { 'dns-hero': 4, 'licence-use': 3 }, hidden: ['overview-hosts'] } };
    const { posts, held } = await views(page, { __layout_overview: saved });
    await ready(page);
    await expect.poll(() => domOrder(page)).toEqual([...order.filter((id) => id !== 'overview-hosts'), NUMBERS]);
    expect(await panel(page, 'dns-hero').evaluate((e) => (e as HTMLElement).style.gridColumn)).toContain('span 4');
    expect(posts).toEqual([]);
    expect(held.__layout_overview).toEqual(saved);
    // The next change keeps every saved choice and adds the new panel at the end.
    await page.locator('[data-layout-arrange]').click();
    await page.locator('[data-arrange-dialog]').getByRole('button', { name: 'Put back on the page: Hosts' }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].layout).toMatchObject({ spans: saved.layout.spans, hidden: [] });
    expect(posts[0].order.slice(0, 2)).toEqual(['licence-use', 'overview-services']);
    expect(posts[0].order).toContain(NUMBERS);
  });

  test('the key numbers move, resize, hide and come back by keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 2400 });
    await world(page); const { posts } = await views(page);
    await ready(page);
    await tabToHandle(page, NUMBERS);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    expect(await liveText(page)).toBe('Moved to position 2 of 9');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].order.slice(0, 2)).toEqual(['dns-hero', NUMBERS]);
    expect(posts[0].layout.spans[NUMBERS]).toBeLessThan(6);
    // Escape puts a half-made move back and saves nothing.
    await page.keyboard.press('Escape');
    await tabToHandle(page, NUMBERS);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    expect((await domOrder(page)).slice(0, 2)).toEqual(['dns-hero', NUMBERS]);
    expect(posts).toHaveLength(1);
    await openPanelMenu(page, NUMBERS);
    await panel(page, NUMBERS).locator('[data-layout-hide]').focus();
    await page.keyboard.press('Enter');
    await expect(panel(page, NUMBERS)).toHaveCount(0);
    await expect.poll(() => posts.at(-1).layout.hidden).toEqual([NUMBERS]);
    await page.locator('[data-layout-arrange]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-arrange-dialog]').getByRole('button', { name: 'Put back on the page: Five key numbers' }).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page, NUMBERS)).toHaveCount(1);
    await expect.poll(() => posts.at(-1).layout.hidden).toEqual([]);
  });

  test('the key numbers drag and resize with the mouse', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 2400 });
    await world(page); const { posts } = await views(page);
    await ready(page);
    await dragOntoRightHalfOf(page, 'dns-hero', 2);
    await expect.poll(() => domOrder(page)).toEqual([NUMBERS, 'overview-hosts', 'dns-hero', ...OLD.slice(2)]);
    const g = await grabRightEdge(page, NUMBERS);
    await page.mouse.move(g.box.left + g.box.width * 0.6, g.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => posts.at(-1).layout.spans[NUMBERS]).toBeLessThan(6);
    await expect(panel(page, NUMBERS).locator('[data-key]')).toHaveCount(5);
  });

  test('a saved chart that took a panel\'s place is there, opens in the builder, and can be removed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2400 });
    await world(page);
    const chart = { name: '__chart_abc', chart: { v: 1, title: 'My own chart', tab: 'overview', picks: { count: 'dns', split: 'none', window: '7d', over: 'day' }, replaces: 'overview-dns-days' } };
    await page.route('**/api/chart?*', (r) => json(r, { status: 'ok', endpoint: '/api/cubejs/v1/query', query: {}, rows: [{ 'DnsActivityV1.timestamp.day': '2025-12-30T00:00:00.000', 'DnsActivityV1.total_query_count': '900' }] }));
    await views(page, { __chart_abc: chart, __layout_overview: { name: '__layout_overview', order: OLD, layout: { version: 1, spans: {}, hidden: ['overview-dns-days'] } } });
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

test('the filter keeps only what it says, its counts match, and Show all puts the list back', async ({ page }) => {
  await world(page); const sent = calls(page); await open(page);
  await page.waitForLoadState('networkidle');
  const all = await lines(page).count();
  const heading = await list(page).locator('.br-verdict').innerText();
  const before = sent.length;
  const options = await filter(page).locator('option').evaluateAll((els) => els.map((e) => [(e as HTMLOptionElement).value, e.textContent!]));
  expect(options[0]).toEqual(['', 'All issues']);
  expect(options.length).toBeGreaterThan(4);
  for (const [value, text] of options.slice(1)) {
    await filter(page).selectOption(value);
    const n = Number(/\((\d+)\)$/.exec(text)![1]);
    await expect(lines(page)).toHaveCount(n);
    await expect(filtered(page)).toContainText(`Showing ${n} of ${all} lines: ${text.replace(/ \(\d+\)$/, '')} only.`);
    // The picked line is one of those listed, and the heading still counts everything.
    await expect(list(page).locator('[aria-current="true"]')).toHaveCount(1);
    expect(await list(page).locator('.br-verdict').innerText()).toBe(heading);
  }
  await filtered(page).getByRole('button', { name: 'Show all' }).click();
  await expect(lines(page)).toHaveCount(all);
  await expect(filter(page)).toBeFocused();
  await expect(filter(page)).toHaveValue('');
  expect(sent.slice(before)).toEqual([]);
});

for (const [width, height] of [[1440, 900], [1000, 900], [390, 844]]) test(`at ${width} a switch keeps the filter, pick, focus and every place, and reads nothing`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await world(page); await open(page);
  await page.waitForLoadState('networkidle');
  await expect(panel(page, 'overview-hosts')).toContainText(/\d/, SLOW);
  await page.waitForTimeout(800);
  await filter(page).selectOption('svc:IPAM');
  if (width > 740) await line(page, NETWORK).click();
  await page.evaluate(() => { (document.activeElement as HTMLElement).blur(); scrollTo(0, 120); });
  const sent = calls(page);
  const state = () => page.evaluate(() => ({ y: scrollY, picked: document.querySelector('[data-ev-row][aria-current]')?.getAttribute('data-ev-row'), said: document.querySelector('[data-filtered]')?.textContent }));
  const [was, at] = [await state(), await places(page)];
  expect(was.said).toContain('IPAM only.');
  await press(page, 'Novice');
  await expect(toTools(page)).toBeVisible();
  expect(await state()).toEqual(was);
  expect(await places(page)).toEqual(at);
  await expect(panel(page, NUMBERS)).toBeVisible(); // panels on screen stay there
  await press(page, 'Advanced');
  await expect(filter(page)).toHaveValue('svc:IPAM');
  expect(await state()).toEqual(was);
  expect(await places(page)).toEqual(at);
  expect(sent).toEqual([]);
});

test('a trend is drawn only for a problem with a recorded start, and Novice has none', async ({ page }) => {
  await world(page); await open(page);
  for (const width of [1000, 1440]) { await page.setViewportSize({ width, height: 900 }); await expect(list(page).locator('[data-trend]')).toBeVisible(); }
  await expect(list(page).locator('[data-trend]')).toHaveCount(1);
  const trend = line(page, 'dns-three-days').locator('[data-trend]');
  await expect(trend.locator('i')).toHaveCount(10);
  await expect(trend.locator('i.warn')).toHaveCount(2);
  await expect(line(page, 'dns-three-days')).toHaveAccessibleName(/First seen Dec 29, 2025, still open\. Other days: no record\./);
  await press(page, 'Novice');
  await expect(list(page).locator('[data-trend]')).toHaveCount(0);
});

test('Back from a problem\'s page finds the same filter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await open(page);
  await filter(page).selectOption('svc:IPAM');
  await line(page, NETWORK).click();
  await list(page).locator('.ev-detail .br-btn').click();
  await expect(page).not.toHaveURL(/#overview/);
  await page.goBack();
  await expect(filter(page)).toHaveValue('svc:IPAM', SLOW);
  await expect(line(page, NETWORK)).toHaveAttribute('aria-current', 'true');
});

test('a read line that leaves the filter says so, a filter with nothing left is not all clear, and another account starts unfiltered', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  const data = structuredClone(dataPayload()) as any;
  let back = false;
  await page.route('**/api/data', (r) => json(r, back ? { ...data, hosts: data.hosts.map((h: object) => ({ ...h, status: 'ok' })) } : data));
  await open(page);
  await filter(page).selectOption('svc:Hosts');
  await line(page, 'hosts-offline').click();
  back = true;
  await page.clock.runFor(31_000);
  await expect(lines(page)).toHaveCount(0);
  await expect(list(page).locator('.ev-detail, .ev-list').getByText('No longer in this list.').or(list(page).getByText('No issue in this list is Hosts now.')).first()).toBeVisible();
  await expect(list(page).locator('[data-verdict]')).not.toContainText(/Nothing needs action|healthy/);
  await expect(filtered(page)).toContainText(/Showing 0 of \d+ lines: Hosts only\./);
  await expect(filter(page)).toHaveValue('svc:Hosts');
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(filter(page)).toHaveValue('');
  await expect(filtered(page)).toHaveCount(0);
});

test('a filter left behind on another page is not there for the next account', async ({ page }) => {
  await world(page); await open(page);
  await filter(page).selectOption('svc:IPAM');
  await page.evaluate(() => { location.hash = '#infra'; });
  await expect(list(page)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await page.evaluate(() => { location.hash = '#overview'; });
  await expect(lines(page).first()).toBeVisible(SLOW);
  await expect(filter(page)).toHaveValue('');
});

test('with 40 problems the filter is still there beside Find', async ({ page }) => {
  await world(page);
  await page.route('**/api/incidents', (r) => json(r, INCIDENTS(Array.from({ length: 40 }, (_, i) => ({ key: `dns-${i}`, category: `dns-${i}`, severity: 'medium', count: 1, message: `problem ${i}` })))));
  await open(page);
  const find = list(page).getByRole('searchbox', { name: 'Find a problem' });
  await expect(find).toBeVisible();
  await expect(filter(page)).toHaveCount(1);
  await filter(page).evaluate((el) => { (el as any).sameBox = true; });
  // Measured once the page has stopped moving: its first reads change heights above.
  let corner = (await filter(page).boundingBox())!;
  await expect(async () => { const was = corner; await page.waitForTimeout(200); corner = (await filter(page).boundingBox())!; expect(corner).toEqual(was); }).toPass();
  // Text in Find and a filter that leaves a few: the box stays, with the keyboard on it.
  await find.fill('problem');
  await filter(page).focus();
  await filter(page).selectOption('sev:note');
  await expect(filter(page)).toBeFocused();
  expect(await filter(page).evaluate((el) => (el as any).sameBox)).toBe(true);
  const now = (await filter(page).boundingBox())!;
  expect([now.x, now.y]).toEqual([corner.x, corner.y]);
  await filter(page).selectOption('');
  await expect(filter(page)).toBeFocused();
  await find.fill('');
  await filter(page).selectOption('sev:note');
  await expect(lines(page)).toHaveCount(1);
  await filtered(page).getByRole('button', { name: 'Show all' }).click();
  await expect(list(page).locator('[data-ev-row]')).toHaveCount(25);
});

test.describe('from Novice', () => {
  test.use({ view: 'novice' });
  test('Novice and Advanced ask for the same readings on load', async ({ page }) => {
    await world(page);
    const sent = calls(page);
    const load = async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(2500); return [...new Set(sent.splice(0))].sort(); };
    await open(page);
    await expect(toTools(page)).toBeVisible();
    const novice = await load();
    await page.evaluate(() => localStorage.setItem('bloxsmith.view', 'advanced'));
    await page.reload();
    await expect(filter(page)).toBeVisible(SLOW);
    expect(novice).toEqual(await load());
    expect(novice.filter((s) => !s.startsWith('GET '))).toEqual([]);
  });

  test('the panels open and close by keyboard behind one name, one click reaches the filter and trends, and nothing is read', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await world(page); await open(page);
    await page.waitForLoadState('networkidle');
    await expect(filter(page)).toHaveCount(0);
    await page.waitForTimeout(2500);
    const sent = calls(page);
    await test.step('the panels are behind one name', async () => {
      await expect(fold(page)).toHaveAttribute('aria-expanded', 'false');
      await fold(page).focus();
      await page.keyboard.press('Enter');
      await expect(fold(page)).toHaveAttribute('aria-expanded', 'true');
      for (const id of [NUMBERS, ...OLD]) await expect(panel(page, id)).toBeVisible();
      await expect(panel(page, 'dns-hero').locator('.chart-drawing, svg').first()).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(panel(page, NUMBERS)).toBeHidden();
      expect(sent).toEqual([]);
    });
    await test.step('one click reaches the filter, with the keyboard on it and nothing moved', async () => {
      await page.evaluate(() => scrollTo(0, 0));
      const list15 = async () => (await places(page)).slice(0, 1 + 1 + await lines(page).count());
      const at = await list15();
      const y = await page.evaluate(() => scrollY);
      await toTools(page).click();
      await expect(filter(page)).toBeFocused();
      await expect(list(page).locator('[data-trend]').first()).toBeVisible();
      expect(await list15()).toEqual(at);
      expect(await page.evaluate(() => scrollY)).toBe(y);
      await expect(panel(page, NUMBERS)).toBeVisible();
      expect(sent).toEqual([]);
    });
  });
});

// Only sizes are checked here, so one theme is enough; the pictures take both. A
// phone has a window of its own, because touch cannot be turned on later.
const WIDE = [[1440, 900], [1000, 900], [720, 450]] as const;
for (const sizes of [WIDE, [[390, 844]]] as const) for (const theme of process.env.LOOK15_SHOTS ? ['light', 'dark'] : ['light']) for (const view of ['novice', 'advanced'] as const) {
  const phone = sizes[0][0] === 390;
  test.describe(`${phone ? 'phone' : 'window'} ${theme} ${view}`, () => {
  test.use({ view, viewport: { width: sizes[0][0], height: sizes[0][1] }, hasTouch: phone, isMobile: phone });
  test(`the list tools and panels fit ${phone ? 'on a phone' : 'at every width'}, ${theme}, ${view}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await world(page); await views(page); await open(page);
    await page.waitForTimeout(2500);
    // Against the width that was asked for: on a phone innerWidth grows with a page that is too wide.
    const fits = async () => await page.evaluate(() => document.documentElement.scrollWidth) <= page.viewportSize()!.width;
    const touch = () => page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    for (const [width, height] of sizes) await test.step(`${width} wide`, async () => {
      await resizeTo(page, width, height);
      expect(await fits()).toBe(true);
      expect(await touch()).toBe(phone);
      const tool = view === 'advanced' ? filter(page) : toTools(page);
      const box = (await tool.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      if (phone) expect(box.height).toBeGreaterThanOrEqual(44);
      if (view === 'novice') {
        const f = (await fold(page).boundingBox())!;
        expect(f.height).toBeGreaterThanOrEqual(44);
        await fold(page).click();
      } else {
        await filter(page).selectOption('svc:IPAM');
        if (phone) expect((await filtered(page).getByRole('button').boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await expect(panel(page, NUMBERS)).toBeVisible();
      expect(await fits()).toBe(true);
      // Pictures last: a full-page picture can drop the touch setting the sizes above depend on.
      if (process.env.LOOK15_SHOTS && width !== 720) {
        await page.screenshot({ path: `${process.env.LOOK15_SHOTS}/${view === 'novice' ? 'opened' : 'filtered'}-${width}-${theme}-${view}.png`, fullPage: true });
        console.log(`TOUCH-AFTER-PICTURE ${width} ${await touch()}`);
      }
      // As it was, for the next width.
      if (view === 'novice') { await fold(page).click(); await expect(panel(page, NUMBERS)).toBeHidden(); } else await filter(page).selectOption('');
    });
  });
  });
}

test('an empty license list takes only its own room, no other panel moves, and it spells License one way', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page); await views(page); await open(page);
  const inventory = panel(page, 'license-inventory'); const use = panel(page, 'licence-use');
  await expect(inventory).toContainText('No licenses found'); await expect(use).toContainText('12,480');
  const boxes = () => Promise.all([...OLD, NUMBERS].filter((id) => id !== 'license-inventory').map((id) => panel(page, id).boundingBox()));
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
