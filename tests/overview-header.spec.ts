import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The top of Overview as the owner picked it on 2026-11-25
// (mockups/overview-header.html, picks 3 2 2): one slim header row, no big
// "Start with" button, the verdict as the heading of the attention list, the
// DNS comparison window, and Changes counted over the whole 24 hours.

const fact = (page: Page, label: string) => page.locator('.br-fact', { hasText: label });

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`the header is one slim row and the list carries the verdict at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await installBaselineWorld(page);
    await page.goto('/#overview');
    const heading = page.locator('#br-look');
    await expect(heading).toContainText('items across', { timeout: 20_000 });

    // One row: the page name, the date and Updated share one line of text.
    const rail = page.locator('.br-rail');
    const h1 = await rail.getByRole('heading', { level: 1, name: 'Overview' }).boundingBox();
    const date = await rail.locator('.br-date').boundingBox();
    const upd = await rail.locator('.br-updated').boundingBox();
    const version = rail.locator('[data-app-version]');
    await expect(version).toHaveText('Version 0.0.0-baseline (latest)');
    await expect(version).toHaveCSS('font-weight', '600');
    let releaseCheck!: () => void;
    const heldCheck = new Promise<void>(resolve => { releaseCheck = resolve; });
    await page.route('**/api/update/check*', async route => {
      await heldCheck;
      await route.fallback();
    });
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(version).toHaveText('Version 0.0.0-baseline (latest unchecked)');
    await page.evaluate(() => { location.hash = '#automate'; });
    await expect(page.locator('[data-app-version]')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.evaluate(() => { location.hash = '#overview'; });
    await expect(page.locator('[data-app-version]')).toHaveText('Version 0.0.0-baseline (latest unchecked)');
    releaseCheck();
    await expect(page.locator('[data-app-version]')).toHaveText('Version 0.0.0-baseline (latest)');
    const railBox = await rail.boundingBox();
    if (width > 600) {
      for (const b of [date!, upd!]) expect(Math.abs(b.y + b.height / 2 - (h1!.y + h1!.height / 2))).toBeLessThanOrEqual(8);
      // 41.25px since 2026-12-13: the page titles grew to 33px (look step 6b).
      expect(railBox!.height).toBeLessThanOrEqual(42);
    } else {
      // On a phone Morning review shares the name's line (new look, step 15a);
      // the date and Updated follow under it, in the same order.
      const morning = await rail.getByRole('link', { name: 'Morning review' }).boundingBox();
      expect(Math.abs(morning!.y + morning!.height / 2 - (h1!.y + h1!.height / 2))).toBeLessThanOrEqual(8);
      expect(date!.y).toBeGreaterThanOrEqual(h1!.y + h1!.height);
      expect(upd!.y).toBeGreaterThanOrEqual(date!.y + date!.height);
      expect(railBox!.height).toBeLessThanOrEqual(96);
    }

    await expect(page.getByRole('link', { name: /^Start with/ })).toHaveCount(0);
    await expect(page.getByText(/^Start with/)).toHaveCount(0);
    await expect(heading).toContainText('Needs action');
    await expect(heading.locator('[data-verdict]')).toHaveText('Needs action');
    await expect(page.getByRole('region', { name: /^Needs action \d+ items? across \d+ of \d+ services$/ })).toBeVisible();

    const dns = page.getByRole('region', { name: 'Key numbers' }).locator('[data-key="dns"]');
    await expect(dns).toHaveAccessibleDescription(/latest hourly average/i);
    await expect(dns).toContainText('vs 2h ago');
    const changes = fact(page, 'Changes');
    await expect(changes.locator('.br-label')).toHaveText('Changes');
    await expect(changes).not.toContainText('minutes only');
    await expect(changes).toContainText('3,412 in the last 24 hours, 41 of them by users');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath(`overview-version-${width}.png`) });
  });
}
