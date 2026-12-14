import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// Networks and DHCP leads with the fullest networks (2026-12-13, step 16): the
// shared list beside one network, the other panels on the page in Advanced and
// behind their names in Novice. Counting, sorting and the words are also pinned
// without a browser in ui/src/lib/networkRows.test.js. Every answer is made up.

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
const rows = (page: Page) => panel(page).locator('[data-ev-row]');
const first = (page: Page) => rows(page).first().locator('.ev-name');
const detail = (page: Page) => panel(page).getByRole('region', { name: / details$/ });
const find = (page: Page) => panel(page).getByRole('searchbox', { name: 'Find a network' });
const show = (page: Page) => detail(page).getByRole('button', { name: 'Show', exact: true }).click();
const toView = (page: Page, view: 'Novice' | 'Advanced') => page.getByRole('button', { name: view, exact: true }).first().click();
const fold = (page: Page, name: string) => page.locator('.net-fold > summary', { hasText: name });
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
async function open(page: Page, hash = '#network') {
  await page.goto(`/${hash}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}
test.beforeEach(() => { asked = []; writes = []; });
// Opening, finding, sorting and reading never change anything in Infoblox.
test.afterEach(() => expect(writes).toEqual([]));

test('1 5: fullest first, address then office then free count, and nothing extra is read until Show is pressed', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await expect(rows(page)).toHaveCount(16);
  await expect(first(page)).toHaveText('10.30.0.0/24');
  await expect(rows(page).first().locator('.ev-note')).toHaveText('Dallas');
  await expect(rows(page).first().locator('.ev-number')).toHaveText('5 free');
  await expect(rows(page).last().locator('.ev-name')).toHaveText('10.10.0.0/24');
  // Beside it, with the picture: one square per address.
  await expect(detail(page)).toContainText('5 addresses left');
  await expect(detail(page).locator('.chart-address-squares i')).toHaveCount(254);
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  // Opening a row reads nothing. Show sends one read, by its id, and the space
  // it names goes to the job links.
  await rows(page).nth(1).click();
  await expect(detail(page)).toContainText('29 addresses left');
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  await show(page);
  await expect(detail(page)).toContainText('Corp');
  await expect(detail(page).getByRole('link', { name: 'Reserve an IP', exact: true })).toHaveAttribute('href', '#automate?job=ip&space=ipam%2Fip_space%2Fa&subnet=ipam%2Fsubnet%2Fo40&network=10.40.0.0%2F24');
  await expect(detail(page).getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', '#automate?job=edit&type=subnet&id=ipam%2Fsubnet%2Fo40&q=10.40.0.0');
  expect(asked.map((u) => u.searchParams.get('id'))).toEqual(['ipam/subnet/o40']);
  // The list is the first panel on the page.
  await expect(page.locator('[data-panel-id]').first()).toHaveAttribute('data-panel-id', 'network-exhaustion');
});

test('2: the same range in two IP spaces is two rows, each opening its own', async ({ page }) => {
  const same = 'Same address as another network. Open it and press Show to see its IP space';
  await world(page, [net('corp', '10.9.0.0', 240), net('lab', '10.9.0.0', 100), net('solo', '10.8.0.0', 50)]);
  await open(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: same })).toHaveCount(2);
  await expect(rows(page).last()).not.toContainText('Same address');
  await rows(page).nth(1).click();
  await expect(detail(page)).toContainText('154 addresses left');
  await show(page);
  await expect(detail(page).getByRole('link', { name: 'Lab', exact: true })).toBeVisible();
  for (const name of ['Reserve an IP', 'Reserve an IP for one device']) {
    const href = new URLSearchParams((await detail(page).getByRole('link', { name, exact: true }).getAttribute('href'))!.split('?')[1]);
    expect([href.get('space'), href.get('subnet')]).toEqual(['ipam/ip_space/b', 'ipam/subnet/lab']);
  }
  // The row says the space once it is known, and the other one still does not guess.
  await expect(rows(page).nth(1)).toContainText('Lab');
  await expect(rows(page).nth(0)).toContainText(same);
  await rows(page).nth(0).click();
  await show(page);
  await expect(detail(page).getByRole('link', { name: 'Corp', exact: true })).toBeVisible();
  expect(asked.map((u) => u.searchParams.get('id'))).toEqual(['ipam/subnet/lab', 'ipam/subnet/corp']);
});

test('2: when the space cannot be read it says so, and Try again asks again', async ({ page }) => {
  await world(page, SIXTEEN);
  let down = true;
  await page.route('**/api/item/network?**', (r) => (down ? r.fulfill(json({ availability: 'error', rows: [], reason: 'x' })) : r.fallback()));
  await open(page);
  await show(page);
  await expect(detail(page)).toContainText("Couldn't read it.");
  await expect(detail(page)).toContainText('5 addresses left');
  down = false;
  await detail(page).getByRole('button', { name: 'Try again' }).click();
  await expect(detail(page)).toContainText('Corp');
});

test('3: a partial read says how much was read, and the totals are the server\'s, not the rows\'', async ({ page }) => {
  await world(page, SIXTEEN, { subnets: 72414, subnetsWarn: 40 });
  await open(page);
  await expect(panel(page).locator('[data-net-partial]')).toHaveText('16 of 72,414 networks read. Some of the fullest may be missing.');
  const strip = page.getByRole('list', { name: 'Headline numbers' });
  await expect(strip.getByRole('button', { name: 'Networks 72,414' })).toBeVisible();
  await expect(strip.getByRole('button', { name: '≥90% (of loaded) 1' })).toBeVisible();
});

test('3: a later read that fails keeps the rows and says when they are from', async ({ page }) => {
  let down = false;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/data*', (r) => (down ? r.fulfill(json({ error: 'x' }, 500)) : r.fallback()));
  await open(page);
  down = true;
  await page.clock.runFor(31_000);
  await expect(panel(page).locator('[data-ev-stale]')).toContainText("Couldn't refresh. These numbers are from today,", { timeout: 20_000 });
  await expect(rows(page)).toHaveCount(16);
});

test('4: exactly 90% is in the 90% list; unknown counts and tiny links never say Room available', async ({ page }) => {
  await world(page, [net('n', '10.1.0.0', 90, { total: 100, util: 90 }), net('u', '10.2.0.0', 89, { total: 100, util: 89 }), net('x', '10.3.0.0', null), net('l', '10.4.0.1', 0, { cidr: 32, total: 1, util: 0 })]);
  await open(page, '#network?minUtil=90&links=1');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.1.0.0/24']);
  await open(page, '#network?links=1');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.1.0.0/24', '10.2.0.0/24', '10.4.0.1/32', '10.3.0.0/24']);
  for (const [i, word] of [[2, 'Too small to add to'], [3, 'Not known']] as const) {
    await rows(page).nth(i).click();
    await expect(panel(page).locator('.ev-tag')).toHaveText(word);
  }
  await expect(detail(page).locator('[data-addresses="unknown"]')).toBeVisible();
});

test('5: the site filter is there only when a network has a site', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await pickOption(panel(page).getByLabel('All sites'), 'Boston');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.20.0.0/24']);
  await page.unrouteAll();
  await world(page, MANY);
  await page.goto('about:blank');
  await open(page);
  await expect(panel(page).getByLabel('All sites')).toHaveCount(0);
  await expect(panel(page).getByLabel('Sort by')).toBeVisible();
});

test('6: status sorts by urgency, and every one of 300 networks can be reached', async ({ page }) => {
  await world(page, MANY);
  await open(page);
  await expect(rows(page)).toHaveCount(25);
  await expect(panel(page).locator('[data-ev-count]')).toHaveText('25 of 300');
  for (let i = 0; i < 11; i++) await panel(page).getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows(page)).toHaveCount(300);
  await expect(panel(page).getByRole('button', { name: 'Show 25 more' })).toHaveCount(0);
  // Past the old cut at 150: found by address, and first when sorted the other way.
  await find(page).fill('10.101.49.0');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.101.49.0/24']);
  await find(page).fill('');
  await pickOption(panel(page).getByLabel('Sort by'), { label: 'Free addresses: most first' });
  await expect(first(page)).toHaveText('10.101.49.0/24');
  await page.unrouteAll();
  await world(page, [net('ok', '10.1.0.0', 25), net('un', '10.2.0.0', null), net('cr', '10.3.0.0', 249), net('wa', '10.4.0.0', 200)]);
  await page.goto('about:blank');
  await open(page, '#network?sort=status:asc');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.1.0.0/24', '10.4.0.0/24', '10.3.0.0/24', '10.2.0.0/24']);
  await pickOption(panel(page).getByLabel('Sort by'), { label: 'Status: most urgent first' });
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.3.0.0/24', '10.4.0.0/24', '10.1.0.0/24', '10.2.0.0/24']);
});

test('7: Back, reload and a shared link return to the same row, sort, find text and place', async ({ page, context }) => {
  await world(page, MANY);
  await open(page);
  await find(page).fill('10.100');
  await pickOption(panel(page).getByLabel('Sort by'), { label: 'Free addresses: most first' });
  await panel(page).getByRole('button', { name: 'Show 25 more' }).click();
  const row = rows(page).nth(40);
  const name = (await row.locator('.ev-name').textContent())!;
  await row.click();
  await expect(detail(page).getByRole('heading')).toHaveText(name);
  const same = async (p: Page) => {
    await expect(rows(p).first()).toBeVisible({ timeout: 20_000 });
    await expect(find(p)).toHaveValue('10.100');
    await expect(panel(p).getByLabel('Sort by')).toContainText('Free addresses: most first');
    await expect(detail(p).getByRole('heading')).toHaveText(name);
    await expect(rows(p).filter({ hasText: name })).toHaveAttribute('aria-current', 'true');
    await expect(rows(p).filter({ hasText: name })).toBeInViewport();
  };
  const y = await page.evaluate(() => scrollY);
  const link = page.url();
  await detail(page).getByRole('link', { name: 'Open network' }).click();
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await same(page);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y - 60);
  await page.reload();
  await same(page);
  const other = await context.newPage();
  await other.addInitScript(() => localStorage.setItem('bloxsmith.view', 'advanced'));
  await world(other, MANY);
  await other.goto(link);
  await same(other);
});

test('7 12: on a phone a row is short, opens as a page, and Back returns to it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await world(page, MANY);
  await open(page);
  expect((await rows(page).first().boundingBox())!.height).toBeLessThanOrEqual(80);
  expect((await rows(page).first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(detail(page)).toBeHidden();
  const row = rows(page).nth(20);
  await row.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await row.click();
  await expect(detail(page)).toBeVisible();
  await expect(rows(page).first()).toBeHidden();
  await noSideways(page);
  await page.goBack();
  await expect(row).toBeFocused();
  await expect(detail(page)).toBeHidden();
  expect(Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThanOrEqual(2);
});

test('8: old addresses open their filtered place in Novice too, with Show all', async ({ page }) => {
  await world(page, SIXTEEN);
  await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
  await open(page, '#network?minUtil=80');
  await expect(rows(page)).toHaveCount(4);
  await expect(panel(page).locator('[data-landing-filter]')).toContainText('4 networks are 80% full or more, not counting tiny networks.');
  await panel(page).getByRole('button', { name: 'Show all' }).click();
  await expect(page).toHaveURL(/#network$/);
  await expect(rows(page)).toHaveCount(16);
  await open(page, '#network?subnet=10.50.0.0');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.50.0.0/24']);
  await expect(find(page)).toHaveValue('10.50.0.0');
  for (const [hash, id] of [['lease=baseline-host', 'network-dhcp-leases'], ['focus=leases', 'network-dhcp-leases'], ['focus=overlaps', 'network-overlaps'], ['overlaps=ipam/ip_space/b&focus=overlaps', 'network-overlaps'], ['plan=x', 'network-cloud-plan']]) {
    await page.goto(`/#network?${hash}`);
    await expect(page.locator(`[data-panel-id="${id}"]`), hash).toBeVisible();
  }
  await page.goto('/#network?overlaps=ipam/ip_space/b&focus=overlaps');
  await expect(page.locator('[data-overlaps-only]')).toContainText('Only ranges Lab shares');
  await page.goto('/#network?lease=10.20.0.9');
  await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('10.20.0.9');
});

