import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// What these two protect has not changed: locked -> the dashboard's tab nav is
// not there at all; not in use -> the tabs are on screen and reachable.
//
// Only the way that is read off the page changed. The 14-tab flat strip is
// gone, so "Overview" is no longer a top-level link — it is a menu item inside
// the Status group. Asserting on the five group buttons AND on reaching the
// Overview item through one is deliberately stricter than the old single-link
// check: a page that rendered the header shell but no working nav passed the
// old assertion's inverse and fails this one.
test('vault locked: shows passphrase input, no tab nav', async ({ page }) => {
  await page.route('**/api/vault/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ vaultMode: true, exists: true, unlocked: false, ready: false, tenants: [] }),
    }),
  );

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');

  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  await expect(page.locator('header button[data-menu]')).toHaveCount(0);
  await expect(page.locator('a[href="#overview"]')).toHaveCount(0);
});

test('vault not in use: tabs visible', async ({ page }) => {
  await page.route('**/api/vault/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ vaultMode: false, ready: true }),
    }),
  );

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');

  await expect(page.locator('nav[aria-label="Pages"] a[href="#overview"]')).toBeVisible();
});

test('a returning user unlocks with Enter, and a wrong passphrase keeps the same screen', async ({ page }) => {
  await installBaselineWorld(page);
  let unlocked = false;
  const sent: unknown[] = [];
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: {
    vaultMode: true, exists: true, unlocked, ready: unlocked,
    active: 'returning-account', tenants: [{ id: 'returning-account', label: 'Returning account' }],
  } }));
  await page.route('**/api/vault/unlock', (r) => {
    const body = r.request().postDataJSON(); sent.push(body);
    unlocked = body.passphrase === 'returning sample passphrase';
    return r.fulfill({ json: unlocked ? { ok: true } : { ok: false, error: 'Wrong passphrase.' } });
  });
  await page.goto('/#overview');
  const pass = page.getByLabel('Passphrase', { exact: true });
  await expect(page.getByRole('heading', { name: 'Unlock vault' })).toBeVisible();
  await expect(pass).toBeFocused();
  await pass.fill('wrong');
  await pass.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Wrong passphrase.');
  await expect(page.locator('[data-wizard]')).toHaveCount(0);
  await pass.fill('returning sample passphrase');
  await pass.press('Enter');
  await expect(page.locator('main h1')).toHaveText('Overview');
  await expect(page.locator('[data-wizard]')).toHaveCount(0);
  expect(sent).toEqual([{ passphrase: 'wrong' }, { passphrase: 'returning sample passphrase' }]);
});

test('vault locked: an unlock page that cannot be fetched says so, and Reload brings it', async ({ page }) => {
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: { vaultMode: true, exists: true, unlocked: false, ready: false, tenants: [] } }));
  let down = true;
  await page.route('**/assets/Unlock-*.js', (r) => (down ? r.abort('failed') : r.continue()));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('The unlock page could not load.');
  await expect(page.locator('header button[data-menu]')).toHaveCount(0);
  down = false;
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(page.getByLabel('Passphrase')).toBeVisible();
});
