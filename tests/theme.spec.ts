import { test, expect, openPartsMenu, openSettings } from './fixtures';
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
  await openSettings(page);
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('radio', { name: 'Auto theme' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('radio', { name: 'Light theme' }).click();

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
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(250, 250, 250)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 10, 10)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(250, 250, 250)');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();
});

test('Parts and settings offers Light, Dark and Auto, and remembers the pick', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  const pick = async (name: string) => {
    if (!await page.getByRole('dialog', { name: 'Parts and settings' }).isVisible()) await openPartsMenu(page);
    await page.getByRole('radio', { name, exact: true }).click();
    await expect(page.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
    return page.evaluate(() => localStorage.getItem('theme'));
  };
  expect(await pick('Light theme')).toBe('light');
  expect(await pick('Dark theme')).toBe('dark');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await pick('Auto theme')).toBe('system');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('system');
});

test('charts recolor under light theme', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
    localStorage.setItem('overview.Details', 'open');
  });
  // The columns on Overview: each theme paints its own colour, from the theme.
  const fill = async (theme: string) => {
    await page.evaluate((t) => localStorage.setItem('theme', t), theme);
    await page.reload();
    const bar = page.locator('[data-panel-id="dns-hero"] .recharts-bar-rectangle path').last();
    await expect(bar).toBeVisible({ timeout: 15_000 });
    const painted = await bar.evaluate((el) => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--color-series-1)';
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { fill: getComputedStyle(el).fill, token };
    });
    expect(painted.fill, theme).toBe(painted.token);
    return painted.fill;
  };
  await page.goto('/#overview');
  expect(await fill('light')).not.toBe(await fill('dark'));
});

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: unused chart slots remain available in the built CSS`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#overview');
    const names = ['series', 'sequential', 'diverging'];
    const actual = await page.evaluate((families) => {
      const style = getComputedStyle(document.documentElement);
      return families.flatMap((family, f) => Array.from({ length: [8, 5, 7][f] }, (_, i) =>
        style.getPropertyValue(`--color-${family}-${i + 1}`).trim().toLowerCase()
          .replace(/^#([a-f0-9])([a-f0-9])([a-f0-9])$/, '#$1$1$2$2$3$3')));
    }, names);
    expect(actual).toEqual(theme === 'dark' ? [
      '#52a8ff', '#e08322', '#d9e8ff', '#1b8e94', '#ffb86b', '#7969e0', '#ce4982', '#4eddbc',
      '#316da4', '#327ec2', '#3f90dd', '#52a8ff', '#cce7ff',
      '#ffc79a', '#e08322', '#8a4e22', '#3a3d44', '#1c5fa8', '#2997ff', '#a9d4ff',
    ] : [
      '#0070f3', '#c2570c', '#12305f', '#007482', '#704220', '#eb1393', '#6931b6', '#535b56',
      '#568bbb', '#4187c8', '#277dd1', '#0070f3', '#003c88',
      '#8a3c06', '#c2570c', '#ebb088', '#ebebeb', '#a9cef5', '#0071e3', '#00458f',
    ]);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Geist' && f.status === 'loaded'))).toBe(true);
  });
}