test.describe('Novice', () => {
  test.use({ view: 'novice' });

  test('9: the list leads, every other panel is one named click away, and Advanced has them all', async ({ page }) => {
    await world(page, SIXTEEN);
    await open(page);
    await expect(panel(page).getByRole('heading', { name: 'Fullest networks first' })).toBeVisible();
    await expect(panel(page).locator('[data-net-summary]')).toHaveText('16 networks · 1 at 90% or more · 5 at 70–89% · 2 DHCP leases');
    const PANELS = [['DHCP Leases', 'network-dhcp-leases'], ['DHCP Requests', 'network-dhcp-requests'], ['Utilization Distribution', 'network-utilization-distribution'],
      ['IP spaces — most used', 'network-ipam-spaces'], ['Overlapping ranges', 'network-overlaps'], ['Cloud: planned vs built', 'network-cloud-plan']];
    await expect(page.locator('.net-fold > summary')).toHaveText(PANELS.map(([n]) => (n === 'DHCP Requests' ? `${n} Couldn't read all of it` : n))); // one of its made-up reads failed
    for (const [name, id] of PANELS) {
      await expect(page.locator(`[data-panel-id="${id}"]`)).toHaveCount(0);
      await fold(page, name).click();
      await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
      await noSideways(page);
    }
    // Typed here, still there after the switch.
    await page.getByLabel('Search address, hostname, MAC').fill('baseline-host-b');
    await page.getByRole('button', { name: 'switch to Advanced' }).click();
    for (const [, id] of PANELS) await expect(page.locator(`[data-panel-id="${id}"]`)).toBeVisible();
    await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('baseline-host-b');
    await expect(page.getByRole('button', { name: 'Arrange panels' })).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'Options for Which Networks Run Out First?' })).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'About Which Networks Run Out First?' })).toBeVisible();
  });

  test('11: the free count of any network is one click from the page', async ({ page }) => {
    await world(page, SIXTEEN);
    await page.goto('/#network');
    await rows(page).filter({ hasText: '10.80.0.0' }).click();
    await expect(detail(page)).toContainText('79 addresses left');
  });
});

