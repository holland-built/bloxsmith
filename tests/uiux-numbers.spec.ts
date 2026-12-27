import { test, expect } from './fixtures';
import { installBaselineWorld, dataPayload } from './page-fixtures';

// UI/UX review 2026-10-30: panels whose numbers disagreed with themselves.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('Daily: a subnet that reports a total of 0 is not ranked as the top capacity risk', async ({ page }) => {
  const base = dataPayload();
  await page.route('**/api/data*', (route) => route.fulfill({
    json: {
      ...base,
      subnets: [
        { id: 'empty', addr: 'fd10:1900::', cidr: 24, total: 0, used: 0, util: 0, site: '' },
        { id: 'real', addr: '10.9.9.0', cidr: 24, total: 256, used: 200, util: 78, site: '' },
      ],
    },
  }));
  await page.goto('/#daily');
  const panel = page.locator('h2', { hasText: 'Networks with the fewest free addresses' }).first().locator('xpath=ancestor::div[contains(@class,"bg-card")]');
  await expect(panel.getByText('10.9.9.0')).toBeVisible({ timeout: 20_000 });
  const cells = await panel.locator('[role="row"], tr').allInnerTexts();
  const body = cells.filter((t) => /10\.9\.9\.0|fd10:1900::/.test(t));
  expect(body[0]).toContain('10.9.9.0');
});

test('Network: IPAM Spaces bars are sized by addresses used, like the numbers beside them', async ({ page }) => {
  await page.route('**/api/csp/ipam-util', (route) => route.fulfill({
    json: {
      status: 'ok', count: 2, rows: [
        { id: 'big', label: 'big-space', total: 100000, used: 2000 },
        { id: 'small', label: 'small-space', total: 1000, used: 500 },
      ],
    },
  }));
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  const panel = page.locator('[data-panel-id="network-ipam-spaces"]');
  await expect(panel.getByText('big-space')).toBeVisible({ timeout: 20_000 });
  const width = (label: string) => panel.locator('div.flex.items-center', { hasText: label })
    .locator('div.h-full').evaluate((el) => el.getBoundingClientRect().width);
  expect(await width('big-space')).toBeGreaterThan(await width('small-space'));
});

// The bar colour says how full a space is, but its length says addresses
// used, so a nearly full small space drew a short red bar with nothing saying
// why (fix 6, 2026-11-24). The percent full is now written beside it.
test('Network: each IPAM space says how full it is in words, not only in bar colour', async ({ page }) => {
  await page.route('**/api/csp/ipam-util', (route) => route.fulfill({
    json: {
      status: 'ok', count: 2, rows: [
        { id: 'big', label: 'big-space', total: 100000, used: 2000, pct: 2 },
        { id: 'small', label: 'small-space', total: 256, used: 233, pct: 91 },
      ],
    },
  }));
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  const panel = page.locator('[data-panel-id="network-ipam-spaces"]');
  await expect(panel.getByText('big-space')).toBeVisible({ timeout: 20_000 });
  const row = (label: string) => panel.locator('div.flex.items-center', { hasText: label });
  await expect(row('small-space')).toContainText('91% full');
  await expect(row('big-space')).toContainText('2% full');
});

test('Assets: a Cube.js time with no zone is read as UTC, so Last seen is never in the future', async ({ page }) => {
  // Cube.js sends "2026-10-30T17:58:25.000" meaning UTC. new Date() reads a
  // zoneless string as local time, which put Last seen hours ahead on 2026-10-30.
  const utcNoZone = new Date(Date.now() - 60_000).toISOString().replace('Z', '');
  await page.route('**/api/csp/assets*', (route) => route.fulfill({
    json: { availability: 'ok', dir: 'desc', sort: 'last_seen', page: 1, page_size: 50, has_more: false, total: 1,
      rows: [{ cqid: 'cq/t', last_seen: utcNoZone, name: 'tz-asset', provider: 'p', type: 'Server', vendor: 'v' }] },
  }));
  await page.goto('/#assets');
  const row = page.getByRole('row', { name: /tz-asset/ });
  await expect(row).toBeVisible({ timeout: 20_000 });
  // The cell is an age ("1m ago") with the exact local time in its tip. Read
  // as local time the stamp would sit hours ahead: the tip would show that
  // later time, and the age could not be a past one.
  const cell = row.locator('span[title]').last();
  await expect(cell).toHaveText(/^(just now|\d+m ago)$/);
  await expect(cell).toHaveAttribute('title', await page.evaluate((iso) => new Date(iso + 'Z').toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }), utcNoZone));
});
