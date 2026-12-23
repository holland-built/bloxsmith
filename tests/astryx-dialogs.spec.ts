import { test, expect, openSettings as openSheet } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

// The header button Settings is opened from, and where focus comes back to.
const settings = (page: Page) => page.getByRole('button', { name: 'Parts and settings', exact: true });
async function openPalette(page: Page) {
  await page.locator('.calm-top .search').focus();
  await page.keyboard.press('Control+k');
  return page.getByRole('dialog', { name: 'Command palette' });
}

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

for (const width of [1440]) for (const theme of ['light', 'dark']) {
  test(`shell pictures ${theme} ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#overview');
    const phase = process.env.DIALOG_SHOTS_PHASE;
    const shot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (phase === 'after') {
        const dialog = page.getByRole('dialog');
        await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
        const colours = await dialog.evaluate(el => {
          const style = getComputedStyle(el);
          let painted = el.querySelector('.ax-dialog-body') as Element;
          while (getComputedStyle(painted).backgroundColor === 'rgba(0, 0, 0, 0)' && painted.parentElement) painted = painted.parentElement;
          return { background: getComputedStyle(painted).backgroundColor, shell: style.backgroundColor, text: style.color, font: style.fontFamily };
        });
        expect(colours.background).toBe(colours.shell);
        await writeFile(`/private/tmp/astryx-dialogs-shots/colours-${theme}-${width}-${name}.json`, JSON.stringify(colours));
      }
      if (phase) await page.screenshot({ path: `/private/tmp/astryx-dialogs-shots/${phase}-${theme}-${width}-${name}.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    };
    await openSheet(page);
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
    await expect(sheet.getByRole('radio', { name: 'Light theme' })).toBeVisible();
    await shot('settings');
    await sheet.getByRole('button', { name: 'What these controls do', exact: true }).click();
    const help = page.getByRole('dialog', { name: 'What these controls do' });
    await expect(help).toBeVisible();
    await shot('help');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Help for this page' }).click();
    const docs = page.getByRole('dialog', { name: 'Help: Overview' });
    await expect(docs).toBeVisible();
    await shot('docs');
    await page.keyboard.press('Escape');
    const palette = await openPalette(page);
    await expect(palette).toBeVisible();
    await shot('palette');
    // The old implementation fails here, after saving all four before pictures.
    await expect(palette).toHaveAttribute('data-ax-overlay', 'ready');
    expect(await palette.evaluate(el => el instanceof HTMLDialogElement && el.matches(':modal'))).toBe(true);
    await page.keyboard.press('Escape');
  });
}

for (const kind of ['dialog', 'drawer']) {
  for (const outcome of ['loaded', 'failed']) {
    test(`${kind}: delayed shell ${outcome} keeps contents, focus, size and dismissal`, async ({ page }) => {
      let finish!: () => void;
      const held = new Promise<void>(resolve => { finish = resolve; });
      await page.route('**/assets/DialogSurface-*.js', async route => {
        await held;
        if (outcome === 'failed') await route.abort('failed');
        else await route.continue();
      });
      await page.goto('/#overview');
      const opener = kind === 'drawer' ? settings(page) : page.locator('.calm-top .search');
      const open = async () => {
        if (kind === 'drawer') await openSheet(page);
        else { await opener.focus(); await page.keyboard.press('Control+k'); }
      };
      await open();
      const dialog = page.getByRole('dialog', { name: kind === 'drawer' ? 'Settings' : 'Command palette', exact: true });
      await expect(dialog).toHaveAttribute('data-ax-overlay', 'plain');
      const before = await dialog.boundingBox();
      if (kind === 'drawer') {
        await expect(dialog).toBeFocused();
        await dialog.getByRole('button', { name: 'Integrations', exact: true }).click();
      } else await expect(dialog.getByRole('combobox')).toBeFocused();
      const checkEnds = async () => {
        const first = kind === 'drawer' ? dialog.getByRole('button', { name: 'Close', exact: true }) : dialog.getByRole('combobox');
        await first.focus();
        await page.keyboard.press('Shift+Tab');
        expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
        if (kind === 'drawer') await expect(first).not.toBeFocused();
        await page.keyboard.press('Tab');
        await expect(first).toBeFocused();
      };
      await checkEnds();
      const input = kind === 'drawer' ? dialog.getByLabel('Axur API key') : dialog.getByRole('combobox');
      await input.fill('draft that must survive');
      await input.evaluate(el => { (window as any).__dialogInput = el; (el as HTMLInputElement).setSelectionRange(3, 7); });
      finish();
      if (outcome === 'loaded') await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
      else await expect(page.locator('[data-ax-failed="true"]').filter({ has: dialog })).toHaveCount(1);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('draft that must survive');
      expect(await input.evaluate(el => el === (window as any).__dialogInput)).toBe(true);
      expect(await input.evaluate(el => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd])).toEqual([3, 7]);
      const after = await dialog.boundingBox();
      expect(after!.width).toBeCloseTo(before!.width, 0);
      if (kind === 'drawer') expect(after!.height).toBeCloseTo(before!.height, 0);
      for (let i = 0; i < 16; i++) {
        await page.keyboard.press(i % 2 ? 'Tab' : 'Shift+Tab');
        expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
      }
      await checkEnds();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      // A rejected module remains a working stand-in on the next open too.
      await open();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
    });
  }
}

for (const kind of ['dialog', 'drawer']) {
  test(`${kind}: closing before the shell arrives does not reopen or steal focus`, async ({ page }) => {
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    await page.route('**/assets/DialogSurface-*.js', async route => { await held; await route.continue(); });
    await page.goto('/#overview');
    const opener = kind === 'drawer' ? settings(page) : page.locator('.calm-top .search');
    if (kind === 'drawer') await openSheet(page);
    else { await opener.focus(); await page.keyboard.press('Control+k'); }
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAttribute('data-ax-overlay', 'plain');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    const downloaded = page.waitForResponse('**/assets/DialogSurface-*.js');
    finish();
    await downloaded;
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}

test('Palette navigation leaves focus on the destination page', async ({ page }) => {
  await page.goto('/#overview');
  const palette = await openPalette(page);
  await palette.getByRole('combobox').fill('DNS');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText('DNS');
  await expect(page.getByRole('main', { name: 'DNS page' })).toBeFocused();
  // The Enter that picked must not also press the opener once focus returns to it.
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('main', { name: 'DNS page' })).toBeFocused();
});

test('Settings cannot close during a save, then backdrop dismissal works', async ({ page }) => {
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/vault/axur', async route => {
    await held;
    await route.fulfill({ json: { ok: true, stored: true } });
  });
  await page.goto('/#overview');
  await openSheet(page);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
  await dialog.getByRole('button', { name: 'Integrations', exact: true }).click();
  await dialog.getByLabel('Axur API key').fill('synthetic-key');
  await dialog.getByRole('button', { name: 'Save Axur key' }).click();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.mouse.click(10, 300);
  await expect(dialog).toBeVisible();
  finish();
  await expect(dialog.getByText('Axur key saved.', { exact: true })).toBeVisible();
  await page.mouse.click(10, 300);
  await expect(dialog).toHaveCount(0);
  await expect(settings(page)).toBeFocused();
});