test('12: the list works from the keyboard', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  await rows(page).nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('heading', { name: '10.20.0.0/24' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(2)).toBeFocused();
  expect(await rows(page).nth(2).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
});

for (const view of ['novice', 'advanced'] as const) for (const theme of ['light', 'dark'] as const) test(`12: no sideways scroll, 4.5:1 text and 44px targets, ${view} ${theme}`, async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await ctx.newPage();
  await page.addInitScript(([v, t]) => { localStorage.setItem('bloxsmith.view', v); localStorage.setItem('theme', t); }, [view, theme]);
  await world(page, SIXTEEN);
  await open(page);
  for (const width of [320, 390, 1000, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    await noSideways(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const bad = await page.evaluate(() => {
    const scope = [...document.querySelectorAll('.net-list, .net-folds')];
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
    for (const el of scope.flatMap((s) => [...s.querySelectorAll<HTMLElement>('.ev-row, summary, .net-switches label, .net-pages button')])) {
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
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.2.0.0/24', '10.1.0.0/24', '10.3.0.0/24']);
  await expect(rows(page).first().locator('.ev-number')).toHaveText('Not known');
  await expect(panel(page).locator('.ev-tag')).toHaveText('Nearly full');
  await expect(detail(page)).toContainText('118% full');
  await expect(detail(page).locator('[data-addresses="unknown"]')).toBeVisible();
});

test('R2: Last checked is when the list was read, through a view switch and an identical refresh', async ({ page }) => {
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await open(page);
  const checked = detail(page).locator('dt', { hasText: 'Last checked' }).locator('xpath=following-sibling::dd[1]');
  await expect(checked).toHaveText('Today, 7:00 AM');
  // Ten minutes on with every read waiting: a switch is not a read.
  let held = true;
  await page.route('**/api/data*', (r) => (held ? undefined : r.fallback()));
  await page.clock.fastForward(10 * 60_000);
  await toView(page, 'Novice');
  await expect(checked).toHaveText('Today, 7:00 AM');
  // The same answer again, word for word, is a read.
  held = false;
  await page.reload();
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
  const was = await checked.textContent();
  await page.clock.fastForward(5 * 60_000);
  await toView(page, 'Advanced');
  await expect(checked).not.toHaveText(was!);
});

test('R3: a view switch keeps the open row, the find text, the place in the page and the focus', async ({ page }) => {
  await world(page, MANY);
  await open(page);
  await find(page).fill('10.100');
  await rows(page).nth(12).click();
  await show(page);
  await expect(detail(page)).toContainText('Corp');
  const name = await detail(page).getByRole('heading').textContent();
  await find(page).focus();
  await expect(find(page)).toBeFocused();
  await page.waitForTimeout(900);
  await page.evaluate(() => document.querySelector('[data-ev-row][aria-current]')!.scrollIntoView({ block: 'center' }));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(300);
  const place = () => page.evaluate(() => ({ row: Math.round(document.querySelector('[data-ev-row][aria-current]')!.getBoundingClientRect().top), focus: (document.activeElement as HTMLElement & { was?: boolean }).was === true }));
  await page.evaluate(() => { (document.activeElement as HTMLElement & { was?: boolean }).was = true; });
  const before = await place();
  const reads = asked.length;
  for (const view of ['Novice', 'Advanced'] as const) {
    // A plain press where the button already is: click() first scrolls the page
    // to reach a button in the fixed page top, about 460px, and no person does.
    const pressed = page.getByRole('button', { name: view, exact: true }).first();
    await expect(pressed, `${view} is not on yet`).toHaveAttribute('aria-pressed', 'false');
    const button = (await pressed.boundingBox())!;
    expect(button.y, 'the switch is on screen').toBeGreaterThanOrEqual(0);
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
    await expect(pressed, `${view} is on`).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('list', { name: 'Headline numbers' })).toHaveCount(view === 'Novice' ? 0 : 1);
    await page.waitForTimeout(700);
    await expect(detail(page).getByRole('heading')).toHaveText(name!);
    await expect(find(page)).toHaveValue('10.100');
    await expect(detail(page)).toContainText('Corp');
    const now = await place();
    expect(Math.abs(now.row - before.row), `${view}: the open row stays where it was (${before.row}, now ${now.row})`).toBeLessThanOrEqual(2);
    expect(now.focus, `${view}: the focus has not moved`).toBe(true);
    await expect(find(page)).toBeFocused();
  }
  expect(asked.length).toBe(reads);
});

test('R4: a shared link to a row and a view switch send no details read', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page, '#network?row=ipam%2Fsubnet%2Fo80');
  await expect(detail(page).getByRole('heading')).toHaveText('10.80.0.0/24');
  await toView(page, 'Novice');
  await toView(page, 'Advanced');
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
});

for (const clicked of [false, true]) test(`R5: a refresh never swaps the network being read, ${clicked ? 'picked' : 'or shown first'}`, async ({ page }) => {
  await world(page, SIXTEEN);
  let now = SIXTEEN;
  await page.clock.install({ time: FIXED_NOW });
  await page.route('**/api/data*', (r) => r.fulfill(json({ ...structuredClone(dataPayload()), subnets: now, _totals: { ...dataPayload()._totals, degraded: false, subnets: now.length, subnetsWarn: 6 } })));
  await open(page, '#network?minUtil=80');
  await expect(rows(page)).toHaveCount(4);
  if (clicked) await rows(page).first().click();
  const reserve = detail(page).getByRole('link', { name: 'Reserve an IP', exact: true });
  await expect(reserve).toHaveAttribute('href', /10\.30\.0\.0/);
  // Another network is now the fullest: the one being read stays.
  now = SIXTEEN.map((s) => (s.id.endsWith('o40') ? { ...s, used: 254, util: 100 } : s));
  await page.clock.runFor(31_000);
  await expect(first(page)).toHaveText('10.40.0.0/24');
  await expect(reserve).toHaveAttribute('href', /10\.30\.0\.0/);
  // It leaves the filter: said so, and no other network takes its place.
  now = SIXTEEN.map((s) => (s.id.endsWith('o30') ? { ...s, used: 25, util: 10 } : s));
  await page.clock.runFor(31_000);
  await expect(rows(page)).toHaveCount(3);
  await expect(panel(page).locator('.ev-detail')).toContainText('No longer in this list');
  await expect(reserve).toHaveCount(0);
  await rows(page).first().click();
  await expect(reserve).toHaveAttribute('href', /10\.40\.0\.0/);
});

test('the details stay below the page header while a long list scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await world(page, SIXTEEN);
  await open(page, '#network');
  await rows(page).first().click();
  // A list far longer than its details: the details then stop under the header.
  await panel(page).locator('.ev-list').evaluate((el) => { (el as HTMLElement).style.minHeight = '4000px'; });
  const top = () => detail(page).evaluate((el) => el.getBoundingClientRect().top);
  const header = await page.locator('header').first().evaluate((el) => el.getBoundingClientRect().bottom);
  const start = await top();
  await page.evaluate((y) => window.scrollBy(0, y), start + 200);
  await expect.poll(async () => Math.round((await top()) - header)).toBe(16);
});

test('R6: Show unused networks starts clean, whatever site, sort and text the address had', async ({ page }) => {
  await world(page, SIXTEEN);
  await page.route('**/api/ipam/subnets/unused**', (r) => r.fulfill(json({ more: false, subnets: [net('u1', '10.200.0.0', 2), net('u2', '10.201.0.0', 2)] })));
  await open(page, '#network?site=Dallas&sort=free%3Adesc&subnet=10.30');
  await expect(rows(page)).toHaveCount(1);
  // The tick follows the address, a moment after the click.
  await panel(page).getByLabel(/^Show unused networks/).click();
  await expect(panel(page).getByLabel(/^Show unused networks/)).toBeChecked();
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.200.0.0/24', '10.201.0.0/24']);
  expect(new URL(page.url()).hash).toBe('#network?unused=1');
  // An old link that carries both.
  await page.goto('about:blank');
  await open(page, '#network?unused=1&site=Dallas&sort=free%3Adesc');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.200.0.0/24', '10.201.0.0/24']);
});

test.describe('Novice, round 2', () => {
  test.use({ view: 'novice' });

  test('R7: the next link to a panel opens it again after it was closed, and goes there', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    // No glide: the jumps to the top below would stop one half way, and the browser then drops the next.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await world(page, SIXTEEN);
    await open(page, '#network?lease=baseline-host-a');
    const leases = page.locator('[data-panel-id="network-dhcp-leases"]');
    await expect(leases).toBeInViewport();
    await fold(page, 'DHCP Leases').click();
    await expect(leases).toBeHidden();
    await page.evaluate(() => { scrollTo(0, 0); location.hash = '#network?lease=baseline-host-b'; });
    await expect(leases).toBeInViewport();
    await expect(page.getByLabel('Search address, hostname, MAC')).toHaveValue('baseline-host-b');
    const overlaps = page.locator('[data-panel-id="network-overlaps"]');
    await page.evaluate(() => { location.hash = '#network?overlaps=ipam/ip_space/a'; });
    await expect(overlaps).toBeInViewport();
    await fold(page, 'Overlapping ranges').click();
    await expect(overlaps).toBeHidden();
    await page.evaluate(() => { scrollTo(0, 0); location.hash = '#network?overlaps=ipam/ip_space/b'; });
    await expect(overlaps).toBeInViewport();
    await expect(overlaps).toContainText('Only ranges Lab shares');
  });

  test('R9: full tiny networks that are not listed are counted under the headline', async ({ page }) => {
    await world(page, [...SIXTEEN, net('t1', '10.99.0.0', 2, { cidr: 30, total: 2, util: 100 }), net('t2', '10.99.0.4', 2, { cidr: 30, total: 2, util: 100 })]);
    await open(page);
    await expect(panel(page).locator('[data-net-summary]')).toContainText('3 at 90% or more');
    await expect(panel(page).locator('[data-net-tiny]')).toHaveText('2 of the networks at 90% or more are tiny and are not listed.');
    await panel(page).getByLabel(/^Tiny networks/).click();
    await expect(rows(page)).toHaveCount(18);
    await expect(panel(page).locator('[data-net-tiny]')).toHaveCount(0);
  });

  test('a failed DHCP requests or overlaps read shows on its closed name', async ({ page }) => {
    await world(page, SIXTEEN);
    await page.route('**/api/csp/dhcp-requests*', (r) => r.fulfill(json({ error: 'x' }, 503)));
    await page.route('**/api/ipam/overlaps*', (r) => r.fulfill(json({ status: 'error', error: 'x' })));
    await open(page);
    for (const name of ['DHCP Requests', 'Overlapping ranges']) await expect(fold(page, name)).toHaveText(`${name} Couldn't read it`, { timeout: 30_000 });
    await expect(fold(page, 'DHCP Leases')).toHaveText('DHCP Leases');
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
  await expect(rows(page).nth(0).locator('.ev-note')).toHaveText('Corp');
  await expect(rows(page).nth(1).locator('.ev-note')).toHaveText('Same address as another network. Open it and press Show to see its IP space');
  await expect(rows(page).nth(2).locator('.ev-note')).toHaveCount(0);
});

test('R10: the filter line says no order, so another sort never makes it wrong', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page, '#network?minUtil=70&links=1');
  await pickOption(panel(page).getByLabel('Sort by'), { label: 'Free addresses: most first' });
  await expect(first(page)).toHaveText('10.70.0.0/24');
  await expect(panel(page).locator('[data-landing-filter] > span')).toHaveText('6 networks are 70% full or more.');
});

test('the free counts line up on the right, digit under digit, and the buttons stay on the title line when widened', async ({ page }) => {
  await world(page, SIXTEEN);
  await open(page);
  const cells = await rows(page).locator('.ev-number').evaluateAll((els) => els.map((el) => {
    const range = document.createRange(); range.selectNodeContents(el);
    return { right: Math.round(range.getBoundingClientRect().right), digits: getComputedStyle(el).fontVariantNumeric };
  }));
  expect(cells).toHaveLength(16);
  expect(new Set(cells.map((c) => c.right)).size).toBe(1);
  expect(cells.every((c) => c.digits.includes('tabular-nums'))).toBe(true);
  for (const width of ['700px', '1100px', '700px', '1100px']) {
    await panel(page).evaluate((el, w) => { (el as HTMLElement).style.width = w; }, width);
    await expect.poll(() => panel(page).evaluate((el) => {
      const t = el.querySelector('.ev-title h2')!.getBoundingClientRect();
      const b = el.querySelector('[data-panel-menu-toggle]')!.getBoundingClientRect();
      return Math.abs((t.top + t.bottom) / 2 - (b.top + b.bottom) / 2);
    }), `panel ${width} wide`).toBeLessThanOrEqual(2);
  }
});

// ---------- round 3: the recheck's findings (2026-12-13) ----------

const GONE = 'No longer in this list';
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

test('S1: the next page of unused networks shows its first network, not a row left on the page before', async ({ page }) => {
  await world(page, SIXTEEN);
  await unusedPages(page, () => UNUSED);
  await open(page, '#network?unused=1');
  await rows(page).nth(1).click();
  await expect(page).toHaveURL(/row=ipam%2Fsubnet%2Fu2/);
  await turn(page, 'Next');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.202.0.0/24', '10.203.0.0/24']);
  await expect(detail(page).getByRole('heading')).toHaveText('10.202.0.0/24');
  expect(hash(page)).toBe('#network?unused=1&page=2');
  await rows(page).nth(1).click();
  await turn(page, 'Previous');
  await expect(detail(page).getByRole('heading')).toHaveText('10.200.0.0/24');
  expect(hash(page)).toBe('#network?unused=1');
});

test('T1: Back and a reload return to the row on page 2 of the unused networks', async ({ page }) => {
  await world(page, [...SIXTEEN, ...UNUSED]);
  await unusedPages(page, () => UNUSED);
  await open(page, '#network?unused=1');
  await turn(page, 'Next');
  await expect(first(page)).toHaveText('10.202.0.0/24');
  await rows(page).nth(1).click();
  const same = async () => {
    await expect(rows(page).locator('.ev-name')).toHaveText(['10.202.0.0/24', '10.203.0.0/24'], { timeout: 20_000 });
    await expect(detail(page).getByRole('heading')).toHaveText('10.203.0.0/24');
    await expect(panel(page)).toContainText('Page 2');
  };
  await same();
  await detail(page).getByRole('link', { name: 'Open network' }).click();
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await same();
  await page.reload();
  await same();
  // Another panel's own address keeps the page; unticking and ticking starts over.
  await pickOption(page.locator('[data-panel-id="network-cloud-plan"]').getByLabel('Planned IP space'), { index: 1 });
  await expect(page).toHaveURL(/plan=/);
  await expect(page).toHaveURL(/page=2/);
  await same();
  const box = panel(page).getByLabel(/^Show unused networks/);
  await box.click();
  await expect(rows(page)).toHaveCount(20);
  expect(hash(page)).not.toContain('page=');
  await box.click();
  await expect(first(page)).toHaveText('10.200.0.0/24');
  expect(hash(page)).not.toContain('page=');
});

test('T3: going back a page with nothing picked leaves the focus off a row the details do not show', async ({ page }) => {
  await world(page, SIXTEEN);
  await unusedPages(page, () => UNUSED);
  await open(page, '#network?unused=1');
  await rows(page).nth(1).click();
  await turn(page, 'Next');
  await expect(first(page)).toHaveText('10.202.0.0/24');
  await turn(page, 'Previous');
  await expect(first(page)).toHaveText('10.200.0.0/24');
  await page.waitForTimeout(300);
  await expect(detail(page).getByRole('heading')).toHaveText('10.200.0.0/24');
  await expect(rows(page).nth(1)).not.toBeFocused();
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
  await expect(rows(page).locator('.ev-name')).toHaveText(['172.16.1.0/24']);
  await expect(panel(page)).toContainText('Page 1');
  expect(hash(page)).toBe('#network?unused=1');
  expect(offsets).toEqual([0, 1, 0]);
  await page.goto('about:blank');
  await page.goto('/#network?unused=1&page=3');
  await expect(panel(page)).toContainText('No more on this page', { timeout: 20_000 });
  await expect(panel(page)).not.toContainText('No unused networks found');
  await expect(panel(page).getByRole('button', { name: 'Previous', exact: true })).toBeEnabled();
});

test('T5: the search text and the site of the old Infoblox account go when the new networks arrive', async ({ page }) => {
  let now = SIXTEEN;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: now }));
  await open(page, '#network?subnet=10.30');
  await pickOption(panel(page).getByLabel('All sites'), 'Dallas');
  await expect(rows(page)).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(find(page)).toHaveValue('10.30');
  expect(hash(page)).toBe('#network');
  now = [net('z1', '172.16.1.0', 200, { site: 'Oslo' }), net('z2', '172.16.2.0', 230, { site: 'Rome' })];
  await page.clock.runFor(31_000);
  await expect(rows(page).locator('.ev-name')).toHaveText(['172.16.2.0/24', '172.16.1.0/24']);
  await expect(find(page)).toHaveValue('');
  expect(hash(page)).toBe('#network');
});

