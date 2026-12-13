import { test, expect, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// A1: one fixed-width side list, six collapsible groups, no hover menus or
// duplicate shortcuts. Group state is saved; visiting a page opens its group.
const GROUPS = ['Overview', 'Investigate', 'Make a change', 'History', 'Demos', 'Reports'];
const PAGES: Record<string, string[]> = {
  Overview: ['Overview', 'Morning review', 'Ask AI'],
  Investigate: ['Networks and DHCP', 'DNS', 'Devices and IP history', 'Servers and services', 'Security events', 'Incidents', 'Check risky names'],
  'Make a change': ['Make a change', 'Reserve an IP', 'Create a network', 'Create or edit an item', 'Block or allow websites'],
  History: ['Changes by item', 'Activity', 'Undo a job'],
  Demos: ['Build a demo', 'Demo server', 'Regional sites', 'Build a lab', 'Practise with a risky name'],
  Reports: ['Check setup', 'Monthly results', 'Compare a site', 'Build a chart', 'Coverage gaps'],
};
// The groups whose name opens a page of its own, listing what is in them.
const INDEXES = ['Investigate', 'Demos', 'Reports'];
const LINKS = GROUPS.flatMap((name) => [...(INDEXES.includes(name) ? [name] : []), ...PAGES[name]]);
const rail = (page: Page) => page.locator('.frame-rail');
const nav = (page: Page) => page.locator('nav[data-job-rail]');
const group = (page: Page, name: string) => nav(page).getByRole('button', { name: `${name} pages` });
const railWidth = async (page: Page) => (await rail(page).boundingBox())!.width;
const pageLeft = async (page: Page) => (await page.locator('.frame-col').boundingBox())!.x;
async function openGroups(page: Page) {
  for (const name of GROUPS) {
    if (await group(page, name).getAttribute('aria-expanded') === 'false') await group(page, name).click();
  }
}

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('hovering changes neither the menu width nor the open groups', async ({ page }) => {
  await page.goto('/#overview');
  await expect(rail(page)).toBeVisible();
  expect(await railWidth(page)).toBe(232);
  const left = await pageLeft(page);
  for (const name of GROUPS) {
    const before = await group(page, name).getAttribute('aria-expanded');
    await group(page, name).hover();
    await page.waitForTimeout(400);
    await expect(group(page, name)).toHaveAttribute('aria-expanded', before!);
    expect(await railWidth(page)).toBe(232);
    expect(await pageLeft(page)).toBe(left);
  }
  await expect(page.locator('.frame-panel')).toHaveCount(0);
  await expect(rail(page).getByRole('button', { name: 'Full menu' })).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: every menu name is readable and the current page is bold on the rail's green row`, async ({ page }) => {
    await page.addInitScript((mode) => localStorage.setItem('theme', mode), theme);
    await page.goto('/#overview');
    await openGroups(page);
    await expect(nav(page).getByRole('link')).toHaveText(LINKS);
    await expect(nav(page).locator('.menu-subheading')).toHaveText(['Prepare a demo account', 'Samples only']);
    for (const link of await nav(page).getByRole('link').all()) {
      await link.scrollIntoViewIfNeeded();
      const size = await link.evaluate((el) => ({
        font: parseFloat(getComputedStyle(el).fontSize),
        width: el.clientWidth, scrollWidth: el.scrollWidth,
      }));
      expect(size.font).toBeGreaterThanOrEqual(13);
      expect(size.scrollWidth).toBeLessThanOrEqual(size.width);
    }
    const current = nav(page).getByRole('link', { name: 'Overview', exact: true });
    await expect(current).toHaveAttribute('aria-current', 'page');
    const style = await current.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = 'var(--color-rail-active)';
      el.appendChild(probe);
      const expected = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { background: getComputedStyle(el).backgroundColor, expected, weight: Number(getComputedStyle(el).fontWeight) };
    });
    expect(style.background).toBe(style.expected);
    expect(style.weight).toBeGreaterThanOrEqual(600);
    await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(1);
  });
}

