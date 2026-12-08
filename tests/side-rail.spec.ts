import { test, expect, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The side bar never moves by itself (owner, 2026-11-23: "this constantly
// popping is terrible"). The narrow bar shows each icon with its word. Hovering,
// tapping or focusing a group icon shows a small list of that group's pages
// beside it; clicking or tapping the icon opens that list and does not change
// the page, and clicking it again closes the list (owner, 2026-12-02). One
// caret opens the full menu, which pushes the page over and stays open across a
// refresh.

const WORDS = ['Overview', 'Automate', 'Daily report', 'Build a chart', 'Status', 'Inventory', 'Risk', 'Change', 'Ask'];
const GROUPS = ['Status', 'Inventory', 'Risk', 'Change', 'Ask'];
// What each group's small list holds: its pages, minus the ones the bar already
// shows as their own icon.
const PAGES: Record<string, string[]> = {
  Status: ['Best practices', 'Value', 'Visibility'],
  Inventory: ['Network', 'DNS', 'Assets', 'Infra'],
  Risk: ['Security', 'Incidents', 'Audit', 'Changes'],
  Change: ['Compare to template', 'Site lists', 'Protected names', 'Demo sandbox', 'Made with Bloxsmith', 'Demo server', 'Build a lab'],
  Ask: ['Ask AI'],
};

const rail = (page: Page) => page.locator('.frame-rail');
const nav = (page: Page) => page.locator('nav[data-job-rail]');
const group = (page: Page, name: string) => nav(page).getByRole('button', { name: `${name} pages` });
const caret = (page: Page) => rail(page).getByRole('button', { name: 'Full menu' });
const panels = (page: Page) => page.locator('.frame-panel');
const railWidth = async (page: Page) => (await rail(page).boundingBox())!.width;
const pageLeft = async (page: Page) => (await page.locator('.frame-col').boundingBox())!.x;

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('1: hovering widens and moves nothing, and shows only that group\'s pages', async ({ page }) => {
  await page.goto('/#overview');
  await expect(rail(page)).toBeVisible();
  const width = await railWidth(page);
  const left = await pageLeft(page);
  // Passing the pointer straight down the bar flashes no list.
  await page.mouse.move(600, 400);
  await page.mouse.move(40, 120, { steps: 2 });
  await page.mouse.move(40, 700, { steps: 4 });
  await expect(panels(page)).toHaveCount(0);
  for (const [name, pages] of Object.entries(PAGES)) {
    await group(page, name).hover();
    await expect(panels(page)).toHaveCount(1);
    await expect(panels(page).getByRole('link')).toHaveText(pages);
    await expect(panels(page).locator('.frame-panel-title')).toHaveText(name);
    await expect(group(page, name)).toHaveAttribute('aria-expanded', 'true');
    expect(await railWidth(page)).toBe(width);
    expect(await pageLeft(page)).toBe(left);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`2: ${theme}: the narrow bar shows every word, readable and unclipped`, async ({ page }) => {
    await page.addInitScript(`localStorage.setItem('theme', ${JSON.stringify(theme)})`);
    await page.goto('/#overview');
    const width = await railWidth(page);
    expect(width).toBeGreaterThanOrEqual(76);
    expect(width).toBeLessThanOrEqual(88);
    const words = nav(page).locator('.frame-link-text');
    await expect(words).toHaveCount(WORDS.length);
    for (let i = 0; i < WORDS.length; i++) {
      const word = words.nth(i);
      await expect(word).toBeVisible();
      expect((await word.innerText()).replace(/\s+pages$/, '').replace(/\s+/g, ' ').trim()).toBe(WORDS[i]);
      const m = await word.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const link = el.closest('.frame-link')!.getBoundingClientRect();
        return { size: parseFloat(getComputedStyle(el).fontSize), w: r.width, h: r.height, sw: el.scrollWidth, sh: el.scrollHeight, inside: r.left >= link.left && r.right <= link.right };
      });
      expect(m.size).toBeGreaterThanOrEqual(11);
      expect(m.w).toBeGreaterThan(20);
      expect(m.sw).toBeLessThanOrEqual(Math.ceil(m.w));
      expect(m.sh).toBeLessThanOrEqual(Math.ceil(m.h));
      expect(m.inside).toBe(true);
    }
  });
}

test('3: clicking a job icon goes straight to its page', async ({ page }) => {
  const JOBS: Record<string, string> = { Overview: 'overview', Automate: 'automate', 'Daily report': 'daily', 'Build a chart': 'chart' };
  await page.goto('/#daily');
  for (const [name, id] of Object.entries(JOBS)) {
    await nav(page).getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(panels(page)).toHaveCount(0);
  }
});

test('4a: the pointer can travel from the icon into its list, and one click there opens the page', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Risk').hover();
  await expect(panels(page)).toHaveCount(1);
  const box = (await panels(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(await railWidth(page));
  const audit = panels(page).getByRole('link', { name: 'Audit' });
  await audit.hover();
  await page.waitForTimeout(400);
  await expect(panels(page)).toHaveCount(1);
  for (const name of PAGES.Risk) await expect(panels(page).getByRole('link', { name, exact: true })).toBeVisible();
  await audit.click();
  await expect(page).toHaveURL(/#audit$/);
  await expect(panels(page)).toHaveCount(0);
  await expect(group(page, 'Risk')).toHaveAttribute('aria-current', 'true');
  await group(page, 'Risk').hover();
  await expect(panels(page).getByRole('link', { name: 'Audit' })).toHaveAttribute('aria-current', 'page');
});

test('4b: clicking a group icon opens its list without moving; clicking again closes it', async ({ page }) => {
  await page.goto('/#overview');
  for (const name of GROUPS) {
    await group(page, name).click();
    await expect(panels(page)).toHaveCount(1);
    await expect(panels(page).locator('.frame-panel-title')).toHaveText(name);
    await expect(group(page, name)).toHaveAttribute('aria-expanded', 'true');
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#overview$/);
    await group(page, name).click();
    await expect(panels(page)).toHaveCount(0);
    await expect(group(page, name)).toHaveAttribute('aria-expanded', 'false');
    await page.waitForTimeout(300);
    await expect(panels(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#overview$/);
  }
});

test('4i: a click after the hover has opened the list keeps it open', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Change').hover();
  await expect(panels(page)).toHaveCount(1);
  await group(page, 'Change').click();
  await expect(panels(page)).toHaveCount(1);
  await expect(page).toHaveURL(/#overview$/);
  await group(page, 'Change').click();
  await expect(panels(page)).toHaveCount(0);
});

test('4j: clicking a page in a list the click opened opens that page and closes the list', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Change').click();
  await panels(page).getByRole('link', { name: 'Site lists' }).click();
  await expect(page).toHaveURL(/#lists$/);
  await expect(panels(page)).toHaveCount(0);
});

for (const key of ['Enter', 'Space']) {
  test(`4k: ${key} on a focused icon opens its list and moves to its first page`, async ({ page }) => {
    await page.goto('/#overview');
    await nav(page).getByRole('link', { name: 'Build a chart' }).focus();
    await page.keyboard.press('Tab');
    await expect(group(page, 'Status')).toBeFocused();
    await page.keyboard.press(key);
    await expect(panels(page)).toHaveCount(1);
    await expect(panels(page).getByRole('link', { name: 'Best practices', exact: true })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#overview$/);
    await page.keyboard.press('Escape');
    await expect(panels(page)).toHaveCount(0);
    await expect(group(page, 'Status')).toBeFocused();
  });
}

test('4c: leaving icon and list closes it; another icon replaces it', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Risk').hover();
  await expect(panels(page)).toHaveCount(1);
  await group(page, 'Inventory').hover();
  await expect(panels(page).locator('.frame-panel-title')).toHaveText('Inventory');
  await expect(panels(page)).toHaveCount(1);
  await expect(group(page, 'Risk')).toHaveAttribute('aria-expanded', 'false');
  await page.mouse.move(900, 500);
  await expect(panels(page)).toHaveCount(0);
});

test('4d: Escape closes the list without moving, returns to the icon, and it stays shut', async ({ page }) => {
  await page.goto('/#overview');
  const risk = group(page, 'Risk');
  await risk.hover();
  await expect(panels(page)).toHaveCount(1);
  await panels(page).getByRole('link', { name: 'Audit' }).focus();
  await page.keyboard.press('Escape');
  await expect(panels(page)).toHaveCount(0);
  await expect(risk).toBeFocused();
  await expect(page).toHaveURL(/#overview$/);
  await page.waitForTimeout(400);
  await expect(panels(page)).toHaveCount(0);
  await expect(risk).toHaveAttribute('aria-expanded', 'false');
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('4e: a tap shows the list without moving; a second tap closes it; a tap on a page opens it; a tap outside closes it', async ({ page }) => {
    await page.goto('/#overview');
    await group(page, 'Inventory').tap();
    await expect(panels(page)).toHaveCount(1);
    await group(page, 'Inventory').tap();
    await expect(panels(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#overview$/);
    await group(page, 'Inventory').tap();
    await expect(panels(page)).toHaveCount(1);
    await panels(page).getByRole('link', { name: 'DNS' }).tap();
    await expect(page).toHaveURL(/#dns$/);
    await expect(panels(page)).toHaveCount(0);
    await group(page, 'Risk').tap();
    await expect(panels(page)).toHaveCount(1);
    await page.touchscreen.tap(900, 500);
    await expect(panels(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#dns$/);
  });
});

test('5: the caret opens the full menu, moves the page over, and survives a refresh', async ({ page }) => {
  await page.goto('/#overview');
  const narrow = await railWidth(page);
  const left = await pageLeft(page);
  await expect(caret(page)).toBeVisible();
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'false');
  await caret(page).click();
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => railWidth(page)).toBeGreaterThan(200);
  const wide = await railWidth(page);
  // The page starts where the menu ends, so nothing is covered.
  expect(await pageLeft(page)).toBe(left + (wide - narrow));
  await page.mouse.move(900, 500);
  await page.waitForTimeout(250);
  expect(await railWidth(page)).toBe(wide);

  await page.reload();
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'true');
  expect(await railWidth(page)).toBe(wide);

  await caret(page).click();
  await expect.poll(() => railWidth(page)).toBe(narrow);
  expect(await pageLeft(page)).toBe(left);
  await page.reload();
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'false');
});

test('5: the menu still works when this browser blocks saved settings', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('storage blocked'); };
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k: string) { return k.startsWith('bloxsmith.nav') ? blocked() : get.call(this, k); };
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) { return k.startsWith('bloxsmith.nav') ? blocked() : set.call(this, k, v); };
  });
  await page.goto('/#overview');
  await caret(page).click();
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

// The mark is a solid outline plus bold text, so it does not depend on telling
// two colours apart.
const expectMarked = async (page: Page, selector: string) => {
  const m = await page.locator(selector).evaluate((el) => {
    const s = getComputedStyle(el);
    return { shadow: s.boxShadow, weight: Number(s.fontWeight) };
  });
  expect(m.shadow).toContain('inset');
  // A faint 1px ring since the owner's pick of 2026-11-24; bold text is the
  // second sign, so colour is never the only one.
  expect(m.shadow).toContain('1px');
  expect(m.weight).toBeGreaterThanOrEqual(600);
};

test('6: the current page is marked in the bar, the panel and the full menu', async ({ page }) => {
  await page.goto('/#overview');
  await expectMarked(page, 'nav[data-job-rail] a[aria-current="page"]');
  await page.goto('/#audit');
  await expect(group(page, 'Risk')).toHaveAttribute('aria-current', 'true');
  await expectMarked(page, '[data-nav-group="risk"] > button');
  await group(page, 'Risk').hover();
  await expect(panels(page).getByRole('link', { name: 'Audit' })).toHaveAttribute('aria-current', 'page');
  await expectMarked(page, '.frame-panel a[aria-current="page"]');
  await page.keyboard.press('Escape');
  await caret(page).click();
  await expectMarked(page, 'nav[data-job-rail] a[aria-current="page"]');
});

test('keyboard: every control is reachable, named and ringed, and groups report their state', async ({ page }) => {
  await page.goto('/#overview');
  await page.locator('.frame-skip').focus();
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      if (!el.closest('.frame-rail')) return null;
      const s = getComputedStyle(el);
      return { name: el.getAttribute('aria-label') || el.textContent?.replace(/\s+/g, ' ').trim() || '', ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 };
    });
    if (!f) break;
    expect(f.name).not.toBe('');
    expect(f.ring, `${f.name} shows a focus ring`).toBe(true);
    seen.push(f.name);
  }
  expect(seen).toContain('Full menu');
  for (const w of WORDS.slice(0, 4)) expect(seen).toContain(w);
  for (const g of GROUPS) expect(seen).toContain(`${g} pages`);

});