for (const clicked of [false, true]) test(`S2: another Infoblox account starts at its own first network, the old one ${clicked ? 'picked' : 'shown first'}`, async ({ page }) => {
  const OTHER = [net('z1', '172.16.1.0', 200), net('z2', '172.16.2.0', 230), net('z3', '172.16.3.0', 10)];
  let now = SIXTEEN;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: now }));
  await open(page);
  if (clicked) await rows(page).nth(3).click();
  const name = clicked ? '10.50.0.0/24' : '10.30.0.0/24';
  await expect(detail(page).getByRole('heading')).toHaveText(name);
  // Until the new account's rows are here, nothing on screen moves.
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(detail(page).getByRole('heading')).toHaveText(name);
  expect(new URL(page.url()).hash).toBe('#network');
  now = OTHER;
  await page.clock.runFor(31_000);
  await expect(first(page)).toHaveText('172.16.2.0/24');
  await expect(detail(page).getByRole('heading')).toHaveText('172.16.2.0/24');
  await expect(panel(page)).not.toContainText(GONE);
  expect(new URL(page.url()).hash).toBe('#network');
  // Only the account switch lets go: a network that leaves later is still said.
  await rows(page).first().click();
  now = [OTHER[0], OTHER[2]];
  await page.clock.runFor(31_000);
  await expect(rows(page)).toHaveCount(2);
  await expect(panel(page).locator('.ev-detail')).toContainText(GONE);
});

