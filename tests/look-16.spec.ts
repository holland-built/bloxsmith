import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// Addresses leads with one list of networks, the fullest first (2026-12-13, step
// 16; one list instead of two since UX round 5), the other panels grouped in
// tabs. Counting, sorting and the words are also pinned without a browser in
// ui/src/lib/networkRows.test.js. Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

type Net = { id: string; addr: string; cidr: number; name: string; site: string; total: number | null; used: number | null; util: number | null; cloud?: string };
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const net = (id: string, addr: string, used: number | null, more: Partial<Net> = {}): Net =>
  ({ id: `ipam/subnet/${id}`, addr, cidr: 24, name: addr, site: '–', total: used === null ? null : 254, used, util: used === null ? null : Math.round(used / 2.54), ...more });
const OFFICES: [number, string, number][] = [[30, 'Dallas', 249], [40, 'Seattle', 225], [20, 'Boston', 215], [50, 'Austin', 204], [60, 'Denver', 197], [70, 'Portland', 186], [80, 'Chicago', 175], [90, 'Oakland', 162],
  [100, 'London', 144], [110, 'Dublin', 125], [120, 'Miami', 119], [130, 'New York', 104], [140, 'Raleigh', 94], [150, 'Atlanta', 75], [160, 'Houston', 40], [10, 'Phoenix', 25]];
const SIXTEEN = OFFICES.map(([n, site, used]) => net(`o${n}`, `10.${n}.0.0`, used, { site }));
// 300 with no names or offices. Every count differs, so every order has one answer.
const MANY = Array.from({ length: 300 }, (_, i) => net(`m${i}`, `10.${100 + Math.floor(i / 250)}.${i % 250}.0`, null, { total: 1000, used: 999 - i, util: Math.round((999 - i) / 10) }));

const panel = (page: Page) => page.locator('[data-panel-id="network-exhaustion"]');
const rows = (page: Page) => panel(page).locator('tbody tr[data-list-row]');
const names = (page: Page) => rows(page).locator('td:first-child > a');
const first = (page: Page) => names(page).first();
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const cell = (page: Page, i: number) => rows(page).locator(`td:nth-child(${i})`);
const find = (page: Page) => panel(page).getByRole('textbox', { name: 'Filter networks' });
const pick = (page: Page) => panel(page).getByLabel('Filter by site or cloud');
const head = (page: Page, name: string) => panel(page).getByRole('columnheader', { name, exact: true });
const sortBy = (page: Page, name: string) => head(page, name).getByRole('button').click();
const press = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true }).click();
async function show(page: Page, text: string) {
  await row(page, text).getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: /^Show IP space/ }).click();
}
// Against the width that was asked for: on a phone innerWidth grows with a page that is too wide.
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

let asked: URL[] = [];
let writes: string[] = [];
async function world(page: Page, subnets: Net[], totals: Record<string, unknown> = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  const warn = subnets.filter((s) => (s.util ?? -1) >= 70).length;
  await page.route('**/api/data*', (r) => r.fulfill(json({ ...structuredClone(dataPayload()), subnets, _totals: { ...dataPayload()._totals, degraded: false, subnets: subnets.length, subnetsWarn: warn, ...totals } })));
  await page.route('**/api/item/network?**', (r) => {
    const id = new URL(r.request().url()).searchParams.get('id')!;
    const s = subnets.find((n) => n.id === id)!;
    const space = id.endsWith('lab') ? ['ipam/ip_space/b', 'Lab'] : ['ipam/ip_space/a', 'Corp'];
    return r.fulfill(json({ availability: 'ok', total: 1, limit: 50, offset: 0, rows: [{ id, address: s.addr, cidr: s.cidr, name: s.name, space: space[0], space_name: space[1], utilization: { total: s.total, used: s.used, utilization: s.util } }] }));
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    if (u.pathname.startsWith('/api/item/')) asked.push(u);
    if (r.method() !== 'GET') writes.push(`${r.method()} ${u.pathname}`);
  });
}
async function open(page: Page, hash = '#network', { list = true } = {}) {
  await page.goto(`/${hash}`);
  await expect(page.getByRole('tablist', { name: 'Addresses' })).toBeVisible();
  if (!list || hash.includes('plan=')) return;
  await expect(page.getByRole('tab', { name: /^Networks/ })).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { asked = []; writes = []; });
// Opening, finding, sorting and reading never change anything in Infoblox.
test.afterEach(() => expect(writes).toEqual([]));

test('1 5: fullest first, address then site then free count, and nothing extra is read until Show IP space is pressed', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await expect(rows(page)).toHaveCount(7);
  await expect(first(page)).toHaveText('10.30.0.0/24');
  await expect(rows(page).first().locator('td')).toHaveText(['10.30.0.0/24', '', 'Dallas', '98%', '249', '5 free', /^•••$/]);
  await expect(panel(page)).toContainText('Showing 7 of 16 networks.');
  await press(page, 'Show all');
  await expect(rows(page)).toHaveCount(16);
  await expect(names(page).last()).toHaveText('10.10.0.0/24');
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  // Show sends one read, by the network's id, and the space it names is a link.
  await show(page, '10.40.0.0');
  await expect(row(page, '10.40.0.0').getByRole('link', { name: 'Corp', exact: true })).toHaveAttribute('href', /space/);
  expect(asked.map((u) => u.searchParams.get('id'))).toEqual(['ipam/subnet/o40']);
  // Known now, so it is not offered again.
  await row(page, '10.40.0.0').getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem')).toHaveText([/^Reserve next free/, /^Return an IP/]);
  // The list is the first panel on the page.
  await expect(page.locator('[data-panel-id]').first()).toHaveAttribute('data-panel-id', 'network-exhaustion');
});

