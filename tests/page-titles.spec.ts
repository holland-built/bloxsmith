import { test, expect } from './fixtures';
import { installFixtures, installBaselineWorld, ALL_PAGES, FIXED_NOW } from './page-fixtures';

// Every page title is one size, and the bottom line of every page says when the
// account's data was last read. A page says "Couldn't refresh" beside its title
// only when its own read failed, with the time of the last good one.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const DATA_PAGES = [
  'overview', 'daily', 'best-practices', 'value', 'visibility', 'network', 'dns', 'security',
  'infra', 'assets', 'incidents', 'audit', 'changes',
];
const NO_DATA_PAGES = [
  'automate', 'made', 'ai', 'chart',
];

// page-fixtures.ts has no answer for these two pages' reads, so in the
// baseline world they honestly say "unavailable". Serve a minimal one.
async function feedsWithoutFixtures(page) {
  await page.route('**/api/best-practices', (r) => r.fulfill({ json: { checks: [] } }));
  await page.route('**/api/csp/value-security', (r) => r.fulfill({ json: {} }));
}

async function open(page, id: string) {
  await page.goto(`/#${id}`);
  const h1 = page.locator('h1:not(.sr-only)').first();
  await h1.waitFor({ timeout: 20000 });
  return h1;
}

for (const id of [...DATA_PAGES, ...NO_DATA_PAGES]) {
  test(`"${id}": the one page-title size, and the top bar says when it was read`, async ({ page }) => {
    await installBaselineWorld(page);
    await feedsWithoutFixtures(page);
    const h1 = await open(page, id);
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(h1, `${width}px`).toHaveCSS('font-size', '20px');
    }
    // FIXED_NOW is 12:00 UTC; the fixtures answer at once, so the read lands then.
    await expect(page.locator('.calm-top [data-last-read]')).toHaveAttribute('title', /12:00/, { timeout: 15000 });
    await expect(page.locator('.calm-top .updated')).toHaveText(/^Updated just now/);
    await expect(page.locator('main [data-updated]')).toHaveCount(0);
  });
}

// The time is when the read arrived, never the clock on the wall:
// with every later read refused, ten minutes passing must not move it.
for (const id of DATA_PAGES) {
  test(`"${id}": Updated does not move with the clock when no read arrives`, async ({ page }) => {
    await page.clock.install({ time: FIXED_NOW });
    await installFixtures(page, ALL_PAGES);
    await feedsWithoutFixtures(page);
    await open(page, id);
    const read = page.locator('.calm-top [data-last-read]');
    await expect(read).toHaveAttribute('title', /12:00/, { timeout: 15000 });
    await page.route('**/api/**', (r) => r.abort('failed'));
    await page.clock.runFor(10 * 60 * 1000);
    await expect(read).toHaveText(/^Updated (9|10) min ago$/); // It counts whole minutes since the read.
    await expect(read).toHaveAttribute('title', /12:00/);
  });
}

// /api/csp-audit can answer 200 with {status: "error"}. That is a failed read,
// so it must not become the "last good" time.
test('"changes": an error reply keeps the last good time', async ({ page }) => {
  await page.clock.install({ time: FIXED_NOW });
  await installFixtures(page, ALL_PAGES);
  await open(page, 'changes');
  const pill = page.locator('main [data-updated]');
  await expect(page.locator('.calm-top [data-last-read]')).toHaveAttribute('title', /12:00/, { timeout: 15000 });
  await expect(pill).toHaveCount(0);
  await page.route('**/api/csp-audit**', (r) => r.fulfill({ json: { status: 'error', error: 'upstream' } }));
  await page.clock.runFor(10 * 60 * 1000);
  await expect(pill).toContainText("Couldn't refresh");
  await expect(pill).toContainText('12:00');
});
