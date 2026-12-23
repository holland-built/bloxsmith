import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test('attention links open the named server, indicator and network directly', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const rows = page.locator('[data-problem]');
  await expect(rows).toHaveCount(5);
  await expect(rows.first().getByRole('link')).toHaveAttribute('href', /kind=server&q=baseline-host-c/);
  await expect(rows.locator('a[href*="bad.baseline.example"]')).toHaveCount(1);
  await expect(rows.locator('a[href*="kind=network&q=10.30.0.0"]')).toHaveAttribute('href', /10.30.0.0%2F24/);
  await expect(page.locator('.ov-keys')).toHaveCount(0);
  await expect(page.locator('#calm-time')).toContainText(/Updated (just now|\d+ min ago)/);
});

test('five latest changes link each person to History', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const changes = page.locator('.ov-change');
  await expect(changes).toHaveCount(5);
  await expect(changes.first().locator('a[href*=who]')).toHaveAttribute('href', /^#history\?who=.+/);
});
