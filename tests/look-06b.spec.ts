import type { Page, Route } from '@playwright/test';
import { test, expect, openSettings, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { inBothThemes } from './theme-helpers';

// The frame around every page: the account, the logo, Help, Search and Settings in
// the header, and the refresh and what a change would do in the bottom line.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const header = (page: Page) => page.locator('.calm-side, .calm-top');
const foot = (page: Page) => page.locator('.frame-foot');
const menuButton = (page: Page) => header(page).getByRole('button', { name: 'Parts and settings' });
const help = (page: Page) => header(page).getByRole('button', { name: 'Help for this page' });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const SIZES = [[1440, 900], [1024, 900]] as const;
const LONG = 'Infoblox Professional Services EMEA Sandbox and Regional Testing';

type World = { writable?: boolean; tenant?: string; label?: string; groups?: Record<string, boolean>; failed?: boolean; two?: boolean };
async function world(page: Page, w: World = {}) {
  const session = await installBaselineWorld(page);
  const label = w.label ?? 'Baseline Tenant';
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'baseline-tenant',
    tenants: [{ id: 'baseline-tenant', label }, ...(w.two ? [{ id: 'second', label: 'Second account' }] : [])], groups: { dashboard: true, automation: true, reports: true, demos: true, ...w.groups } }));
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: w.tenant ?? 'baseline-tenant/-', label, writable: w.writable ?? false }));
  if (w.failed) await page.route('**/api/data*', (r) => json(r, { subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: { degraded: true }, _meta: { subnets: 'error', hosts: 'error', leases: 'error' } }));
  const writes: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return { session, writes };
}

// ---------- 13: words and colors ----------

// Every word of the frame against what is behind it.
const lowContrast = (page: Page) => page.evaluate(() => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: string) => rgb(c).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
  const words = [...document.querySelectorAll('.calm-top *, .calm-side *, .frame-sub *, .frame-foot *')].filter((n) => n.getClientRects().length && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()));
  return { seen: words.length, bad: words.map((node) => {
    let back: Element | null = node;
    while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement;
    const [lo, hi] = [lum(getComputedStyle(node).color), lum(back ? getComputedStyle(back).backgroundColor : '#fff')].sort((a, b) => a - b);
    return { text: node.textContent, ratio: (hi + 0.05) / (lo + 0.05), cut: node.scrollWidth - node.clientWidth > 1 && getComputedStyle(node).display !== 'inline' && !node.classList.contains('sr-only') };
  }).filter((x) => x.ratio < 4.5 || x.cut) };
});