test('S2: a search that leaves the same first network still holds it through a refresh', async ({ page }) => {
  let now = SIXTEEN;
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: now }));
  await open(page);
  await find(page).fill('10.');
  now = SIXTEEN.map((s) => (s.id.endsWith('o40') ? { ...s, used: 254, util: 100 } : s));
  await page.clock.runFor(31_000);
  await expect(first(page)).toHaveText('10.40.0.0/24');
  await expect(detail(page).getByRole('heading')).toHaveText('10.30.0.0/24');
});

for (const link of [false, true]) test(`S4: one failed read of the networks loses nothing, and its return moves neither the page nor the focus, the network ${link ? 'from a link' : 'clicked'}`, async ({ page }) => {
  let failed = false;
  await page.setViewportSize({ width: 1280, height: 600 });
  await world(page, SIXTEEN);
  await page.clock.install({ time: FIXED_NOW });
  await serveNetworks(page, () => ({ subnets: SIXTEEN, failed }));
  await open(page, link ? '#network?subnet=0.0&sort=free%3Adesc&row=ipam%2Fsubnet%2Fo80' : '#network');
  if (!link) {
    await pickOption(panel(page).getByLabel('Sort by'), { label: 'Free addresses: most first' });
    await find(page).fill('0.0');
    await rows(page).filter({ hasText: '10.80.0.0' }).click();
  }
  await expect(detail(page).getByRole('heading')).toHaveText('10.80.0.0/24');
  const order = await rows(page).locator('.ev-name').allTextContents();
  expect(order[0]).toBe('10.10.0.0/24');
  await page.clock.runFor(1_000);
  failed = true;
  await page.clock.runFor(31_000);
  await expect(panel(page)).toContainText("Couldn't load Networks");
  // Somebody is typing in the lease search, with the list off the top.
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
  await expect(find(page)).toHaveValue('0.0');
  expect(await rows(page).locator('.ev-name').allTextContents()).toEqual(order);
  await expect(detail(page).getByRole('heading')).toHaveText('10.80.0.0/24');
});

