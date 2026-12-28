import { test, expect } from './fixtures';
import { everyPage, forward, next, range } from './pager';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { inBothThemes } from './theme-helpers';
import { nextStep, wizard, toDevice } from './wizard-helpers';
import type { Page } from '@playwright/test';

// The shared list beside one detail (components/EvidenceList.jsx) and the
// picture of which addresses are used, as first used on a site's page and a
// network's page (components/ItemPage.jsx). Every answer is made up here.
// Counting, finding and sorting are also pinned without a browser in
// ui/src/lib/evidenceRows.test.js and networkUse.test.js.

type Net = { id: string; address: string; cidr: number; name?: string; space: string; space_name: string; utilization?: unknown; tags?: Record<string, string> };
const SPACE = 'ipam/ip_space/baseline-1';
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const net = (id: string, address: string, utilization: unknown, more: Partial<Net> = {}): Net =>
  ({ id: `ipam/subnet/${id}`, address, cidr: 24, name: `net-${id}`, space: SPACE, space_name: 'Baseline Space', utilization, ...more });
const DALLAS = net('baseline-3', '10.30.0.0', { total: '254', used: '249', free: '5', utilization: 98 }, { name: 'Dallas' });

async function answer(page: Page, kind: string, reply: (u: URL) => unknown) {
  const asked: URL[] = [];
  await page.route(`**/api/item/${kind}?**`, (route) => {
    const u = new URL(route.request().url());
    asked.push(u);
    return route.fulfill(json(reply(u)));
  });
  return asked;
}
const ok = (rows: Net[], more = {}) => ({ availability: 'ok', rows, total: rows.length, limit: 50, offset: 0, ...more });

// 300 networks. Number 200 is the only one called Reykjavik; 7 has no reading; 9 is measured empty.
const MANY = Array.from({ length: 300 }, (_, i) => net(`m${i}`, `10.${100 + Math.floor(i / 250)}.${i % 250}.0`,
  i === 7 ? {} : { total: 254, used: i === 9 ? 0 : 250 - Math.floor(i / 2) }, { name: i === 200 ? 'Reykjavik' : `office-${i}` }));

const site = (page: Page) => page.locator('[data-item-page="site"]');
const rows = (page: Page) => site(page).locator('[data-ev-row]');
const count = (page: Page) => site(page).locator('[data-ev-count]');
const detail = (page: Page) => site(page).getByRole('region', { name: / details$/ });
const find = (page: Page) => site(page).getByRole('searchbox', { name: 'Find a network' });
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

let writes: string[] = [];
test.beforeEach(async ({ page }) => {
  writes = [];
  await installBaselineWorld(page);
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
});

async function openSite(page: Page, list: Net[] = MANY) {
  const asked = await answer(page, 'site', () => ok(list));
  await page.goto('/#dossier?kind=site&q=big-site');
  await expect(rows(page).first()).toBeVisible();
  return asked;
}

test('249 of 254 shows 98%, five left and one square for each address, at most 120px high', async ({ page }) => {
  await answer(page, 'network', () => ok([DALLAS]));
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/baseline-3');
  const item = page.locator('[data-item-page="network"]');
  // The name is the page title, in the top bar (UX round 4).
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('10.30.0.0/24');
  await expect(item.locator('.ev-tag')).toHaveText('Nearly full');
  await expect(item.locator('[data-addresses="known"]')).toContainText('5 addresses left');
  await expect(item.locator('[data-item-details]')).toContainText('98% full');
  // The site is its site tag, a link to the site's own page; none tagged here.
  await expect(item.locator('[data-item-details] div', { hasText: 'Site' }).locator('dd')).toHaveText('—');
  const squares = item.locator('.chart-address-squares');
  await expect(squares.locator('i')).toHaveCount(254);
  await expect(squares.locator('i[data-free]')).toHaveCount(5);
  expect((await squares.boundingBox())!.height).toBeLessThanOrEqual(120);
  await expect(item).toContainText('249 of 254 used');
  // A square is an amount: none of them claims to be one address.
  expect(await squares.locator('i[title], i[aria-label]').count()).toBe(0);
});

