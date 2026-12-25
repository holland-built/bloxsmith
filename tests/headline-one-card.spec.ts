import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

for (const view of ['novice', 'advanced'] as const) {
  test.describe(view, () => {
    test.use({ view });
    test('Servers and Devices use plain summaries', async ({ page }) => {
      await installBaselineWorld(page);
      await page.goto('/#infra');
      await expect(page.getByRole('tabpanel').locator('p').filter({ hasText: 'Discovered devices' })).toContainText('2');
      await expect(page.locator('.kpi-strip')).toHaveCount(0);
      await page.goto('/#assets');
      await expect(page.locator('[data-asset-headline]')).toContainText('2 found in all, 2 types');
      await expect(page.locator('.kpi-strip')).toHaveCount(0);
    });
  });
}
