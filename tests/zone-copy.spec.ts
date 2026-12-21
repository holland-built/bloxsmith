import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';
import { expectBoundedScroll } from './scroll-box-helpers';

const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const tenants = [{ id: 'source', label: 'Source', current: true, writable: true, needs_ref: false }, { id: 'target', label: 'Destination', current: false, writable: true, needs_ref: false }];
const plan = { ok: true, plan_id: 'plan-1', expires: '2099-01-01T00:00:00Z', rows: [{ type: 'A', copy: 10, already: 2, not_copied: 0 }, { type: 'CNAME', copy: 3, already: 0, not_copied: 0 }], clashes: [], not_copied: [], dest: { label: 'Destination', view: 'internal', zone_exists: true } };

async function setup(page: Page, opts: { move?: boolean, verified?: boolean, clash?: boolean, reason?: string, ref?: boolean, many?: boolean } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', r => json(r, { known: true, tenant: 'source', writable: true, require_ref: false }));
  await page.route('**/api/dns/zone-copy/targets*', r => json(r, { tenants, views: [{ id: 'dns/view/internal', name: 'internal' }] }));
  const many = (make: (i: number) => unknown) => Array.from({ length: 80 }, (_, i) => make(i));
  await page.route('**/api/dns/zone-copy/check', r => json(r, opts.many
    ? { ...plan, clashes: many(i => ({ name: `test-${i}`, type: 'A', here: '192.0.2.1', there: '192.0.2.2' })), not_copied: many(i => ({ name: `skip-${i}`, type: 'NAPTR', why: 'Test reason' })) }
    : { ...plan, clashes: opts.clash ? [{ name: 'www', type: 'A', here: '192.0.2.1', there: opts.reason ? '192.0.2.1' : '192.0.2.2', why: opts.reason }] : [] }));
  await page.route('**/api/dns/zone-copy/stream*', r => {
    if (opts.ref && !new URL(r.request().url()).searchParams.get('change_ref')) return json(r, { error: 'Destination needs a change reference. Nothing was changed.' }, 428);
    return r.fulfill({ contentType: 'text/event-stream', body: `event: progress\ndata: ${JSON.stringify({ done: 13, total: 13, label: 'Reading back the copy', state: 'verify' })}\n\nevent: final\ndata: ${JSON.stringify({ ok: true, run_id: 'run-1', made: 13, already: 2, failed: opts.many ? many(i => `failed-${i} A`) : [], verified: opts.verified !== false, differences: opts.many ? many(i => `diff-${i} A differs`) : opts.verified === false ? ['www A differs'] : [], undo_hint: 'Undo this run in Activity log.' })}\n\n` });
  });
  await page.goto('/#dns');
  await page.getByRole('button', { name: 'Copy or move', exact: true }).click();
  const wizard = page.getByRole('region', { name: 'Copy or move a DNS zone' });
  await pickOption(wizard.getByLabel('Zone', { exact: true }), 'dns/auth_zone/baseline-1');
  if (opts.move) await wizard.getByRole('radio', { name: 'Move', exact: true }).check();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  if (opts.move) await pickOption(wizard.getByLabel('Account', { exact: true }), 'target');
  await pickOption(wizard.getByLabel('DNS view', { exact: true }), 'dns/view/internal');
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(wizard.getByRole('columnheader', { name: 'Already there', exact: true })).toBeVisible();
  return wizard;
}

test('same tenant copy groups the check and never offers source removal', async ({ page }) => {
  const wizard = await setup(page);
  await expect(wizard.getByRole('row', { name: 'A 10 2 0', exact: true })).toBeVisible();
  await expect(wizard.getByRole('row', { name: 'CNAME 3 0 0', exact: true })).toBeVisible();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('Copy verified.', { exact: true })).toBeVisible();
  await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toHaveCount(0);
  await expect(wizard.getByRole('button', { name: 'Remove the original', exact: true })).toHaveCount(0);
});

