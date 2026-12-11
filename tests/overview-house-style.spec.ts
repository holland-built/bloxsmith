import { tooltipFor } from './tooltip-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`Overview ${theme}: house surfaces and readable hovered status`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await installBaselineWorld(page);
    await page.goto('/#overview');
    const card = page.locator('.br-read > section').first();
    await expect(card).toHaveCSS('border-radius', '12px');
    await expect(card).toHaveCSS('box-shadow', 'none');
    await expect(page.locator('.ov-card').first()).toHaveCSS('border-radius', '12px');
    const tile = page.getByRole('button', { name: /^DHCP / });
    await tile.hover();
    const fill = theme === 'light' ? 'rgb(232, 232, 237)' : 'rgb(28, 29, 33)';
    await expect(tile.locator('.ov-kpi-in')).toHaveCSS('background-color', fill);
    await expect(tile.locator('.ov-kpi-in')).toHaveCSS('border-radius', '10px');
    await expect(tile.locator('.ov-verdict')).toHaveCSS('color', theme === 'light' ? 'rgb(128, 98, 0)' : 'rgb(255, 206, 47)');
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(tile.locator('.ov-kpi-in')).toHaveCSS('background-color', fill);
    const wrap = page.locator('.br-updated .ov-tipwrap').first();
    const tip = await tooltipFor(page, wrap);
    await wrap.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(28, 29, 33)');
    await expect(tip).toHaveCSS('outline-color', theme === 'light' ? 'rgb(210, 210, 215)' : 'rgb(98, 102, 109)');
    await expect(tip).toHaveCSS('outline-width', '1px');
    await expect(tip).toHaveCSS('box-shadow', theme === 'light' ? 'rgba(0, 0, 0, 0.12) 0px 8px 24px 0px' : 'rgba(0, 0, 0, 0.35) 0px 8px 24px 0px');
  });
}