test('S5: a view switch keeps the cloud comparison\'s filter, search and page, and an opened overlap', async ({ page }) => {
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
  await toView(page, 'Novice');
  await expect(page.locator('.net-folds')).toBeVisible();
  await fold(page, 'Overlapping ranges').click();
  await same();
  await toView(page, 'Advanced');
  await expect(page.locator('.net-folds')).toHaveCount(0);
  await same();
  // Another plan starts with none of it.
  await pickOption(cloud.getByLabel('Planned IP space'), 'b');
  await expect(cloud.getByLabel('Search networks')).toHaveValue('');
  await expect(cloud).toContainText('Page 1 of 3 · 250 networks');
});

test('S6: a view switch does not move the page when the row it was holding has left the page', async ({ page }) => {
  await world(page, MANY);
  await open(page);
  await rows(page).nth(12).click();
  await page.waitForTimeout(900);
  // The held row says it is no longer on the page, as a row does that the same change took away.
  await page.evaluate(() => {
    const row = document.querySelector('[data-ev-row][aria-current]')!;
    row.scrollIntoView({ block: 'center' });
    Object.defineProperty(row, 'isConnected', { get: () => false });
    const w = window as Window & { moved?: number };
    w.moved = 0;
    window.scrollBy = (() => { w.moved!++; }) as typeof window.scrollBy;
  });
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  // The mouse, because click() would scroll to the button and hold another row.
  const button = (await page.getByRole('button', { name: 'Novice', exact: true }).first().boundingBox())!;
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(page.locator('.net-folds')).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { moved?: number }).moved)).toBe(0);
});

