import { test, expect } from './fixtures';
import { installFixtures } from './page-fixtures';

// GUI audit round 1, job w2 (2026-11-25): no scroll cue on a table that fits,
// a one-tile strip (B7), and a row's button that covers its row.

test('on a wide screen a table that fits has no fade', async ({ page }) => {
  await installFixtures(page, 'network');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^Leases/ }).click();
  const scroller = page.locator('[data-panel-id="network-dhcp-leases"] table').first().locator('xpath=..');
  await expect(scroller).toBeVisible();
  await page.waitForTimeout(300);
  const fade = await scroller.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--scroll-cue-end')) || 0);
  expect(fade).toBe(0);
});

// B7. A strip with one tile fell back to the six-column default, so the tile
// filled a sixth of the row and the rest was an empty grey slab.
for (const width of [1440]) {
  test(`a strip with one tile fills its row at ${width}`, async ({ page }) => {
    await installFixtures(page, 'assets');
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#assets');
    await page.getByRole('tab', { name: /^Coverage/ }).click();
    const strip = page.locator('[data-panel-id="assets-coverage"] ul[aria-label="Coverage gaps"]');
    await expect(strip.locator(':scope > li')).toHaveCount(1);
    const [s, t] = await Promise.all([strip.boundingBox(), strip.locator(':scope > li').boundingBox()]);
    expect(t!.width).toBeGreaterThan(s!.width - 4);
  });
}

test('the Search result page follows a new search', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#dossier?q=alpha.example');
  const heading = page.getByRole('heading', { level: 1, name: 'Search result' });
  await expect(heading).toContainText('alpha.example');
  await page.evaluate(() => { location.hash = 'dossier?q=beta.example'; });
  await expect(heading).toContainText('beta.example');
  await expect(heading).not.toContainText('alpha.example');
  await expect(page).toHaveURL(/#dossier\?q=beta\.example$/);
});

// What a keyboard reaches is each row's own button, laid over its first cell; the ring is on the row.
test('the button that opens a row covers its cell, and the whole row shows the focus', async ({ page }) => {
  await installFixtures(page, 'assets');
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#assets');
  const row = page.locator('[data-panel-id="assets-list"] tbody tr:has(> td:not([colspan]))').first();
  const open = row.locator('[data-row-open]');
  await expect(open).toBeAttached();
  const [c, b] = await Promise.all([open.locator('..').boundingBox(), open.boundingBox()]);
  expect(c && b, 'cell or button has no box').toBeTruthy();
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(b![side] - c![side]), side).toBeLessThanOrEqual(1);
  const plain = await row.evaluate((e) => getComputedStyle(e).boxShadow);
  await page.keyboard.press('Tab');
  await open.focus();
  await expect(row).not.toHaveCSS('box-shadow', plain);
});
