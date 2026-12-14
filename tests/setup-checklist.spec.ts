import { test, expect } from './fixtures';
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
  await page.route('**/api/demo/status', (r) => json(r, { settings: { hasJoinToken: false }, problems: ['Set the Proxmox login'], steps: [], runs: [] }));
  await page.route('**/api/brand', (r) => json(r, { domain: '', name: '' }));
}

// What VaultGate sends after the first key; Settings is the other way in.
async function openChecklist(page: Page) {
  await page.goto('/#overview');
  await expect(page.locator('main h1')).toHaveText('Overview', { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
}

const checklist = (page: Page) => page.getByRole('dialog', { name: 'Finish setting up' });
const item = (page: Page, id: string) => page.locator(`[data-setup-item="${id}"]`);
// The open item's form stands beside the list.
const opened = (page: Page, id: string) => page.locator(`[data-setup-open="${id}"]`);

test('2. every item can be skipped, Finish closes it with items left, and it does not come back on reload', async ({ page }) => {
  await world(page);
  let templateReads = 0;
  await page.route('**/api/templates', (r) => { templateReads++; return json(r, []); });
  await openChecklist(page);
  await expect(checklist(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-setup-item]')).toHaveCount(5);
  await expect(item(page, 'purpose')).toHaveCount(0);
  for (const id of ['access', 'ai', 'demo', 'brand', 'templates']) {
    await item(page, id).getByRole('button').click();
    await expect(opened(page, id)).toBeVisible();
    if (id !== 'templates') await checklist(page).getByRole('button', { name: /^(Do this later|Next)$/ }).click();
    await expect(opened(page, id)).toHaveCount(id === 'templates' ? 1 : 0);
  }
  expect(templateReads).toBeGreaterThan(0);
  await expect(item(page, 'templates').locator('[data-setup-state]')).toHaveText('Not set up yet');
  await checklist(page).getByRole('button', { name: 'Finish' }).click();
  await expect(checklist(page)).toHaveCount(0);
  // Nothing is stored to reopen it: a reload opens the dashboard alone.
  await page.reload();
  await expect(page.locator('main h1')).toHaveText('Overview', { timeout: 20_000 });
  await expect(checklist(page)).toHaveCount(0);
});

test('3. Settings > Connections reopens it, showing ready site templates', async ({ page }) => {
  await world(page);
  await page.route('**/api/templates', (r) => json(r, [{ type: 'site', valid: true, name: 'test-site' }]));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Setup checklist' }).click();
  await expect(checklist(page)).toBeVisible({ timeout: 20_000 });
  await expect(item(page, 'templates').locator('[data-setup-state]')).toHaveText('✓ Site templates are ready');
  await expect(item(page, 'demo').locator('[data-setup-state]')).toHaveText('Not set up yet');
});

test('4. in Docker the demo server item says it needs the desktop app', async ({ page }) => {
  await world(page, { inContainer: true });
  await openChecklist(page);
  await item(page, 'demo').getByRole('button').click();
  await expect(opened(page, 'demo').locator('[data-setup-docker]')).toContainText('needs the desktop version');
  await expect(opened(page, 'demo').getByText('Proxmox SSH login')).toHaveCount(0);
});


test('site templates opens the branch job without creating anything', async ({ page }) => {
  await world(page);
  const writes: unknown[] = [];
  await page.route('**/api/desk/run', (r) => { writes.push(r.request().postDataJSON()); return json(r, {}); });
  await openChecklist(page);
  await item(page, 'templates').getByRole('button').click();
  await opened(page, 'templates').getByRole('link', { name: 'Open Build a site' }).click();
  await expect(checklist(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#automate\?job=branch$/);
  await expect(page.locator('[data-wizard="job-branch"] .wizard-count strong')).toHaveText('1 of 5');
  expect(writes).toEqual([]);
});