test.describe('Novice, round 3', () => {
  test.use({ view: 'novice' });

  test('11: from a fresh Overview, any nearly full network and its free count are two clicks away', async ({ page }) => {
    await world(page, SIXTEEN.map((s) => (s.id.endsWith('o40') ? { ...s, used: 240, util: 94 } : s)));
    await page.route('**/api/item/network*', (r) => r.fulfill(json({ availability: 'ok', total: 1, limit: 50, offset: 0, rows: [{ id: 'ipam/subnet/o40', address: '10.40.0.0', cidr: 24, name: 'o40', space: 'ipam/ip_space/a', utilization: { total: '254', used: '240', free: '14', utilization: 94 } }] })));
    await page.goto('/');
    // The key numbers are folded for a Novice (step 15b); the list's own line names the networks.
    await page.getByRole('button', { name: /90% full or more/ }).first().click(); // 1
    await page.getByRole('link', { name: '10.40.0.0/24', exact: true }).click(); // 2
    await expect(page.locator('main h1')).toHaveText('10.40.0.0/24');
    await expect(page.locator('main')).toContainText('14 addresses left');
  });
});

test('K1: DHCP Leases still searches, filters by state, sorts by every heading, hides an empty column and says how many it shows', async ({ page }) => {
  await world(page, SIXTEEN);
  const leases = Array.from({ length: 160 }, (_, i) => ({ address: `10.5.0.${i + 1}`, hostname: `laptop-${String(160 - i).padStart(3, '0')}`, ends: new Date(Date.UTC(2027, 0, 1) + i * 3_600_000).toISOString(), hardware: `aa:00:00:00:00:${(i * 7 % 160).toString(16).padStart(2, '0')}`, state: i % 4 ? 'used' : 'expired' }));
  let now: object[] = leases;
  await page.route('**/api/csp/dhcp-leases*', (r) => r.fulfill(json({ status: 'ok', count: now.length, rows: now })));
  await open(page);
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
  await expect(lines).toHaveCount(150);
  await expect(card.getByRole('columnheader', { name: 'State', exact: true })).toBeVisible();
  await expect(card.getByRole('columnheader', { name: 'Hardware', exact: true })).toHaveCount(0);
});