test('a network page names its site from the site tag, as a link to the site', async ({ page }) => {
  await answer(page, 'network', () => ok([{ ...DALLAS, tags: { site: 'baseline-site' } }]));
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/baseline-3');
  const site = page.locator('[data-item-page="network"] [data-item-details] div', { hasText: 'Site' }).getByRole('link', { name: 'baseline-site' });
  await expect(site).toHaveAttribute('href', /#dossier\?kind=site&q=baseline-site/);
  await expect(page.locator('[data-item-page="network"] [data-item-actions]')).toContainText('Reserve an IP');
  await expect(page.locator('[data-item-page="network"] [data-item-actions]')).toContainText('Add a DHCP range');
});

test('a /24 as the live server counts it, 256 sent as text, draws 256 squares at most 120px high; 257 draws the share bar', async ({ page }) => {
  let use: unknown;
  await answer(page, 'network', () => ok([{ ...DALLAS, utilization: use }]));
  const item = page.locator('[data-item-page="network"]');
  const squares = item.locator('.chart-address-squares');
  const cases = [
    [{ total: '256', used: '2', free: '254', utilization: 1 }, '254 addresses left', '2 of 256 used', 254],
    [{ total: 256, used: 251, free: 5, utilization: 98 }, '5 addresses left', '251 of 256 used', 5],
  ] as const;
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [i, [u, left, key, free]] of cases.entries()) {
      use = u;
      await page.goto(`/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/live-${width}-${i}`);
      await expect(item.locator('[data-addresses="known"]')).toContainText(left);
      await expect(item).toContainText(key);
      await expect(squares.locator('i')).toHaveCount(256);
      await expect(squares.locator('i[data-free]')).toHaveCount(free);
      expect((await squares.boundingBox())!.height).toBeLessThanOrEqual(120);
      // All of them are inside the picture, none cut off by its height.
      expect(await squares.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
      await expect(item.locator('.chart-share-track')).toHaveCount(0);
    }
  }
  use = { total: '257', used: '200', free: '57', utilization: 78 };
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/live-257');
  await expect(item).toContainText('200 of 257 used');
  await expect(item.locator('.chart-share-track')).toBeVisible();
  await expect(squares).toHaveCount(0);
});

test('above 256 addresses the share bar is drawn; unknown counts draw neither and never read as zero', async ({ page }) => {
  let use: unknown;
  await answer(page, 'network', () => ok([{ ...DALLAS, utilization: use }]));
  const item = page.locator('[data-item-page="network"]');
  const open = async (u: unknown, n: number) => {
    use = u;
    await page.goto(`/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/case-${n}`);
    await expect(item.locator('[data-addresses]')).toBeVisible();
  };
  await open({ total: 510, used: 200 }, 1);
  await expect(item.locator('.chart-share-track')).toBeVisible();
  await expect(item.locator('.chart-address-squares')).toHaveCount(0);
  await expect(item).toContainText('200 of 510 used');
  const bad = [{ utilization: 98 }, { total: 254 }, { total: 254, used: 300 }, { total: 254, used: 249, utilization: 40 }, {}];
  for (const [i, u] of bad.entries()) {
    await open(u, i + 2);
    await expect(item.locator('[data-addresses="unknown"]'), JSON.stringify(u)).toContainText('How many addresses are left: not known.');
    await expect(item.locator('.chart-address-squares, .chart-share-track')).toHaveCount(0);
    await expect(item).not.toContainText('addresses left');
  }
  await open({ total: 254, used: 0 }, 9);
  await expect(item.locator('[data-addresses="known"]')).toContainText('254 addresses left');
  await expect(item.locator('[data-item-details]')).toContainText('0% full');
});

test('300 networks: 12 to a page, find past row 150, sort over all of them, then the next page, with no new reads', async ({ page }) => {
  await openSite(page);
  await expect(count(page)).toHaveText('300');
  await expect(range(site(page))).toHaveText('1 to 12 of 300');
  await expect(rows(page)).toHaveCount(12);
  const asked: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/item')) asked.push(r.url()); });

  await find(page).fill('reykjavik');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.100.200.0/24']);
  await expect(count(page)).toHaveText('1 that match');
  await find(page).fill('10.101.49.');
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.101.49.0/24']);
  await find(page).fill('nothing like this');
  await expect(site(page)).toContainText('No match in the 300 loaded.');
  await site(page).getByRole('button', { name: 'Clear' }).click();
  await expect(count(page)).toHaveText('300');

  // The last network of all is first when the order is turned round; the empty one beats it, and the unread one is last.
  const sort = site(page).getByRole('combobox', { name: 'Sort by' });
  await sort.selectOption('use:asc');
  await expect(rows(page).locator('.ev-name').nth(0)).toHaveText('10.100.9.0/24');
  await expect(site(page).locator('[data-ev-said]')).toContainText('sorted by Network use, emptiest first');
  await find(page).fill('office-7');
  await expect(rows(page).locator('.ev-name').last()).toHaveText('10.100.7.0/24');
  await expect(rows(page).locator('.ev-number').last()).toHaveText('Not known');
  await sort.selectOption('use:desc');
  await expect(rows(page).locator('.ev-name').last()).toHaveText('10.100.7.0/24');
  await find(page).fill('');

  await next(site(page)).click();
  await expect(rows(page)).toHaveCount(12);
  await expect(range(site(page))).toHaveText('13 to 24 of 300');
  expect(asked).toEqual([]);
  expect(writes).toEqual([]);
});

