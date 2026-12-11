import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const shell = new Set(['/api/brand', '/api/update/check', '/api/vault/status', '/api/views', '/api/vault/write-target']);

for (const theme of ['light', 'dark'] as const) for (const width of [1440, 390]) {
  test(`status pages ${theme} ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme);
    await installBaselineWorld(page);
    const shot = async (place: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.STATUS_SHOT_PHASE) await page.screenshot({ path: `/private/tmp/astryx-status-shots/${process.env.STATUS_SHOT_PHASE}-${place}-${theme}-${width}.png`, fullPage: true });
    };
    await page.goto('/#dossier');
    await expect(page.getByText('Type an IP or a hostname above and press Enter to search everything.')).toBeVisible();
    if (process.env.STATUS_SHOT_PHASE !== 'before') await expect(page.locator('.astryx-empty-state')).toBeVisible();
    await shot('dossier-empty');

    await page.route('**/api/**', route => {
      if (shell.has(new URL(route.request().url()).pathname)) return route.fallback();
      return route.fulfill({ status: 503, json: { error: 'upstream timeout' } });
    });
    await page.goto('/#network');
    await expect(page.locator('[data-feed-unavailable]').first()).toBeVisible();
    if (process.env.STATUS_SHOT_PHASE !== 'before') await expect(page.locator('.astryx-banner-frame').first()).toBeAttached();
    await shot('network-errors');

    await page.route('**/api/**', route => {
      if (shell.has(new URL(route.request().url()).pathname)) return route.fallback();
    });
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: /^Loading…$/ }).first()).toBeVisible();
    if (process.env.STATUS_SHOT_PHASE !== 'before') await expect(page.locator('.astryx-skeleton').first()).toBeVisible();
    await shot('network-loading');
  });
}
