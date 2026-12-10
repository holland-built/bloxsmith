import { test, expect } from './fixtures';

// Get started resumes at step two when a passphrase is already saved.
async function gotoFirstTenant(page) {
  await page.route('**/api/vault/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ vaultMode: true, exists: true, unlocked: true, ready: false, tenants: [] }),
    }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Paste your Infoblox key' })).toBeVisible();
  await expect(page.locator('.wizard-count strong')).toHaveText('2 of 5');
}

// A transport failure (offline/VPN/proxy/timeout) means the key was never
// judged — vault/manage.go's unverifiable() sets {ok:false, unverified:true}
// for exactly this case. The UI must render neutral "could not verify" copy,
// never the red "rejected"/"Invalid" styling that implies the key is bad.
test('unverified test-key result shows neutral copy, not rejected', async ({ page }) => {
  await gotoFirstTenant(page);
  await page.route('**/api/vault/test-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        unverified: true,
        error: 'could not reach Infoblox CSP: dial tcp: i/o timeout',
      }),
    }),
  );

  await page.fill('#vat-key', 'some-token');
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(page.getByText(/could not verify/i)).toBeVisible();
  await expect(page.getByText(/rejected/i)).toHaveCount(0);
  await expect(page.getByText(/^Invalid:/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await expect(page.getByText(/press Next to try again/)).toBeVisible();
});

// ok:false WITHOUT unverified is a real, CSP-confirmed rejection — the
// key is rejected; pressing Next tests the current key again.
test('rejected (non-unverified) test-key result still shows rejected copy', async ({ page }) => {
  await gotoFirstTenant(page);
  await page.route('**/api/vault/test-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'key rejected by Infoblox CSP' }),
    }),
  );

  await page.fill('#vat-key', 'some-token');
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(page.getByText('Infoblox rejected this key. Copy a new key from the Portal and try again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
});

// ok:true is unaffected by the unverified change.
test('valid test-key result shows success', async ({ page }) => {
  await gotoFirstTenant(page);
  await page.route('**/api/vault/test-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, name: 'Acme Corp' }),
    }),
  );
  const saved: unknown[] = [];
  await page.route('**/api/vault/tenant', (route) => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });

  await page.fill('#vat-key', 'some-token');
  await page.locator('#vat-key').press('Enter');
  await expect(page.getByRole('heading', { name: 'Look only, or allow changes' })).toBeVisible();
  expect(saved).toEqual([{ label: '', key: 'some-token' }]);
});

test('typing never tests a partial key; editing during a test cannot save the old key', async ({ page }) => {
  await gotoFirstTenant(page);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const tested: string[] = [];
  await page.route('**/api/vault/test-key', async (route) => {
    const key = route.request().postDataJSON().key;
    tested.push(key);
    if (key === 'first-key') await held;
    return route.fulfill({ json: { ok: true, name: 'Test account' } });
  });
  const saved: unknown[] = [];
  await page.route('**/api/vault/tenant', (route) => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.locator('#vat-key').fill('first-key');
  await page.waitForTimeout(1200);
  expect(tested).toEqual([]);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => tested).toEqual(['first-key']);
  await page.locator('#vat-key').fill('replacement-key');
  expect(saved).toEqual([]);
  await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Skip for now' })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  expect(saved).toEqual([]);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => tested).toEqual(['first-key', 'replacement-key']);
  await expect(page.getByRole('heading', { name: 'Look only, or allow changes' })).toBeVisible();
  expect(saved).toEqual([{ label: '', key: 'replacement-key' }]);
});