for (const verified of [false, true]) test(`cross tenant move: removal step ${verified ? 'appears' : 'stays hidden'} after verification`, async ({ page }) => {
  const wizard = await setup(page, { move: true, verified });
  await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toHaveCount(0);
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  if (verified) {
    await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toBeVisible();
    await page.route('**/api/dns/zone-copy/remove', r => json(r, { ok: true, dry_run: true }));
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(wizard.getByRole('heading', { name: 'Remove the original', exact: true })).toBeVisible();
  } else {
    await expect(wizard.getByText(/Cannot remove the original/)).toBeVisible();
    await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toHaveCount(0);
  }
});

test('a 428 refusal asks for a change reference before retry', async ({ page }) => {
  const wizard = await setup(page, { ref: true });
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByRole('alert')).toContainText('Destination needs a change reference');
  await wizard.getByLabel('Change reference').fill('CHG123');
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('Copy verified.', { exact: true })).toBeVisible();
});

test('a clash shows both values and blocks source removal', async ({ page }) => {
  const wizard = await setup(page, { move: true, clash: true });
  await expect(wizard.getByText('192.0.2.1', { exact: true })).toBeVisible();
  await expect(wizard.getByText('192.0.2.2', { exact: true })).toBeVisible();
  await expect(wizard.getByText(/Cannot remove the original/)).toBeVisible();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toHaveCount(0);
});

test('long clash, not-copied, failed and difference lists stop at a set height and scroll inside', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const wizard = await setup(page, { many: true, verified: false });
  const clashes = wizard.getByRole('table', { name: 'Records with different data' });
  // Shorter than the step's own area, so the headings stay in view at the last row.
  await expectBoundedScroll(clashes, clashes.getByRole('row').last(), 320);
  await expect(clashes.getByRole('columnheader').first()).toBeInViewport();
  await wizard.getByText('Not copied (80)').click();
  const notCopied = wizard.getByText('skip-0 NAPTR: Test reason').locator('xpath=..');
  await expectBoundedScroll(notCopied, notCopied.locator('li').last(), 320);
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  const failed = wizard.getByText('failed-0 A', { exact: true }).locator('xpath=..');
  await expectBoundedScroll(failed, failed.locator('li').last(), 320);
  const differences = wizard.getByText('diff-0 A differs', { exact: true }).locator('xpath=..');
  await expectBoundedScroll(differences, differences.locator('li').last(), 320);
});

test('a long removal plan stops at a set height and scrolls inside', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const wizard = await setup(page, { move: true });
  await page.route('**/api/dns/zone-copy/remove', r => json(r, { ok: true, dry_run: true, plan: Array.from({ length: 80 }, (_, i) => ({ kind: 'dns_record', id: `rec-${i}`, label: `remove-${i}.baseline.example.` })) }));
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Check removal', exact: true }).click();
  const list = wizard.getByText('remove-0.baseline.example.', { exact: true }).locator('xpath=..');
  await expectBoundedScroll(list, list.locator('li').last(), 320);
});

for (const field of ['comment', 'tags']) test(`a ${field} clash explains why removal is blocked`, async ({ page }) => {
  const reason = `Already there with different ${field}. It will be left alone.`;
  const wizard = await setup(page, { move: true, clash: true, verified: false, reason });
  await expect(wizard.getByText(reason, { exact: true })).toBeVisible();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('Copy could not be verified.', { exact: true })).toBeVisible();
  await expect(wizard.getByRole('button', { name: /5\. Remove/ })).toHaveCount(0);
});

