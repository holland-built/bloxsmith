import { test, expect } from './fixtures';
import { themeColour } from './theme-helpers';
import { installFixtures, FIXED_NOW } from './page-fixtures';
import { openEvent } from './block-helpers';

// Security leads with headline numbers, and Block is a quiet action in
// the details of one event instead of a column of boxed buttons (review of
// 2026-11-10: "15 panels, no headline numbers; the eye lands on a stack of
// Block buttons"). The fixture's /api/hub/security counts 1 critical and 2 high;
// /api/lookalikes has 1 suspicious of 1; /api/axur has 9 credentials.

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, 'security');
  await page.request.delete('/api/views/__layout_security').catch(() => {});
});

test('the headline answers "am I under attack" from the feeds the page loads', async ({ page }) => {
  await page.goto('/#security');
  const head = page.getByRole('region', { name: 'Headline numbers' });
  await expect(head).toBeVisible();
  const tile = (key: string) => head.locator(`[data-key="${key}"]`);
  await expect(tile('attacks')).toContainText('Critical or high');
  await expect(tile('attacks').locator('.sec-num')).toHaveText('3 events');
  await expect(tile('attacks')).toHaveAttribute('data-tone', 'crit');
  await expect(tile('blocked').locator('.sec-num')).toHaveText('12 events');
  await expect(tile('blocked')).not.toHaveAttribute('data-tone', /.+/);
  await expect(tile('lookalikes').locator('.sec-num')).toHaveText('1');
  await expect(tile('credentials').locator('.sec-num')).toHaveText('9 exposed');

  // A tile is a jump to the panel its number came from.
  await tile('lookalikes').click();
  await expect(page.locator('[data-panel-id="security-lookalike-domains"]')).toBeFocused();
});

test('Block is in the details of a logged event, absent on one already blocked, and shows at rest', async ({ page }) => {
  await page.goto('/#security');
  const inbox = page.locator('[data-panel-id="security-triage-inbox"]');
  // Every event is listed, with the total it comes from.
  await expect(inbox.locator('[data-ev-row]')).toHaveCount(2);
  await expect(inbox).toContainText('Showing the newest 2 of 20 events.');
  // The high event's lookup was already blocked by policy (GUI audit R2-C1).
  const high = await openEvent(page, 'bad.baseline.example');
  await expect(high.locator('.ev-tag')).toHaveText('Blocked');
  await expect(high.getByRole('button', { name: /^Block/ })).toHaveCount(0);
  const medium = await openEvent(page, 'watch.baseline.example');
  await page.mouse.move(0, 0);
  // Shown without hovering (GUI audit R2-C1, round 3).
  await expect(medium.getByRole('button', { name: 'Block watch.baseline.example', exact: true })).toHaveCSS('opacity', '1');
});

test('a feed that answers without its counts shows Unknown, not 0', async ({ page }) => {
  // Registered after the fixtures, so these win for the two routes.
  const json = (body: unknown) => (route: import('@playwright/test').Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/hub/security*', json({ availability: 'ok', events: [] }));
  await page.route('**/api/axur*', json({ configured: true, vendors: [] }));
  await page.goto('/#security');
  const head = page.getByRole('region', { name: 'Headline numbers' });
  for (const key of ['attacks', 'blocked', 'credentials']) {
    await expect(head.locator(`[data-key="${key}"] .sec-num`)).toHaveText('Unknown');
  }
  await expect(head.locator('[data-key="attacks"]')).not.toHaveAttribute('data-tone', /.+/);
});

test('an empty exposures answer reads None reported on the tile, matching the panel', async ({ page }) => {
  // The fixture's /api/csp/exposures is ok with data: {}.
  await page.goto('/#security');
  await expect(page.locator('[data-panel-id="security-exposures"]')).toContainText('No exposures found');
  const num = page.getByRole('region', { name: 'Headline numbers' }).locator('[data-key="exposures"] .sec-num');
  await expect(num).toHaveText('None reported');
  await expect(num).toHaveClass(/sec-none/);
});

for (const theme of ['light', 'dark']) {
  test(`Apple-Linear Security: tinted headline numbers remain readable in ${theme}`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#security');
    const head = page.getByRole('region', { name: 'Headline numbers' });
    await expect(head).toHaveCSS('border-radius', '0px');
    for (const [key, light, dark] of [
      ['attacks', 'rgb(175, 40, 31)', 'rgb(255, 155, 146)'],
      ['lookalikes', 'rgb(133, 67, 9)', 'rgb(255, 203, 130)'],
    ]) {
      const tile = head.locator(`[data-key="${key}"]`);
      await expect(tile.locator('.sec-num')).toHaveCSS('color', theme === 'light' ? light : dark);
      await tile.hover();
      await expect(tile.locator('.ov-kpi-in')).toHaveCSS('background-color', await themeColour(page, '--color-pick-bg'));
    }
  });
}