test('2: the same range in two IP spaces is two rows, each naming its own once asked', async ({ page }) => {
  await world(page, [net('corp', '10.9.0.0', 240), net('lab', '10.9.0.0', 100), net('solo', '10.8.0.0', 50)]);
  await open(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, 'Overlapping network')).toHaveCount(2);
  await expect(rows(page).last()).not.toContainText('Overlapping');
  // Reserve waits until the space is known, and the menu says why.
  await rows(page).nth(1).getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: /^Reserve next free/ })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('menuitem', { name: /^Show IP space/ }).click();
  await expect(rows(page).nth(1).getByRole('link', { name: 'Lab', exact: true })).toBeVisible();
  await expect(rows(page).nth(1)).not.toContainText('Overlapping');
  await rows(page).nth(1).getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: /^Reserve next free/ })).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  // The other one still does not guess.
  await expect(rows(page).first()).toContainText('Overlapping network');
  expect(asked.map((u) => u.searchParams.get('id'))).toEqual(['ipam/subnet/lab']);
});

test('2: when the space cannot be read it says so, and Try again asks again', async ({ page }) => {
  await world(page, SIXTEEN);
  let down = true;
  await page.route('**/api/item/network?**', (r) => (down ? r.fulfill(json({ availability: 'error', rows: [], reason: 'x' })) : r.fallback()));
  await open(page);
  await show(page, '10.30.0.0');
  await expect(rows(page).first()).toContainText("Couldn't read the IP space.");
  await expect(rows(page).first()).toContainText('5 free');
  down = false;
  await rows(page).first().getByRole('button', { name: 'Try again' }).click();
  await expect(rows(page).first().getByRole('link', { name: 'Corp', exact: true })).toBeVisible();
});

test('3: a partial read says how much was read, and the totals are the server\'s, not the rows\'', async ({ page }) => {
  await world(page, SIXTEEN, { subnets: 72414, subnetsWarn: 40 });
  await open(page);
  await expect(panel(page).locator('[data-net-partial]')).toHaveText('16 of 72,414 networks read. Some of the fullest may be missing.');
  await expect(page.locator('[data-net-summary]')).toContainText('72,414 networks · 1 at 90% or more of those read');
});

test('3: a later read that fails keeps the rows and says when they are from', async ({ page }) => {
  let down = false;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/data*', (r) => (down ? r.fulfill(json({ error: 'x' }, 500)) : r.fallback()));
  await open(page);
  down = true;
  await page.clock.runFor(31_000);
  await expect(panel(page).locator('[data-list-old]')).toContainText("Couldn't refresh. These numbers are from today,", { timeout: 20_000 });
  await expect(rows(page)).toHaveCount(7);
  await expect(panel(page)).toContainText('Showing 7 of 16 networks.');
});

test('4: exactly 90% is in the 90% list; unknown counts are never a number', async ({ page }) => {
  await world(page, [net('n', '10.1.0.0', 90, { total: 100, util: 90 }), net('u', '10.2.0.0', 89, { total: 100, util: 89 }), net('x', '10.3.0.0', null), net('l', '10.4.0.1', 0, { cidr: 32, total: 1, util: 0 })]);
  await open(page, '#network?minUtil=90&links=1');
  await expect(names(page)).toHaveText(['10.1.0.0/24']);
  await open(page, '#network?links=1');
  await expect(names(page)).toHaveText(['10.1.0.0/24', '10.2.0.0/24', '10.4.0.1/32', '10.3.0.0/24']);
  await expect(rows(page).last().locator('td')).toHaveText(['10.3.0.0/24', '', '', 'Not known', 'Not known', 'Not known', /^•••$/]);
  await expect(rows(page).last().locator('.net-use-bar')).toHaveCount(0);
});

test('5: the site filter is there only when a network has a site', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await pickOption(pick(page), 'site:Boston');
  await expect(names(page)).toHaveText(['10.20.0.0/24']);
  await expect(page).toHaveURL(/#network\?site=Boston$/);
  await page.unrouteAll();
  await world(page, MANY);
  await page.goto('about:blank');
  await open(page);
  await expect(pick(page)).toHaveCount(0);
});

