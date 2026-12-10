import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Every /api/ response is faked from tests/page-fixtures.ts.
//
// This file sat in playwright.config.ts's LINUX_CI_UNPROVEN_SPECS, described as
// failing on ubuntu for "platform layout/timing" reasons. That description was
// never measured — the one run behind it (31499474048) had NO TENANT as well as
// a different OS, so it could not tell the two apart. Running these same tests
// on macOS through scripts/e2e.sh, which also has no tenant, reproduced most of
// the failures: the missing data was doing the work, not the platform.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('light theme from localStorage applies pre-paint', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await page.goto('/');
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(theme).toBe('light');
});

test('default theme is Auto; Settings can switch to light and it persists', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // The switch lives in Settings now, not the top bar.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Auto theme' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Light theme' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const stored = await page.evaluate(() => localStorage.getItem('theme'));
  expect(stored).toBe('light');

  await page.reload();
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(theme).toBe('light');
});

test('Auto follows the computer, including changes while the page is open', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();
});

for (const width of [390, 1280]) {
  test(`header cycles Light, Dark, Auto and remembers Auto at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const toggle = page.locator('header [data-theme-toggle]');
    const html = page.locator('html');
    await expect(toggle).toHaveAccessibleName('Switch to light mode');
    await toggle.click();
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light');
    await expect(toggle).toHaveAccessibleName('Switch to dark mode');
    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
    await expect(toggle).toHaveAccessibleName('Switch to Auto mode');
    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('system');
    await page.reload();
    await expect(toggle).toHaveAccessibleName('Switch to light mode');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('system');
  });
}

test('charts recolor under light theme', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await page.goto('/#overview');

  // Grid lines are zero-height <line> elements (horizontal gridlines), so
  // Playwright's bounding-box visibility check reports them "hidden" even
  // though they render — assert on the parent group instead.
  await expect(page.locator('.recharts-cartesian-grid').first()).toBeVisible();
  const grid = page.locator('.recharts-cartesian-grid line').first();
  await grid.waitFor({ state: 'attached' });
  const stroke = await grid.getAttribute('stroke');

  expect(stroke).not.toBeNull();
  expect(stroke).not.toBe('#222');
  const isLight = stroke === 'var(--color-grid)' || /^#(f|e|d|c)/i.test(stroke as string);
  expect(isLight).toBe(true);
});