test('7: reaching an icon by keyboard opens its list, Tab walks every page, Enter opens one', async ({ page }) => {
  await page.goto('/#overview');
  await nav(page).getByRole('link', { name: 'Build a chart' }).focus();
  await page.keyboard.press('Tab');
  await expect(group(page, 'Status')).toBeFocused();
  await expect(group(page, 'Status')).toHaveAttribute('aria-expanded', 'true');
  await expect(panels(page)).toHaveCount(1);
  for (const name of PAGES.Status) {
    await page.keyboard.press('Tab');
    await expect(panels(page).getByRole('link', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(group(page, 'Inventory')).toBeFocused();
  await expect(panels(page)).toHaveCount(1);
  await expect(panels(page).locator('.frame-panel-title')).toHaveText('Inventory');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(panels(page).getByRole('link', { name: 'DNS' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#dns$/);
  await expect(panels(page)).toHaveCount(0);
});

test('reduced motion: the bar and the page do not animate', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#overview');
  const d = await rail(page).evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(d.split(',').every((x) => parseFloat(x) === 0)).toBe(true);
});

for (const width of [961, 1200, 1440, 2000]) {
  test(`no sideways page scroll at ${width}px, with the bar, a panel and the full menu`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#overview');
    await expect(caret(page)).toBeVisible();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(await fits()).toBe(true);
    await group(page, 'Change').hover();
    await expect(panels(page)).toHaveCount(1);
    expect(await fits()).toBe(true);
    const box = (await panels(page).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await caret(page).click();
    await page.waitForTimeout(200);
    expect(await fits()).toBe(true);
  });
}

// Zoomed in, or on a short window, the lowest group's list stays on screen.
test('10: on a short window the lowest group\'s list stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 961, height: 480 });
  await page.goto('/#overview');
  const ask = group(page, 'Ask');
  await ask.scrollIntoViewIfNeeded();
  await ask.hover();
  await expect(panels(page)).toHaveCount(1);
  const box = (await panels(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(480);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('4f: with focus inside the list, the pointer leaving does not close it', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Risk').hover();
  await expect(panels(page)).toHaveCount(1);
  const audit = panels(page).getByRole('link', { name: 'Audit' });
  // Reach Audit by keyboard.
  await audit.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(audit).toBeFocused();
  await page.mouse.move(900, 500);
  await page.waitForTimeout(400);
  await expect(panels(page)).toHaveCount(1);
  await expect(audit).toBeFocused();
  // Focus leaving the list closes it.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(panels(page).locator('.frame-panel-title')).not.toHaveText('Risk');
});

test('4g: Escape before the hover delay is up stops the list from opening', async ({ page }) => {
  await page.goto('/#overview');
  await group(page, 'Risk').hover();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await expect(panels(page)).toHaveCount(0);
});

// The rail is never unmounted in the app; opening the full menu is the one
// change that takes the small list away, so a pending open must not outlive it.
test('4h: switching menus while an open is pending leaves nothing running', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#overview');
  await group(page, 'Risk').hover();
  await caret(page).evaluate((el: HTMLElement) => el.click());
  await page.waitForTimeout(400);
  await caret(page).evaluate((el: HTMLElement) => el.click());
  await expect(caret(page)).toHaveAttribute('aria-expanded', 'false');
  await page.mouse.move(900, 500);
  await page.waitForTimeout(400);
  await expect(panels(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
