import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Every /api/ response is faked from tests/page-fixtures.ts, which is what
// took this file off playwright.config.ts's LIVE_TENANT_SPECS list on
// 2026-08-13. It was excluded from CI because it asserts on data only a live
// Infoblox tenant serves; the fixtures are that data, identical on every
// machine, so it now runs on the ubuntu runner too.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});


// Backend contract (go/internal/dashboard/hub.go): /api/hub/security's
// dns_event read now goes through rest.GetStrict and publishes an explicit
// `availability` of "ok" | "error" alongside its rows, always as HTTP
// 200 — so ui/src/lib/api.js's `.error` (set only on !res.ok) stays null even
// when the upstream threat-event feed is dead. Before this fix, a failed read
// fell back to Rest.Get's swallow-to-[] behavior and rendered exactly like a
// clean network with zero threats — a failure that read as safety. These
// specs prove the three hub-backed Security panels (Threat Events, Response
// Summary, Latest requests) branch on `availability`, not on the always-null
// `.error`, and that one dead feed never blanks the rest of the tab.

function fulfillJson(route: import('@playwright/test').Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

const HUB_SECURITY_DEAD = {
  events: [],
  counts: { critical: 0, high: 0, medium: 0, low: 0 },
  blocked: 0,
  logged: 0,
  total: 0,
  availability: 'error',
  reason: 'Threat event information is unavailable',
};

const HUB_SECURITY_EMPTY_OK = {
  events: [],
  counts: { critical: 0, high: 0, medium: 0, low: 0 },
  blocked: 0,
  logged: 0,
  total: 0,
  availability: 'ok',
};

test.describe('Security tab — hub/security availability branching', () => {
  test('dead dns_event feed gives one error naming every section it hits, not "no threats"', async ({ page }) => {
    await page.route('**/api/hub/security*', (route) => fulfillJson(route, HUB_SECURITY_DEAD));
    await page.goto('/#security');

    // One row for the one read, with the reason, what it affects and the only Try again.
    const shared = page.locator('[data-shared-read]');
    await expect(shared).toHaveCount(1);
    await expect(shared).toContainText('Security events could not be read. Threat event information is unavailable.');
    await expect(shared).toContainText('This affects Latest requests, Response summary, Threat events by hour and the Critical or high and Blocked numbers.');
    await expect(shared.getByRole('button', { name: 'Try again' })).toBeVisible();
    for (const id of ['security-triage-inbox', 'security-response-summary', 'security-threat-events']) {
      const card = page.locator(`[data-panel-id="${id}"]`);
      await expect(card.locator('[data-not-read]')).toHaveText('Not known, because the security events could not be read.');
      await expect(card).not.toContainText(/No threat events|\b0\b/);
      await expect(card.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    }

    // One dead feed must never blank the rest of the Security tab — an
    // unrelated card still renders.
    await expect(page.getByText('Lookalike domains')).toBeVisible();
  });

  test('genuinely empty dns_event feed renders the normal empty state, not unavailable', async ({ page }) => {
    await page.route('**/api/hub/security*', (route) => fulfillJson(route, HUB_SECURITY_EMPTY_OK));
    await page.goto('/#security');

    const heroCard = page.locator('text=Threat events by hour').locator('..').locator('..');
    await expect(heroCard.getByText(/Couldn't load threat information/i)).toHaveCount(0);

    const summaryCard = page.locator('text=Response summary').locator('..').locator('..');
    await expect(summaryCard.getByText(/Couldn't load threat information/i)).toHaveCount(0);
    // Response Summary still renders its zeroed KPI grid rather than a
    // feed-unavailable card.
    await expect(summaryCard.getByText('Critical, not yet reviewed', { exact: false })).toBeVisible();

    const inboxCard = page.locator('[data-panel-id="security-triage-inbox"]');
    await expect(inboxCard).toContainText('No threat events in the last hour.');
    await expect(page.locator('[data-shared-read], [data-not-read]')).toHaveCount(0);
  });
});
