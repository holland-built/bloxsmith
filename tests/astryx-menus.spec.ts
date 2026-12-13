import { test, expect, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { mkdirSync, writeFileSync } from 'node:fs';

const shots = '/private/tmp/astryx-menus-shots';
const phase = process.env.MENU_SHOTS_PHASE || 'after';
const chunk = '**/MenuControl-*.js';
// A name with a menu that is on screen at every width (a network's is in its
// detail, which a phone shows only once the row is opened).
const named = (page: Page) => page.locator('[data-panel-id="network-ipam-spaces"] a[data-item-link="space"]').first();

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

for (const kind of ['pages', 'item']) {
  for (const fail of [false, true]) {
    test(`${kind}: ${fail ? 'failed' : 'delayed'} download keeps size, links and focused row`, async ({ page }) => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route(chunk, async route => {
        await gate;
        if (fail) await route.abort('failed');
        else await route.continue();
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/#network');
      const trigger = kind === 'pages' ? page.getByRole('button', { name: 'All pages', exact: true }) : named(page);
      await trigger.focus();
      await trigger.press(kind === 'pages' ? 'ArrowDown' : 'Shift+F10');
      const menu = page.getByRole('menu');
      const items = menu.getByRole('menuitem');
      try {
        await expect(page.locator('.ax-menu-fallback')).toBeVisible();
        await expect(items.first()).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(items.nth(1)).toBeFocused();
        const href = await items.nth(1).getAttribute('href');
        const box = (await page.locator('.ax-menu-fallback, .ax-menu-host [popover]').boundingBox())!;
        release();
        if (fail) await expect(page.locator('[data-ax-failed]')).toHaveCount(1);
        else await expect(menu).toHaveClass(/astryx-dropdown-menu/);
        await expect(items.nth(1)).toBeFocused();
        await expect(items.nth(1)).toHaveAttribute('href', href!);
        const nextBox = (await page.locator('.ax-menu-fallback, .ax-menu-host [popover]').boundingBox())!;
        expect(Math.abs(nextBox.width - box.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(nextBox.height - box.height)).toBeLessThanOrEqual(1);
        await page.keyboard.press('End');
        await expect(items.last()).toBeFocused();
        await page.keyboard.press('Home');
        await expect(items.first()).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(items.last()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(trigger).toBeFocused();
      } finally { release(); }
    });
  }
}

for (const mode of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`screenshots and menu colour measurements: ${mode} ${width}`, async ({ page }) => {
      mkdirSync(shots, { recursive: true });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript(theme => localStorage.setItem('theme', theme), mode);
      await page.goto('/#network');
      await expect(named(page)).toBeVisible();
      if (width === 390) {
        await page.getByRole('button', { name: 'All pages', exact: true }).click();
        if (phase !== 'before') await expect(page.getByRole('menu')).toHaveClass(/astryx-dropdown-menu/);
      }
      await page.screenshot({ path: `${shots}/${phase}-navigation-${mode}-${width}.png`, animations: 'disabled' });
      if (width === 390) await page.keyboard.press('Escape');
      await named(page).click({ button: 'right' });
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      if (phase !== 'before') await expect(menu).toHaveClass(/astryx-dropdown-menu/);
      await page.screenshot({ path: `${shots}/${phase}-item-${mode}-${width}.png`, animations: 'disabled' });
      const measured = await menu.evaluate(el => {
        const row = el.querySelector('[role="menuitem"]')!;
        const css = getComputedStyle(row);
        const surface = el.closest('.ax-menu-fallback, .ax-menu-host [popover]') || el;
        return { text: css.color, rowBackground: css.backgroundColor, background: getComputedStyle(surface).backgroundColor,
          border: getComputedStyle(surface).borderColor, font: getComputedStyle(row.querySelector('span') || row).fontSize, outline: css.outlineColor, copy: getComputedStyle(el).getPropertyValue('--text-copy'),
          width: surface.getBoundingClientRect().width, height: surface.getBoundingClientRect().height };
      });
      writeFileSync(`${shots}/${phase}-item-${mode}-${width}.json`, JSON.stringify(measured, null, 2));
    });
  }
}

for (const kind of ['pages', 'item']) {
  test(`${kind}: cached menu opens with focus and stays nonmodal`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#network');
    const trigger = kind === 'pages' ? page.getByRole('button', { name: 'All pages', exact: true }) : named(page);
    for (let pass = 0; pass < 2; pass++) {
      await trigger.focus();
      await trigger.press(kind === 'pages' ? 'ArrowDown' : 'Shift+F10');
      const menu = page.getByRole('menu');
      await expect(menu).toHaveClass(/astryx-dropdown-menu/);
      await expect(menu.getByRole('menuitem').first()).toBeFocused();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      if (kind === 'pages') await expect(menu.getByRole('group')).toHaveCount(6);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
  });
}

test('A press beside the All pages drawer closes its loaded menu and Tab still reaches refresh', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#network');
  const trigger = page.getByRole('button', { name: 'All pages', exact: true });
  const menu = page.getByRole('menu');
  await trigger.click();
  await expect(menu).toHaveClass(/astryx-dropdown-menu/);
  await page.mouse.click(360, 500); // The drawer covers its own button.
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/#network$/);
  await trigger.click();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  const footer = page.locator('.frame-menu-foot');
  expect(await footer.evaluate(el => el.contains(document.activeElement))).toBe(true);
  // Past Settings, the last of them, Tab starts again at the first page.
  const settings = footer.getByRole('button', { name: 'Open Settings' });
  for (let i = 0; i < 6 && !await settings.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(settings).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(settings).toBeFocused();
});

// On a touch screen every menu row keeps the app's 44px finger floor
// (index.css, pointer: coarse), in the plain stand-in and once Astryx loads.
test.describe('touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const kind of ['pages', 'item']) {
    for (const standIn of [false, true]) {
      test(`${kind}: ${standIn ? 'stand-in' : 'Astryx'} menu rows are at least 44px tall`, async ({ page }) => {
        if (standIn) await page.route(chunk, route => route.abort('failed'));
        await page.goto('/#network');
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
        const trigger = kind === 'pages' ? page.getByRole('button', { name: 'All pages', exact: true }) : named(page);
        await trigger.focus();
        await trigger.press(kind === 'pages' ? 'ArrowDown' : 'Shift+F10');
        const menu = page.getByRole('menu');
        if (standIn) await expect(page.locator('[data-ax-failed]')).toHaveCount(1);
        else await expect(menu).toHaveClass(/astryx-dropdown-menu/);
        await expect(menu.getByRole('menuitem').first()).toBeVisible();
        // Poll: the item menu scales in, so a row reads a hair short mid-animation.
        await expect.poll(() => menu.getByRole('menuitem').evaluateAll(rows =>
          Math.min(...rows.map(r => r.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(44);
      });
    }
  }
});