test('6: every one of 300 networks can be reached, and old links still sort by status', async ({ page }) => {
  await world(page, MANY);
  await open(page);
  await expect(rows(page)).toHaveCount(7);
  await expect(panel(page)).toContainText('Showing 7 of 300 networks.');
  for (let i = 0; i < 11; i++) await press(page, 'Show 25 more');
  await expect(rows(page)).toHaveCount(282);
  await expect(panel(page).getByRole('button', { name: 'Show 25 more' })).toHaveCount(0);
  await press(page, 'Show all');
  await expect(rows(page)).toHaveCount(300);
  await press(page, 'Show fewer');
  await expect(rows(page)).toHaveCount(7);
  // Past the old cut at 150: found by address, and first when sorted the other way.
  await find(page).fill('10.101.49.0');
  await expect(names(page)).toHaveText(['10.101.49.0/24']);
  await find(page).fill('');
  await sortBy(page, 'Free');
  await sortBy(page, 'Free');
  await expect(first(page)).toHaveText('10.101.49.0/24');
  await page.unrouteAll();
  await world(page, [net('ok', '10.1.0.0', 25), net('un', '10.2.0.0', null), net('cr', '10.3.0.0', 249), net('wa', '10.4.0.0', 200)]);
  await page.goto('about:blank');
  await open(page, '#network?sort=status:asc');
  await expect(names(page)).toHaveText(['10.1.0.0/24', '10.4.0.0/24', '10.3.0.0/24', '10.2.0.0/24']);
});

test('7: Back, reload and a shared link return to the same sort, filter text and place', async ({ page, context }) => {
  await world(page, MANY);
  await open(page);
  await find(page).fill('10.100');
  await sortBy(page, 'Free');
  await sortBy(page, 'Free');
  await press(page, 'Show 25 more');
  const name = (await names(page).nth(28).textContent())!;
  await names(page).nth(28).scrollIntoViewIfNeeded();
  const same = async (p: Page) => {
    await expect(rows(p).first()).toBeVisible({ timeout: 20_000 });
    await expect(find(p)).toHaveValue('10.100');
    await expect(head(p, 'Free')).toHaveAttribute('aria-sort', 'descending');
    await expect(first(p)).toHaveText('10.100.249.0/24');
  };
  await same(page);
  const link = page.url();
  await names(page).nth(28).click();
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await same(page);
  // Back shows as many rows as before, with the one that was opened on screen.
  await expect(rows(page)).toHaveCount(32);
  await expect(row(page, name)).toBeInViewport();
  await page.reload();
  await same(page);
  await expect(rows(page)).toHaveCount(32);
  const other = await context.newPage();
  await world(other, MANY);
  await other.goto(link);
  await same(other);
});

test('8: old addresses open their filtered place, with Clear filter', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page, '#network?minUtil=80');
  await expect(rows(page)).toHaveCount(4);
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('4 networks are 80% full or more, not counting tiny networks.');
  await press(page, 'Clear filter');
  await expect(page).toHaveURL(/#network$/);
  await expect(panel(page)).toContainText('Showing 7 of 16 networks.');
  await open(page, '#network?subnet=10.50.0.0');
  await expect(names(page)).toHaveText(['10.50.0.0/24']);
  await expect(find(page)).toHaveValue('10.50.0.0');
  // What an address asked of All networks, before there was one list.
  await open(page, '#network?site=Dallas&subnet=10.30&sort=free%3Adesc&row=ipam%2Fsubnet%2Fo30');
  await expect(names(page)).toHaveText(['10.30.0.0/24']);
  await expect(pick(page)).toHaveValue('site:Dallas');
  await expect(head(page, 'Free')).toHaveAttribute('aria-sort', 'descending');
  for (const [hash, id] of [['lease=baseline-host', 'network-dhcp-leases'], ['focus=leases', 'network-dhcp-leases'], ['focus=overlaps', 'network-overlaps'], ['overlaps=ipam/ip_space/b&focus=overlaps', 'network-overlaps'], ['plan=x', 'network-cloud-plan']]) {
    await page.goto(`/#network?${hash}`);
    await expect(page.locator(`[data-panel-id="${id}"]`), hash).toBeVisible();
  }
  await page.goto('/#network?overlaps=ipam/ip_space/b&focus=overlaps');
  await expect(page.locator('[data-overlaps-only]')).toContainText('Only ranges Lab shares');
  await page.goto('/#network?lease=10.20.0.9');
  await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('10.20.0.9');
});

test.describe('page tabs', () => {

  test('9: the tabs group every panel and retain the lease search', async ({ page }) => {
    await world(page, SIXTEEN);
    await open(page);
    await expect(panel(page).locator('[data-net-summary]')).toHaveText('16 networks · 1 at 90% or more · 5 at 70–89% · 2 DHCP leases');
    const PANELS = [['DHCP Leases', 'network-dhcp-leases'], ['DHCP Requests', 'network-dhcp-requests'], ['Utilization Distribution', 'network-utilization-distribution'],
      ['IP spaces, most used', 'network-ipam-spaces'], ['Overlapping ranges', 'network-overlaps'], ['Cloud: planned vs built', 'network-cloud-plan']];
    await expect(page.getByRole('tab')).toHaveText(['Networks', "Leases Couldn't read all of it", 'IP spaces']);
    for (const [, id] of PANELS) {
      const name = id.includes('dhcp') ? 'Leases' : 'IP spaces';
      await page.getByRole('tab', { name: new RegExp('^' + name) }).click();
      await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
      await noSideways(page);
    }
    // Typed here, still there after the switch.
    await page.getByRole('tab', { name: /^Leases/ }).click();
    await page.getByLabel('Search address, hostname, MAC').fill('baseline-host-b');
    await page.getByRole('tab', { name: /^Networks/ }).click();
    await page.getByRole('tab', { name: /^Leases/ }).click();
    await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('baseline-host-b');
    await expect(page.getByRole('button', { name: 'Arrange panels' })).toHaveCount(0);
    await page.getByRole('tab', { name: /^Networks/ }).click();
    const about = panel(page).getByRole('button', { name: 'About this list' });
    await about.click();
    await expect(about).toHaveAttribute('aria-expanded', 'true');
    await expect(panel(page).locator('[data-panel-help]')).toContainText('The fullest come first until you press a heading.');
  });
});

