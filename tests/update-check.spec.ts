import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';

// The settings sheet's "Check for updates" control.
//
// THE BUG THIS COVERS. The app had no way to ask "is there a new version?".
// UpdateButton.jsx checked on mount and then every six hours, and the server
// remembered its answer for thirty minutes — so on 2026-08-07 a release
// published at 12:37 was invisible until 12:51, because the answer had been
// remembered at 12:21. The only way out was restarting the service. The Go
// half of the fix (?force=1, and a five-second floor under it) already exists
// and is covered by go/update_test.go; this file covers the half a person can
// actually reach.
//
// EVERY TEST STUBS /api/update/check, and that is not laziness. The dev server
// runs with DISABLE_UPDATE_CHECK=1 (scripts/dev-serve.sh), so unstubbed it can
// only ever answer checkDisabled — one of the five states below, and not the
// interesting one. Stubbing is also the only way to assert on an answer that
// says "a newer version exists" without publishing a release to make it true.

const OPEN_SETTINGS = { name: 'Settings', exact: true };
const CHECK = { name: 'Check for updates', exact: true };

const fulfillJson = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const isoAgo = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

const upToDate = (over: Record<string, unknown> = {}) => ({
  current: 'v3.55.0',
  latest: 'v3.55.0',
  available: false,
  url: '',
  selfUpdate: true,
  cached: false,
  checkedAt: isoAgo(3),
  ...over,
});

/**
 * Stubs the check endpoint and records every URL it was asked for, so a test
 * can prove the click asked for a FRESH answer rather than any answer.
 */
async function stubCheck(page: Page, answer: (forced: boolean) => unknown) {
  const urls: string[] = [];
  await page.route('**/api/update/check*', (route) => {
    const url = route.request().url();
    urls.push(url);
    return fulfillJson(route, answer(/[?&]force=(1|true|yes|on)\b/i.test(url)));
  });
  return urls;
}

async function openSettings(page: Page) {
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toBeVisible();
  await page.getByRole('button', OPEN_SETTINGS).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible();
  // The sheet is a drawer with a section list now; updates are one of the six.
  await sheet.getByRole('button', { name: 'Updates', exact: true }).click();
  return sheet;
}

test('the sheet says which version is running and when it last looked', async ({ page }) => {
  await stubCheck(page, () => upToDate());
  const sheet = await openSettings(page);

  await expect(sheet).toContainText('3.55.0');
  // Plain words, not a timestamp: the reader is not being asked to subtract
  // 12:21 from 12:40 in their head, which is the arithmetic that hid the bug.
  await expect(sheet).toContainText('Last checked 3 minutes ago');
});

test('Overview only says latest when installed and published versions match', async ({ page }) => {
  await stubCheck(page, () => upToDate({ current: 'v3.56.0', latest: 'v3.55.0' }));
  await page.goto('/#overview');
  await expect(page.locator('[data-app-version]')).toHaveText('Version 3.56.0 (latest release 3.55.0)');
});

test('Overview shows the installed version when the first update check cannot connect', async ({ page }) => {
  await page.route('**/api/update/check*', (route) => route.abort());
  await page.route('**/api/vault/status', (route) =>
    fulfillJson(route, { ready: true, vaultMode: false, version: 'v3.210.0', tenants: [] }),
  );
  await page.goto('/#overview');
  await expect(page.locator('[data-app-version]')).toHaveText('Version 3.210.0 (latest unchecked)');
});

test('Overview withdraws latest after the next update check fails', async ({ page }) => {
  await page.route('**/api/update/check*', (route) => {
    if (new URL(route.request().url()).searchParams.has('force')) return route.abort();
    return fulfillJson(route, upToDate());
  });
  const sheet = await openSettings(page);
  await expect(page.locator('[data-app-version]')).toHaveText('Version 3.55.0 (latest)');
  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('could not be reached');
  await expect(page.locator('[data-app-version]')).toHaveText('Version 3.55.0 (latest unchecked)');
});

test('the button is a real button, reachable by keyboard, and answers', async ({ page }) => {
  await stubCheck(page, () => upToDate());
  const sheet = await openSettings(page);

  const btn = sheet.getByRole('button', CHECK);
  await expect(btn).toBeVisible();
  // press() sends a real key event to a focused element — no synthesised
  // click — so this fails if the control is pointer-only.
  await btn.press('Enter');

  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText("You're on the latest version.");
});