test('removing the original requires a separate preview and confirmation', async ({ page }) => {
  const requests: { dry: boolean }[] = [];
  const wizard = await setup(page, { move: true });
  await page.route('**/api/dns/zone-copy/remove', r => {
    const body = r.request().postDataJSON();
    requests.push(body);
    return json(r, body.dry ? { ok: true, dry_run: true, plan: [{ kind: 'dns_zone', id: 'dns/auth_zone/baseline-1', label: 'baseline.example.' }], cannot_undo: true } : { ok: true, removed: true });
  });
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Check removal', exact: true }).click();
  await expect(wizard.getByRole('button', { name: 'Remove the original', exact: true })).toBeDisabled();
  expect(requests).toEqual([{ plan_id: 'plan-1', dry: true }]);
  await wizard.getByRole('checkbox').check();
  await wizard.getByRole('button', { name: 'Remove the original', exact: true }).click();
  await expect(wizard.getByRole('status').filter({ hasText: /\S/ })).toContainText('The original zone and its records were removed.');
  expect(requests).toEqual([{ plan_id: 'plan-1', dry: true }, { plan_id: 'plan-1', dry: false }]);
});

for (const theme of ['light', 'dark']) for (const width of [1440]) {
  test(`check layout: ${theme} at ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(value => localStorage.setItem('theme', value), theme);
    const wizard = await setup(page);
    await expect(wizard.getByRole('columnheader', { name: 'Already there', exact: true })).toBeVisible();
    await wizard.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await wizard.screenshot({ path: testInfo.outputPath(`zone-copy-check-${theme}-${width}.png`) });
  });
}

test('copying from an open zone starts with that zone selected', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/dns/zone-copy/targets*', r => json(r, { tenants, views: [{ id: 'dns/view/internal', name: 'internal' }] }));
  await page.goto('/#dns');
  await page.locator('[data-panel-id="dns-zones"] [data-ev-row]', { hasText: 'baseline.example.' }).click();
  await page.getByRole('button', { name: 'Copy or move this zone', exact: true }).click();
  const wizard = page.getByRole('region', { name: 'Copy or move a DNS zone' });
  await expect(wizard.getByLabel('Zone', { exact: true })).toHaveValue('dns/auth_zone/baseline-1');
});

test('switching Dashboard off during a copy keeps the page until the result is closed', async ({ page }) => {
  const groups = { dashboard: true, automation: true, reports: true, demos: true };
  const wizard = await setup(page);
  await page.route('**/api/groups', (r) => { Object.assign(groups, r.request().postDataJSON()); return json(r, { ok: true, groups }); });
  let finish = () => {};
  await page.route('**/api/dns/zone-copy/stream*', async (r) => {
    await new Promise<void>((go) => { finish = go; });
    await r.fulfill({ contentType: 'text/event-stream', body: `event: final\ndata: ${JSON.stringify({ ok: true, run_id: 'run-1', made: 13, already: 2, failed: [], verified: true, differences: [], undo_hint: '' })}\n\n` });
  });
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'source', tenants: [{ id: 'source', label: 'Source' }], groups }));
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();
  await wizard.getByRole('button', { name: 'Copy zone and records', exact: true }).click();
  await expect(wizard.getByText('Copying the zone and records…')).toBeVisible();
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  await page.getByRole('checkbox', { name: 'Dashboard' }).click();
  await expect(page.getByRole('checkbox', { name: 'Dashboard' })).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(wizard.getByText('Copying the zone and records…')).toBeVisible();
  finish();
  await expect(wizard.getByText('Copy verified.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close copy or move' }).click();
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Dashboard');
});

test('a copy check answered after Automation was switched off offers nothing to apply', async ({ page }) => {
  const groups = { dashboard: true, automation: true, reports: true, demos: true };
  const wizard = await setup(page);
  await page.route('**/api/groups', (r) => { Object.assign(groups, r.request().postDataJSON()); return json(r, { ok: true, groups }); });
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'source', tenants: [{ id: 'source', label: 'Source' }], groups }));
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  const tick = page.getByRole('checkbox', { name: 'Automation' });
  await tick.click();
  await expect(tick).not.toBeChecked();
  await tick.click();
  await expect(tick).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(wizard.getByRole('columnheader', { name: 'Already there', exact: true })).toHaveCount(0);
  await expect(wizard.getByRole('button', { name: 'Copy zone and records', exact: true })).toHaveCount(0);
});