test('the keyboard opens row 43, and both ways back return to it with the list as it was', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await openSite(page);
  await site(page).getByRole('combobox', { name: 'Sort by' }).selectOption('network:desc');
  await find(page).fill('office');
  // Row 43 is the seventh on the fourth page.
  await forward(site(page), 3);
  await rows(page).nth(5).focus();
  await page.keyboard.press('Tab');
  const row = rows(page).nth(6);
  await expect(row).toBeFocused();
  const name = (await row.locator('.ev-name').textContent())!;
  await page.keyboard.press('Enter');
  const heading = detail(page).getByRole('heading', { name });
  await expect(heading).toBeFocused();
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(site(page).locator('[data-ev-said]')).toContainText(`Showing ${name}`);

  const asLeft = async () => {
    await expect(range(site(page))).toHaveText('37 to 48 of 299 that match');
    await expect(find(page)).toHaveValue('office');
    await expect(site(page).getByRole('combobox', { name: 'Sort by' })).toHaveValue('network:desc');
    await expect(rows(page).nth(6).locator('.ev-name')).toHaveText(name);
    await expect(rows(page).nth(6)).toBeFocused();
    await expect(rows(page).nth(6)).toBeInViewport();
  };
  await page.keyboard.press('Shift+Tab');
  const back = detail(page).getByRole('button', { name: 'Back to the list' });
  await expect(back).toBeFocused();
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  await page.keyboard.press('Enter');
  await asLeft();
  expect(await rows(page).nth(6).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');

  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(100);
  await detail(page).getByRole('link', { name: 'Open network' }).press('Enter');
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await asLeft();
  expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThanOrEqual(4);
});

test('zoomed in, the detail is a full page, and Back and the browser\'s Back return to the row', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await openSite(page);
  await expect(detail(page)).toBeHidden();
  await expect(site(page).getByRole('combobox', { name: 'Sort by' })).toBeVisible();
  const row = rows(page).nth(11);
  await expect(row.locator('.ev-state')).toBeVisible();
  await expect(row.locator('.ev-number')).toContainText('free');
  await noSideways(page);
  for (const way of ['button', 'browser']) {
    await row.click();
    await expect(row).toBeHidden();
    await expect(detail(page).getByRole('heading', { level: 2 })).toBeFocused();
    await expect(detail(page).locator('.chart-address-squares i')).toHaveCount(254);
    await noSideways(page);
    if (way === 'button') await detail(page).getByRole('button', { name: 'Back to the list' }).click();
    else await page.goBack();
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(page).toHaveURL(/kind=site&q=big-site/);
  }
});

test('the same network in two IP spaces asks which one before showing any count', async ({ page }) => {
  const twins = [net('a', '10.30.0.0', { total: 254, used: 249 }), net('b', '10.30.0.0', { total: 254, used: 10 }, { space: 'ipam/ip_space/lab', space_name: 'Lab' })];
  const asked = await answer(page, 'network', (u) => ok(u.searchParams.get('id') ? twins.filter((t) => t.id === u.searchParams.get('id')) : twins));
  await page.goto('/#dossier?q=10.30.0.0/24');
  const item = page.locator('[data-item-page="network"]');
  await expect(item.locator('[data-item-chooser]').getByRole('link')).toHaveCount(2);
  await expect(item.locator('[data-addresses], [data-item-actions]')).toHaveCount(0);
  await item.getByRole('link', { name: /in Lab/ }).click();
  await expect(item.locator('[data-addresses="known"]')).toContainText('244 addresses left');
  await expect(item.locator('[data-item-details]')).toContainText('Lab');
  expect(asked.map((u) => [u.searchParams.get('q'), u.searchParams.get('space'), u.searchParams.get('id')])).toEqual([
    ['10.30.0.0/24', null, null], ['10.30.0.0/24', 'Lab', 'ipam/subnet/b']]);
  await page.goBack();
  await expect(item.getByRole('link', { name: /in Lab/ })).toBeFocused();
});

