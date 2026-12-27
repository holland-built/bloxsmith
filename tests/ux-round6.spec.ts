import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// UX round 6: one Refresh button with its choices, Help in one click, Settings
// that opens on General, and one list that holds every account.
test.use({ viewport: { width: 1440, height: 900 } });

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const top = (page: Page) => page.locator('.calm-top');
const side = (page: Page) => page.locator('.calm-side');
const settingsButton = (page: Page) => side(page).getByRole('button', { name: 'Settings', exact: true });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const arrow = (page: Page) => top(page).getByRole('button', { name: /^Automatic refresh: / });
const menu = (page: Page) => page.getByRole('menu', { name: 'Automatic refresh' });
const chip = (page: Page) => side(page).locator('button.frame-conn');
const list = (page: Page) => page.getByRole('listbox', { name: 'Switch account' });

// Real pointer clicks, counted by the page itself, so the number is what a person presses.
async function countClicks(page: Page) {
  await page.addInitScript(() => {
    (window as any).__clicks = 0;
    document.addEventListener('click', (e) => { if (e.isTrusted) (window as any).__clicks++; }, true);
  });
}
const clicks = (page: Page) => page.evaluate(() => (window as any).__clicks as number);

type Account = { id: string; name: string };
async function world(page: Page, { tenants = 2, accounts = [] as Account[] } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => json(r, {
    exists: true, ready: true, unlocked: true, vaultMode: true, active: 'c0', groups: { dashboard: true, automation: true, reports: true },
    tenants: Array.from({ length: tenants }, (_, i) => ({ id: `c${i}`, label: `Connection ${i + 1}` })),
  }));
  await page.route('**/api/accounts*', (r) => json(r, { accounts, active: accounts[0]?.id ?? '' }));
}
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, name: `Site ${String(i + 1).padStart(2, '0')}` }));

// ---------- clicks ----------

