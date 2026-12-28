import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test('attention links open the named server, indicator and network directly', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  const rows = page.locator('[data-problem]');
  // Five by rank, plus the two failures that used to sit behind "Show 2 more".
  await expect(rows).toHaveCount(7);
  await expect(page.locator('[data-problem="device-syncs"]')).toBeVisible();
  for (const toggle of await rows.locator('button[aria-expanded=false]').all()) await toggle.click();
  await expect(rows.locator('a[href*="kind=server&q=baseline-host-c"]').first()).toHaveAttribute('href', /kind=server&q=baseline-host-c/);
  // The named security event is inside the one security line, which opens Security.
  await expect(page.locator('[data-problem="security"]')).toContainText('bad.baseline.example');
  await expect(page.locator('[data-problem="security"] a[href="#security?severity=high"]')).toHaveAttribute('href', '#security?severity=high');
  await expect(page.locator('[data-problem^="event-"]')).toHaveCount(0);
  await expect(rows.locator('a[href*="kind=network&q=10.30.0.0"]')).toHaveAttribute('href', /10.30.0.0%2F24/);
  await expect(page.locator('.ov-keys')).toHaveCount(0);
  await expect(page.locator('#calm-time')).toContainText(/Updated (just now|\d+ min ago)/);
});

test('automatic changes fold into one line with no account id on screen', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#overview');
  // The baseline's five changes are all by automated accounts.
  await page.locator('summary', { hasText: /^Details/ }).click();
  const changes = page.locator('.ov-change');
  await expect(changes).toHaveCount(1);
  await expect(changes).toContainText('Automatic jobs changed IP addresses, networks and more');
  await expect(changes.locator('a')).toHaveCount(0);
});