test('each group opens and closes in place without changing the page', async ({ page }) => {
  await page.goto('/#overview');
  const left = await pageLeft(page);
  for (const name of GROUPS) {
    const button = group(page, name);
    if (await button.getAttribute('aria-expanded') === 'true') await button.click();
    await expect(nav(page).getByRole('group', { name, exact: true })).toHaveCount(0);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(nav(page).getByRole('group', { name, exact: true }).getByRole('link')).toHaveText(PAGES[name]);
    expect(await pageLeft(page)).toBe(left);
    await expect(page).toHaveURL(/#overview$/);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
  }
});

test('saved groups survive a reload and a new page opens its own group', async ({ page }) => {
  await page.goto('/#overview');
  // A first visit: only the group you are in is open.
  for (const name of GROUPS) await expect(group(page, name)).toHaveAttribute('aria-expanded', String(name === 'Overview'));
  // Open them all, then fold them all.
  await openGroups(page);
  for (const name of GROUPS) await group(page, name).click();
  await page.reload();
  // All folded stays as saved; only the current page's group opens.
  await expect(group(page, 'Overview')).toHaveAttribute('aria-expanded', 'true');
  for (const name of GROUPS.slice(1)) await expect(group(page, name)).toHaveAttribute('aria-expanded', 'false');
  await group(page, 'Demos').click();
  await page.reload();
  await expect(group(page, 'Demos')).toHaveAttribute('aria-expanded', 'true');
  await expect(group(page, 'Make a change')).toHaveAttribute('aria-expanded', 'false');
  await page.goto('/#automate?job=edit');
  await expect(group(page, 'Make a change')).toHaveAttribute('aria-expanded', 'true');
  await expect(nav(page).getByRole('link', { name: 'Create or edit an item', exact: true })).toHaveAttribute('aria-current', 'page');
});

const MOVED: [string, string[]][] = [
  ['["status","inventory","risk","change","ask"]', ['overview']],
  // Not a list of groups, so nothing is saved and only the group you are in is open.
  ['{"dashboard":true}', ['overview']],
  ['broken', ['overview']],
  ['[]', ['overview']],
  ['["dashboard"]', ['overview', 'investigate', 'history', 'reports']],
  ['["automate"]', ['make-a-change', 'history', 'overview']],
  ['["demo"]', ['demos', 'overview']],
  ['["demo","unknown","reports"]', ['demos', 'reports', 'overview']],
];
for (const [saved, open] of MOVED) {
  test(`saved groups ${saved} open ${open.join(', ')}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((value) => localStorage.setItem('bloxsmith.nav.open', value), saved);
    await page.goto('/#overview');
    const ids = ['overview', 'investigate', 'make-a-change', 'history', 'demos', 'reports'];
    for (const [i, name] of GROUPS.entries()) {
      await expect(group(page, name)).toHaveAttribute('aria-expanded', String(open.includes(ids[i])));
    }
    const kept = () => page.evaluate(() => localStorage.getItem('bloxsmith.nav.open')!);
    if (saved.startsWith('[')) await expect.poll(async () => JSON.parse(await kept())).toEqual(open);
    else {
      // Nothing is saved until a group is opened or folded, and then it is a list.
      expect(await kept()).toBe(saved);
      await group(page, 'Demos').click();
      await expect.poll(kept).toBe('["overview","demos"]');
    }
    expect(errors).toEqual([]);
  });
}

test('the menu still works when this browser blocks saved settings', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('bloxsmith.nav')) throw new Error('storage blocked');
      return get.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('bloxsmith.nav')) throw new Error('storage blocked');
      return set.call(this, key, value);
    };
  });
  await page.goto('/#overview');
  await expect(group(page, 'Demos')).toHaveAttribute('aria-expanded', 'false');
  await group(page, 'Demos').click();
  await expect(group(page, 'Demos')).toHaveAttribute('aria-expanded', 'true');
  await group(page, 'Demos').click();
  await expect(group(page, 'Demos')).toHaveAttribute('aria-expanded', 'false');
  await group(page, 'Demos').click();
  await nav(page).getByRole('link', { name: 'Regional sites', exact: true }).click();
  await expect(page).toHaveURL(/#demo-data$/);
  expect(errors).toEqual([]);
});

for (const key of ['Enter', 'Space']) {
  test(`${key} toggles a group; Tab reaches its pages and Enter opens one`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bloxsmith.nav.open', '[]'));
    await page.goto('/#overview');
    const button = group(page, 'Make a change');
    await button.focus();
    await page.keyboard.press(key);
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toBeFocused();
    for (const name of PAGES['Make a change']) {
      await page.keyboard.press('Tab');
      const link = nav(page).getByRole('link', { name, exact: true });
      await expect(link).toBeFocused();
      const ring = await link.evaluate((el) => {
        const css = getComputedStyle(el);
        return css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2;
      });
      expect(ring).toBe(true);
    }
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#lists$/);
    await expect(page.locator('main')).toBeFocused();
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('a tap opens or closes a group, and a page tap navigates', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bloxsmith.nav.open', '[]'));
    await page.goto('/#overview');
    await group(page, 'Make a change').tap();
    await expect(group(page, 'Make a change')).toHaveAttribute('aria-expanded', 'true');
    await group(page, 'Make a change').tap();
    await expect(group(page, 'Make a change')).toHaveAttribute('aria-expanded', 'false');
    await group(page, 'Make a change').tap();
    await nav(page).getByRole('link', { name: 'Block or allow websites', exact: true }).tap();
    await expect(page).toHaveURL(/#lists$/);
    await expect(nav(page).getByRole('link', { name: 'Block or allow websites', exact: true })).toHaveAttribute('aria-current', 'page');
  });
});

test('reduced motion: folding a group does not animate the menu width', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#overview');
  await group(page, 'Demos').click();
  const duration = await rail(page).evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration.split(',').every((value) => parseFloat(value) === 0)).toBe(true);
  expect(await railWidth(page)).toBe(232);
});

for (const width of [768, 961, 1200, 1440, 2000]) {
  test(`all groups fit without sideways scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#overview');
    await openGroups(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(await pageLeft(page)).toBe(await railWidth(page));
    // Slimmer on a narrow computer, and never anything in between.
    expect(await railWidth(page)).toBe(width <= 1160 ? 195 : 232);
  });
}

test('on a short window the menu scrolls to its last page without moving the page', async ({ page }) => {
  await page.setViewportSize({ width: 961, height: 480 });
  await page.goto('/#overview');
  await openGroups(page);
  const last = nav(page).getByRole('link', { name: 'Coverage gaps', exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect(await nav(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
