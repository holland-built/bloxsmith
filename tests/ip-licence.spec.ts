import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { FIXED_NOW, IP_HISTORY, LICENCE_USE, installFixtures } from './page-fixtures';
import fs from 'node:fs';
import { expectBoundedScroll } from './scroll-box-helpers';

const licence = (page: Page) => page.locator('[data-panel-id="licence-use"]');
const who = (page: Page) => page.getByRole('region', { name: 'Who has had 10.1.2.3', exact: true });
const past = (page: Page) => page.getByRole('region', { name: 'Past addresses', exact: true });
const search = (page: Page) => page.getByRole('textbox', { name: 'Search devices by name, IP address or hardware (MAC) address' });

async function setup(page: Page, tab: 'overview' | 'assets') {
  await page.clock.setFixedTime(FIXED_NOW);
  const fx = await installFixtures(page, tab);
  await page.route('**/api/views**', r => r.fulfill({ json: { views: [] } }));
  await page.route('**/api/csp/asset-detail?*', r => r.fulfill({ json: {
    availability: 'ok', detail: { os: 'Linux', ip_addresses: '10.1.2.3', model: 'Test printer', location: 'Test office' },
  } }));
  return fx;
}

async function openHistory(page: Page, kind: 'past' | 'who') {
  await page.goto('/#assets');
  if (kind === 'past') await page.locator('[data-panel-id="assets-list"]').getByRole('button', { name: /baseline-asset-a/ }).press('Enter');
  else { await search(page).fill('10.1.2.3'); await search(page).press('Enter'); }
  if (kind === 'past') await page.locator('[data-panel-id="assets-detail"] summary', { hasText: 'Past addresses' }).click();
  return kind === 'past' ? past(page) : who(page);
}

for (const kind of ['past', 'who'] as const) {
  test(`${kind}: loading, newest-first records and plain status labels`, async ({ page }) => {
    await setup(page, 'assets');
    await page.clock.install({ time: FIXED_NOW });
    let answer!: () => void;
    const wait = new Promise<void>(resolve => { answer = resolve; });
    await page.route('**/api/csp/ip-history?*', async r => { await wait; await r.fulfill({ json: { ...IP_HISTORY, rows: [...IP_HISTORY.rows].reverse() } }); });
    const panel = await openHistory(page, kind);
    await expect(panel).toContainText('Loading');
    await page.clock.fastForward(20_000);
    await expect(panel).toContainText('Loading');
    await expect(panel).not.toContainText("Couldn't");
    await expect(panel.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    answer();
    await expect(panel).toContainText('still seen');
    await expect(panel).toContainText('seen once');
    await expect(panel.locator('tbody tr').first()).toContainText(kind === 'past' ? '10.1.2.3' : 'print-srv-02');
    await expect(panel).toContainText('31 days');
    await expect(panel).toContainText('an old holder may be missing');
  });

  test(`${kind}: empty history differs from failure`, async ({ page }) => {
    await setup(page, 'assets');
    await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: { availability: 'empty', rows: [] } }));
    const panel = await openHistory(page, kind);
    await expect(panel).toContainText(kind === 'past' ? 'No addresses on record' : 'No device on record');
    await expect(panel.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(panel).not.toContainText("Couldn't");
  });

  test(`${kind}: failed read retries and keeps the surrounding device data`, async ({ page }) => {
    await setup(page, 'assets');
    let calls = 0;
    await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: ++calls === 1 ? { availability: 'error', reason: 'Test history read failed', rows: [] } : IP_HISTORY }));
    const panel = await openHistory(page, kind);
    await expect(panel).toContainText('Test history read failed');
    if (kind === 'past') await expect(page.locator('[data-panel-id="assets-detail"]')).toContainText('Test printer');
    await panel.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(panel).toContainText('still seen');
    expect(calls).toBe(2);
  });

  test(`${kind}: a long history stops at a set height and scrolls inside`, async ({ page }) => {
    // At 1024 the open device is under the list, wide enough for a real table.
    await page.setViewportSize({ width: 1024, height: 900 });
    await setup(page, 'assets');
    const rows = Array.from({ length: 120 }, (_, i) => ({ ...IP_HISTORY.rows[i % 2], cqid: `cq/test-${i}`, name: `test-device-${i}`, from_time: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString() }));
    await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: { ...IP_HISTORY, rows } }));
    const panel = await openHistory(page, kind);
    const table = panel.getByRole('table');
    await expect(table.locator('tbody tr')).toHaveCount(120);
    await expectBoundedScroll(table, table.locator('tbody tr').last(), 420);
    // A narrow panel draws each row as a card with its own labels and hides
    // the header row; a wide one keeps the header in view while it scrolls.
    if (kind === 'past') await expect(table.locator('thead th').first()).toBeInViewport();
  });

  test(`${kind}: partial history keeps records with the cutoff warning`, async ({ page }) => {
    await setup(page, 'assets');
    await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: { ...IP_HISTORY, truncated: true } }));
    const panel = await openHistory(page, kind);
    await expect(panel).toContainText('Some history may be missing. Showing the newest 200 records.');
    await expect(panel.locator('tbody tr')).toHaveCount(2);
  });
}

