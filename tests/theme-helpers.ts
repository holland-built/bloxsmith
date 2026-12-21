import { expect, type Page } from '@playwright/test';

/**
 * Runs a check on the open page in light and then in dark, without opening it
 * twice. The theme has to be on Auto (its first-visit setting), where the app
 * follows the computer. Colours that fade from one theme to the other are
 * waited for, so nothing is measured half way.
 */
export async function inBothThemes(page: Page, check: (theme: 'light' | 'dark') => Promise<void>) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})));
    });
    await check(theme);
  }
}

/** A theme colour, such as '--color-pick-bg', as the browser reports it. */
export const themeColour = (page: Page, name: string) => page.evaluate((n) => {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `var(${n})`;
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}, name);
