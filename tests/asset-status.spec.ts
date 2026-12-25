import { test, expect } from './fixtures';

// Server contract (go/internal/dashboard/assetcounts.go): scalarCount used to
// return status: "empty" whenever its cube query FAILED, making a dead query
// indistinguishable from a tenant that genuinely has zero assets. It now
// returns status: "error" on a failed query (or MCP init failure), and
// reserves status: "empty" for a successful query that genuinely returned
// zero. These specs prove the two panels that consume this payload — Infra's
// Discovered devices tile and Security's Device Insights card — tell the two
// cases apart: "error" renders the shared FeedUnavailable wording (never the
// zero-count "no ... for this tenant" language), while "empty" still renders
// the original empty-state wording, and "ok" renders the real total.

function fulfillJson(route: import('@playwright/test').Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

function scalarCountPayload(overrides: { total?: number; status: string }) {
  return {
    total: overrides.total ?? 0,
    breakdown_available: false,
    note: '',
    status: overrides.status,
  };
}

// Infra's tile reads /api/csp/asset-filters, the Assets page's own count, so
// the two pages agree (GUI audit R3-B3). That feed says a failed read with
// availability: "error" and its count in total.
function assetFiltersPayload(overrides: { total?: number | null; availability: string }) {
  return { types: [], total: overrides.total ?? 0, availability: overrides.availability };
}

test.describe('Infra → Discovered devices tile (asset-filters feed)', () => {
  const tile = (page: import('@playwright/test').Page) =>
    page.getByRole('tabpanel').locator('p').filter({ hasText: 'Discovered devices' });

  test('discovery feed error shows a dash, never a zero', async ({ page }) => {
    await page.route('**/api/csp/asset-filters*', (route) =>
      fulfillJson(route, assetFiltersPayload({ total: null, availability: 'error' })),
    );
    await page.goto('/#infra');
    // The dash alone: the page pill and panels say why (GUI audit R2-B5).
    await expect(tile(page)).toContainText('not known');
    await expect(tile(page)).not.toContainText('0');
  });

  test('discovery feed empty shows a real zero', async ({ page }) => {
    await page.route('**/api/csp/asset-filters*', (route) =>
      fulfillJson(route, assetFiltersPayload({ total: 0, availability: 'ok' })),
    );
    await page.goto('/#infra');
    await expect(tile(page)).toContainText('0');
    await expect(tile(page)).not.toContainText('unavailable');
  });

  test('discovery feed ok shows the real total and opens Assets', async ({ page }) => {
    await page.route('**/api/csp/asset-filters*', (route) =>
      fulfillJson(route, assetFiltersPayload({ total: 42, availability: 'ok' })),
    );
    await page.goto('/#infra');
    await expect(tile(page)).toContainText('42');
    await expect(tile(page).getByRole('link')).toHaveAttribute('href', '#assets');
  });
});

test.describe('Security → Device Insights panel (asset-insights feed)', () => {
  test('asset insights feed error renders unavailable wording, not "no asset insights"', async ({ page }) => {
    await page.route('**/api/csp/asset-insights*', (route) =>
      fulfillJson(route, scalarCountPayload({ status: 'error' })),
    );
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Devices/ }).click();
    const card = page.locator('text=Device Insights').locator('..').locator('..');
    await expect(card.getByText(/Couldn't load device insights/i)).toBeVisible();
    await expect(card.getByText(/No device insights found/)).toHaveCount(0);
  });

  test('asset insights feed empty renders the original empty-state wording', async ({ page }) => {
    await page.route('**/api/csp/asset-insights*', (route) =>
      fulfillJson(route, scalarCountPayload({ status: 'empty' })),
    );
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Devices/ }).click();
    const card = page.locator('text=Device Insights').locator('..').locator('..');
    await expect(card.getByText(/No device insights found/)).toBeVisible();
    await expect(card.getByText(/Couldn't load device insights/i)).toHaveCount(0);
  });

  test('asset insights feed ok renders the real total', async ({ page }) => {
    await page.route('**/api/csp/asset-insights*', (route) =>
      fulfillJson(route, scalarCountPayload({ total: 7, status: 'ok' })),
    );
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Devices/ }).click();
    const card = page.locator('text=Device Insights').locator('..').locator('..');
    await expect(card.getByText('7')).toBeVisible();
    await expect(card.getByText(/Couldn't load device insights/i)).toHaveCount(0);
    await expect(card.getByText(/No device insights found/)).toHaveCount(0);
  });
});