test('only complete IPs show history; changing or clearing a query discards stale replies', async ({ page }) => {
  const fx = await setup(page, 'assets');
  let pending: Route | undefined;
  await page.route('**/api/csp/ip-history?*', r => {
    if (new URL(r.request().url()).searchParams.get('ip') === '10.1.2.3') { pending = r; return; }
    return r.fulfill({ json: IP_HISTORY });
  });
  await page.goto('/#assets');
  for (const value of ['printer', 'aa:bb:cc:dd:ee:ff', '999.1.2.3', '10.1.2.3/24', '10.1.2']) {
    await search(page).fill(value);
    await search(page).press('Enter');
    await expect(page.locator('.ip-history')).toHaveCount(0);
  }
  await search(page).fill('10.1.2.3');
  await search(page).press('Enter');
  await expect(who(page)).toContainText('Loading');
  await expect.poll(() => !!pending).toBe(true);
  await search(page).fill('2001:db8::1');
  await search(page).press('Enter');
  await expect(page.getByRole('region', { name: 'Who has had 2001:db8::1', exact: true })).toContainText('print-srv-02');
  await pending!.fulfill({ json: IP_HISTORY });
  await expect(who(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.locator('.ip-history')).toHaveCount(0);
  expect(fx.unmatched()).toEqual([]);
});

test('a history device opens the correct detail by keyboard and returns focus on Close', async ({ page }) => {
  await setup(page, 'assets');
  let selected = '';
  await page.route('**/api/csp/asset-detail?*', r => { selected = new URL(r.request().url()).searchParams.get('cqid')!; return r.fulfill({ json: { availability: 'ok', detail: { os: 'Linux' } } }); });
  await openHistory(page, 'who');
  const device = who(page).getByRole('button', { name: 'print-srv-02', exact: true });
  await device.focus();
  await page.keyboard.press('Enter');
  const detail = page.locator('[data-panel-id="assets-detail"]');
  await expect(detail).toContainText('Past addresses');
  expect(selected).toBe('cq/printer');
  await expect(detail.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(device).toBeFocused();
});

test('a record without a device identifier has no dead link', async ({ page }) => {
  await setup(page, 'assets');
  await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: { ...IP_HISTORY, rows: [{ ...IP_HISTORY.rows[0], cqid: null }] } }));
  const panel = await openHistory(page, 'who');
  await expect(panel).toContainText('print-srv-02');
  await expect(panel.getByRole('button')).toHaveCount(0);
});

test('licence loading becomes four groups with numbers, no percentages or bars, and a Management breakdown', async ({ page }) => {
  await setup(page, 'overview');
  let answer!: () => void;
  const wait = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/csp/licence-use', async r => { await wait; await r.fulfill({ json: LICENCE_USE }); });
  await page.goto('/#overview');
  await expect(licence(page)).toContainText('Loading');
  answer();
  await expect(licence(page)).toContainText('12,480 tokens used');
  await expect(licence(page).locator('.licence-pool')).toHaveCount(4);
  await expect(licence(page)).toContainText('0 tokens used');
  await expect(licence(page).locator('time')).toHaveAttribute('datetime', '2026-01-01T11:00:00Z');
  await expect(licence(page).locator('time')).toContainText('2026');
  await expect(licence(page).getByText('purchased amount not available', { exact: true })).toHaveCount(4);
  const disclosure = licence(page).locator('summary');
  await disclosure.focus();
  await page.keyboard.press('Enter');
  await expect(licence(page).getByText('Protected DDI objects')).toBeVisible();
  await expect(licence(page)).toContainText('7,900 tokens');
  await expect(licence(page)).not.toContainText('%');
  await expect(licence(page).locator('.licence-pool').locator('[role="progressbar"], progress, meter, svg, canvas, .bar')).toHaveCount(0);
});

