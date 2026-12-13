import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Replaces the two theme tests for the removed selected-service tick drawing.
// The new share bar counts stopped services across the three health checks.
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: only stopped services fill the share bar; all running leaves it empty`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await installBaselineWorld(page);
    let stopped = true;
    await page.route('**/api/hub/health*', r => r.fulfill({ json: [
      { name: 'DNS', status: stopped ? 'warn' : 'ok', meta: stopped ? '3 stopped · 25/28 up' : '28/28 up', availability: 'ok' },
      { name: 'DHCP', status: 'ok', meta: '2/2 online', availability: 'ok' },
      { name: 'Security', status: 'ok', meta: '1/1 online', availability: 'ok' },
    ] }));
    await page.route('**/api/hub/security*', r => r.fulfill({ json: { availability: 'ok', counts: { critical: 0, high: 0 }, complete: true } }));
    await page.goto('/#overview');
    const cell = page.getByRole('region', { name: 'Key numbers' }).locator('[data-key="services"]');
    await expect(cell).toContainText(/3\s*of 31/, { timeout: 20_000 });
    const fill = cell.locator('.chart-share-fill');
    await expect(fill).toBeVisible();
    await expect(fill).toHaveCSS('background-color', 'rgb(255, 206, 47)');
    await expect(cell.locator('.br-mark')).toHaveClass(/\bwarn\b/);
    // The fill is the stopped share of all services, not the running share.
    const share = await fill.evaluate(el => el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width);
    expect(share).toBeCloseTo(3 / 31, 2);
    stopped = false;
    await page.reload();
    await expect(cell).toContainText(/0\s*of 31/, { timeout: 20_000 });
    await expect(fill).toHaveCount(0);
    await expect(cell.locator('.br-mark')).toHaveCount(0);
  });
}