test('12: the headings sort from the keyboard', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await head(page, 'Site').getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(head(page, 'Site')).toHaveAttribute('aria-sort', 'ascending');
  await expect(head(page, 'Use')).not.toHaveAttribute('aria-sort', /./);
  await expect(cell(page, 3).first()).toHaveText('Atlanta');
  await expect(head(page, 'Site').getByRole('button')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(head(page, 'Site')).toHaveAttribute('aria-sort', 'descending');
  await expect(cell(page, 3).first()).toHaveText('Seattle');
});

for (const theme of ['light', 'dark'] as const) test(`12: no sideways scroll, 4.5:1 text and 44px targets ${theme}`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1024, height: 900 }, hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.addInitScript(t => localStorage.setItem('theme', t), theme);
  await world(page, SIXTEEN);
  await open(page);
  for (const width of [1000, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    await noSideways(page);
  }
  await page.setViewportSize({ width: 1024, height: 900 });
  const bad = await page.evaluate(() => {
    const scope = [...document.querySelectorAll('.quick-nets, .page-tabs')];
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const px = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
    const lum = (p: number[]) => { const [r, g, b] = p.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const out: string[] = [];
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('*')])) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.offsetHeight || getComputedStyle(el).clipPath !== 'none' || el.closest('.sr-only')) continue;
      let up: HTMLElement | null = el; let bg = [0, 0, 0, 0];
      while (up && (bg = px(getComputedStyle(up).backgroundColor))[3] < 255) up = up.parentElement;
      const [a, b] = [lum(px(getComputedStyle(el).color)), lum(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${el.textContent!.trim().slice(0, 30)}`);
    }
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.net-bar a, .net-bar input, .list-pick, p button, p a, th button')])) {
      if (el.offsetHeight && el.offsetHeight < 44) out.push(`${el.offsetHeight}px ${el.textContent!.trim().slice(0, 30)}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
  await ctx.close();
});

// ---------- round 2: the review's findings (2026-12-13) ----------

test('R1: a network with more used than it holds is first and nearly full, its free count not known', async ({ page }) => {
  await world(page, [net('a', '10.1.0.0', 249), net('over', '10.2.0.0', 300, { util: 118 }), net('c', '10.3.0.0', 25)]);
  await open(page);
  await expect(names(page)).toHaveText(['10.2.0.0/24', '10.1.0.0/24', '10.3.0.0/24']);
  await expect(rows(page).first().locator('td')).toHaveText(['10.2.0.0/24', '', '', '118%', 'Not known', 'Not known', /^•••$/]);
  await expect(rows(page).first().locator('.net-use-cell')).toHaveAttribute('data-state', 'crit');
});

test('R4: a shared link to a row marks it, brings it into view and sends no details read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await world(page, MANY);
  await open(page, '#network?row=ipam%2Fsubnet%2Fm80');
  await expect(rows(page)).toHaveCount(81);
  await expect(row(page, '10.100.80.0/24')).toHaveAttribute('aria-current', 'true');
  await expect(row(page, '10.100.80.0/24')).toBeInViewport();
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
});