test('the click asks GitHub again instead of reading the remembered answer', async ({ page }) => {
  const urls = await stubCheck(page, () => upToDate());
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText("You're on the latest version.");

  // This is the whole bug in one assertion. Without force=1 the server answers
  // from a cache up to thirty minutes old and the click changes nothing.
  expect(urls.some((u) => /[?&]force=1\b/.test(u))).toBe(true);
});

const newer = (over: Record<string, unknown> = {}) =>
  upToDate({ latest: 'v3.56.0', available: true, checkedAt: isoAgo(0), ...over });

// THE BUG THIS COVERS (2026-10-01). The sheet found the new version and then
// said "use the update button at the top of the screen" — but that button is a
// separate component with its own copy of the answer, asked for on page load
// and every six hours. So the sheet knew, the header did not, and the only way
// to make the header agree was to reload the page. Both now read one answer.
test('a newer version is named, and the sheet installs it itself', async ({ page }) => {
  await stubCheck(page, () => newer());
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('3.56.0');
  await expect(sheet.getByRole('button', { name: 'Install v3.56.0 and restart' })).toBeVisible();
});

test('the header button shows the new version without a page reload', async ({ page }) => {
  // The page loads when nothing is waiting; only the click in the sheet is told otherwise.
  await stubCheck(page, (forced) => (forced ? newer() : upToDate()));
  const sheet = await openSettings(page);
  const pill = { name: 'Update v3.56.0', exact: true };
  await expect(page.getByRole('button', pill)).toHaveCount(0);

  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('3.56.0');
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();

  await expect(page.getByRole('button', pill)).toBeVisible();
});

test('installing from the sheet reloads the page on its own once the new version answers', async ({ page }) => {
  let installed = false;
  await stubCheck(page, () => (installed ? upToDate({ current: 'v3.56.0', latest: 'v3.56.0' }) : newer()));
  await page.route('**/api/update/apply', (route) => {
    installed = true;
    return fulfillJson(route, { ok: true });
  });
  await page.route('**/api/update/status', (route) =>
    fulfillJson(route, { phase: 'done', pct: 100, running: false }),
  );
  const sheet = await openSettings(page);
  await sheet.getByRole('button', CHECK).click();

  const reloaded = page.waitForEvent('load');
  await sheet.getByRole('button', { name: 'Install v3.56.0 and restart' }).click();
  await reloaded;

  // Back on the page with the new version running and nothing left to install.
  await expect(page.getByRole('button', { name: 'Update v3.56.0', exact: true })).toHaveCount(0);
});

test('a slow older answer cannot overwrite a newer one', async ({ page }) => {
  // Every unforced check is held back until the test lets it go, so it lands
  // AFTER the forced one that the click sends — the order that used to hide
  // the install button again.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/update/check*', async (route) => {
    const forced = /[?&]force=1\b/.test(route.request().url());
    if (!forced) await gate;
    return fulfillJson(route, forced ? newer() : upToDate());
  });
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  const install = sheet.getByRole('button', { name: 'Install v3.56.0 and restart' });
  await expect(install).toBeVisible();

  release();
  // One reading after the late answers have landed, not a retrying expect: a
  // retry would pass in the instant before the late answer arrives.
  await page.waitForTimeout(500);
  await expect(install).toBeVisible();
});

test('a development build is not offered an install', async ({ page }) => {
  // The header hides its button for these; the sheet has to agree.
  await stubCheck(page, () => newer({ current: 'dev-498ca0b' }));
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('3.56.0');
  await expect(sheet.getByRole('button', { name: /^Install/ })).toHaveCount(0);
});

test('a failed install does not hide the result of the next check', async ({ page }) => {
  await stubCheck(page, () => newer());
  await page.route('**/api/update/apply', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk full' }) }),
  );
  const sheet = await openSettings(page);
  await sheet.getByRole('button', CHECK).click();
  await sheet.getByRole('button', { name: 'Install v3.56.0 and restart' }).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('disk full');

  // The button rests for five seconds after a press (FORCED_MIN_MS).
  await expect(sheet.getByRole('button', CHECK)).toBeEnabled({ timeout: 8000 });
  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('3.56.0 is ready');
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).not.toContainText('disk full');
});

