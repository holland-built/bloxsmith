import { test, expect } from './fixtures';
import { installFixtures } from './page-fixtures';

test('a saved layout cannot hide DNS Services from Traffic', async ({ page }) => {
  await installFixtures(page, 'dns');
  const name = '__layout_dns';
  await page.route('**/api/views', r => r.fulfill({ json: { views: [{ name }] } }));
  await page.route('**/api/views/' + name, r => r.fulfill({ json: { name, layout: { version: 1, hidden: ['dns-services'] } } }));
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator('[data-panel-id="dns-services"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arrange panels' })).toHaveCount(0);
});
