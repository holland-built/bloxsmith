import { test, expect, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// What the run of the 10 real tasks and the demo found (mockups/new-look/clicks-after.md).

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('bloxsmith.nav.open'));
  await installBaselineWorld(page);
});

test('a DNS problem is one click from Overview, also when no line above is about lookups', async ({ page }) => {
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need');
  await page.locator('.calm-side').getByRole('link', { name: 'DNS', exact: true }).click();
  await expect(page).toHaveURL(/#dns/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DNS');
});

test('a search result has Help in the header like every other page', async ({ page }) => {
  await page.goto('/#dossier?q=10.1.2.3');
  await openMore(page);
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog', { name: /^Help/ })).toContainText('Moving around');
});