test('checking, empty, refused and failed each say so, and a failed refresh keeps the last numbers with their age', async ({ page }) => {
  const item = page.locator('[data-item-page="network"]');
  let reply: unknown = { availability: 'error', reason: 'Infoblox did not answer. Try again in a moment.', rows: [] };
  let hold: Promise<void> | null = null;
  await page.route('**/api/item/network?**', async (route) => { await hold; await route.fulfill(json(reply)); });

  let release = () => {};
  hold = new Promise((r) => { release = r; });
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/baseline-3');
  await expect(item.getByRole('status', { name: 'Checking 10.30.0.0/24' })).toBeVisible();
  release(); hold = null;
  await expect(item).toContainText('Infoblox did not answer');
  await expect(item.locator('[data-addresses]')).toHaveCount(0);

  reply = ok([DALLAS]);
  await item.getByRole('button', { name: /try again|retry/i }).click();
  await expect(item.locator('[data-addresses="known"]')).toContainText('5 addresses left');

  reply = { availability: 'error', reason: 'Infoblox did not answer. Try again in a moment.', rows: [] };
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect(item.locator('[data-item-stale]')).toContainText(/Couldn't refresh\. These numbers are from today, \d/);
  await expect(item.locator('[data-addresses="known"]')).toContainText('5 addresses left');

  reply = { availability: 'error', reason: "the account\'s API rejected these credentials — sign in again and retry", rows: [] };
  await page.goto('/#dossier?kind=network&q=10.31.0.0/24');
  await expect(item.locator('[data-failure-reason]')).toContainText('rejected these credentials');
  reply = ok([]);
  await page.goto('/#dossier?kind=network&q=10.32.0.0/24');
  await expect(item).toContainText('No network called 10.32.0.0/24 was found in Infoblox.');
});

test('a late answer for another network never replaces the one on screen', async ({ page }) => {
  let release = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  await page.route('**/api/item/network?**', async (route) => {
    const late = new URL(route.request().url()).searchParams.get('q') === '10.30.0.0/24';
    if (late) await slow;
    await route.fulfill(json(ok([late ? DALLAS : net('b', '10.40.0.0', { total: 254, used: 54 })]))).catch(() => {});
  });
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24');
  await page.evaluate(() => { location.hash = '#dossier?kind=network&q=10.40.0.0/24'; });
  const item = page.locator('[data-item-page="network"]');
  await expect(item.locator('[data-addresses="known"]')).toContainText('200 addresses left');
  release();
  await page.waitForTimeout(300);
  // The name is the page title, in the top bar (UX round 4).
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('10.40.0.0/24');
  await expect(item.locator('[data-addresses="known"]')).toContainText('200 addresses left');
});

test('a list cut short says how many are loaded; a failed next page keeps the rows, and the next try asks from the right place', async ({ page }) => {
  let fail = true;
  const asked = await answer(page, 'site', (u) => {
    const off = Number(u.searchParams.get('offset') || 0);
    if (off && fail) { fail = false; return { availability: 'error', reason: 'Infoblox did not answer. Try again in a moment.' }; }
    return { availability: 'ok', rows: MANY.slice(off, off + 50), total: 120, limit: 50, offset: off };
  });
  await page.goto('/#dossier?kind=site&q=big-site');
  await expect(count(page)).toHaveText('50 loaded, 120 in all');
  await expect(site(page)).toContainText('50 of 120 are loaded. Find and sort use only what is loaded.');
  await site(page).getByRole('button', { name: 'Load more' }).click();
  await expect(site(page)).toContainText('Infoblox did not answer');
  await expect(rows(page)).toHaveCount(12);
  await site(page).getByRole('button', { name: 'Load more' }).click();
  await expect(count(page)).toHaveText('100 loaded, 120 in all');
  expect(asked.map((u) => u.searchParams.get('offset'))).toEqual([null, '50', '50']);
});

for (const writable of [true, false]) test(`looking sends no change, and Reserve opens the same job, on ${writable ? 'a writable' : 'a look-only'} account`, async ({ page }) => {
  if (!writable) await page.route('**/api/vault/write-target*', (route) => route.fulfill(json({ known: true, tenant: 'lab/-', label: 'Lab', writable: false })));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets: [{ id: DALLAS.id, address: '10.30.0.0', cidr: 24, name: 'Dallas', utilization: { free: 5 } }] })));
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/selfservice/allocate', (r) => {
    posts.push(r.request().postDataJSON());
    return r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.30.0.250' }] }));
  });
  await openSite(page, [DALLAS, net('b', '10.40.0.0', { total: 254, used: 225 })]);
  await rows(page).nth(1).click();
  await rows(page).nth(0).click();
  await expect(detail(page)).toContainText('98% full');
  await expect(detail(page)).toContainText('5 addresses left');
  expect(writes).toEqual([]);
  await expect(detail(page).getByRole('link', { name: 'Open network' })).toBeVisible();
  await expect(detail(page).getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', '#automate?job=edit&type=subnet&id=ipam%2Fsubnet%2Fbaseline-3&q=10.30.0.0');
  await detail(page).getByRole('link', { name: 'Reserve an IP', exact: true }).click();
  await expect(page).toHaveURL(/#automate\?job=ip&space=ipam%2Fip_space%2Fbaseline-1&subnet=ipam%2Fsubnet%2Fbaseline-3&network=10\.30\.0\.0%2F24$/);
  expect(writes).toEqual([]);
  await toDevice(wizard(page));
  await nextStep(wizard(page), 3, 'Check what will be made');
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  expect(posts[0]).toMatchObject({ dry: true, subnet_id: 'ipam/subnet/baseline-3' });
  expect(posts.filter((p) => p.dry !== true)).toEqual([]);
});