test('clicks: Look takes 2', async ({ page }) => {
  await countClicks(page);
  await world(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#dns');
  await settingsButton(page).click();
  await settings(page).getByRole('radio', { name: 'Dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await clicks(page)).toBe(2);
});

test('clicks: Help takes 1, and it is this page\'s help', async ({ page }) => {
  await countClicks(page);
  await world(page);
  await page.goto('/#dns');
  await top(page).getByText('Help', { exact: true }).click();
  await expect(page.getByRole('dialog', { name: /^Help: / })).toBeVisible();
  expect(await clicks(page)).toBe(1);
});

test('clicks: a part takes 2', async ({ page }) => {
  await countClicks(page);
  await world(page);
  let sent: unknown = null;
  await page.route('**/api/groups', (r) => { sent = r.request().postDataJSON(); return json(r, { ok: true, groups: { dashboard: true, automation: true, reports: false } }); });
  await page.goto('/#dns');
  await settingsButton(page).click();
  await settings(page).getByRole('checkbox', { name: /^Reports/ }).click();
  await expect.poll(() => sent).toMatchObject({ reports: false });
  expect(await clicks(page)).toBe(2);
});

test('clicks: the refresh interval takes 2, and it is kept', async ({ page }) => {
  await countClicks(page);
  await world(page);
  await page.goto('/#dns');
  await arrow(page).click();
  await expect(menu(page).getByRole('menuitemradio')).toHaveText(['30 sec', '1 min', '5 min', '15 min', 'Off']);
  await expect(menu(page).getByRole('menuitemradio', { checked: true })).toHaveCount(1);
  await menu(page).getByRole('menuitemradio', { name: '15 min' }).click();
  expect(await clicks(page)).toBe(2);
  await page.reload();
  await arrow(page).click();
  await expect(menu(page).getByRole('menuitemradio', { checked: true })).toHaveText('15 min');
});

for (const [what, name, url, id] of [['a saved connection', 'Connection 2', '**/api/vault/active', 'c1'], ['an Infoblox account', 'Site 02', '**/api/switch-account', 'a1']] as const) {
  test(`clicks: ${what} takes 2 to switch to`, async ({ page }) => {
    await countClicks(page);
    await world(page, { accounts: many(2) });
    let sent: unknown = null;
    // Refused, so the page does not reload and the count can be read.
    await page.route(url, (r) => { sent = r.request().postDataJSON(); return json(r, { ok: false, error: 'No.' }, 403); });
    await page.goto('/#dns');
    await chip(page).click();
    await list(page).getByRole('option', { name, exact: true }).click();
    await expect.poll(() => sent).toEqual({ id });
    expect(await clicks(page)).toBe(2);
  });
}

// ---------- the top bar ----------

test('the top bar is the same on every page: title, search, time, Refresh, Help, and no ••• menu', async ({ page }) => {
  await world(page);
  const places: Record<string, unknown> = {};
  for (const id of ['overview', 'dns', 'network', 'infra', 'security', 'history', 'assets', 'value', 'ai', 'protected-names']) {
    await page.goto(`/#${id}`);
    await expect(top(page).locator('h1')).toBeVisible();
    await expect(top(page).locator('summary, details')).toHaveCount(0);
    const at = [];
    for (const part of ['.search', '.updated', '[aria-label="Refresh now"]', '.top-arrow', '[aria-label="Help for this page"]']) {
      const b = (await top(page).locator(part).boundingBox())!;
      at.push([part, Math.round(b.x), Math.round(b.y)]);
    }
    const xs = at.map(([, x]) => x as number);
    expect([...xs].sort((a, b) => a - b), id).toEqual(xs);
    places[id] = at;
    expect(at, id).toEqual(places.overview);
  }
  await expect(page.getByRole('button', { name: 'Parts and settings' })).toHaveCount(0);
  // The bottom line has no refresh of its own and no second time.
  await expect(page.locator('.frame-foot').locator('button[aria-label="Refresh now"], select, [data-last-read]')).toHaveCount(0);
});

test('the refresh choices work by keyboard, and Escape gives focus back to the arrow without moving the page', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(top(page).locator('h1')).toHaveText('Overview');
  await page.evaluate(() => scrollTo(0, 200));
  const before = await page.evaluate(() => scrollY);
  await arrow(page).focus();
  await page.keyboard.press('Enter');
  const ticked = menu(page).getByRole('menuitemradio', { checked: true });
  await expect(ticked).toBeFocused();
  expect(await ticked.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('End');
  await expect(menu(page).getByRole('menuitemradio', { name: 'Off' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('menuitemradio', { name: '30 sec' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(arrow(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(arrow(page)).toHaveAccessibleName('Automatic refresh: Off');
  await expect(arrow(page)).toBeFocused();
  await expect(top(page)).toContainText('Automatic refresh is off');
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

// ---------- Settings ----------

test('an update that is ready is said on Settings in the left menu', async ({ page }) => {
  await world(page);
  await page.route('**/api/update/check*', (r) => json(r, { url: '', selfUpdate: true, checkDisabled: false, available: true, current: 'v1.0.0', latest: 'v1.1.0' }));
  await page.goto('/#dns');
  await expect(settingsButton(page)).toHaveAccessibleDescription('An update is ready to install');
  await expect(settingsButton(page)).toContainText('An update is ready to install');
});

test('Settings opens on General with Look, Density and the parts, and names six sections', async ({ page }) => {
  await world(page);
  await page.goto('/#dns');
  await settingsButton(page).click();
  await expect(settings(page).getByRole('navigation').getByRole('button')).toHaveText(['General', 'Connections', 'Allow changes', 'Integrations', 'Updates', 'Security']);
  await expect(settings(page).getByRole('heading', { level: 3, name: 'General' })).toBeVisible();
  await expect(settings(page).getByRole('radio', { name: 'Dark theme' })).toBeVisible();
  await expect(settings(page).getByRole('radio', { name: 'Compact density' })).toBeVisible();
  await expect(settings(page).getByRole('checkbox')).toHaveCount(3);
});

// ---------- the account list ----------

test('a long account list has a filter, and Escape closes it, gives focus back and does not move the page', async ({ page }) => {
  await world(page, { accounts: many(30) });
  await page.goto('/#overview');
  await expect(top(page).locator('h1')).toHaveText('Overview');
  await page.evaluate(() => scrollTo(0, 200));
  const before = await page.evaluate(() => scrollY);
  await chip(page).focus();
  await page.keyboard.press('Enter');
  const filter = page.getByRole('textbox', { name: 'Filter accounts' });
  await expect(filter).toBeFocused();
  await expect(list(page).getByRole('option')).toHaveCount(32);
  await page.keyboard.type('site 27');
  await expect(list(page).getByRole('option')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(list(page).getByRole('option', { name: 'Site 27' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(chip(page)).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

test('a short account list has no filter, ticks the account in use, and one account says there is no other', async ({ page }) => {
  await world(page);
  await page.goto('/#dns');
  await chip(page).click();
  await expect(list(page).getByRole('option', { selected: true })).toHaveText(/Connection 1$/);
  await expect(page.getByRole('textbox', { name: 'Filter accounts' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await world(page, { tenants: 1 });
  await page.reload();
  await chip(page).click();
  await expect(side(page)).toContainText('No other account to switch to.');
});

test('accounts that could not be listed are not called none, and Try again reads them', async ({ page }) => {
  await world(page, { accounts: many(3) });
  let down = true;
  await page.route('**/api/accounts*', (r) => (down ? json(r, { error: 'Infoblox did not answer.' }, 502) : r.fallback()));
  await page.goto('/#dns');
  await chip(page).click();
  await expect(side(page)).toContainText('Infoblox did not answer.');
  await expect(side(page)).not.toContainText('No other account');
  down = false;
  await side(page).getByRole('button', { name: 'Try again' }).click();
  await expect(list(page).getByRole('option', { name: 'Site 03' })).toBeVisible();
});

test('Security no longer links to Risky names; More still does', async ({ page }) => {
  await world(page);
  await page.goto('/#security');
  await expect(page.getByRole('tab', { name: /^Requests/ })).toBeVisible();
  await expect(page.locator('main').getByRole('link', { name: 'Risky names' })).toHaveCount(0);
  await side(page).getByRole('button', { name: 'More', exact: true }).click();
  await expect(side(page).getByRole('link', { name: 'Risky names' })).toBeVisible();
});
