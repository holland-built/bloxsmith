import { test, expect, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The remaining optional items live in Settings > Connections.
// Passphrase and key checks live in get-started.spec.ts; permission and AI
// remain available here when someone leaves the setup wizard early.

type Page = import('@playwright/test').Page;

const json = (route: import('@playwright/test').Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const STATUS = {
  vaultMode: true, exists: true, unlocked: true, ready: true, active: 'baseline-tenant',
  tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }],
  llm: { base_url: '', hasKey: false, model: '' },
  inContainer: false,
};

async function world(page: Page, status: Record<string, unknown> = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status', (r) => json(r, { ...STATUS, ...status }));
  await page.route('**/api/brand', (r) => json(r, { domain: '', name: '' }));
}

// What VaultGate sends after the first key; Settings is the other way in.
async function openChecklist(page: Page) {
  await page.goto('/#overview');
  await expect(page.locator('h1')).toHaveText('Overview', { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
}

const checklist = (page: Page) => page.getByRole('dialog', { name: 'Finish setting up' });
const item = (page: Page, id: string) => page.locator(`[data-setup-item="${id}"]`);
// The open item's form stands beside the list.
const opened = (page: Page, id: string) => page.locator(`[data-setup-open="${id}"]`);

test('2. every item can be skipped, Finish closes it with items left, and it does not come back on reload', async ({ page }) => {
  await world(page);
  await openChecklist(page);
  await expect(checklist(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-setup-item]')).toHaveCount(3);
  await expect(item(page, 'purpose')).toHaveCount(0);
  for (const id of ['access', 'ai', 'brand']) {
    await item(page, id).getByRole('button').click();
    await expect(opened(page, id)).toBeVisible();
    if (id !== 'brand') await checklist(page).getByRole('button', { name: /^(Do this later|Next)$/ }).click();
    await expect(opened(page, id)).toHaveCount(id === 'brand' ? 1 : 0);
  }
  await checklist(page).getByRole('button', { name: 'Finish' }).click();
  await expect(checklist(page)).toHaveCount(0);
  // Nothing is stored to reopen it: a reload opens the dashboard alone.
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Overview', { timeout: 20_000 });
  await expect(checklist(page)).toHaveCount(0);
});

test('3. Settings > Connections reopens it', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await openSettings(page);
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await expect(checklist(page)).toBeVisible({ timeout: 20_000 });
  await expect(item(page, 'brand')).toBeVisible();
});
