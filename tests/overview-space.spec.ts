import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { FIXED_NOW, installBaselineWorld } from './page-fixtures';

// The owner's screenshot at 2000px wide: a narrow left column, a list that
// stopped near 1010px and the right half of the screen empty. The five numbers
// and the one table take the page's whole width, worst first.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const nowS = FIXED_NOW.getTime() / 1000;
const DAY = 86400;
const incident = (key: string, severity: string) => ({ key, category: key, severity, count: 2, message: `${key} incident`, first_detected_at: nowS - 3 * DAY });

async function busyWorld(page: Page, extra = 0) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', (r) => json(r, [
    { name: 'DNS', status: 'warn', statusLabel: 'warning', meta: '2 stopped · 16/18 up', availability: 'ok' },
    { name: 'DHCP', status: 'crit', statusLabel: 'critical', meta: '8 stopped · 10/18 up', availability: 'ok' },
    { name: 'Security', status: 'ok', statusLabel: 'healthy', meta: '4/4 online', availability: 'ok' },
  ]));
  await page.route('**/api/incidents', (r) => json(r, {
    incidents: [{ ...incident('capacity', 'crit'), entity_type: 'subnet' }, incident('dns-ttl-anomaly', 'warn'), incident('dnssec', 'warn'), incident('stale-leases', 'warn'), ...Array.from({ length: extra }, (_, i) => incident(`extra-${i}`, 'warn'))],
    signals: [],
  }));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem]').first()).toBeVisible({ timeout: 20_000 });
}

for (const width of [1024, 1320, 1440, 2000]) {
  test(`the numbers and the table use the available width at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await busyWorld(page);
    const { left, right, boxes, over } = await page.evaluate(() => {
      const wrap = document.querySelector('.ov-table')!.parentElement!.parentElement!;
      const b = wrap.getBoundingClientRect();
      const css = getComputedStyle(wrap);
      return { left: b.left + parseFloat(css.paddingLeft), right: b.right - parseFloat(css.paddingRight), over: document.documentElement.scrollWidth - innerWidth,
        boxes: ['.ov-keys', '.ov-table'].map((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.left, r.right]; }) };
    });
    for (const [l, r] of boxes) {
      expect(Math.abs(l - left)).toBeLessThanOrEqual(1);
      expect(Math.abs(r - right)).toBeLessThanOrEqual(1);
    }
    expect(over).toBeLessThanOrEqual(0);
  });
}

for (const extra of [0, 6]) {
  test(`the worst problems and the opened one's action are on the first screen at 1440x900, with ${extra} more incidents open`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await busyWorld(page, extra);
    const problems = page.locator('[data-problem]');
    await problems.first().getByRole('button').click();
    for (const at of [problems.nth(3), page.locator('.ov-more-links a').first()]) {
      const box = await at.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(900);
    }
    // The answer first, then what was found, then the closed section.
    const tops = await Promise.all(['main h1', '.ov-keys', '.ov-table', '#ov-charts-title'].map(async (s) => (await page.locator(s).first().boundingBox())!.y));
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
  });
}
