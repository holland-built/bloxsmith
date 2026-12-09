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

  await expect(page.getByText(/could not verify/i)).toBeVisible();
  await expect(page.getByText(/rejected/i)).toHaveCount(0);
  await expect(page.getByText(/^Invalid:/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Test key again' })).toBeVisible();
});

// ok:false WITHOUT unverified is a real, CSP-confirmed rejection — the
// key is rejected, and Next remains off until a working key is pasted.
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

  await expect(page.getByText('Infoblox rejected this key. Copy a new key from the Portal and try again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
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

  await page.fill('#vat-key', 'some-token');

  await expect(page.getByText('The key works. Bloxsmith can reach your Infoblox (Acme Corp).')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
});

test('changing a tested key disables Next until the replacement passes', async ({ page }) => {
  await gotoFirstTenant(page);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const tested: string[] = [];
  await page.route('**/api/vault/test-key', async (route) => {
    const key = route.request().postDataJSON().key;
    tested.push(key);
    if (key === 'replacement-key') await held;
    return route.fulfill({ json: { ok: true, name: 'Test account' } });
  });
  await page.locator('#vat-key').fill('first-key');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await page.locator('#vat-key').fill('replacement-key');
  await expect.poll(() => tested).toEqual(['first-key', 'replacement-key']);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Skip for now' })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
});
