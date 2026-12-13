import { tooltipFor } from './tooltip-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`Daily ${theme}: visible hover and readable status and tips`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await installBaselineWorld(page);
    await page.goto('/#daily');
    const fill = theme === 'light' ? 'rgb(233, 248, 240)' : 'rgb(18, 59, 44)';
    for (const [id, colour] of [
      ['subnets', theme === 'light' ? 'rgb(175, 40, 31)' : 'rgb(255, 155, 146)'],
      ['zones', theme === 'light' ? 'rgb(133, 67, 9)' : 'rgb(255, 203, 130)'],
    ]) {
      const tile = page.locator(`[data-daily-tile="${id}"]`);
      await tile.hover();
      await expect(tile).toHaveCSS('background-color', fill);
      await expect(tile.locator('.dy-verdict')).toHaveCSS('color', colour);
      await expect(tile.locator('.dy-num > span').first()).toHaveCSS('color', colour);
    }
    const wrap = page.locator('[data-daily-tile="zones"] .dy-tipwrap');
    const tip = await tooltipFor(page, wrap);
    await wrap.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(28, 29, 33)');
    await expect(tip).toHaveCSS('outline-color', theme === 'light' ? 'rgb(210, 210, 215)' : 'rgb(98, 102, 109)');
    await expect(tip).toHaveCSS('outline-width', '1px');
    await expect(tip).toHaveCSS('box-shadow', theme === 'light' ? 'rgba(0, 0, 0, 0.12) 0px 8px 24px 0px' : 'rgba(0, 0, 0, 0.35) 0px 8px 24px 0px');
  });
}
