import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';

const TENANT = 'restore-test/-';
const NAME = 'app1.example.com';
const ID = 'dns/record/old';
const NEW_ID = 'dns/record/new';
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const before = { type: 'A', rdata: { address: '10.1.2.3' }, ttl: 300, zone: 'dns/auth_zone/example.com' };
const preview = { ok: true, dry_run: true, confirm: 'checked-code', label: NAME, would_create: before };
const notRestored = ['Automatically creating a reverse (PTR) record', 'Inherited DNS settings'];
const card = (page: Page) => page.getByRole('dialog', { name: `Bring back ${NAME}?` });
const restore = (page: Page) => page.getByRole('button', { name: `Restore ${NAME}`, exact: true });

async function setup(page: Page, opts: { required?: boolean; readOnly?: boolean; refuse?: string; fail?: string; delay?: boolean } = {}) {
  // Same-hash navigation keeps the mounted card; each scenario needs a fresh app.
  await page.goto('about:blank');
  await installBaselineWorld(page);
  await page.route('**/api/views**', (route) => json(route, { views: [] }));
  await page.route('**/api/vault/write-target*', (route) => json(route, { known: true, tenant: TENANT, writable: !opts.readOnly, require_ref: !!opts.required }));
  let restored = false;
  const calls: { body: Record<string, unknown>; ref?: string }[] = [];
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: TENANT, runs: [
    ...(restored ? [{ id: 'replacement', source: 'restore', tenant: TENANT, status: 'built', created: '2026-12-10T14:02:00Z', objects: [{ kind: 'dns_record', id: NEW_ID, label: NAME, state: 'created' }] }] : []),
    { id: 'delete-run', source: 'delete', tenant: TENANT, status: 'built', created: '2026-12-09T14:02:00Z', objects: [
      { kind: 'dns_record', id: ID, label: NAME, state: restored ? 'restored' : 'removed', has_copy: true, ...(restored ? { new_id: NEW_ID } : {}) },
      { kind: 'dns_record', id: 'dns/record/old-test', label: 'old-test.example.com', state: 'removed' },
    ] },
    { id: 'maker-run', source: 'dns', tenant: TENANT, status: 'built', created: '2026-12-09T10:00:00Z', objects: [{ kind: 'dns_record', id: ID, label: NAME, state: 'created' }] },
    { id: 'gone-run', source: 'dns', tenant: TENANT, status: 'built', created: '2026-12-09T09:00:00Z', objects: [{ kind: 'dns_record', id: 'dns/record/gone', label: 'gone.example.com', state: 'gone' }] },
  ] }));
  await page.route('**/api/made/restore', async (route) => {
    const body = route.request().postDataJSON();
    calls.push({ body, ref: route.request().headers()['x-change-ref'] });
    if (body.dry) return opts.refuse ? json(route, { ok: false, error: opts.refuse }, 409) : json(route, { ...preview, not_restored: notRestored });
    if (opts.delay) await wait;
    if (opts.fail) return json(route, { ok: false, error: opts.fail }, 409);
    restored = true;
    return json(route, { ok: true, new_id: NEW_ID });
  });
  await page.goto('/#made?show=deleted');
  return { calls, release };
}

test('Deleted rows offer Restore only when there is a saved copy', async ({ page }) => {
  await setup(page);
  await expect(restore(page)).toBeVisible();
  await expect(page.locator('[data-made-list]')).toContainText('Dec 9, 2026');
  await expect(page.locator('[data-made-item]').filter({ hasText: NAME })).toContainText(/\d{1,2}:\d\d\s[AP]M/);
  const old = page.locator('[data-made-item]').filter({ hasText: 'old-test.example.com' });
  await expect(old).toContainText('No copy was kept');
  await expect(old.getByRole('button', { name: /Restore/ })).toHaveCount(0);
});

test('the restore question names the item as its preview does', async ({ page }) => {
  await setup(page);
  await page.route('**/api/made/restore', (r) => json(r, { ...preview, label: 'app1-saved.example.com', not_restored: [] }));
  await restore(page).click();
  await expect(page.getByRole('dialog')).toContainText('Bring back app1-saved.example.com?');
});

test('gone rows without a delete record say they cannot be restored, not that a copy is missing', async ({ page }) => {
  await setup(page);
  const gone = page.locator('[data-made-item]').filter({ hasText: 'gone.example.com' });
  await expect(gone).toHaveAttribute('data-status', 'gone');
  await expect(gone).toContainText('Time not recorded');
  await expect(gone).toContainText('Cannot be restored');
  await expect(gone).not.toContainText('No copy was kept');
  await expect(gone.getByRole('button')).toHaveCount(0);
});

