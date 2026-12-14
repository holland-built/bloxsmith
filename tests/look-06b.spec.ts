import fs from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, openMenuGroup } from './page-fixtures';
import { inBothThemes } from './theme-helpers';
import { startJob } from './wizard-helpers';

// Step 6b of the new look: the frame around every page. Two header rows, the
// slimmer dark menu with Help and Settings at its foot, the phone's dark drawer
// and the bigger page titles. The number on each test is its check in checks-6b.md.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const header = (page: Page) => page.getByRole('banner');
const rail = (page: Page) => page.locator('.frame-rail');
const purpose = (page: Page, name: 'My real network' | 'Demos and practice') => header(page).getByRole('group', { name: 'What this Bloxsmith is for' }).getByRole('button', { name, exact: true });
const view = (page: Page, name: 'Novice' | 'Advanced') => header(page).getByRole('button', { name, exact: true });
const menuButton = (page: Page) => page.locator('header button[data-menu]');
const menu = (page: Page) => page.getByRole('menu', { name: 'All pages' });
const foot = (page: Page) => page.locator('.frame-menu-foot');
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const SIZES = [[1440, 900], [1000, 900], [390, 844]] as const;
const LONG = 'Infoblox Professional Services EMEA Sandbox and Regional Testing';

type World = { writable?: boolean; tenant?: string; label?: string; groups?: Record<string, boolean>; failed?: boolean; two?: boolean };
async function world(page: Page, w: World = {}) {
  const session = await installBaselineWorld(page);
  const label = w.label ?? 'Baseline Tenant';
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'baseline-tenant',
    tenants: [{ id: 'baseline-tenant', label }, ...(w.two ? [{ id: 'second', label: 'Second account' }] : [])], groups: { product: true, health: true, demo: true, ...w.groups } }));
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: w.tenant ?? 'baseline-tenant/-', label, writable: w.writable ?? false }));
  if (w.failed) await page.route('**/api/data*', (r) => json(r, { subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: { degraded: true }, _meta: { subnets: 'error', hosts: 'error', leases: 'error' } }));
  const writes: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return { session, writes };
}

// ---------- 13: the measurements ----------

for (const [width, height] of SIZES) test(`13: ${width}px: two header rows, the menu's width, the title's size, and every part in its row`, async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width, height });
  await page.goto('/#network');
  const phone = width < 768;
  await expect(header(page).locator('[data-write]')).toHaveText('Look only');
  await expect(page.locator('main h1')).toHaveCSS('font-size', width > 1160 ? '33px' : phone ? '26px' : '32px');
  const upper = phone ? ['.frame-phone-logo', '.frame-menu-btn', '.frame-phone-search', '[aria-label="Settings"]', '.frame-view', '[data-theme-toggle]']
    : ['.frame-search', '.frame-ask', '.frame-view', '[data-theme-toggle]', '[aria-label="Settings"]'];
  const lower = phone ? ['[data-purpose="network"]', '[data-purpose="demo"]'] : ['[data-purpose="network"]', '[data-purpose="demo"]', '.frame-conn', '[data-write]', '[data-last-read]', '.frame-refresh select', '[aria-label="Refresh now"]'];
  const at = async (list: string[]) => { const out: { x: number; y: number; right: number }[] = []; for (const s of list) { const b = await box(page, `header ${s}`); out.push({ x: b.x, y: b.y + b.height / 2, right: b.x + b.width }); } return out; };
  const [top, low] = [await at(upper), await at(lower)];
  for (const row of [top, low]) for (let i = 1; i < row.length; i++) {
    expect(row[i].x, 'left to right, none on top of another').toBeGreaterThanOrEqual(row[i - 1].right - 1);
    expect(Math.abs(row[i].y - row[0].y), 'on one line').toBeLessThanOrEqual(3);
  }
  expect(low[0].y, 'the purposes are on the row below').toBeGreaterThan(top[0].y + 30);
  if (phone) {
    await expect(rail(page)).toBeHidden();
    const [name, words] = await at(['.frame-conn', '[data-write]']);
    expect(Math.abs(name.y - words.y)).toBeLessThanOrEqual(3);
    expect(name.y).toBeGreaterThan(low[0].y + 20);
  } else {
    expect((await box(page, '.frame-rail')).width).toBe(width > 1160 ? 232 : 195);
    for (const name of await rail(page).locator('.menu-group-link').all()) expect((await name.boundingBox())!.height, 'a group name is on one line').toBeLessThan(45);
    const [search, title] = [await box(page, '.frame-search'), await box(page, 'main h1')];
    expect(Math.abs(search.x - title.x), 'the header and the page start on one line').toBeLessThanOrEqual(1);
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test('13: on a very wide window the page stops at 1600px', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto('/#network');
  await expect(page.locator('main h1')).toBeVisible();
  expect(await box(page, 'main')).toMatchObject({ x: 232, width: 1600 });
});