test('a site name has its own menu, by pointer and by keyboard: Open and Copy', async ({ page }) => {
  await page.goto('/#network');
  await page.getByLabel('Filter networks').fill('10.10');
  await page.locator('.quick-nets tr[data-list-row]').click();
  const link = page.locator('.quick-nets .group-details').locator('a[data-item-link="site"]');
  await link.click({ button: 'right' });
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items).toHaveText(['Open', 'Copy']);
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#dossier\?kind=site&q=baseline-site/);
});

// ---------- the nine findings of the review of 275c8c49 ----------

test('zoomed in, a reload opens the same network again, and the list when that network is gone', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  let list = MANY;
  await answer(page, 'site', () => ok(list));
  await page.goto('/#dossier?kind=site&q=big-site');
  await forward(site(page), 2);
  const name = (await rows(page).nth(6).locator('.ev-name').textContent())!;
  const id = (await rows(page).nth(6).getAttribute('data-ev-row'))!;
  await rows(page).nth(6).click();
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText(name);

  await page.reload();
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText(name);
  await expect(detail(page).getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', new RegExp(`id=${encodeURIComponent(id)}&`));
  // The way back is to its row, though a reload starts at the first page.
  await detail(page).getByRole('button', { name: 'Back to the list' }).click();
  await expect(rows(page).nth(6)).toBeFocused();

  await rows(page).nth(6).click();
  await expect(detail(page)).toBeVisible();
  list = MANY.filter((r) => r.id !== id);
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  await expect(detail(page)).toBeHidden();
});

test('when the Infoblox account changes, nothing of the old one stays, and a page still on its way is ignored', async ({ page }) => {
  let reply: (off: number) => unknown = (off) => ({ availability: 'ok', rows: MANY.slice(off, off + 50), total: 120, limit: 50, offset: off });
  let hold: Promise<void> | null = null;
  await page.route('**/api/item/site?**', async (route) => {
    const off = Number(new URL(route.request().url()).searchParams.get('offset') || 0);
    const body = json(reply(off));
    if (off === 100) await hold;
    await route.fulfill(body).catch(() => {});
  });
  await page.goto('/#dossier?kind=site&q=big-site');
  await site(page).getByRole('button', { name: 'Load more' }).click();
  await expect(count(page)).toHaveText('100 loaded, 120 in all');
  let release = () => {};
  hold = new Promise((r) => { release = r; });
  await site(page).getByRole('button', { name: 'Load more' }).click();

  reply = () => ({ availability: 'error', reason: 'Infoblox did not answer. Try again in a moment.', rows: [] });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  const old = site(page).locator('[data-ev-row], [data-item-actions], [data-addresses], a[href*="ipam"]');
  await expect(old).toHaveCount(0);
  release();
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect(site(page)).toContainText('Infoblox did not answer');
  await page.waitForTimeout(300);
  await expect(old).toHaveCount(0);

  reply = () => ok([net('theirs', '10.77.0.0', { total: 254, used: 4 })]);
  await site(page).getByRole('button', { name: /try again/i }).click();
  await expect(rows(page).locator('.ev-name')).toHaveText(['10.77.0.0/24']);
});