test('K2: a typed network clears with the find box, and focus=subnets goes to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await world(page, SIXTEEN);
  await open(page, '#network?subnet=10.50.0.0');
  await expect(rows(page)).toHaveCount(1);
  await find(page).fill('');
  await expect(rows(page)).toHaveCount(16);
  await expect(page).toHaveURL(/#network$/);
  await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); });
  await expect(panel(page)).not.toBeInViewport();
  await page.evaluate(() => { location.hash = '#network?focus=subnets'; });
  await expect(panel(page).getByRole('heading', { name: 'Address use' })).toBeInViewport();
});

test('K3: the list sorts both ways by every one of its eight sorts', async ({ page }) => {
  // The orders name the networks by the second number of their address.
  await world(page, [
    net('a', '10.4.0.0', 240, { name: 'delta', site: 'Rome', cloud: 'GCP' }),
    net('b', '10.3.0.0', 900, { name: 'alpha', site: 'Oslo', cloud: 'Azure', total: 1022, util: 88 }),
    net('c', '10.2.0.0', 20, { name: 'charlie', site: 'Nice', cloud: 'AWS' }),
    net('d', '10.1.0.0', 100, { name: 'bravo', site: 'Turin', cloud: 'IBM' }),
  ]);
  await open(page);
  const ORDERS: [string, string][] = [
    ['Network use: fullest first', '4312'], ['Network use: emptiest first', '2134'],
    ['Status: most urgent first', '43'], ['Status: least urgent first', '..34'],
    ['Network: lowest first', '1234'], ['Network: highest first', '4321'],
    ['Name: A to Z', '3124'], ['Name: Z to A', '4213'],
    ['Site: A to Z', '2341'], ['Site: Z to A', '1432'],
    ['Cloud: A to Z', '2341'], ['Cloud: Z to A', '1432'],
    ['Used addresses: most first', '3412'], ['Used addresses: fewest first', '2143'],
    ['Free addresses: most first', '2134'], ['Free addresses: fewest first', '4312'],
  ];
  for (const [label, order] of ORDERS) {
    await pickOption(panel(page).getByLabel('Sort by'), { label });
    await expect.poll(async () => (await rows(page).locator('.ev-name').allTextContents()).map((t) => t[3]).join(''), label).toMatch(new RegExp(`^${order}`));
  }
});
