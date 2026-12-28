import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test('#incidents keeps Overview collapsed until Details is opened', async ({ page }) => {
  const hash = '#incidents?filter=a&filter=b&back=%23dns%3Fview%3Dinside';
  await page.goto('/' + hash);
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Overview');
  const list = page.getByRole('region', { name: 'Needs a look' });
  await expect(list.locator('[data-problem]').first()).toBeVisible();
  await expect(page.locator('.ov-fold[open]')).toHaveCount(0);
  const queue = page.locator('[data-panel-id="incidents-soc-queue"]');
  await expect(queue).toHaveCount(0);
  await openOverviewDetails(page);
  await expect(queue).toBeVisible();
  await expect(page.getByText('All findings', { exact: true })).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe(hash);
  const daily = '#daily?filter=critical&back=incidents?owner=network';
  await page.goto('/' + daily);
  await expect(queue).toHaveCount(0);
  await expect(page.locator('.ov-fold[open]')).toHaveCount(0);
  await expect(list).toBeVisible();
  expect(new URL(page.url()).hash).toBe(daily);
});

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('#audit leads with its working table', async ({ page }) => {
  await page.goto('/#audit');
  await expect(page.locator('[data-panel-id="audit-log"]')).toBeVisible();
  await expect(page.locator('[data-card-grid] [data-panel-id]').first()).toHaveAttribute('data-panel-id', 'audit-log');
});

test('#security opens Requests before mounting any chart', async ({ page }) => {
  await page.goto('/#security');
  await expect(page.getByRole('tabpanel', { name: 'Requests' }).locator('[data-sec-list] tbody button').first()).toBeVisible();
  await expect(page.locator('[data-panel-id]')).toHaveCount(0);
});

test('#changes keeps the cap note above its list', async ({ page }) => {
  await page.goto('/#changes');
  const list = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(list).toBeVisible();
  const note = (await page.locator('[data-changes-cap]').boundingBox())!;
  expect(note.y + note.height).toBeLessThanOrEqual((await list.boundingBox())!.y);
});