test('zoomed in, the same network in two IP spaces shows which is which, and one space is not repeated', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  let list = [DALLAS, { ...DALLAS, id: 'ipam/subnet/lab', space: 'ipam/ip_space/lab', space_name: 'Lab' }];
  await answer(page, 'site', () => ok(list));
  await page.goto('/#dossier?kind=site&q=big-site');
  await expect(rows(page).getByText('Nearly full · Baseline Space')).toBeVisible();
  await expect(rows(page).getByText('Nearly full · Lab')).toBeVisible();
  if (process.env.LOOK07_SHOTS) await page.screenshot({ path: `${process.env.LOOK07_SHOTS}/two-spaces-720-light.png`, fullPage: true });
  await noSideways(page);
  list = [DALLAS];
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).not.toContainText('Baseline Space');
});

test('a network Infoblox does not count says Not known, never 0% full or Room available', async ({ page }) => {
  const v6 = net('v6', '2001:db8::', { total: '0', used: '0', free: '0', utilization: 0 }, { cidr: 64 });
  await openSite(page, [v6, net('odd', '10.40.0.0', { total: 254, used: 10, utilization: 98 })]);
  for (const i of [0, 1]) {
    await expect(rows(page).nth(i).locator('.ev-number')).toHaveText('Not known');
    await rows(page).nth(i).click();
    await expect(detail(page).locator('.ev-tag')).toHaveText('Not known');
    await expect(detail(page).locator('.ev-tag')).toHaveAttribute('data-tone', 'neutral');
    await expect(detail(page).locator('[data-item-details]')).not.toContainText('%');
  }
});

