import { test, expect } from './fixtures';

for (const suffix of ['', '#readiness']) {
  test('retired presentation returns 410 ' + suffix, async ({ page }) => {
    const response = await page.goto('/present.html' + suffix);
    expect(response?.status()).toBe(410);
    await expect(page.locator('body')).toContainText('Bloxsmith no longer does this');
  });
}