const WAIT_TEXT =
  'The update will wait because work is running. Nothing was installed or restarted. Try again when the work has finished.';

test('Update now waits while work is running and offers to try again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubCheck(page, () => newer());
  let presses = 0;
  await page.route('**/api/update/apply', (route) => {
    presses += 1;
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, busy: true, error: WAIT_TEXT }),
    });
  });
  const sheet = await openSettings(page);
  await sheet.getByRole('button', CHECK).click();
  await sheet.getByRole('button', { name: 'Install v3.56.0 and restart' }).click();

  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toHaveText(WAIT_TEXT);
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toHaveClass(/text-warn/);
  const again = sheet.getByRole('button', { name: 'Try the update again', exact: true });
  await again.click();
  await expect.poll(() => presses).toBe(2);
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toHaveText(WAIT_TEXT);

  await page.keyboard.press('Escape');
  // The reason is the button's Astryx tooltip, read as its accessible description.
  await expect(page.locator('header').getByRole('button', { name: 'Update waiting. Try again' })).toHaveAccessibleDescription(
    WAIT_TEXT,
  );
});

test('work that starts during the download also makes the update wait', async ({ page }) => {
  await stubCheck(page, () => newer());
  await page.route('**/api/update/apply', (route) => fulfillJson(route, { ok: true, phase: 'starting' }));
  await page.route('**/api/update/status', (route) =>
    fulfillJson(route, { phase: 'waiting', pct: 0, running: false, error: WAIT_TEXT }),
  );
  const sheet = await openSettings(page);
  await sheet.getByRole('button', CHECK).click();
  await sheet.getByRole('button', { name: 'Install v3.56.0 and restart' }).click();

  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toHaveText(WAIT_TEXT);
  await expect(sheet.getByRole('button', { name: 'Try the update again', exact: true })).toBeVisible();
});

test('a check that could not reach the update service says so, and claims nothing', async ({ page }) => {
  await stubCheck(page, () =>
    upToDate({ error: 'dial tcp: lookup api.github.com: no such host', checkedAt: isoAgo(0) }),
  );
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  const said = sheet.getByRole('status').filter({ hasText: /\S/ });
  await expect(said).toContainText('could not be reached');
  // A failed check rendering as "up to date" is the lie this guards.
  await expect(said).not.toContainText('latest version');
  await expect(said).not.toContainText('available');
});

test('an answer served from memory is labelled, not passed off as fresh', async ({ page }) => {
  // What the five-second floor (forcedCheckMinInterval) returns for a second
  // click: the same answer, honestly flagged cached.
  await stubCheck(page, (forced) => upToDate({ cached: forced, checkedAt: isoAgo(4) }));
  const sheet = await openSettings(page);

  await sheet.getByRole('button', CHECK).click();
  await expect(sheet.getByRole('status').filter({ hasText: /\S/ })).toContainText('Just checked a moment ago');
});

test('the button is refused while a check is in flight, so a double click cannot lie', async ({ page }) => {
  await stubCheck(page, () => upToDate());
  const sheet = await openSettings(page);

  const btn = sheet.getByRole('button', CHECK);
  await btn.click();
  await expect(btn).toBeDisabled();
});

test('checks that the operator switched off are named as such, not as "up to date"', async ({ page }) => {
  // DISABLE_UPDATE_CHECK=1. Nothing was looked up, so there is nothing to
  // press and no version claim to make.
  await stubCheck(page, () => ({
    current: 'v3.55.0',
    latest: '',
    available: false,
    url: '',
    selfUpdate: true,
    cached: false,
    checkDisabled: true,
  }));
  const sheet = await openSettings(page);

  await expect(sheet).toContainText('switched off');
  await expect(sheet).not.toContainText("You're on the latest version.");
  await expect(sheet.getByRole('button', CHECK)).toHaveCount(0);
});

test('the section survives the narrow-width fold', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await stubCheck(page, () => upToDate());
  const sheet = await openSettings(page);

  await expect(sheet.getByRole('button', CHECK)).toBeVisible();
});