for (const [kind, none] of [['network', /was found in Infoblox/], ['site', /No networks carry/]] as const) test(`a failed refresh of a ${kind} is shown with its reason: after none found, after a good read, and when refused`, async ({ page }) => {
  let reply: unknown = ok([]);
  await page.route(`**/api/item/${kind}?**`, (route) => route.fulfill(json(reply)));
  // The button rests for 5 seconds after each use; the page's clock skips over that.
  await page.clock.install({ time: FIXED_NOW });
  const refresh = page.getByRole('button', { name: 'Refresh now' }).first();
  const rested = async () => { await page.clock.runFor(5000); await expect(refresh).toBeEnabled(); };
  const down = { availability: 'error', status: 502, reason: 'Infoblox did not answer. Try again in a moment.', rows: [] };
  const refused = { availability: 'error', status: 403, reason: "the account\'s API rejected these credentials — sign in again and retry", rows: [] };
  const item = page.locator(`[data-item-page="${kind}"]`);
  reply = ok([]);
  await page.goto(`/#dossier?kind=${kind}&q=10.30.0.0/24`);
  await expect(item).toContainText(none);
  reply = down;
  await rested();
  await refresh.click();
  await expect(item.locator('[data-failure-reason]')).toContainText('Infoblox did not answer');
  await expect(item).not.toContainText(none);

  reply = ok([DALLAS]);
  await item.getByRole('button', { name: 'Try again' }).click();
  await expect(item.locator('[data-addresses="known"]')).toBeVisible();
  reply = refused;
  await rested();
  await refresh.click();
  await expect(item.locator('[data-item-stale]')).toContainText(/These numbers are from today, .*rejected these credentials/);
  await expect(item.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(item.locator('[data-addresses="known"]')).toBeVisible();

  reply = down;
  await rested();
  await refresh.click();
  await expect(item.locator('[data-item-stale]')).toContainText('Infoblox did not answer');
  reply = ok([DALLAS]);
  await item.getByRole('button', { name: 'Try again' }).click();
  await expect(item.locator('[data-item-stale]')).toHaveCount(0);
});

test('after Load more, a refresh repeats no row and gives each one the time it was itself read', async ({ page }) => {
  let list = MANY.slice(0, 60);
  const asked = await answer(page, 'site', (u) => {
    const off = Number(u.searchParams.get('offset') || 0);
    return { availability: 'ok', rows: list.slice(off, off + 50), total: list.length, limit: 50, offset: off };
  });
  const at = (t: string) => page.clock.setFixedTime(new Date(`2026-01-01T${t}:00Z`));
  await page.goto('/#dossier?kind=site&q=big-site');
  await expect(count(page)).toHaveText('50 loaded, 60 in all');
  const read = async (name: string) => {
    await find(page).fill(name);
    await expect(rows(page)).toHaveCount(1);
    await rows(page).click();
    return (await detail(page).locator('[data-item-details] div', { hasText: 'Last checked' }).locator('dd').textContent())!;
  };
  const first = await read('office-12');
  await at('12:05');
  await site(page).getByRole('button', { name: 'Load more' }).click();
  await expect(count(page)).toContainText('that match');
  const second = await read('office-55');
  expect(second).not.toBe(first);

  // A new network arrives at the top, so the last of the first page moves to the second.
  list = [net('new', '10.9.9.0', { total: 254, used: 254 }, { name: 'newest' }), ...list];
  await at('12:10');
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  const third = await read('newest');
  expect(new Set([first, second, third]).size).toBe(3);
  expect(await read('office-12')).toBe(third);
  expect(await read('office-55')).toBe(second);
  expect(await read('office-49')).toBe(first);
  await find(page).fill('');
  await site(page).getByRole('button', { name: 'Load more' }).click();
  await expect(count(page)).toHaveText('61');
  expect(asked.map((u) => u.searchParams.get('offset'))).toEqual([null, '50', null, '60']);
  const ids: (string | null)[] = [];
  await everyPage(site(page), async () => { ids.push(...await rows(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-ev-row')))); });
  expect(ids).toHaveLength(61);
  expect(new Set(ids).size).toBe(61);
});

test('Enter on the row already shown moves to its detail at once, and typing in Find keeps the focus', async ({ page }) => {
  await openSite(page);
  const heading = detail(page).getByRole('heading', { level: 2 });
  // Twice with no Back between them: the second changes nothing but the focus.
  for (let i = 0; i < 2; i++) {
    await rows(page).first().focus();
    await page.keyboard.press('Enter');
    await expect.soft(heading).toBeFocused();
  }
  await find(page).focus();
  await page.keyboard.type('office');
  await expect(find(page)).toBeFocused();
  await expect(find(page)).toHaveValue('office');
});

// 60 networks, 50 to a page.
async function openSixty(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await answer(page, 'site', (u) => {
    const off = Number(u.searchParams.get('offset') || 0);
    return { availability: 'ok', rows: MANY.slice(off, Math.min(60, off + 50)), total: 60, limit: 50, offset: off };
  });
  await page.goto('/#dossier?kind=site&q=big-site');
  await expect(rows(page).first()).toBeVisible();
}

test('Clear hands the focus to Find, and Next keeps it to the last page, reading the rest on the way', async ({ page }) => {
  await openSixty(page);
  await find(page).fill('nothing like this');
  await site(page).getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(12);
  await expect(find(page)).toBeFocused();
  await expect(range(site(page))).toHaveText('1 to 12 of 50 loaded, 60 in all');
  await next(site(page)).focus();
  for (const says of ['13 to 24', '25 to 36', '37 to 48', '49 to 60']) {
    await page.keyboard.press('Enter');
    await expect(range(site(page))).toContainText(says);
    await expect(next(site(page))).toBeFocused();
  }
  await expect(range(site(page))).toHaveText('49 to 60 of 60');
  await expect(rows(page)).toHaveCount(12);
  await expect(next(site(page))).toBeDisabled();
  await expect(site(page).getByRole('button', { name: 'Load more' })).toHaveCount(0);
});

test('the last Load more hands the focus to the first new row', async ({ page }) => {
  await openSixty(page);
  // Emptiest first: the measured zero, then the ten new ones.
  await site(page).getByRole('combobox', { name: 'Sort by' }).selectOption('use:asc');
  await site(page).getByRole('button', { name: 'Load more' }).focus();
  await page.keyboard.press('Enter');
  await expect(site(page).getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await expect(rows(page).nth(1)).toBeFocused();
  expect(Number((await rows(page).nth(1).getAttribute('data-ev-row'))!.split('/m')[1])).toBeGreaterThanOrEqual(50);
});

test('Back from another page with no row picked returns to the row whose detail was shown', async ({ page }) => {
  await openSixty(page);
  await expect(rows(page).first()).toHaveAttribute('aria-current', 'true');
  await detail(page).getByRole('link', { name: 'Open network' }).press('Enter');
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  await page.goBack();
  await expect(rows(page).first()).toBeFocused();
});

test('zoomed in, following a link out of a detail never shows the list again on the way', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await openSite(page);
  await rows(page).nth(11).click();
  await expect(detail(page).getByRole('heading', { level: 2 })).toBeFocused();
  await page.evaluate(() => {
    const w = window as unknown as { flashes: string[] };
    w.flashes = [];
    const ev = document.querySelector('[data-evidence]')!;
    new MutationObserver(() => { if (!ev.hasAttribute('data-open')) w.flashes.push('the list came back'); }).observe(ev, { attributes: true });
    const list = ev.querySelector('.ev-list')!;
    list.addEventListener('focusin', () => w.flashes.push('a row took the focus'));
  });
  await detail(page).getByRole('link', { name: 'Open network' }).click();
  await expect(page.locator('[data-item-page="network"]')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { flashes: string[] }).flashes)).toEqual([]);
  // Back is still Back: the detail, then the list on its row.
  await page.goBack();
  await expect(detail(page).getByRole('heading', { level: 2 })).toBeFocused();
  await page.goBack();
  await expect(rows(page).nth(11)).toBeFocused();
});

const LONG = 'fd00:aaaa:bbbb:cccc:dddd:eeee:ffff:'.repeat(5) + 'the-end';
for (const width of [1440, 1024]) test(`long names at ${width}: two lines, the middle cut, all of it on focus, and the numbers stay in line`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await openSite(page, [net('long', LONG, { total: 254, used: 250 }), DALLAS, net('b', '10.40.0.0', { total: 254, used: 25 })]);
  const long = rows(page).filter({ hasText: 'the-end' });
  const name = long.locator('.ev-name');
  await expect(name).toHaveText(/^fd00.*….*the-end\/24$/);
  expect(await name.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(2.05);
  await expect(long).toHaveAccessibleName(new RegExp(`${LONG}/24`));
  await long.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(long.locator('.ev-full')).toBeVisible();
  await expect(long.locator('.ev-full')).toHaveText(`${LONG}/24`);
  const ends = await rows(page).locator('.ev-number').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)));
  expect(new Set(ends).size).toBe(1);
  await noSideways(page);
  await long.click();
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText(`${LONG}/24`);
  await noSideways(page);
});

