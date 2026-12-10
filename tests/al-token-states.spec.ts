import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

for (const theme of ['light', 'dark']) {
  test.describe(`${theme} token states`, () => {
    test.beforeEach(async ({ page }) => {
      await installBaselineWorld(page);
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
      await page.setViewportSize({ width: 1440, height: 1000 });
    });

    test('job examples change fill on hover', async ({ page }) => {
      await page.goto('/#ai');
      const example = page.locator('[data-job-example]').first();
      await expect(example).toBeVisible();
      const before = await example.evaluate((el) => getComputedStyle(el).backgroundColor);
      await example.hover();
      await expect.poll(() => example.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);
    });

    test('the selected asset uses the selected-row fill', async ({ page }) => {
      await page.goto('/#assets');
      const row = page.locator('[data-panel-id="assets-list"] tbody tr').filter({ hasText: 'baseline-asset-a' });
      await row.click();
      await page.mouse.move(0, 0);
      await expect(row).toHaveCSS('background-color', theme === 'light' ? 'rgb(232, 232, 237)' : 'rgb(28, 29, 33)');
    });
  });
}