test('R6: Show unused networks starts clean, whatever site, sort and text the address had', async ({ page }) => {
  await world(page, SIXTEEN);
  await page.route('**/api/ipam/subnets/unused**', (r) => r.fulfill(json({ more: false, subnets: [net('u1', '10.200.0.0', 2), net('u2', '10.201.0.0', 2)] })));
  await open(page, '#network?site=Dallas&sort=free%3Adesc&subnet=10.30');
  await expect(rows(page)).toHaveCount(1);
  await panel(page).getByRole('link', { name: /^Show unused networks/ }).click();
  await expect(names(page)).toHaveText(['10.200.0.0/24', '10.201.0.0/24']);
  await expect(panel(page)).toContainText('Only the first and last address in use. Page 1, 50 a page, in address order.');
  // The server sends them in address order, so no heading sorts them.
  await expect(panel(page).locator('th button')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('#network?unused=1&focus=subnets');
  await panel(page).getByRole('link', { name: 'Show all networks' }).click();
  await expect(first(page)).toHaveText('10.30.0.0/24');
  // An old link that carries both.
  await page.goto('about:blank');
  await open(page, '#network?unused=1&site=Dallas&sort=free%3Adesc');
  await expect(names(page)).toHaveText(['10.200.0.0/24', '10.201.0.0/24']);
});

test.describe('Page tabs, round 2', () => {

  test('R7: the next link to a panel opens it again after it was closed, and goes there', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    // No glide: the jumps to the top below would stop one half way, and the browser then drops the next.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await world(page, SIXTEEN);
    await open(page, '#network?lease=baseline-host-a', { list: false });
    const leases = page.locator('[data-panel-id="network-dhcp-leases"]');
    await expect(leases).toBeInViewport();
    await page.getByRole('tab', { name: /^Networks/ }).click();
    await expect(leases).toBeHidden();
    await page.evaluate(() => { scrollTo(0, 0); location.hash = '#network?lease=baseline-host-b'; });
    await expect(leases).toBeInViewport();
    await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('baseline-host-b');
    const overlaps = page.locator('[data-panel-id="network-overlaps"]');
    await page.evaluate(() => { location.hash = '#network?overlaps=ipam/ip_space/a'; });
    await expect(overlaps).toBeInViewport();
    await page.getByRole('tab', { name: /^Networks/ }).click();
    await expect(overlaps).toBeHidden();
    await page.evaluate(() => { scrollTo(0, 0); location.hash = '#network?overlaps=ipam/ip_space/b'; });
    await expect(overlaps).toBeInViewport();
    await expect(overlaps).toContainText('Only ranges Lab shares');
  });

  test('R9: full tiny networks that are not listed are counted under the list', async ({ page }) => {
    await world(page, [...SIXTEEN, net('t1', '10.99.0.0', 2, { cidr: 30, total: 2, util: 100 }), net('t2', '10.99.0.4', 2, { cidr: 30, total: 2, util: 100 })]);
    await open(page);
    await expect(panel(page).locator('[data-net-summary]')).toContainText('3 at 90% or more');
    await expect(panel(page).locator('[data-net-tiny]')).toHaveText('2 of the networks at 90% or more are tiny and are not listed.');
    await press(page, 'Show tiny networks (2)');
    await expect(panel(page)).toContainText('Showing 7 of 18 networks.');
    await expect(panel(page).locator('[data-net-tiny]')).toHaveCount(0);
  });

  test('a failed DHCP requests or overlaps read shows on its closed name', async ({ page }) => {
    await world(page, SIXTEEN);
    await page.route('**/api/csp/dhcp-requests*', (r) => r.fulfill(json({ error: 'x' }, 503)));
    await page.route('**/api/ipam/overlaps*', (r) => r.fulfill(json({ status: 'error', error: 'x' })));
    await open(page);
    for (const name of ['Leases', 'IP spaces']) await expect(page.getByRole('tab', { name: new RegExp('^' + name) })).toHaveText(`${name} Couldn't read it`, { timeout: 30_000 });
  });
});

test('R8: a space the page knows is on its row, and a twin that was not loaded marks the row', async ({ page }) => {
  await world(page, [net('x', '10.9.0.0', 240), net('other', '10.7.0.0', 100), net('solo', '10.8.0.0', 50)]);
  const at = (id: string, prefix: string) => ({ kind: 'subnet', id: `ipam/subnet/${id}`, prefix });
  await page.route('**/api/ipam/overlaps*', (r) => r.fulfill(json({ status: 'ok', blocks: 0, subnets: 4, spaces: 2, portal: 'https://csp.infoblox.com', groups: [
    { range: '10.9.0.0/24', spaces: 2, members: [{ id: 'A', name: 'Corp', prefixes: ['10.9.0.0/24'], ranges: [at('x', '10.9.0.0/24')] }, { id: 'B', name: 'Lab', prefixes: ['10.9.0.0/24'], ranges: [at('y', '10.9.0.0/24')] }] },
    { range: '10.7.0.0/24', spaces: 2, members: [{ id: 'A', name: 'Corp', prefixes: ['10.7.0.0/24'], ranges: [at('p', '10.7.0.0/24')] }, { id: 'B', name: 'Lab', prefixes: ['10.7.0.0/24'], ranges: [at('q', '10.7.0.0/24')] }] },
  ] })));
  await open(page);
  await expect(rows(page).nth(0).locator('[data-net-space]')).toHaveText('Corp');
  await expect(rows(page).nth(0)).not.toContainText('Overlapping network');
  await expect(rows(page).nth(1)).toContainText('Overlapping network');
  await expect(rows(page).nth(2).locator('[data-net-space], .net-why')).toHaveCount(0);
});

test('R10: the filter line says no order, so another sort never makes it wrong', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page, '#network?minUtil=70&links=1');
  await sortBy(page, 'Free');
  await sortBy(page, 'Free');
  await expect(first(page)).toHaveText('10.70.0.0/24');
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('6 networks are 70% full or more.');
});

test('the used and free counts line up on the right, digit under digit', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  for (const column of [5, 6]) {
    const cells = await cell(page, column).evaluateAll((els) => els.map((el) => {
      const range = document.createRange(); range.selectNodeContents(el);
      return { right: Math.round(range.getBoundingClientRect().right), digits: getComputedStyle(el).fontVariantNumeric };
    }));
    expect(cells).toHaveLength(7);
    expect(new Set(cells.map((c) => c.right)).size).toBe(1);
    expect(cells.every((c) => c.digits.includes('tabular-nums'))).toBe(true);
  }
});

// ---------- round 3: the recheck's findings (2026-12-13) ----------