// Words against what is really painted behind them.
const CONTRAST = `(() => {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 1) return c; } return [255, 255, 255, 1]; };
  return [...document.querySelectorAll('[data-item-page] *')].filter((el) => !el.closest('.sr-only, svg') && el.getBoundingClientRect().width > 2 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((el) => {
    const [lo, hi] = [lum(rgba(getComputedStyle(el).color)), lum(behind(el))].sort((a, b) => a - b);
    return { text: el.textContent.trim().slice(0, 30), ratio: (hi + 0.05) / (lo + 0.05) };
  });
})()`;
const SIX = [DALLAS, ...[['10.40.0.0', 225, 'Seattle'], ['10.20.0.0', 215, 'Boston'], ['10.50.0.0', 204, 'Austin'], ['10.80.0.0', 175, 'Chicago'], ['10.10.0.0', 25, 'Phoenix']]
  .map(([address, used, name]) => net(String(name), String(address), { total: 254, used }, { name: String(name) }))];

for (const width of [1440, 1024, 720]) test(`${width}px in light and dark: the list, its detail and a network's page fit and stay readable`, async ({ page }) => {
  // 720 is a 1440 screen at 200% zoom.
  await page.setViewportSize({ width, height: 900 });
  await answer(page, 'network', () => ok([DALLAS]));
  await openSite(page, SIX);
  const check = (name: string) => inBothThemes(page, async (theme) => {
    if (process.env.LOOK07_SHOTS) await page.screenshot({ path: `${process.env.LOOK07_SHOTS}/${name}-${width}-${theme}.png`, fullPage: true });
    await noSideways(page);
    const words = (await page.evaluate(CONTRAST)) as { text: string; ratio: number }[];
    expect(words.length).toBeGreaterThan(5);
    expect(words.filter((w) => w.ratio < 4.5), `${name} in ${theme}`).toEqual([]);
  });
  await check('site');
  if (width > 740) {
    const list = (await site(page).locator('.ev-list').boundingBox())!;
    const side = (await detail(page).boundingBox())!;
    expect(side.x).toBeGreaterThanOrEqual(list.x + list.width - 1);
    expect(list.width).toBeGreaterThan(side.width);
    await expect(detail(page).locator('.chart-address-squares')).toBeVisible();
  }
  if (width <= 740) {
    await rows(page).first().click();
    await expect(detail(page).locator('.chart-address-squares')).toBeVisible();
    await check('site-detail');
  }
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/baseline-3');
  await expect(page.locator('[data-item-page="network"] .chart-address-squares')).toBeVisible();
  await check('network');
  // The same page with the counts the live server sends for a /24.
  await answer(page, 'network', () => ok([{ ...DALLAS, utilization: { total: '256', used: '251', free: '5', utilization: 98 } }]));
  await page.goto('/#dossier?kind=network&q=10.30.0.0/24&id=ipam/subnet/live');
  await expect(page.locator('[data-item-page="network"] .chart-address-squares i')).toHaveCount(256);
  await check('network-256');
});
