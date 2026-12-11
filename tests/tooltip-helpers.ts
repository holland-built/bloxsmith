import { expect, type Locator, type Page } from '@playwright/test';

// Astryx describes the trigger with hidden text before opening, then moves
// that same description into its layer (which can be outside the trigger).
export async function tooltipFor(page: Page, trigger: Locator) {
  await expect(trigger).toHaveAttribute('aria-describedby', /-description(?:\s|$)/);
  const ids = (await trigger.getAttribute('aria-describedby'))!.split(/\s+/);
  return page.locator(ids.map(id => `[role="tooltip"][id="${id}"], [role="tooltip"]:has([id="${id}"])`).join(', '));
}