// Every word of the frame against what is behind it.
const lowContrast = (page: Page) => page.evaluate(() => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: string) => rgb(c).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
  const words = [...document.querySelectorAll('.frame-top *, .frame-rail *')].filter((n) => n.getClientRects().length && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()));
  return { seen: words.length, bad: words.map((node) => {
    let back: Element | null = node;
    while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement;
    const [lo, hi] = [lum(getComputedStyle(node).color), lum(back ? getComputedStyle(back).backgroundColor : '#fff')].sort((a, b) => a - b);
    return { text: node.textContent, ratio: (hi + 0.05) / (lo + 0.05), cut: node.scrollWidth - node.clientWidth > 1 && getComputedStyle(node).display !== 'inline' && !node.classList.contains('sr-only') };
  }).filter((x) => x.ratio < 4.5 || x.cut) };
});

const SHOTS = process.env.LOOK06B_SHOTS;
for (const [width, height] of [...SIZES, [720, 450], [320, 640]] as const) {
  test(`13: ${width}x${height} in light and dark: the frame fits and its words can be read, in both views`, async ({ page }) => {
    test.setTimeout(120_000);
    await world(page);
    await page.setViewportSize({ width, height }); // 720 by 450 is 1440 by 900 at 200% zoom
    const shot = async (name: string, theme: string) => { if (SHOTS) fs.writeFileSync(`${SHOTS}/${name}-${width}-${theme}.png`, await page.screenshot()); };
    for (const name of ['Novice', 'Advanced'] as const) for (const id of ['overview', 'demos', 'network']) {
      await page.goto(`/#${id}`);
      await view(page, name).click();
      await expect(page.locator('main h1').first()).toBeVisible();
      if (width >= 768) await expect(rail(page).locator(name === 'Novice' ? '.novice-link' : '.menu-group').first()).toBeVisible();
      await expect(header(page).locator('[data-write]')).toHaveText('Look only');
      if (width >= 768) await expect(header(page).locator('[data-last-read]')).toContainText('Updated');
      await inBothThemes(page, async (theme) => {
        expect(await sideways(page)).toBeLessThanOrEqual(0);
        const read = await lowContrast(page);
        expect(read.seen).toBeGreaterThan(5);
        expect(read.bad, `${name} ${id} in ${theme}`).toEqual([]);
        await shot(`${id}-${name.toLowerCase()}`, theme);
      });
      if (width >= 768 || id !== 'demos') continue;
      await menuButton(page).click();
      await expect(menu(page)).toHaveClass(/astryx-dropdown-menu/);
      await inBothThemes(page, async (theme) => {
        expect((await lowContrast(page)).bad, `${name} menu in ${theme}`).toEqual([]);
        await shot(`menu-${name.toLowerCase()}`, theme);
      });
      await page.keyboard.press('Escape');
    }
  });
}