for (const [width, height] of SIZES) test(`13: ${width}px in light and dark: every word of the frame can be read`, async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width, height });
  for (const id of ['overview', 'made', 'value', 'demos']) {
    await page.goto(`/#${id}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(foot(page).locator('[data-write]')).toHaveText('Look only');
    await expect(foot(page).locator('[data-last-read]')).toContainText('Updated');
    await inBothThemes(page, async (theme) => {
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const read = await lowContrast(page);
      expect(read.seen).toBeGreaterThan(5);
      expect(read.bad, `${id} in ${theme}`).toEqual([]);
    });
  }
});

test('13: the theme on Auto still follows the computer, in the header too', async ({ page }) => {
  await world(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#overview');
  const colors = () => page.locator('.calm-top').evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(el).backgroundColor; ctx.fillRect(0, 0, 1, 1);
    return [document.documentElement.dataset.theme, ctx.getImageData(0, 0, 1, 1).data[0] > 128];
  });
  await expect.poll(colors).toEqual(['light', true]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(colors).toEqual(['dark', false]);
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
    await openSettings(page);
    await settings(page).getByRole('button', { name: 'Updates', exact: true }).click();
  };
  await openUpdates();
  await settings(page).getByRole('button', { name: 'Install v3.81.0 and restart' }).click();
  await expect(settings(page)).toContainText(why);
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0); // Off the page, so none of its own tips is open.
  for (const [part, words] of [['.frame-conn-body > span:first-child', LONG], ['.frame-conn [data-state]', "Networks, hosts, and address leases didn't load"], ['[data-write]', 'Changes allowed in another account']]) {
    const el = page.locator('.frame-root').locator(part);
    await expect(el).toHaveText(words);
    await el.scrollIntoViewIfNeeded(); // what may change is said on the last line of the page
    const seen = await el.evaluate((n) => {
      const all = [...n.getClientRects()];
      return { cut: n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline', inside: all.every((r) => r.left >= 0 && r.right <= innerWidth),
        covered: all.some((r) => { const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !hit || !(hit === n || hit.contains(n) || n.contains(hit)); }) };
    });
    expect(seen, part).toEqual({ cut: false, inside: true, covered: false });
  }
  await expect(menuButton(page)).toHaveAttribute('aria-description', 'The last update failed');
  await expect(header(page).getByTitle(why)).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await openUpdates();
  await expect(settings(page)).toContainText(why);
  await expect(settings(page).getByRole('button', { name: /Install v3\.81\.0|Try again|Retry/ }).first()).toBeEnabled();
});

// ---------- 8: the keyboard ----------

test('8: Skip to content is the first stop, and a page change says its name', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(page.locator('.calm-top')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await openMore(page);
  await menuButton(page).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(help(page)).toBeFocused();
  expect(await help(page).evaluate((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; })).toBe(true);
  await page.locator('.calm-side').getByRole('link', { name: 'DNS', exact: true }).click();
  await expect(page.locator('main')).toBeFocused();
  await expect(page.locator('[data-tab-live]')).toHaveText('DNS page');
  await expect(page).toHaveTitle('DNS — Bloxsmith');
});

// ---------- 9: Settings ----------

for (const [width, height] of SIZES) test(`9: ${width}px: the keyboard opens Settings from the frame and reaches all seven sections, and focus comes back`, async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width, height });
  await page.goto('/#network');
  await openMore(page);
  const from = menuButton(page);
  await from.focus();
  await page.keyboard.press('Enter');
  const line = page.getByRole('dialog', { name: 'Parts and settings' }).getByRole('button', { name: 'Settings', exact: true });
  await expect(line).toBeVisible();
  for (let i = 0; i < 15 && !(await line.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(line).toBeFocused();
  await page.keyboard.press('Enter');
  const sections = settings(page).getByRole('navigation', { name: 'Settings sections' });
  await expect(sections).toBeVisible();
  const names = ['Connections', 'Parts', 'Allow changes', 'Integrations', 'Appearance', 'Updates', 'Security'];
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
  await openSettings(page);
  await settings(page).getByRole('button', { name: 'Security', exact: true }).click();
  await settings(page).getByRole('button', { name: 'Lock vault now' }).click();
  await expect(page.getByRole('heading', { name: 'Unlock vault' })).toBeVisible({ timeout: 3000 });
  await expect(page.locator('.calm-top, .frame-foot')).toHaveCount(0);
});

// ---------- 11: the logo ----------

test('11: a saved name that arrives late never replaces what is being typed', async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  let asked = 0;
  await page.goto('/#overview');
  await expect(header(page).getByRole('button', { name: 'Edit brand' })).toBeVisible();
  await page.route('**/api/brand', async (r) => { asked++; await held; return json(r, { domain: 'old.example', name: 'Old name' }); });
  await header(page).getByRole('button', { name: 'Edit brand' }).click();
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
  const logo = header(page).getByRole('button', { name: 'Edit brand' });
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
  await header(page).getByRole('button', { name: 'Edit brand' }).click();
  await expect(dialog.getByLabel('Display name')).toHaveValue('Example');
});

// ---------- 12: refresh ----------

test('12: the bottom line says when data last arrived; a failed refresh keeps that time and the choice survives a reload', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.goto('/#network');
  const time = foot(page).locator('[data-last-read]');
  await expect(time).toContainText(/Updated \d+:00/);
  const first = await time.innerText();
  const refresh = foot(page).getByRole('button', { name: 'Refresh now' });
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
  const every = foot(page).getByRole('combobox', { name: 'Automatic refresh' });
  for (const label of ['30 sec', '1 min', '5 min', '15 min', 'Off']) {
    await every.selectOption({ label });
    await page.reload();
    await expect(every.locator('option:checked')).toHaveText(label);
  }
  await expect(foot(page)).toContainText('Automatic refresh is off');
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test('12: an account with nothing in it has been read; one that failed has not', async ({ page }) => {
  const empty = (meta: string) => ({ subnets: [], leases: [], hosts: [], _totals: { degraded: meta === 'error' }, _meta: { subnets: meta, hosts: meta, leases: meta } });
  let answer = empty('error');
  await world(page);
  await page.route('**/api/data*', (r) => json(r, answer));
  await page.goto('/#network');
  await expect(header(page).locator('[data-state]')).toContainText("didn't load");
  await expect(foot(page).locator('[data-last-read]')).toHaveText('Not read yet');
  answer = empty('ok');
  await page.reload();
  await expect(header(page).locator('[data-state]')).toHaveText('empty');
  await expect(foot(page).locator('[data-last-read]')).toContainText('Updated');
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

test('R2-2: Help closes when the page changes, and focus goes to the new page', async ({ page }) => {
  await world(page);
  await page.goto('/#network');
  await openMore(page);
  await help(page).click();
  await expect(page.getByRole('dialog', { name: 'Help: Networks' })).toBeVisible();
  await page.evaluate(() => { location.hash = '#dns'; });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DNS');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(300); // Long enough for a late focus on the Help button to land.
  await expect(page.locator('main')).toBeFocused();
});

test('R2-6: Help that cannot load says so and leaves the page in place', async ({ page }) => {
  await world(page);
  await page.route('**/assets/DocsPanel-*.js', (r) => r.abort('failed'));
  await page.goto('/#network');
  await openMore(page);
  await help(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Help could not load.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(help(page)).toBeFocused();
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog', { name: 'Command palette' });
  await expect(search.locator('input')).toBeFocused();
  arrive();
  await page.keyboard.type('servers and services', { delay: 40 });
  await expect(search.getByRole('option').first()).toHaveText('Servers');
  await expect(search.locator('input')).toHaveValue('servers and services');
});

for (const way of ['Enter', 'Escape'] as const) test(`R3-1: the Search button opens before the file has arrived, and ${way} there is kept`, async ({ page }) => {
  await world(page);
  let arrive!: () => void;
  const held = new Promise<void>((r) => { arrive = r; });
  await page.route('**/assets/Palette-*.js', async (r) => { await held; await r.continue(); });
  await page.setViewportSize({ width: 1024, height: 900 });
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('alert').filter({ hasText: 'Search could not load.' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
});

// ---------- round 4 ----------

/** The Cmd+K search's file never arrives. */
const slowSearch = (page: Page) => page.route('**/assets/Palette-*.js', () => new Promise(() => {}));

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 900 } });
  test('R4-2: a search still loading closes with a tap beside it, and the page behind is not pressed', async ({ page }) => {
    await world(page);
    await slowSearch(page);
    await page.goto('/#demos');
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
    await expect(page).toHaveURL(/#demos$/);
    await expect(search).toHaveCount(0);
    await expect(find).toBeFocused();
    await expect(page).toHaveURL(/#demos$/);
  });
});

test('R4-4: Escape in a search still loading gives the keyboard back', async ({ page }) => {
  await world(page);
  await page.route('**/assets/Palette-*.js', () => {});
  await page.setViewportSize({ width: 1024, height: 900 });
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
  await page.setViewportSize({ width: 1024, height: 900 });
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