// /api/data from now on: these networks, or with `failed` a read that got none.
async function serveNetworks(page: Page, now: () => { subnets: Net[]; failed?: boolean }) {
  await page.route('**/api/data*', (r) => {
    const { subnets, failed } = now();
    const d = structuredClone(dataPayload());
    return r.fulfill(json({ ...d, subnets: failed ? [] : subnets, _meta: { ...d._meta, subnets: failed ? 'error' : 'ok' }, _totals: { ...d._totals, degraded: false, subnets: failed ? null : subnets.length, subnetsWarn: failed ? null : subnets.filter((s) => (s.util ?? -1) >= 70).length } }));
  });
}

// Two networks to a page, as many pages as given; `asked` is the offsets read.
async function unusedPages(page: Page, now: () => Net[]) {
  const offsets: number[] = [];
  await page.route('**/api/ipam/subnets/unused**', (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('offset')) / 50 * 2;
    offsets.push(from / 2);
    return r.fulfill(json({ more: now().length > from + 2, subnets: now().slice(from, from + 2) }));
  });
  return offsets;
}
const UNUSED = ['10.200.0.0', '10.201.0.0', '10.202.0.0', '10.203.0.0'].map((a, i) => net(`u${i + 1}`, a, 2));
const turn = (page: Page, name: 'Next' | 'Previous') => panel(page).getByRole('button', { name, exact: true }).click();
const hash = (page: Page) => new URL(page.url()).hash;

test('S1 T3: turning the page of unused networks lets go of a linked row on the page before', async ({ page }) => {
  await world(page, SIXTEEN);
  await unusedPages(page, () => UNUSED);
  await open(page, '#network?unused=1&row=ipam%2Fsubnet%2Fu2');
  await expect(row(page, '10.201.0.0')).toHaveAttribute('aria-current', 'true');
  await turn(page, 'Next');
  await expect(names(page)).toHaveText(['10.202.0.0/24', '10.203.0.0/24']);
  expect(hash(page)).toBe('#network?unused=1&page=2');
  await turn(page, 'Previous');
  await expect(names(page)).toHaveText(['10.200.0.0/24', '10.201.0.0/24']);
  expect(hash(page)).toBe('#network?unused=1');
});

test('T1: Back and a reload return to page 2 of the unused networks', async ({ page }) => {
  await world(page, [...SIXTEEN, ...UNUSED]);
  await unusedPages(page, () => UNUSED);
  await open(page, '#network?unused=1');
  await turn(page, 'Next');
  const same = async () => {
    await expect(names(page)).toHaveText(['10.202.0.0/24', '10.203.0.0/24'], { timeout: 20_000 });
    await expect(panel(page)).toContainText('Page 2');
  };
  await same();
  await names(page).nth(1).click();
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await same();
  await page.reload();
  await same();
  // Another panel's own address keeps the page; leaving and coming back starts over.
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pickOption(page.locator('[data-panel-id="network-cloud-plan"]').getByLabel('Planned IP space'), { index: 1 });
  await expect(page).toHaveURL(/plan=/);
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole('tab', { name: /^Networks/ }).click();
  await same();
  await panel(page).getByRole('link', { name: 'Show all networks' }).click();
  await expect(panel(page)).toContainText('Showing 7 of 20 networks.');
  expect(hash(page)).not.toContain('page=');
  await panel(page).getByRole('link', { name: /^Show unused networks/ }).click();
  await expect(first(page)).toHaveText('10.200.0.0/24');
  expect(hash(page)).not.toContain('page=');
});

test('T4: another Infoblox account starts on page 1 of its unused networks, and a page past the end says so', async ({ page }) => {
  let now = UNUSED;
  await world(page, SIXTEEN);
  const offsets = await unusedPages(page, () => now);
  await open(page, '#network?unused=1');
  await turn(page, 'Next');
  await expect(first(page)).toHaveText('10.202.0.0/24');
  now = [net('z1', '172.16.1.0', 2)];
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(names(page)).toHaveText(['172.16.1.0/24']);
  await expect(panel(page)).toContainText('Page 1');
  expect(hash(page)).toBe('#network?unused=1');
  expect(offsets).toEqual([0, 1, 0]);
  await page.goto('about:blank');
  await page.goto('/#network?unused=1&page=3');
  await expect(panel(page)).toContainText('No more on this page', { timeout: 20_000 });
  await expect(panel(page)).not.toContainText('No unused networks found');
  await expect(panel(page).getByRole('button', { name: 'Previous', exact: true })).toBeEnabled();
});

test('T5: the filter text and the site of the old Infoblox account go with it', async ({ page }) => {
  let now = SIXTEEN;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: now }));
  await open(page, '#network?subnet=10.30');
  await pickOption(pick(page), 'site:Dallas');
  await expect(rows(page)).toHaveCount(1);
  now = [net('z1', '172.16.1.0', 200, { site: 'Oslo' }), net('z2', '172.16.2.0', 230, { site: 'Rome' })];
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(find(page)).toHaveValue('');
  expect(hash(page)).toBe('#network');
  await page.clock.runFor(31_000);
  await expect(names(page)).toHaveText(['172.16.2.0/24', '172.16.1.0/24']);
  await expect(pick(page)).toHaveValue('');
});

