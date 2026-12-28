import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.use({ viewport: { width: 1440, height: 900 } });

test('the list fits the chosen desktop width and remembers folds independently', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const list = page.getByRole('region', { name: 'Needs a look' });
  await expect(list).toBeVisible();
  expect((await list.boundingBox())!.width).toBe(1160);
  await expect(page.locator('.ov-fold[open]')).toHaveCount(0);
  await page.locator('.ov-fold summary').last().click();
  await expect(page.locator('[data-board]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-board]')).toBeVisible();
  await expect(page.locator('[data-panel-id="dns-hero"]')).toHaveCount(0);
});