test('preview uses delete identity, shows returned fields and closes by Escape with focus returned', async ({ page }) => {
  const { calls } = await setup(page);
  await restore(page).click();
  await expect(card(page)).toContainText('A record, 10.1.2.3, TTL 300');
  await expect(card(page).getByRole('list', { name: 'Not brought back:' }).getByRole('listitem')).toHaveText(notRestored);
  await expect(card(page)).toContainText('DNS zone dns/auth_zone/example.com (still there)');
  await expect(card(page)).toContainText('It gets a new ID. Anything that pointed at the old one will not point at this one.');
  await expect(card(page).getByLabel('Change reference')).toHaveCount(0);
  expect(calls.map((c) => c.body)).toEqual([{ run: 'delete-run', kind: 'dns_record', id: ID, dry: true }]);
  await expect(card(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(restore(page)).toBeFocused();
});

test('preview has no omissions list when the server returns none', async ({ page }) => {
  await setup(page);
  await page.route('**/api/made/restore', (route) => json(route, { ...preview, not_restored: [] }));
  await restore(page).click();
  await expect(card(page)).toContainText('A record, 10.1.2.3, TTL 300');
  await expect(card(page)).not.toContainText('Not brought back:');
  await expect(card(page).getByRole('list')).toHaveCount(0);
});

test('required reference gates Restore and travels in the existing header', async ({ page }) => {
  const { calls } = await setup(page, { required: true });
  await restore(page).click();
  const apply = card(page).getByRole('button', { name: 'Restore it', exact: true });
  await expect(card(page).getByLabel('Change reference')).toBeVisible();
  await expect(apply).toBeDisabled();
  await card(page).getByLabel('Change reference').fill('CHG 12');
  await expect(apply).toBeDisabled();
  await card(page).getByLabel('Change reference').fill('CHG0012345');
  await apply.click();
  await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
  expect(calls[1]).toEqual({ body: { run: 'delete-run', kind: 'dns_record', id: ID, dry: false, confirm: 'checked-code' }, ref: 'CHG0012345' });
});

test('read-only tenant can preview but cannot restore', async ({ page }) => {
  const { calls } = await setup(page, { readOnly: true, required: true });
  await restore(page).click();
  await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toBeDisabled();
  await expect(card(page)).toContainText('This account is look only, so Restore is off.');
  await expect(card(page).getByLabel('Change reference')).toHaveCount(0);
  expect(calls).toHaveLength(1);
});

for (const reason of ['The DNS zone no longer exists. Restore it separately first.', 'That name or address is already in use. Nothing was created.']) {
  test(`refused preview: ${reason}`, async ({ page }) => {
    await setup(page, { refuse: reason });
    await restore(page).click();
    await expect(card(page).getByRole('alert')).toContainText(reason);
    await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toHaveCount(0);
  });
}

test('success reveals and focuses the replacement in the list of what is still there', async ({ page }) => {
  await setup(page);
  await page.getByRole('searchbox', { name: 'Find a change' }).fill('app1');
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
  await card(page).getByRole('button', { name: 'Show it in the list' }).click();
  const replacement = page.locator(`[data-made-id="${NEW_ID}"]`);
  await expect(replacement).toBeVisible();
  await expect(replacement).toBeFocused();
  await expect(page).toHaveURL(/#made$/);
});

test('failure preserves Infoblox reason and cannot apply the old confirmation again', async ({ page }) => {
  const { calls } = await setup(page, { fail: 'A record with this name already exists in zone example.com.' });
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  await expect(card(page).getByRole('alert')).toContainText('Nothing was restored.');
  await expect(card(page).getByRole('alert')).toContainText('A record with this name already exists in zone example.com.');
  await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toHaveCount(0);
  expect(calls.filter((c) => !c.body.dry)).toHaveLength(1);
  await card(page).getByRole('button', { name: 'Try again' }).click();
  await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toBeVisible();
  expect(calls.map((c) => c.body.dry)).toEqual([true, false, true]);
});

test('uncertain write failure preserves the warning and offers no automatic retry', async ({ page }) => {
  await setup(page);
  await page.route('**/api/made/restore', (route) => route.request().postDataJSON().dry
    ? json(route, preview)
    : json(route, { ok: false, error: 'The item was restored as new-id, but its new record could not be saved. Check Infoblox.' }, 500));
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  await expect(card(page).getByRole('alert')).toContainText('The restore result needs checking.');
  await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(card(page)).not.toContainText('Nothing was restored.');
});

test('an incomplete success response is uncertain, not a claim that nothing happened', async ({ page }) => {
  await setup(page);
  await page.route('**/api/made/restore', (route) => route.request().postDataJSON().dry
    ? json(route, preview)
    : route.fulfill({ status: 200, contentType: 'application/json', body: '{truncated' }));
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  await expect(card(page).getByRole('alert')).toContainText('The restore result needs checking.');
  await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('Escape returns focus to the list when a refresh removed the Restore link', async ({ page }) => {
  await page.clock.install();
  await setup(page);
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
  await page.clock.fastForward(11000);
  await expect(restore(page)).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Show it in the list' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-made-list]')).toBeFocused();
});

test('a second press while restoring sends one apply', async ({ page }) => {
  const { calls, release } = await setup(page, { delay: true });
  await restore(page).click();
  const apply = card(page).getByRole('button', { name: 'Restore it', exact: true });
  await expect(apply).toBeEnabled();
  await apply.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(card(page).getByRole('button', { name: 'Restoring…' })).toBeDisabled();
  await expect.poll(() => calls.filter((c) => !c.body.dry).length).toBe(1);
  release();
  await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
});

test('Escape in the instant the result appears still returns the focus', async ({ page }) => {
  const { release } = await setup(page, { delay: true });
  await restore(page).click();
  await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
  // Pressed by the page itself, as soon as the result is in it.
  await card(page).evaluate((box: HTMLElement) => {
    box.focus();
    new MutationObserver((_, seen) => {
      if (!box.textContent!.includes('Brought back')) return;
      seen.disconnect();
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }).observe(box, { childList: true, subtree: true });
  });
  release();
  await expect(card(page)).toHaveCount(0);
  await expect(restore(page)).toBeFocused();
});

for (const fail of [undefined, 'That name is already in use.']) {
  test(`Cancel and Escape wait for the restore ${fail ? 'failure' : 'success'} result`, async ({ page }) => {
    const { release } = await setup(page, { delay: true, fail });
    await restore(page).click();
    await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
    const cancel = card(page).getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancel).toBeDisabled();
    await cancel.evaluate((button: HTMLButtonElement) => button.click());
    await expect(card(page)).toBeVisible();
    await card(page).focus();
    await page.keyboard.press('Escape');
    await expect(card(page)).toBeVisible();
    release();
    if (fail) {
      await expect(card(page).getByRole('alert')).toContainText(fail);
      const close = card(page).getByRole('button', { name: 'Close', exact: true });
      await expect(close).toBeEnabled();
      await close.click();
    } else {
      await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
      await page.keyboard.press('Escape');
    }
    await expect(card(page)).toHaveCount(0);
    await expect(restore(page)).toBeFocused();
  });
}

for (const theme of ['light', 'dark']) for (const width of [1440]) {
  test(`screens and no sideways scroll: ${theme}, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await setup(page, { required: true });
    const shot = async (state: string) => {
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `mockups/restore-deleted-${state}-${theme}-${width}.png`, fullPage: true });
    };
    await shot('list');
    await restore(page).click();
    await expect(card(page).getByLabel('Change reference')).toBeVisible();
    await card(page).getByLabel('Change reference').fill('CHG0012345');
    await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toBeEnabled();
    const contrast = await card(page).getByRole('button', { name: 'Restore it', exact: true }).evaluate((button) => {
      const s = getComputedStyle(button);
      const luminance = (css: string) => css.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((n) => n / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((total, v, i) => total + v * [0.2126, 0.7152, 0.0722][i], 0);
      const a = luminance(s.color), b = luminance(s.backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    await shot('preview');
    const textSizes = await card(page).locator('p, dt, dd, li, h2, button, label, input, .text-note').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
    expect(Math.min(...textSizes)).toBeGreaterThanOrEqual(14);
    await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
    await expect(card(page).getByRole('status')).toContainText(`Brought back ${NAME} with a new ID.`);
    await shot('success');
    await setup(page, { refuse: 'The DNS zone no longer exists. Restore it separately first.' });
    await restore(page).click();
    await expect(card(page).getByRole('alert')).toContainText('Cannot bring this back:');
    await shot('refused');
    await setup(page, { fail: 'A record with this name already exists in zone example.com.' });
    await restore(page).click();
    await card(page).getByRole('button', { name: 'Restore it', exact: true }).click();
    await expect(card(page).getByRole('alert')).toContainText('Nothing was restored.');
    await shot('failure');
    await setup(page, { readOnly: true, required: true });
    await restore(page).click();
    await expect(card(page).getByRole('button', { name: 'Restore it', exact: true })).toBeDisabled();
    await shot('read-only');
  });
}
