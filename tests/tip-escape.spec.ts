import { tooltipFor } from './tooltip-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Locator, Page } from '@playwright/test';

// Every page uses Tip.jsx. Exercise its two CSS variants plus the native
// button consumer, instead of repeating the same UpdatedPill on every page.
const TIPS = [
  { name: 'UpdatedPill (ov)', page: 'daily', selector: '.ov-tipwrap[data-updated]' },
  { name: 'Daily (dy)', page: 'daily', selector: '.dy-tipwrap' },
  { name: 'HostTriage button (ov)', page: 'infra', selector: 'button[aria-label="How hosts are ranked"]' },
];

async function forEachTip(page: Page, theme: string, check: (trigger: Locator, tip: Locator) => Promise<void>) {
  for (const item of TIPS) {
    await test.step(item.name, async () => {
      await page.goto(`/#${item.page}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const trigger = page.locator(item.selector).first();
      await expect(trigger).toBeVisible();
      await check(trigger, await tooltipFor(page, trigger));
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ page }) => {
      await installBaselineWorld(page);
      await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    });

    test('hover: Escape closes until the pointer leaves and returns', async ({ page }) => {
      await forEachTip(page, theme, async (trigger, tip) => {
        await trigger.hover();
        await expect(trigger).not.toBeFocused();
        await expect(tip).toBeVisible();
        // Unlike trigger.press, this leaves focus away from the hovered trigger.
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();
        expect(await trigger.evaluate(el => el.matches(':hover'))).toBe(true);
        await page.keyboard.press('Shift');
        await expect(tip).toBeHidden();
        await page.mouse.move(0, 0);
        await expect(tip).toBeHidden();
        await trigger.hover();
        await expect(tip).toBeVisible();
      });
    });

    test('focus: a tip reached with Tab closes on Escape and keeps focus', async ({ page }) => {
      await forEachTip(page, theme, async (trigger, tip) => {
        // Real keyboard focus enables :focus-visible.
        let found = false;
        for (let i = 0; i < 150 && !found; i++) {
          await page.keyboard.press('Tab');
          found = await trigger.evaluate(el => el === document.activeElement);
        }
        expect(found, 'Tab reached the tip trigger').toBe(true);
        await expect(tip).toBeVisible();
        await page.keyboard.press('Shift');
        await expect(tip).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();
        await expect(trigger).toBeFocused();
      });
    });

    test.describe('touch', () => {
      test.use({ hasTouch: true });
      test('tap: Escape closes the tip in a touch-capable context', async ({ page }) => {
        await forEachTip(page, theme, async (trigger, tip) => {
          expect(await page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
          await trigger.tap();
          await expect(trigger).toHaveAttribute('data-open', 'true');
          await expect(tip).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(tip).toBeHidden();
          await page.keyboard.press('Shift');
          await expect(tip).toBeHidden();
        });
      });
    });
  });
}
