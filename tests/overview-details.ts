import type { Page } from '@playwright/test';

// Details remembers its state. A second visit may already have it open.
export async function openOverviewDetails(page: Page) {
  const summary = page.locator('.ov-fold > summary', { hasText: /^Details/ });
  if (!await summary.evaluate(el => el.closest('details')?.open)) await summary.click();
}