test('S4: one failed read of the networks loses nothing, and its return moves neither the page nor the focus', async ({ page }) => {
  let failed = false;
  await page.setViewportSize({ width: 1280, height: 600 });
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: SIXTEEN, failed }));
  await open(page, '#network?subnet=0.0&sort=free%3Adesc');
  await press(page, 'Show all');
  const order = await names(page).allTextContents();
  expect([order.length, order[0]]).toEqual([16, '10.10.0.0/24']);
  await page.clock.runFor(1_000);
  failed = true;
  await page.clock.runFor(31_000);
  await expect(panel(page)).toContainText("Couldn't load Networks");
  // A background refresh of the network list must leave the lease search alone.
  await page.getByRole('tab', { name: /^Leases/ }).click();
  const lease = page.getByLabel('Search address, hostname, MAC');
  await lease.fill('host');
  await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); });
  const top = () => lease.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await page.waitForTimeout(300);
  const was = await top();
  failed = false;
  await page.clock.runFor(31_000);
  await expect(rows(page)).toHaveCount(16);
  await page.clock.runFor(1_000);
  await page.waitForTimeout(300);
  await expect(lease).toBeFocused();
  // Before typing on: one lease fewer makes the page end sooner.
  expect(Math.abs(await top() - was), 'the search box stays where it was').toBeLessThanOrEqual(2);
  await page.keyboard.type('-b');
  await expect(lease).toHaveValue('host-b');
  await page.getByRole('tab', { name: /^Networks/ }).click();
  await expect(find(page)).toHaveValue('0.0');
  expect(await names(page).allTextContents()).toEqual(order);
});

