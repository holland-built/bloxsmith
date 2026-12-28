import { expect, type Page } from '@playwright/test';

// Old bookmarks open Overview's Details section. Expand the full list if needed.
export async function openFindings(page: Page) {
  const findings = page.locator('[data-findings]');
  const summary = findings.locator('summary').filter({ hasText: /All findings/ }).first();
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(el => el.closest('details')?.open)) await summary.click();
  return findings;
}
