import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { openEvent, siteReview, stubBlockCheck } from './block-helpers';
import { installBaselineWorld } from './page-fixtures';

// UI/UX review 2026-10-30: on a read-only tenant, Security showed a live
// "Block" on every row and Incidents a live "Resolve"/"Reopen", though the
// server refuses both (go/internal/server/writelock.go). Only Provision said
// the tenant was read-only.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (route) => route.fulfill({
    json: { known: true, tenant: 'lab/-', label: 'Lab', writable: false },
  }));
});

test('Security: on a read-only tenant Block only previews, and the panel and the review say why', async ({ page }) => {
  let writes = 0;
  await stubBlockCheck(page, () => ({ account: 'lab/-' }));
  await page.route('**/api/*block-domain', (r) => { writes += 1; return r.fulfill({ status: 403, json: {} }); });
  await page.goto('/#security');
  const panel = page.locator('[data-sec-list]');
  const block = (await openEvent(page, 'watch.baseline.example')).getByRole('button', { name: /^Block / }).first();
  await expect(block).toBeVisible({ timeout: 20_000 });
  await expect(panel).toContainText('Lab is look only');
  await block.click();
  const off = siteReview(page).getByRole('button', { name: 'Preview only, changes are off' });
  await expect(off).toBeDisabled();
  await expect(siteReview(page).getByRole('button', { name: 'Add it to the list' })).toHaveCount(0);
  await off.click({ force: true });
  expect(writes).toBe(0);
});

test('Incidents: Resolve and Reopen are off on a read-only tenant, and the panel says why', async ({ page }) => {
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  const panel = page.locator('[data-panel-id="incidents-soc-queue"]');
  const btn = panel.getByRole('button', { name: /^(Resolve|Reopen)$/ }).first();
  await expect(btn).toBeVisible({ timeout: 20_000 });
  await expect(btn).toBeDisabled();
  await expect(panel).toContainText('Lab is look only');
});

// The retained full forms keep their read-only note. The quick wizard's
// inline Allow changes switch is covered in wizard.spec.ts at Preview.
for (const [tab, name] of [['automate?job=ip&more=1', 'Full form: Reserve an IP'], ['editor', 'Automate: Create or edit an item']] as const) {
  test(`${name}: says the tenant is look only and that Preview still works`, async ({ page }) => {
    await page.goto(`/#${tab}`);
    const note = page.locator('[data-read-only-note]');
    await expect(note).toBeVisible({ timeout: 20_000 });
    await expect(note).toContainText('Lab is look only');
    await expect(note).toContainText('Preview works');
    await expect(note).toContainText('An admin can allow changes in Settings.');
  });
}

test('a writable tenant shows no read-only note and Block is on', async ({ page }) => {
  await page.unroute('**/api/vault/write-target*');
  await page.route('**/api/vault/write-target*', (route) => route.fulfill({
    json: { known: true, tenant: 'lab/-', label: 'Lab', writable: true },
  }));
  await page.goto('/#security');
  const block = (await openEvent(page, 'watch.baseline.example')).getByRole('button', { name: /^Block / }).first();
  await expect(block).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('[data-read-only-note]')).toHaveCount(0);
});