test('S5: the cloud comparison keeps its filter, search and page with an open overlap', async ({ page }) => {
  await world(page, SIXTEEN);
  await page.route('**/api/ipam/cloud-plan/spaces', (r) => r.fulfill(json({ status: 'ok', spaces: [{ id: 'a', name: 'NIOS Plan' }, { id: 'b', name: 'Lab Plan' }] })));
  // 240 match the search, 120 of them built: two pages.
  const plan = Array.from({ length: 250 }, (_, i) => ({ id: `c${i}`, state: i % 2 ? 'built' : 'not_built', prefix: `10.7.${i}.0/24`, plan_name: i < 240 ? 'web tier' : 'db', cloud: '', account: '', network: '', cloud_name: '', owner: '', detail: '', matches: 0 }));
  await page.route('**/api/ipam/cloud-plan?*', (r) => r.fulfill(json({ status: 'ok', planned: 250, discovered: 125, rows: plan })));
  await page.route('**/api/ipam/overlaps*', (r) => r.fulfill(json({ status: 'ok', groups: [{ range: '10.9.0.0/24', spaces: 2, members: ['Corp', 'Lab'].map((n) => ({ id: n, name: n, prefixes: ['10.9.0.0/24'], ranges: [{ kind: 'subnet', id: `ipam/subnet/${n}`, prefix: '10.9.0.0/24' }] })) }] })));
  await open(page, '#network?plan=a');
  const cloud = page.locator('[data-panel-id="network-cloud-plan"]');
  const overlap = page.locator('[data-panel-id="network-overlaps"]').getByRole('button', { name: /10\.9\.0\.0/ });
  await cloud.getByRole('button', { name: '125 Built', exact: true }).click();
  await cloud.getByLabel('Search networks').fill('web');
  await cloud.getByRole('button', { name: 'Next', exact: true }).click();
  await overlap.click();
  const same = async () => {
    await expect(cloud.getByRole('button', { name: '125 Built', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(cloud.getByLabel('Search networks')).toHaveValue('web');
    await expect(cloud).toContainText('Page 2 of 2 · 120 networks');
    await expect(overlap).toHaveAttribute('aria-expanded', 'true');
  };
  await same();
  await page.getByRole('tab', { name: /^Networks/ }).click();
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await same();
  await expect(page.locator('.net-folds')).toHaveCount(0);
  await same();
  // Another plan starts with none of it.
  await pickOption(cloud.getByLabel('Planned IP space'), 'b');
  await expect(cloud.getByLabel('Search networks')).toHaveValue('');
  await expect(cloud).toContainText('Page 1 of 3 · 250 networks');
});


test.describe('Page tabs, round 3', () => {

  test('11: from a fresh Overview, any nearly full network and its free count are two clicks away', async ({ page }) => {
    await world(page, SIXTEEN.map((s) => (s.id.endsWith('o40') ? { ...s, used: 240, util: 94 } : s)));
    await page.route('**/api/item/network*', (r) => r.fulfill(json({ availability: 'ok', total: 1, limit: 50, offset: 0, rows: [{ id: 'ipam/subnet/o40', address: '10.40.0.0', cidr: 24, name: 'o40', space: 'ipam/ip_space/a', utilization: { total: '254', used: '240', free: '14', utilization: 94 } }] })));
    await page.goto('/');
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need');
    const link = page.locator('[data-problem*="id=ipam%2Fsubnet%2Fo40"] a');
    if (!await link.count()) await page.locator('.ov-more').click();
    await link.click();
    // The network's name is the page title, in the top bar (UX round 4).
    await expect(page.locator('.calm-top h1')).toHaveText('10.40.0.0/24');
    await expect(page.locator('main')).toContainText('14 addresses left');
  });
});

test('K1: DHCP Leases still searches, filters by state, sorts by every heading, hides an empty column and says how many it shows', async ({ page }) => {
  await world(page, SIXTEEN);
  const leases = Array.from({ length: 160 }, (_, i) => ({ address: `10.5.0.${i + 1}`, hostname: `laptop-${String(160 - i).padStart(3, '0')}`, ends: new Date(Date.UTC(2027, 0, 1) + i * 3_600_000).toISOString(), hardware: `aa:00:00:00:00:${(i * 7 % 160).toString(16).padStart(2, '0')}`, state: i % 4 ? 'used' : 'expired' }));
  let now: object[] = leases;
  await page.route('**/api/csp/dhcp-leases*', (r) => r.fulfill(json({ status: 'ok', count: now.length, rows: now })));
  await open(page);
  await page.getByRole('tab', { name: /^Leases/ }).click();
  const card = page.locator('[data-panel-id="network-dhcp-leases"]');
  const lines = card.locator('tbody tr');
  await expect(lines).toHaveCount(150);
  await expect(card).toContainText('showing 150 of 160');
  // Each heading sorts, by click and by the keyboard, both ways.
  for (const [i, name] of ['Address', 'Hostname', 'Ends', 'Hardware', 'State'].entries()) {
    const head = card.getByRole('columnheader', { name, exact: true });
    const top = async () => { await expect(lines.first()).toBeVisible(); return (await lines.first().locator('td').nth(i).textContent())!; };
    await head.getByRole('button').click();
    await expect(head).toHaveAttribute('aria-sort', /ascending|descending/);
    const [way, cell] = [await head.getAttribute('aria-sort'), await top()];
    await head.getByRole('button').focus();
    await page.keyboard.press('Enter');
    await expect(head).toHaveAttribute('aria-sort', way === 'ascending' ? 'descending' : 'ascending');
    expect(await top(), name).not.toBe(cell);
  }
  // The full text of a cell is its hover.
  await expect(lines.first().locator('[title^="aa:00:00:00:00:"]')).toHaveCount(1);
  await pickOption(card.getByLabel('Filter by state'), 'expired');
  await expect(lines).toHaveCount(40);
  const search = card.getByLabel('Search address, hostname, MAC');
  for (const [text, address] of [['10.5.0.101', '10.5.0.101'], ['laptop-156', '10.5.0.5'], ['aa:00:00:00:00:00', '10.5.0.1']]) {
    await search.fill(text);
    await expect(lines, text).toHaveCount(1);
    await expect(lines.first()).toContainText(address);
  }
  now = leases.map(({ hardware: _none, ...l }) => l);
  await page.reload();
  await page.getByRole('tab', { name: /^Leases/ }).click();
  await expect(lines).toHaveCount(150);
  await expect(card.getByRole('columnheader', { name: 'State', exact: true })).toBeVisible();
  await expect(card.getByRole('columnheader', { name: 'Hardware', exact: true })).toHaveCount(0);
});

test('K2: a typed network clears with the filter box, and focus=subnets goes to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await world(page, SIXTEEN);
  await open(page, '#network?subnet=10.50.0.0');
  await expect(rows(page)).toHaveCount(1);
  await find(page).fill('');
  await expect(rows(page)).toHaveCount(7);
  await expect(page).toHaveURL(/#network$/);
  await page.getByRole('tab', { name: /^Leases/ }).click();
  await expect(panel(page)).toBeHidden();
  await page.evaluate(() => { location.hash = '#network?focus=subnets'; });
  await expect(find(page)).toBeInViewport();
});

test('K3: every heading sorts the list both ways', async ({ page }) => {
  // The orders name the networks by the second number of their address.
  await world(page, [
    net('a', '10.4.0.0', 240, { name: 'delta', site: 'Rome', cloud: 'GCP' }),
    net('b', '10.3.0.0', 900, { name: 'alpha', site: 'Oslo', cloud: 'Azure', total: 1022, util: 88 }),
    net('c', '10.2.0.0', 20, { name: 'charlie', site: 'Nice', cloud: 'AWS' }),
    net('d', '10.1.0.0', 100, { name: 'bravo', site: 'Turin', cloud: 'IBM' }),
  ]);
  await open(page);
  const order = async () => (await names(page).allTextContents()).map((t) => t[3]).join('');
  expect(await order()).toBe('4312');
  // First press, then the other way. The list opens on Use, fullest first.
  for (const [name, one, two] of [['Use', '2134', '4312'], ['Network', '1234', '4321'], ['Name', '3124', '4213'],
    ['Site', '2341', '1432'], ['Used', '3412', '2143'], ['Free', '4312', '2134']]) {
    await sortBy(page, name);
    await expect.poll(order, name).toBe(one);
    await sortBy(page, name);
    await expect.poll(order, `${name}, the other way`).toBe(two);
  }
  // A cloud is beside the address, and in the filter.
  await expect(row(page, '10.4.0.0')).toContainText('GCP');
  await pickOption(pick(page), 'cloud:AWS');
  await expect(names(page)).toHaveText(['10.2.0.0/24']);
});
