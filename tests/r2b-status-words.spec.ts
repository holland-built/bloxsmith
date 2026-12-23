import { test, expect, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// GUI audit round 2, job r2b: the Status pages (Overview, Best practices,
// Daily) and the Infra page title. Each test names the finding it pins.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

async function fail(page: Page, glob: string) {
  await page.route(glob, (r) => r.fulfill({ status: 503, body: '' }));
}

test('A8 R2-A5: a failed inventory read says "Information is unavailable" and "Not checked" in one way', async ({ page }) => {
  await fail(page, '**/api/data');
  await fail(page, '**/api/hub/**');
  await fail(page, '**/api/dns/**');
  await fail(page, '**/api/csp-audit**');
  await page.goto('/#network');
  // Addresses says it in the top bar, beside the search.
  await expect(page.locator('#calm-time [data-updated]').first()).toContainText("Information is unavailable");
  await page.goto('/#overview');
  await expect(page.locator('[data-board-row="Hosts"]')).toContainText('Not checked');
  const text = await page.locator('main').innerText();
  expect(text).not.toContain("Couldn't load Inventory information");
  expect(text).not.toContain('not checked: information unavailable');
  expect(text).not.toContain("Couldn't load Change log");
  expect(text).not.toMatch(/unavailable · hourly average/);
});

test('R2-A6: the briefing\'s middle section and its changes label fit what they hold', async ({ page }) => {
  await page.goto('/#overview');
  await expect(page.getByRole('heading', { level: 3, name: 'Also today', exact: true })).toBeVisible();
  await expect(page.locator('.ov-fact dt', { hasText: /^Changes/ }).first()).not.toContainText('(');
});

test('R2-A1 R2-A2: Best practices link and tiles are in plain words', async ({ page }) => {
  await page.goto('/#best-practices');
  await expect(page.getByRole('link', { name: 'View servers' }).first()).toHaveAttribute('href', '#infra');
  const text = await page.locator('main').innerText();
  for (const word of ['Open Infra', 'not a pass', 'whole list read']) expect(text, word).not.toContain(word);
});

test('R2-A9: Daily says "90% full or more", as Overview does', async ({ page }) => {
  await page.goto('/#daily');
  await expect(page.getByText('90% full or more').first()).toBeVisible();
  expect(await page.locator('main').innerText()).not.toContain('≥');
});

test('A15: the Infra page title matches its menu name', async ({ page }) => {
  await page.goto('/#infra');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Servers');
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Details', 'open');
  });
});