test('licence empty reading is distinct from an error', async ({ page }) => {
  await setup(page, 'overview');
  await page.route('**/api/csp/licence-use', r => r.fulfill({ json: { ...LICENCE_USE, pools: LICENCE_USE.pools.map(p => ({ ...p, availability: 'empty', tokens: null, rows: [] })) } }));
  await page.goto('/#overview');
  await expect(licence(page)).toContainText('Nothing on record yet');
  await expect(licence(page)).not.toContainText("Couldn't");
  await expect(licence(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('licence full failure has a working Try again', async ({ page }) => {
  await setup(page, 'overview');
  let calls = 0;
  await page.route('**/api/csp/licence-use', r => r.fulfill({ json: ++calls === 1 ? { availability: 'error', reason: 'Test connection failed', pools: [] } : LICENCE_USE }));
  await page.goto('/#overview');
  await expect(licence(page)).toContainText("Couldn't read license use");
  await licence(page).getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(licence(page)).toContainText('12,480 tokens used');
  expect(calls).toBe(2);
});

test('partial licence failure and retry preserve healthy pools and server readings', async ({ page }) => {
  await setup(page, 'overview');
  let calls = 0;
  let answer!: () => void;
  const wait = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/csp/licence-use', async r => {
    if (++calls > 1) await wait;
    await r.fulfill({ json: calls === 1 ? { ...LICENCE_USE, availability: 'error', pools: LICENCE_USE.pools.map(p => p.id === 'security' || p.id === 'nios' ? { ...p, availability: 'error', reason: 'Test pool failed', tokens: null } : p) } : LICENCE_USE });
  });
  await page.goto('/#overview');
  await expect(licence(page)).toContainText('12,480 tokens used');
  await expect(licence(page)).toContainText('2,000 tokens used');
  await expect(licence(page).getByRole('button', { name: 'Try again', exact: true })).toHaveCount(2);
  const security = licence(page).getByRole('region', { name: 'Security', exact: true });
  await expect(security).toContainText("couldn't read");
  await security.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(security.getByRole('button', { name: 'Trying again…', exact: true })).toBeDisabled();
  await expect(licence(page).getByRole('group', { name: 'NIOS', exact: true }).getByRole('button', { name: 'Try again', exact: true })).toBeEnabled();
  await expect(licence(page)).toContainText('12,480 tokens used');
  answer();
  await expect(security).toContainText('0 tokens used');
  await expect(licence(page)).toContainText('215 tokens used');
  await expect(licence(page)).not.toContainText('%');
});

test('numeric freshness is not guessed; polling waits 15 minutes and stops after leaving', async ({ page }) => {
  await setup(page, 'overview');
  await page.clock.install({ time: FIXED_NOW });
  let calls = 0;
  await page.route('**/api/csp/licence-use', r => { calls++; return r.fulfill({ json: { ...LICENCE_USE, as_of: calls === 1 ? 1796892900 : '1796892900' } }); });
  await page.goto('/#overview');
  await expect(licence(page)).toContainText('timestamp format not supplied');
  await expect(licence(page)).toContainText('1796892900');
  const first = calls;
  await page.clock.fastForward(14 * 60 * 1000);
  expect(calls).toBe(first);
  await page.clock.fastForward(60 * 1000);
  await expect.poll(() => calls).toBe(first + 1);
  await expect(licence(page)).toContainText('1796892900 (Management) · timestamp format not supplied');
  await expect(licence(page).locator('time')).toHaveCount(0);
  await page.goto('/#assets');
  await expect(licence(page)).toHaveCount(0);
  await page.clock.fastForward(15 * 60 * 1000);
  expect(calls).toBe(first + 1);
});

for (const width of [1440]) for (const theme of ['light', 'dark']) {
  test(`${width}px ${theme}: screenshots, readable text and no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme);
    await setup(page, 'overview');
    await page.goto('/#overview');
    await expect(licence(page)).toContainText('12,480 tokens used');
    await licence(page).scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    fs.mkdirSync('mockups', { recursive: true });
    await licence(page).screenshot({ path: `mockups/ip-licence-use-${width}-${theme}.png` });
    expect(await licence(page).locator('.licence-number').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    if (width === 1440) {
      const inventory = await page.locator('[data-panel-id="license-inventory"]').boundingBox();
      const use = await licence(page).boundingBox();
      expect(Math.abs(inventory!.y - use!.y)).toBeLessThan(2);
      expect(use!.x).toBeGreaterThan(inventory!.x);
    }
    await expect(licence(page)).not.toContainText('%');
    await expect(licence(page).locator('.licence-pool').locator('[role="progressbar"], progress, meter, svg, canvas, .bar')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await setup(page, 'assets');
    await openHistory(page, 'who');
    await expect(who(page)).toContainText('print-srv-02');
    const readable = (panel: ReturnType<typeof who>) => panel.evaluate(el => [...el.querySelectorAll('*')].filter(n => n.textContent?.trim() && n.children.length === 0).every(n => parseFloat(getComputedStyle(n).fontSize) >= 14));
    // Read before a device opens: on a phone the device then takes the list's place.
    expect(await readable(who(page))).toBe(true);
    await who(page).screenshot({ path: `mockups/ip-history-search-${width}-${theme}.png` });
    await who(page).getByRole('button', { name: 'print-srv-02', exact: true }).click();
    await page.locator('[data-panel-id="assets-detail"] summary', { hasText: 'Past addresses' }).click();
    await expect(past(page)).toContainText('still seen');
    await page.locator('[data-panel-id="assets-detail"]').screenshot({ path: `mockups/ip-history-detail-${width}-${theme}.png` });
    expect(await readable(past(page))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const [name, data] of [
  ['unknown availability', { availability: 'unavailable', rows: [] }],
  ['missing availability', { rows: [] }],
  ['missing rows', { availability: 'ok' }],
  ['malformed rows', { availability: 'empty', rows: {} }],
] as const) {
  test(`history rejects ${name}`, async ({ page }) => {
    await setup(page, 'assets');
    await page.route('**/api/csp/ip-history?*', r => r.fulfill({ json: data }));
    const panel = await openHistory(page, 'who');
    await expect(panel).toContainText("Couldn't");
    await expect(panel.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(panel).not.toContainText('No device on record');
  });
}

test('typing a longer address sends one history request when submitted', async ({ page }) => {
  await setup(page, 'assets');
  const requests: string[] = [];
  await page.route('**/api/csp/ip-history?*', r => {
    requests.push(new URL(r.request().url()).searchParams.get('ip')!);
    return r.fulfill({ json: IP_HISTORY });
  });
  await page.goto('/#assets');
  await search(page).fill('10.1.2.3');
  await search(page).pressSequentially('4', { delay: 100 });
  await search(page).press('Enter');
  await expect(page.getByRole('region', { name: 'Who has had 10.1.2.34', exact: true })).toContainText('print-srv-02');
  expect(requests).toEqual(['10.1.2.34']);
});

test('ok Management with no object rows explains the empty breakdown', async ({ page }) => {
  await setup(page, 'overview');
  await page.route('**/api/csp/licence-use', r => r.fulfill({ json: {
    ...LICENCE_USE, pools: LICENCE_USE.pools.map(p => p.id === 'management-objects' ? { ...p, tokens: 0, rows: [] } : p),
  } }));
  await page.goto('/#overview');
  await licence(page).locator('summary').click();
  await expect(licence(page)).toContainText('No objects reported.');
  await expect(licence(page).locator('dl')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(`1440px ${theme}: License Inventory quantity header fits`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme);
    await setup(page, 'overview');
    await page.route('**/api/csp/license-alerts', r => r.fulfill({ json: { status: 'ok', licenses: [
      { id: 'test-license', name: 'Universal DDI Management', sku: 'TEST-DDI-MANAGEMENT', state: 'Active', expiry: '2027-01-01T00:00:00Z', quantity: 1000 },
    ] } }));
    await page.goto('/#overview');
    const inventory = page.locator('[data-panel-id="license-inventory"]');
    const quantity = inventory.getByRole('columnheader', { name: /Qty/i });
    await expect(quantity).toBeVisible();
    await inventory.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await expect(licence(page)).toContainText('12,480 tokens used');
    const inventoryBox = await inventory.boundingBox();
    const useBox = await licence(page).boundingBox();
    expect(Math.abs(inventoryBox!.y - useBox!.y)).toBeLessThan(2);
    expect(useBox!.x).toBeGreaterThan(inventoryBox!.x);
    expect(await quantity.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const cell = el.getBoundingClientRect();
      return text.width > 0 && text.left >= cell.left && text.right <= cell.right && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    fs.mkdirSync('mockups', { recursive: true });
    await inventory.screenshot({ path: `mockups/ip-licence-inventory-1440-${theme}.png` });
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Details', 'open');
  });
});
