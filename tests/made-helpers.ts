import { expect } from './fixtures';
import type { Page } from '@playwright/test';

export async function recentItems(page: Page) {
  const list = page.locator('[data-panel-id="automate-recent"]');
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    return list.count();
  }, { timeout: 20_000 }).toBe(1);
  await list.scrollIntoViewIfNeeded();
  await expect(list).toBeVisible();
  return list;
}
