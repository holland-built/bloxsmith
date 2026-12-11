import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
  test(`review switches ${theme} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    const phase = process.env.SWITCH_SHOTS_PHASE;
    await page.goto('/#overview');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Write access', exact: true }).click();
    await expect(sheet.locator('.astryx-switch:visible')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/fix-${phase}-${theme}-${width}-tenant.png` });
    for (const name of ['Show the Health Check report', 'Ask for a change reference']) {
      await expect(sheet.getByRole('switch', { name, exact: true })).toBeVisible();
    }
    await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/fix-${phase}-${theme}-${width}-demo.png` });
    await page.keyboard.press('Escape');
    await page.goto('/#chart');
    await expect(page.getByRole('switch', { name: 'Show technical names' })).toBeVisible();
    await expect(page.locator('.astryx-switch:visible')).toHaveCount(1);
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/fix-${phase}-${theme}-${width}-chart.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
  test(`Settings switches ${theme} at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#overview');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
    const phase = process.env.SWITCH_SHOTS_PHASE;
    if (phase !== 'before') await expect(sheet.locator('.astryx-segmented-control')).toHaveCount(2);
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/${phase}-${theme}-${width}-appearance.png` });
    await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
    if (phase !== 'before') await expect(sheet.locator('[data-group-switches] .astryx-switch')).toHaveCount(3);
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/${phase}-${theme}-${width}-groups.png` });
    // This fails on the old checkbox implementation after saving its pictures.
    await expect(sheet.locator('[data-group-switches] .astryx-switch')).toHaveCount(3);
    await expect(sheet.getByRole('switch', { name: 'Product', exact: true })).toBeChecked();
    await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
    await expect(sheet.locator('.astryx-segmented-control')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    // Optional local evidence: render the owner's built preview at the same size.
    const referenceDir = process.env.SWITCH_REFERENCE_PATH;
    if (phase === 'after' && referenceDir) {
      const reference = await context.newPage();
      await reference.setViewportSize({ width, height: 900 });
      await reference.route('**/__switch-reference/**', async route => {
        const relative = new URL(route.request().url()).pathname.split('/__switch-reference/')[1];
        const file = path.join(referenceDir, relative || 'index.html');
        const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html';
        await route.fulfill({ contentType, body: await readFile(file) });
      });
      await reference.goto('/__switch-reference/index.html');
      await reference.getByRole('radiogroup', { name: 'Colour mode' }).getByRole('radio', { name: theme === 'light' ? 'Light' : 'Dark', exact: true }).click();
      await reference.evaluate(() => document.fonts.ready);
      await reference.screenshot({ path: `/private/tmp/astryx-switches-shots/reference-${theme}-${width}.png` });
      await reference.close();
    }
  });
}

test.describe('phone touch controls', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('small switches retain copy-sized labels and usable touch targets', async ({ page }) => {
    await page.goto('/#overview');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
    const product = sheet.getByRole('switch', { name: 'Product', exact: true });
    await expect(sheet.locator('[data-group-switches] .astryx-switch')).toHaveCount(3);
    const sizes = await product.evaluate(el => {
      const field = el.closest('.ax-switch')!;
      const label = field.querySelector('label')!;
      const track = field.querySelector('.astryx-switch')!.getBoundingClientRect();
      return { label: getComputedStyle(label).fontSize, copy: getComputedStyle(field).getPropertyValue('--text-copy').trim(), width: track.width, height: track.height, hit: el.getBoundingClientRect().height };
    });
    expect(sizes).toEqual({ label: sizes.copy, copy: sizes.copy, width: 32, height: 20, hit: 44 });
    await sheet.getByRole('button', { name: 'Appearance', exact: true }).tap();
    await sheet.getByRole('radio', { name: 'Dark theme' }).tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
