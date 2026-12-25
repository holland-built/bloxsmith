import { test, expect } from './fixtures';
import { openEvent, confirmSite, siteReview, stubBlockCheck } from './block-helpers';
import { installBaselineWorld } from './page-fixtures';
import type { Route } from '@playwright/test';

// When Infoblox refuses or is slow, a failing panel says why and offers Try
// again. The server's wording is stubbed here exactly as
// go/internal/mcp/mcp.go's RefusedReason writes it; the Go tests hold the words,
// these tests hold that the panel shows them and the button runs the read again.

const REFUSED =
  "Infoblox refused the call (HTTP 403). This key's user probably needs the ib-mcp-server-user group (Infoblox ticket PTCI-4674).";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

// A refusal will not change on a retry, so these name the reason with no Try again.
test('Assets: a refused inventory read is a permission problem and names the reason', async ({ page }) => {
  await page.route('**/api/csp/assets*', (route) => json(route, {
    availability: 'error', reason: REFUSED, dir: 'desc', page: 0, page_size: 50,
    sort: 'last_seen', rows: [], total: null, has_more: false,
  }));
  await page.route('**/api/csp/asset-filters*', (route) => json(route, { availability: 'ok', total: 1, types: [] }));

  await page.goto('/#assets');
  const list = page.locator('[data-panel-id="assets-list"]');
  await expect(list.getByText(REFUSED)).toBeVisible();
  await expect(list.getByText('No permission')).toBeVisible();
  await expect(list.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('Threat lookup: a refused search names the reason, and Look up again runs it again', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/threat-lookup*', (route) => {
    calls += 1;
    if (calls === 1) return json(route, { entities: [], availability: 'error', reason: REFUSED });
    return json(route, { entities: [], availability: 'ok' });
  });

  await page.goto('/#dossier?q=example.com');
  await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
  const lookup = page.locator('[data-threat-lookup]');
  await expect(lookup.getByText(REFUSED)).toBeVisible();
  await expect(lookup.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await lookup.getByRole('button', { name: 'Look up again' }).click();
  await expect(lookup.getByText('No matches')).toBeVisible();
  expect(calls).toBe(2);
});

test('Block on the search result: a timed-out write says to check the list, and only a new check and confirm sends it again', async ({ page }) => {
  await page.route('**/api/threat-lookup*', (route) => json(route, { entities: [], availability: 'ok' }));
  let writes = 0;
  await page.route('**/api/block-domain', (route) => {
    writes += 1;
    return json(route, {
      ok: false, outcome: 'unverified',
      error: 'Infoblox did not answer within 12s. The change may already have applied: refresh and re-check before retrying.',
    }, 502);
  });

  const checks = await stubBlockCheck(page, () => ({ account: 'baseline-tenant/-' }));
  await page.goto('/#dossier?q=bad.example.com');
  await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
  const box = siteReview(page);
  await page.getByRole('button', { name: 'Block this website' }).click();
  expect(writes).toBe(0);
  await confirmSite(page);
  await expect(box.getByText(/did not answer within 12s/)).toBeVisible();

  // Nothing sends it a second time on its own.
  await page.waitForTimeout(1000);
  expect(writes).toBe(1);

  // Nothing there repeats it blindly: the list is read first, and it is not on it.
  await expect(box.getByText(/Infoblox may have added it. Check the list./)).toBeVisible();
  await expect(box.getByRole('button', { name: /again|Retry/ })).toHaveCount(0);
  await box.getByRole('button', { name: 'Check the list' }).click();
  await expect(box).toContainText('Nothing has changed yet.');
  expect(checks).toHaveLength(2);
  expect(writes).toBe(1);
  await confirmSite(page);
  await expect.poll(() => writes).toBe(2);
});

const WRITABLE = { known: true, tenant: 't/-', label: 'Test Tenant', writable: true };
const UNCONFIRMED = {
  ok: false, outcome: 'unverified',
  error: 'Infoblox did not answer within 12s. The change may already have applied: refresh and re-check before retrying.',
};

test('Unblock on the search result: after a timeout the list is checked before the unblock can be sent again', async ({ page }) => {
  await page.route('**/api/threat-lookup*', (route) => json(route, { entities: [], availability: 'ok' }));
  let unblocks = 0;
  await page.route('**/api/unblock-domain', (route) => { unblocks += 1; return json(route, UNCONFIRMED, 502); });

  await stubBlockCheck(page, () => ({ account: 'baseline-tenant/-', listed: true }));
  await page.goto('/#dossier?q=bad.example.com');
  await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
  const box = siteReview(page);
  await page.getByRole('button', { name: 'Block this website' }).click();
  await box.getByRole('button', { name: 'Unblock this website' }).click();
  expect(unblocks).toBe(0);
  await confirmSite(page, 'unblock');
  await expect(box.getByText(/Infoblox may have removed it. Check the list./)).toBeVisible();
  await box.getByRole('button', { name: 'Check the list' }).click();
  await expect(box).toContainText('Nothing has changed yet.');
  expect(unblocks).toBe(1);
  await confirmSite(page, 'unblock');
  await expect.poll(() => unblocks).toBe(2);
});

test('Security: after a timeout the row says Not confirmed, and the list is checked before either change is sent again', async ({ page }) => {
  await page.route('**/api/vault/write-target*', (route) => json(route, WRITABLE));
  let blocks = 0;
  let unblocks = 0;
  let listed = false;
  await stubBlockCheck(page, () => ({ listed }));
  await page.route('**/api/block-domain', (route) => {
    blocks += 1;
    if (blocks === 2) listed = true;
    return blocks === 1 ? json(route, UNCONFIRMED, 502) : json(route, { ok: true, outcome: 'verified' });
  });
  await page.route('**/api/unblock-domain', (route) => { unblocks += 1; return json(route, UNCONFIRMED, 502); });

  await page.goto('/#security');
  const inbox = page.locator('[data-sec-list]');
  await openEvent(page, 'watch.baseline.example');
  await inbox.locator('button.sec-block').first().click();
  expect(blocks).toBe(0);
  await confirmSite(page);
  await siteReview(page).getByRole('button', { name: 'Close' }).click();
  await expect(inbox.getByText('Not confirmed')).toBeVisible();
  await inbox.getByRole('button', { name: /^Check the list/ }).click();
  await confirmSite(page);
  await expect.poll(() => blocks).toBe(2);
  await siteReview(page).getByRole('button', { name: 'Close' }).click();

  await inbox.getByRole('button', { name: /^Unblock/ }).click();
  await confirmSite(page, 'unblock');
  await siteReview(page).getByRole('button', { name: 'Check the list' }).click();
  await confirmSite(page, 'unblock');
  await expect.poll(() => unblocks).toBe(2);
});