test('13: the theme on Auto still follows the computer, in the header too', async ({ page }) => {
  await world(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#overview');
  await expect(page.locator('.frame-top')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.frame-top')).toHaveCSS('background-color', 'rgb(16, 24, 21)');
  await expect(rail(page)).toHaveCSS('background-color', 'rgb(11, 25, 21)');
});

// ---------- 4: purpose and view ----------

// At 1000px the header and Settings hold the same controls as at 1440.
const [WIDE, , PHONE] = SIZES;
for (const [width, height] of [WIDE, PHONE]) test(`4: ${width}px: switching purpose and view on a filled form keeps it, sends no change, and agrees with Settings`, async ({ page }) => {
  const { writes } = await world(page);
  await page.route('**/api/demo-data', (r) => json(r, { known: true, exists: false }));
  await page.setViewportSize({ width, height });
  const job = await startJob(page, 'network');
  const where = () => page.evaluate(() => [location.hash, history.length]);
  const [before, step] = [await where(), await job.locator('.wizard-count strong').innerText()];
  await expect(purpose(page, 'My real network')).toHaveAttribute('aria-pressed', 'true');
  await purpose(page, 'Demos and practice').click();
  await expect(purpose(page, 'Demos and practice')).toHaveAttribute('aria-pressed', 'true');
  await expect(purpose(page, 'My real network')).toHaveAttribute('aria-pressed', 'false');
  // The two choices are apart: one leaves the other alone.
  await expect(view(page, 'Advanced')).toHaveAttribute('aria-pressed', 'true');
  await view(page, 'Novice').click();
  await expect(purpose(page, 'Demos and practice')).toHaveAttribute('aria-pressed', 'true');
  expect(await where()).toEqual(before);
  await expect(job.locator('.wizard-count strong')).toHaveText(step);
  // The live account and its permission stay in view.
  await expect(header(page).locator('.frame-conn')).toContainText('Baseline Tenant');
  await expect(header(page).locator('[data-write]')).toHaveText('Look only');
  await page.reload();
  await expect(purpose(page, 'Demos and practice')).toHaveAttribute('aria-pressed', 'true');
  await header(page).getByRole('button', { name: 'Settings', exact: true }).click();
  await settings(page).getByRole('button', { name: "What it's for" }).click();
  await expect(settings(page).getByRole('radio', { name: 'Demos and practice' })).toBeChecked();
  await settings(page).locator('label').filter({ hasText: 'My real network' }).click();
  await page.keyboard.press('Escape');
  await expect(purpose(page, 'My real network')).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toEqual([]);
});

test('4: with Demo switched off there is no choice to make, and a saved one does not show', async ({ page }) => {
  await world(page, { groups: { demo: false } });
  await page.addInitScript(() => localStorage.setItem('purpose', 'demo'));
  await page.goto('/#overview');
  await expect(header(page).locator('[data-purpose-switch]')).toHaveText('My real network');
  await expect(header(page).getByRole('button', { name: 'Demos and practice' })).toHaveCount(0);
});

test('4: a click on a purpose leaves the cursor in the box being typed in', async ({ page }) => {
  await world(page);
  await page.goto('/#network');
  const search = page.locator('[data-onebox]');
  await search.fill('printer');
  await purpose(page, 'Demos and practice').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('printer');
});

// ---------- 6: crowding ----------

for (const [width, height] of SIZES) test(`6: ${width}px: a long name, a switched account, a failed read and a failed update are all read in full`, async ({ page }) => {
  await world(page, { label: LONG, tenant: 'baseline-tenant/acct-2', writable: true, failed: true });
  const why = 'The download was cut short. Nothing was installed.';
  await page.route('**/api/update/check*', (r) => json(r, { url: '', selfUpdate: true, checkDisabled: false, available: true, current: 'v3.80.8', latest: 'v3.81.0' }));
  await page.route('**/api/update/apply', (r) => json(r, { error: why }, 500));
  await page.setViewportSize({ width, height });
  await page.goto('/#overview');
  const openUpdates = async () => {
    await header(page).getByRole('button', { name: 'Settings', exact: true }).click();
    await settings(page).getByRole('button', { name: 'Updates', exact: true }).click();
  };
  await openUpdates();
  await settings(page).getByRole('button', { name: 'Install v3.81.0 and restart' }).click();
  await expect(settings(page)).toContainText(why);
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0); // Off the page, so none of its own tips is open.
  for (const [part, words] of [['.frame-conn-body > span:first-child', LONG], ['[data-state]', "Networks, hosts, and address leases didn't load"], ['[data-write]', 'Changes allowed in another account']]) {
    const el = header(page).locator(part);
    await expect(el).toHaveText(words);
    const seen = await el.evaluate((n) => {
      const all = [...n.getClientRects()];
      return { cut: n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline', inside: all.every((r) => r.left >= 0 && r.right <= innerWidth),
        covered: all.some((r) => { const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !hit || !(hit === n || hit.contains(n) || n.contains(hit)); }) };
    });
    expect(seen, part).toEqual({ cut: false, inside: true, covered: false });
  }
  const button = header(page).getByRole('button', { name: 'Settings', exact: true });
  await expect(button).toHaveAttribute('aria-description', 'The last update failed');
  if (width >= 768) await expect(header(page).getByTitle(why)).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await openUpdates();
  await expect(settings(page)).toContainText(why);
  await expect(settings(page).getByRole('button', { name: /Install v3\.81\.0|Try again|Retry/ }).first()).toBeEnabled();
});

// ---------- 7 and 8: the phone's menu ----------

for (const name of ['Novice', 'Advanced'] as const) test(`7: 390px ${name}: the drawer holds what the header has no room for, and each one works`, async ({ page }) => {
  const { writes } = await world(page, { two: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  await view(page, name).click();
  const open = async () => { await menuButton(page).click(); await expect(menu(page)).toHaveClass(/astryx-dropdown-menu/); };
  await open();
  const drawer = await page.locator('[data-ax-menu-surface], .drawer [popover]').first().evaluate((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, getComputedStyle(el).backgroundColor]; });
  expect(drawer).toEqual([0, 0, 300, 844, 'rgb(11, 25, 21)']);
  // Refresh, and how often.
  for (const part of await foot(page).locator('[data-last-read], select, button, a').all()) { const b = (await part.boundingBox())!; expect(b.x >= 0 && b.x + b.width <= 300, 'inside the drawer').toBe(true); }
  await expect(foot(page).locator('[data-last-read]')).toContainText('Updated');
  await foot(page).getByRole('combobox', { name: 'Automatic refresh' }).selectOption({ label: '5 min' });
  const read = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/data');
  await foot(page).getByRole('button', { name: 'Refresh now' }).click();
  await read;
  // Help opens over the page, not under the drawer, and gives focus back.
  await foot(page).getByRole('button', { name: 'Help for this page' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2, name: 'Help: Networks and DHCP' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
  await open();
  await foot(page).getByRole('button', { name: 'Open Settings' }).click();
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(header(page).getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  await open();
  await foot(page).getByRole('link', { name: 'Ask AI', exact: true }).click();
  await expect(page).toHaveURL(/#ai$/);
  await expect(menu(page)).toHaveCount(0);
  // The rest is in the header itself.
  await header(page).getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  await header(page).getByRole('button', { name: /Baseline Tenant/ }).click();
  await expect(page.getByRole('listbox', { name: 'Switch account' })).toContainText('Second account');
  await page.keyboard.press('Escape');
  await header(page).locator('[data-theme-toggle]').click();
  await header(page).getByRole('button', { name: 'Edit brand' }).click();
  await expect(page.getByRole('dialog', { name: /Logo/ })).toBeVisible();
  expect(writes.filter((w) => !/refresh|cache/.test(w))).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('7: every control in the phone header and at the foot of its menu is at least 44px high', async ({ page }) => {
    await world(page, { two: true });
    await page.goto('/#overview');
    await expect(header(page).locator('[data-write]')).toHaveText('Look only');
    const short = (where: string) => page.locator(`${where} :is(button, select, a[href])`).evaluateAll((els) => els.filter((e) => e.getClientRects().length && !(e.closest('.frame-view'))).map((e) => ({ name: e.getAttribute('aria-label') || e.textContent, h: e.getBoundingClientRect().height })).filter((x) => x.h < 44));
    expect(await short('header')).toEqual([]);
    expect((await box(page, '.frame-view button')).height).toBeGreaterThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await menuButton(page).tap();
    await expect(menu(page)).toBeVisible();
    // Polled: the drawer is drawn a little small while it opens.
    await expect.poll(() => short('.frame-menu-foot')).toEqual([]);
    // A tap on the page behind only puts the menu away.
    await page.touchscreen.tap(360, 500);
    await expect(menu(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#overview$/);
  });
});

test('8: widening the window with the drawer open closes it and puts focus on the page', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 844 });
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator('[data-drawer-shade]')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
});

test('8: Tab goes Skip, the menu, its foot, then the header, and a page change says its name', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(rail(page).getByRole('button', { name: 'Open Settings' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await rail(page).getByRole('button', { name: 'Open Settings' }).focus();
  await page.keyboard.press('Shift+Tab');
  const help = rail(page).getByRole('button', { name: 'Help for this page' });
  await expect(help).toBeFocused();
  expect(await help.evaluate((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; })).toBe(true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-onebox]')).toBeFocused();
  await openMenuGroup(page, 'Investigate');
  await rail(page).getByRole('link', { name: 'DNS', exact: true }).click();
  await expect(page.locator('main')).toBeFocused();
  await expect(page.locator('[data-tab-live]')).toHaveText('DNS page');
  await expect(page).toHaveTitle('DNS — Bloxsmith');
});

// ---------- 9: Settings ----------

for (const [width, height] of [WIDE, PHONE]) test(`9: ${width}px: the keyboard opens Settings from the frame and reaches all eight sections, and focus comes back`, async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width, height });
  await page.goto('/#network');
  const from = width < 768 ? header(page).getByRole('button', { name: 'Settings', exact: true }) : rail(page).getByRole('button', { name: 'Open Settings' });
  await from.focus();
  await page.keyboard.press('Enter');
  const sections = settings(page).getByRole('navigation', { name: 'Settings sections' });
  await expect(sections).toBeVisible();
  const names = ['Connections', 'Pages', "What it's for", 'Allow changes', 'Integrations', 'Appearance', 'Updates', 'Security'];
  await expect(sections.getByRole('button')).toHaveText(names);
  await sections.getByRole('button').first().focus();
  for (const [i, name] of names.entries()) {
    if (i) await page.keyboard.press('Tab');
    await expect(sections.getByRole('button', { name, exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(settings(page).locator(`section[aria-label="${name}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(settings(page)).toHaveCount(0);
  await expect(from).toBeFocused();
});

// ---------- 10: lock ----------

test('10: locking the vault shows Unlock at once and takes the frame away', async ({ page }) => {
  await world(page);
  let locked = false;
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: !locked, unlocked: !locked, vaultMode: true, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }] }));
  await page.route('**/api/vault/lock', (r) => { locked = true; return json(r, { ok: true }); });
  await page.goto('/#overview');
  await rail(page).getByRole('button', { name: 'Open Settings' }).click();
  await settings(page).getByRole('button', { name: 'Security', exact: true }).click();
  await settings(page).getByRole('button', { name: 'Lock vault now' }).click();
  await expect(page.getByRole('heading', { name: 'Unlock vault' })).toBeVisible({ timeout: 3000 });
  await expect(page.locator('.frame-top, .frame-rail')).toHaveCount(0);
});

// ---------- 11: the logo ----------

test('11: a saved name that arrives late never replaces what is being typed', async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  let asked = 0;
  await page.goto('/#overview');
  await expect(rail(page).getByRole('button', { name: 'Edit brand' })).toBeVisible();
  await page.route('**/api/brand', async (r) => { asked++; await held; return json(r, { domain: 'old.example', name: 'Old name' }); });
  await rail(page).getByRole('button', { name: 'Edit brand' }).click();
  const dialog = page.getByRole('dialog', { name: /Logo/ });
  await dialog.getByLabel('Company domain').fill('example.com');
  await expect.poll(() => asked).toBeGreaterThan(0);
  arrive();
  // The name was not touched, so it fills in; the domain keeps what was typed.
  await expect(dialog.getByLabel('Display name')).toHaveValue('Old name');
  await expect(dialog.getByLabel('Company domain')).toHaveValue('example.com');
});

test('11: the logo opens its dialog; leaving keeps the old one and gives focus back, saving survives a reload', async ({ page }) => {
  await world(page);
  let brand: Record<string, string> = {};
  const sent: unknown[] = [];
  await page.route('**/api/brand', (r) => {
    if (r.request().method() === 'GET') return json(r, brand);
    brand = r.request().postDataJSON(); sent.push(brand);
    return json(r, { ok: true });
  });
  await page.route('**/api/logo*', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>' }));
  await page.goto('/#overview');
  const logo = rail(page).getByRole('button', { name: 'Edit brand' });
  const dialog = page.getByRole('dialog', { name: /Logo/ });
  await logo.focus();
  await page.keyboard.press('Enter');
  await dialog.getByLabel('Company domain').fill('example.com');
  await dialog.getByLabel('Display name').fill('Example');
  await expect(dialog.locator('img')).toHaveAttribute('src', /api\/logo|example\.com/);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Download/ }).click();
  expect((await download).suggestedFilename()).toBe('logo.png');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(logo).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press('Enter');
  await dialog.getByLabel('Company domain').fill('example.com');
  await dialog.getByLabel('Display name').fill('Example');
  await dialog.getByRole('button', { name: /Save/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ domain: 'example.com', name: 'Example' }]);
  await page.reload();
  await rail(page).getByRole('button', { name: 'Edit brand' }).click();
  await expect(dialog.getByLabel('Display name')).toHaveValue('Example');
});

// ---------- 12: refresh ----------

test('12: the header says when data last arrived; a failed refresh keeps that time and the choice survives a reload', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.goto('/#network');
  const time = header(page).locator('[data-last-read]');
  await expect(time).toContainText(/Updated \d+:00/);
  const first = await time.innerText();
  const refresh = header(page).getByRole('button', { name: 'Refresh now' });
  await page.clock.fastForward('02:00');
  await refresh.click();
  await page.clock.runFor(6000);
  await expect(time).not.toHaveText(first);
  const second = await time.innerText();
  await page.route('**/api/data*', (r) => r.abort('failed'));
  await page.clock.fastForward('10:00');
  await refresh.click();
  await page.clock.runFor(2000);
  await expect(header(page).locator('[data-state]')).toContainText("didn't load");
  expect(await time.innerText()).toBe(second);
  const every = header(page).getByRole('combobox', { name: 'Automatic refresh' });
  for (const label of ['30 sec', '1 min', '5 min', '15 min', 'Off']) {
    await every.selectOption({ label });
    await page.reload();
    await expect(every.locator('option:checked')).toHaveText(label);
  }
  await expect(header(page)).toContainText('Automatic refresh is off');
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test('12: an account with nothing in it has been read; one that failed has not', async ({ page }) => {
  const empty = (meta: string) => ({ subnets: [], leases: [], hosts: [], _totals: { degraded: meta === 'error' }, _meta: { subnets: meta, hosts: meta, leases: meta } });
  let answer = empty('error');
  await world(page);
  await page.route('**/api/data*', (r) => json(r, answer));
  await page.goto('/#network');
  await expect(header(page).locator('[data-state]')).toContainText("didn't load");
  await expect(header(page).locator('[data-last-read]')).toHaveText('Not read yet');
  answer = empty('ok');
  await page.reload();
  await expect(header(page).locator('[data-state]')).toHaveText('empty');
  await expect(header(page).locator('[data-last-read]')).toContainText('Updated');
});

// The list of accounts loads when it is opened, so a lost file must not trap anyone.
test('3: the account list that cannot load says where else to switch, and Escape closes it', async ({ page }) => {
  await world(page, { two: true });
  await page.route('**/assets/TenantList-*.js', (r) => r.abort('failed'));
  await page.goto('/#network');
  const chip = header(page).getByRole('button', { name: /Baseline Tenant/ });
  await chip.click();
  await expect(header(page).getByRole('status')).toContainText('Settings can switch them too.');
  await page.keyboard.press('Escape');
  await expect(header(page).getByText('Settings can switch them too.')).toHaveCount(0);
  await expect(chip).toBeFocused();
});

// ---------- review round 2 ----------

test('R2-1: a second account switch waits for the first, and a late refusal is still said', async ({ page }) => {
  await world(page, { two: true });
  let sent = 0;
  let answer = () => {};
  const held = new Promise<void>((done) => { answer = done; });
  await page.route('**/api/vault/active', async (r) => { sent += 1; await held; return json(r, { ok: false, error: 'That account was refused.' }); });
  await page.goto('/#network');
  const chip = header(page).getByRole('button', { name: /Baseline Tenant/ });
  const second = page.getByRole('listbox', { name: 'Switch account' }).getByRole('option', { name: 'Second account' });
  await chip.click();
  await second.click();
  await expect.poll(() => sent).toBe(1);
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 600); // The list is put away while the answer is out.
  await expect(second).toHaveCount(0);
  await chip.click();
  await expect(second).toBeDisabled();
  await page.mouse.click(700, 600);
  await expect(second).toHaveCount(0);
  answer();
  await expect(header(page).getByRole('alert')).toHaveText('That account was refused.');
  expect(sent).toBe(1);
  await chip.click();
  await expect(second).toBeEnabled();
  await expect(header(page).getByRole('alert')).toHaveCount(0);
});

const openDrawer = async (page: Page, view: 'novice' | 'advanced' = 'advanced') => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  await header(page).locator(`[data-view="${view}"]`).click();
  await menuButton(page).click();
  await expect(menu(page)).toHaveClass(/astryx-dropdown-menu/);
};

test('R2-2: phone Help closes when the page changes, and focus goes to the new page', async ({ page }) => {
  await world(page);
  await openDrawer(page);
  await foot(page).getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog', { name: 'Help: Networks and DHCP' })).toBeVisible();
  await page.evaluate(() => { location.hash = '#dns'; });
  await expect(page.locator('main h1')).toHaveText('DNS');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(300); // Long enough for a late focus on the menu button to land.
  await expect(page.locator('main')).toBeFocused();
});

for (const name of ['novice', 'advanced'] as const) test(`R2-3 and 5: ${name}: the foot of the drawer is in view without scrolling, and Tab stays inside`, async ({ page }) => {
  await world(page);
  await openDrawer(page, name);
  const settingsRow = foot(page).getByRole('button', { name: 'Open Settings' });
  const inView = async () => { for (const part of await foot(page).locator('a, button, select').all()) await expect(part).toBeInViewport({ ratio: 1 }); };
  await inView();
  const last = menu(page).getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await inView();
  // Every row the keyboard reaches is clear of the foot.
  await menu(page).getByRole('menuitem').first().focus();
  const rows = await menu(page).getByRole('menuitem').count();
  for (let i = 0; i < rows; i++) {
    if (i) await page.keyboard.press('Tab');
    const gap = await page.evaluate(() => document.querySelector('.frame-menu-foot')!.getBoundingClientRect().top - document.activeElement!.getBoundingClientRect().bottom);
    expect(gap, `row ${i + 1}`).toBeGreaterThanOrEqual(-1);
  }
  await settingsRow.focus();
  await page.keyboard.press('Tab');
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(settingsRow).toBeFocused();
  expect((await foot(page).evaluate((el) => getComputedStyle(el).position))).toBe('sticky');
});

test('R2-5: with automatic refresh off, the foot of the drawer says so in readable words', async ({ page }) => {
  await world(page);
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await openDrawer(page);
  await foot(page).getByRole('combobox', { name: 'Automatic refresh' }).selectOption({ label: 'Off' });
  await expect(foot(page).getByText('Automatic refresh is off')).toBeInViewport({ ratio: 1 });
  for (const part of await foot(page).locator('[data-last-read], select, button, a').all()) { const b = (await part.boundingBox())!; expect(b.x >= 0 && b.x + b.width <= 300).toBe(true); }
  expect((await lowContrast(page)).bad).toEqual([]);
});

test('R2-6: phone Help that cannot load says so and leaves the page in place', async ({ page }) => {
  await world(page);
  await page.route('**/assets/DocsPanel-*.js', (r) => r.abort('failed'));
  await openDrawer(page);
  await foot(page).getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Help could not load.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await expect(page.locator('main h1')).toHaveText('Networks and DHCP');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(menuButton(page)).toBeFocused();
});

test('R2-7: the controls guide says the real account and its permission still apply in Demos and practice', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await header(page).getByRole('button', { name: 'Settings', exact: true }).click();
  await settings(page).getByRole('button', { name: 'Appearance', exact: true }).click();
  await settings(page).getByRole('button', { name: 'What these controls do' }).click();
  await expect(page.getByRole('dialog', { name: 'What these controls do' })).toContainText('Shows practice examples. You are still on the account named beside it, and its permission still applies. Set up a demo space in Settings.');
});

test('R2-8: a first visit opens only the group you are in', async ({ page }) => {
  await world(page);
  await page.goto('/#network');
  await expect(rail(page).getByRole('button', { name: 'Investigate pages' })).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Overview', 'Make a change', 'History', 'Demos', 'Reports']) await expect(rail(page).getByRole('button', { name: `${name} pages` })).toHaveAttribute('aria-expanded', 'false');
  // Another page: its group instead. Opening one by hand is what gets kept.
  await page.goto('/#value');
  await expect(rail(page).getByRole('button', { name: 'Reports pages' })).toHaveAttribute('aria-expanded', 'true');
  await expect(rail(page).getByRole('button', { name: 'Investigate pages' })).toHaveAttribute('aria-expanded', 'false');
  await openMenuGroup(page, 'Demos');
  await page.goto('/#network');
  await page.reload();
  for (const name of ['Investigate', 'Demos', 'Reports']) await expect(rail(page).getByRole('button', { name: `${name} pages` })).toHaveAttribute('aria-expanded', 'true');
});

test('R2-9: Settings in the drawer has the update dot the header button has', async ({ page }) => {
  await world(page);
  await page.route('**/api/update/check*', (r) => json(r, { url: '', selfUpdate: true, checkDisabled: false, available: true, current: 'v3.80.8', latest: 'v3.81.0' }));
  await openDrawer(page);
  const note = await header(page).getByRole('button', { name: 'Settings', exact: true }).getAttribute('aria-description');
  expect(note).toBeTruthy();
  const row = foot(page).getByRole('button', { name: 'Open Settings' });
  await expect(row).toHaveAttribute('aria-description', note!);
  const dot = (await row.locator('.frame-dot').boundingBox())!;
  const icon = (await row.locator('svg').boundingBox())!;
  expect(dot.x + dot.width / 2).toBeGreaterThan(icon.x + icon.width / 2);
  expect(dot.x).toBeLessThan(icon.x + icon.width);
});

// ---------- round 3 ----------

test('R3-1: Cmd+K pressed before its file has arrived opens at once and keeps what is typed, Enter included', async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  await page.route('**/assets/Palette-*.js', async (r) => { await held; await r.continue(); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#network', { waitUntil: 'commit' });
  await page.waitForFunction(() => !!document.querySelector('#root')?.childElementCount);
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.type('incid');
  arrive();
  await expect(search.getByRole('option').first()).toHaveText('Incidents');
  await expect(search.locator('input')).toHaveValue('incid');
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#incidents$/);
  await expect(search).toHaveCount(0);
});

test('R3-1: what is typed while the search file is arriving is all there', async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  await page.route('**/assets/Palette-*.js', async (r) => { await held; await r.continue(); });
  await page.goto('/#network');
  await expect(page.locator('main h1')).toHaveText('Networks and DHCP');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await expect(search.locator('input')).toBeFocused();
  arrive();
  await page.keyboard.type('servers and services', { delay: 40 });
  await expect(search.getByRole('option').first()).toHaveText('Servers and services');
  await expect(search.locator('input')).toHaveValue('servers and services');
});

for (const way of ['Enter', 'Escape'] as const) test(`R3-1: the phone's Search button opens before the file has arrived, and ${way} there is kept`, async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  await page.route('**/assets/Palette-*.js', async (r) => { await held; await r.continue(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  const find = header(page).getByRole('button', { name: 'Search', exact: true });
  await find.click();
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.type('incid');
  await page.keyboard.press(way);
  if (way === 'Escape') await expect(search).toHaveCount(0);
  arrive();
  await expect(page).toHaveURL(way === 'Enter' ? /#incidents$/ : /#network$/);
  await expect(search).toHaveCount(0);
  if (way === 'Enter') return;
  // Arrived by now: closing it gives the button the keyboard back.
  await find.click();
  await expect(search.getByRole('option').first()).toBeVisible();
  await expect(search.locator('input')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(find).toBeFocused();
});

test('R3-1: a search that cannot load says so and leaves the page in place', async ({ page }) => {
  await world(page);
  await page.route('**/assets/Palette-*.js', (r) => r.abort('failed'));
  await page.goto('/#network');
  await expect(page.locator('main h1')).toHaveText('Networks and DHCP');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('alert').filter({ hasText: 'Search could not load.' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('main h1')).toHaveText('Networks and DHCP');
});

for (const width of [1440, 390]) test(`R3-3: ${width}px: each group's name opens its page in one click, the one Novice opens`, async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width, height: 900 });
  const NAMES = [['Overview', '#overview', 'Overview'], ['Investigate', '#investigate', 'Investigate'], ['Make a change', '#automate', 'Make a change'], ['History', '#changes', 'Changes by item'], ['Demos', '#demos', 'Demos'], ['Reports', '#reports', 'Reports']];
  for (const [name, href, title] of NAMES) {
    await page.goto('/#dns');
    await expect(page.locator('main h1')).toHaveText('DNS');
    if (width === 390) await menuButton(page).click();
    const scope = width === 390 ? menu(page) : rail(page);
    const link = width === 390 ? scope.getByRole('menuitem', { name, exact: true }) : scope.getByRole('link', { name, exact: true });
    await expect(link).toHaveCount(1);
    await expect(scope.locator(`a[href="${href}"]`)).toHaveCount(1);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.locator('main h1')).toHaveText(title);
    if (width === 1440) await expect(rail(page).locator('nav [aria-current="page"]')).toHaveText([name]);
  }
  if (width === 390) return;
  // The mark for the page you are on stands clear of the longest name, at both menu widths.
  for (const wide of [1440, 1000]) {
    await page.setViewportSize({ width: wide, height: 900 });
    await page.goto('/#automate');
    const marked = rail(page).getByRole('link', { name: 'Make a change', exact: true });
    await expect(marked).toHaveAttribute('aria-current', 'page');
    const [from, to, left, right] = await marked.evaluate((a) => {
      const r = document.createRange(); r.selectNodeContents(a);
      const words = r.getBoundingClientRect(), row = a.getBoundingClientRect(), m = getComputedStyle(a, '::after');
      return [parseFloat(m.left), parseFloat(m.left) + parseFloat(m.width), words.left - row.left, words.right - row.left];
    });
    expect(to <= left - 3 || from >= right + 3, `${wide}px: mark ${from} to ${to}, words ${left} to ${right}`).toBe(true);
    expect((await marked.boundingBox())!.height, 'on one line').toBeLessThan(45);
  }
  await page.goto('/#reports');
  // The caret still folds, and folding opens no page.
  const fold = rail(page).getByRole('button', { name: 'Reports pages' });
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/#reports$/);
});

test('R3-4: on a phone on its side the foot of the drawer scrolls with the list', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/#network');
  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(foot(page)).toHaveCSS('position', 'static');
  // Every row the keyboard reaches is wholly on screen, and so is the foot's last.
  const rows = menu(page).getByRole('menuitem');
  await expect.poll(() => rows.count()).toBeGreaterThan(25);
  // Wait for the Astryx menu to take over and finish opening: it starts a little small,
  // and a row reached before then stops a few pixels short.
  await expect(page.locator('.drawer .astryx-popover')).toBeVisible();
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await rows.first().focus();
  for (let i = 0; i < await rows.count(); i++) {
    if (i) await page.keyboard.press('Tab');
    await expect.poll(() => page.evaluate(() => { const b = document.activeElement!.getBoundingClientRect(); return b.height > 20 && b.top >= -1 && b.bottom <= innerHeight + 1; }), { message: `row ${i + 1} is wholly on screen` }).toBe(true);
  }
  const last = foot(page).getByRole('button', { name: 'Open Settings' });
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(settings(page)).toBeVisible();
});

// ---------- round 4 ----------

/** The Cmd+K search's file never arrives. */
const slowSearch = (page: Page) => page.route('**/assets/Palette-*.js', () => new Promise(() => {}));

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('R4-2: on a phone a search still loading closes with a tap beside it, and the page behind is not pressed', async ({ page }) => {
    await world(page);
    await slowSearch(page);
    await page.goto('/#reports');
    const behind = page.locator('main a[href^="#"]').first();
    await behind.scrollIntoViewIfNeeded();
    const at = (await behind.boundingBox())!;
    const find = header(page).getByRole('button', { name: 'Search', exact: true });
    await find.tap();
    const search = page.getByRole('dialog', { name: 'Command palette' });
    await expect(search).toBeVisible();
    const bar = (await search.boundingBox())!;
    const y = at.y + at.height / 2;
    expect(y < bar.y || y > bar.y + bar.height, 'the link is clear of the search box').toBe(true);
    await page.touchscreen.tap(at.x + at.width / 2, y);
    await expect(page).toHaveURL(/#reports$/);
    await expect(search).toHaveCount(0);
    await expect(find).toBeFocused();
    await expect(page).toHaveURL(/#reports$/);
  });
});

for (const width of [1440, 1000]) test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width, height: 900 } });
  test(`R4-5: ${width}px: a finger gets a 44px fold arrow, and every group name stays on one line, clear of its mark`, async ({ page }) => {
    await world(page);
    await page.goto('/#automate');
    const names = rail(page).locator('.menu-group-link');
    await expect(names).toHaveCount(6);
    for (const fold of await rail(page).locator('.menu-group-heading').all()) {
      const b = (await fold.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
    }
    for (const name of await names.all()) {
      const [height, over, gap] = await name.evaluate((a) => {
        const r = document.createRange(); r.selectNodeContents(a);
        const words = r.getBoundingClientRect(), row = a.getBoundingClientRect(), m = getComputedStyle(a, '::after');
        return [row.height, words.right - row.right, m.content === 'none' ? 99 : words.left - row.left - parseFloat(m.left) - parseFloat(m.width)];
      });
      expect(height, 'on one line').toBeLessThan(48);
      expect(over, 'inside its row').toBeLessThanOrEqual(0);
      expect(gap, 'clear of the mark').toBeGreaterThanOrEqual(3);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test('R4-3: at 1000px the Novice menu that cannot load still shows All pages in full', async ({ page }) => {
  await world(page);
  await page.addInitScript(() => localStorage.setItem('bloxsmith.view', 'novice'));
  await page.route('**/assets/NoviceRail-*.js', (r) => r.abort('failed'));
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto('/#network');
  const all = rail(page).getByRole('button', { name: 'All pages, reports and settings' });
  await expect(all).toBeVisible();
  // Asked again until it stays: the button is drawn anew when its part fails to load.
  await expect.poll(async () => (await all.boundingBox())?.width ?? 0).toBeGreaterThan(150);
  expect(await all.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('R4-4: Escape in a search still loading gives the keyboard back', async ({ page }) => {
  await world(page);
  await page.route('**/assets/Palette-*.js', () => {});
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  const find = header(page).getByRole('button', { name: 'Search', exact: true });
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await find.click();
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(find).toBeFocused();
});

test('R4-4: typing after Enter in a search still loading takes the Enter back', async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  await page.route('**/assets/Palette-*.js', async (r) => { await held; await r.continue(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  const find = header(page).getByRole('button', { name: 'Search', exact: true });
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await find.click();
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.type('incid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('ents');
  arrive();
  await expect(search.getByRole('option').first()).toHaveText('Incidents');
  await expect(search.locator('input')).toHaveValue('incidents');
  await expect(page).toHaveURL(/#network$/);
});
