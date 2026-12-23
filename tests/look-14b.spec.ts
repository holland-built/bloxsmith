import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The ways into the customer demo (/present.html) from the app: its row on Demos
// and the search. With Demos switched off there is no way in.
const row = (page: Page) => page.locator('main tr', { hasText: 'Customer demo' });
async function world(page: Page, groups?: Record<string, boolean>) {
  await installBaselineWorld(page);
  if (groups) await page.route('**/api/vault/status*', async (route) => route.fulfill({ json:
    { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups: { ...groups, rev: 1 } } }));
}

test('Present opens the customer demo, and Back returns to Demos', async ({ page }) => {
  await world(page);
  await page.goto('/#demos');
  await row(page).getByRole('link', { name: 'Present Customer demo' }).click();
  await expect(page).toHaveURL(/\/present\.html$/);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demos');
});

test('with Demos off, nothing leads to the demo', async ({ page }) => {
  await world(page, { dashboard: true, automation: true, reports: true, demos: false });
  await page.goto('/#overview');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const search = page.getByRole('dialog');
  await search.locator('input').fill('overview');
  await expect(search.getByText('Overview', { exact: true }).first()).toBeVisible();
  await search.locator('input').fill('present a demo');
  await expect(search.getByText('Present a demo', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/#demos');
  await expect(page.locator('main [data-group-off]')).toBeVisible();
  await expect(page.locator('a[href^="present.html"]')).toHaveCount(0);
});

for (const how of ['button', 'shortcut']) test(`the search opens the customer demo by name, from its ${how}`, async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  // The page answers the shortcut only once it has started (as in dossier-page.spec.ts).
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  const search = page.getByRole('dialog').locator('input');
  await expect(async () => {
    if (!await search.isVisible()) await (how === 'button' ? page.getByRole('button', { name: 'Search', exact: true }).click() : page.keyboard.press('ControlOrMeta+k'));
    await expect(search).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await search.fill('present a demo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/present\.html$/);
});

test('Check readiness lists all seven samples, and keeps the place in a demo already going', async ({ page }) => {
  await page.goto('/present.html');
  await expect(page.locator('.pv-fold')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.goto('/#demos');
  await page.locator('main').getByRole('link', { name: /Check readiness/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Present a demo');
  await expect(page.locator('.pv-fold .pv-fact')).toHaveCount(7);
  for (const one of await page.locator('.pv-fold .pv-fact').all()) await expect(one).toContainText('Ready');
  await page.getByRole('button', { name: 'Resume · Stop 2' }).click();
  await expect(page.getByRole('region', { name: 'Presenter controls' })).toContainText('Stop 2 of 7');
});

for (const link of ['Check readiness', 'Present']) {
  test(`${link}: a reload keeps the stop, and time spent in the app is not counted`, async ({ page }) => {
    // Only Date.now is moved. Playwright's own clock also hides how the page was
    // opened (performance.getEntriesByType), which is what this checks.
    await page.addInitScript(() => {
      const real = Date.now.bind(Date);
      Date.now = () => real() + Number(sessionStorage.getItem('test-ahead') ?? 0);
    });
    const ahead = (minutes: number) => page.evaluate((ms) => sessionStorage.setItem('test-ahead', String(Number(sessionStorage.getItem('test-ahead') ?? 0) + ms)), minutes * 60_000);
    const minutes = async () => Number((await page.getByTestId('time-used').innerText()).split(':')[0]);
    const bar = page.getByRole('region', { name: 'Presenter controls' });
    const open = async () => {
      await page.goto('/#demos');
      await row(page).getByRole('link', { name: new RegExp(`^${link}`) }).click();
    };
    await open();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await bar.getByRole('button', { name: 'Next', exact: true }).click();
    await ahead(5);
    await expect.poll(minutes).toBe(5);
    await page.reload();
    await expect(bar).toContainText('Stop 2 of 7');
    expect(await minutes()).toBe(5);
    await page.goto('/#overview');
    await ahead(30);
    await open();
    await page.getByRole('button', { name: 'Resume · Stop 2' }).click();
    await expect(bar).toContainText('Stop 2 of 7');
    expect(await minutes()).toBe(5);
    // Back to the app, then the browser's Forward: the stop is still there, the time away is not.
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demos');
    await ahead(30);
    await page.goForward();
    await expect(bar).toContainText('Stop 2 of 7');
    expect(await minutes()).toBe(5);
  });
}
