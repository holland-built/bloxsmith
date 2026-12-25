import { test, expect } from './fixtures';
import { installFixtures } from './page-fixtures';
import type { Locator, Page, Route } from '@playwright/test';

const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
// 25 of a page's 50 rows show at first, and Next waits until all 50 do.
const showRest = (list: Locator) => list.getByRole('button', { name: 'Show 25 more', exact: true }).click();
const inventory = () => Array.from({ length: 103 }, (_, i) => ({
  cqid: `cq-${i}`, name: i === 101 ? 'printer-4f' : i === 102 ? 'cam-lobby-2' : `edge-gw-${String(i + 1).padStart(2, '0')}`,
  type: i < 101 ? 'Gateway' : 'Device', provider: 'AWS', vendor: 'AWS', managed: i < 101, last_seen: '2026-12-10T12:00:00Z',
}));

async function setup(page: Page, options: { requireRef?: boolean; unverified?: boolean; readOnly?: boolean; leftOut?: boolean; applyLeftOut?: boolean; errorOn?: 'apply' | 'undo' } = {}) {
  await installFixtures(page, 'assets');
  const rows = inventory();
  const calls: { path: string; body: any; ref?: string }[] = [];
  const queries: URL[] = [];
  let saved: any;
  await page.route('**/api/vault/write-target', r => json(r, { known: true, tenant: 'asset-test', writable: !options.readOnly, require_ref: !!options.requireRef }));
  await page.route('**/api/csp/asset-filters*', r => json(r, { availability: 'ok', total: 103, types: [{ label: 'Gateway', count: 101 }, { label: 'Device', count: 2 }] }));
  await page.route('**/api/csp/assets**', r => {
    const u = new URL(r.request().url());
    if (r.request().method() === 'GET') {
      queries.push(u);
      const managed = u.searchParams.get('managed') || 'true';
      const matched = rows.filter(x => managed === 'all' || String(x.managed) === managed);
      const pageNum = Number(u.searchParams.get('page') || 0);
      return json(r, { availability: 'ok', rows: matched.slice(pageNum * 50, pageNum * 50 + 50), total: matched.length, has_more: (pageNum + 1) * 50 < matched.length,
        counts: { managed: rows.filter(x => x.managed).length, unmanaged: rows.filter(x => !x.managed).length, all: 103 } });
    }
    const body = r.request().postDataJSON();
    calls.push({ path: u.pathname, body, ref: r.request().headers()['x-change-ref'] });
    if (options.errorOn && u.pathname.endsWith(`/${options.errorOn}`)) return json(r, { error: 'The saved plan is unavailable.' }, 409);
    if (u.pathname.endsWith('/preview')) {
      const picked = rows.filter(x => body.cqids.includes(x.cqid));
      const eligible = picked.filter(x => x.managed !== (body.action === 'manage'));
      const left = options.leftOut ? eligible.pop() : null;
      saved = { plan_id: 'server-plan', action: body.action, assets: eligible };
      return json(r, { ok: true, ...saved, selected_count: picked.length, change_count: eligible.length,
        left_out: left ? [{ cqid: left.cqid, name: left.name, reason: 'No longer returned by the device inventory' }] : [] });
    }
    if (u.pathname.endsWith('/apply') || u.pathname.endsWith('/undo')) {
      const undo = u.pathname.endsWith('/undo');
      const omitted = options.applyLeftOut && !undo ? saved.assets.pop() : null;
      for (const x of saved.assets) x.managed = undo ? saved.action !== 'manage' : saved.action === 'manage';
      return json(r, { ok: true, plan_id: 'server-plan', action: undo ? saved.action === 'manage' ? 'unmanage' : 'manage' : saved.action,
        changed_count: options.unverified ? 0 : saved.assets.length, submitted_count: saved.assets.length,
        outcome: options.unverified ? 'unverified' : 'verified', checks: options.unverified ? 1 : 3,
        not_confirmed_count: options.unverified ? saved.assets.length : 0, undo_available: !undo && !options.unverified,
        left_out: omitted ? [{ cqid: omitted.cqid, name: omitted.name, reason: 'already managed' }] : [],
        message: options.unverified ? 'Not confirmed yet' : 'Verified' });
    }
    return json(r, { error: 'Unexpected write' }, 400);
  });
  await page.goto('/#assets');
  return { calls, queries, rows };
}

test('A1 and B1: selection survives pages and the managed switch, which has counts', async ({ page }) => {
  const { queries } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await expect(list.getByRole('button', { name: 'Managed 101', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(list.getByRole('button', { name: 'Managed 101', exact: true })).toHaveCSS('border-radius', '0px');
  await expect(list.getByRole('columnheader', { name: 'Managed', exact: true })).toBeVisible();
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await expect(list.getByText('1 selected', { exact: true })).toBeVisible();
  await showRest(list); await list.getByRole('button', { name: 'Next', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select edge-gw-51', exact: true }).check();
  await expect(list.getByRole('button', { name: 'Unmanage 2', exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true })).toBeChecked();
  await list.getByRole('button', { name: 'Unmanaged 2', exact: true }).click();
  await expect(list.getByRole('checkbox', { name: 'Select printer-4f' })).not.toBeChecked();
  await expect(list.getByText('2 selected', { exact: true })).toBeVisible();
  await expect(list.getByRole('cell', { name: 'No', exact: true })).toHaveCount(2);
  expect(queries.some(u => u.searchParams.get('managed') === 'false')).toBe(true);
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: ticks leave row fills alone, including the opened row`, async ({ page }) => {
    await setup(page);
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    const list = page.locator('[data-panel-id="assets-list"]');
    const row = list.locator('tbody tr').filter({ hasText: 'edge-gw-01' });
    const name = row.getByRole('cell', { name: 'edge-gw-01', exact: true });
    const tick = row.getByRole('checkbox');
    await page.mouse.move(0, 0);
    const before = await row.evaluate(el => getComputedStyle(el).backgroundColor);
    await tick.check();
    await page.mouse.move(0, 0);
    await expect(tick).toBeChecked();
    await expect(row).toHaveCSS('background-color', before);
    for (const cell of await row.getByRole('cell').all()) {
      await expect(cell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await name.click();
    await page.mouse.move(0, 0);
    await expect(row).toHaveCSS('background-color', theme === 'light' ? 'rgb(242, 242, 242)' : 'rgb(26, 26, 26)');
    await expect(tick).toBeChecked();
    await tick.uncheck();
    await page.mouse.move(0, 0);
    await expect(row).toHaveCSS('background-color', theme === 'light' ? 'rgb(242, 242, 242)' : 'rgb(26, 26, 26)');
  });
}

test('mixed selection offers each action with its own count and Clear removes it', async ({ page }) => {
  await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'All 103', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await showRest(list); await list.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(list.getByRole('checkbox', { name: 'Select edge-gw-51', exact: true })).toBeVisible();
  await showRest(list); await list.getByRole('button', { name: 'Next', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select printer-4f', exact: true }).check();
  await expect(list.getByRole('button', { name: 'Manage 1', exact: true })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Unmanage 1', exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(list.getByRole('checkbox', { name: 'Select printer-4f', exact: true })).not.toBeChecked();
  await expect(list.getByText('2 selected', { exact: true })).toHaveCount(0);
});

test('select all changes only this page and is locked during a change preview', async ({ page }) => {
  await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  const all = list.getByRole('checkbox', { name: 'Select all shown', exact: true });
  await showRest(list);
  await all.check();
  await expect(list.getByText('50 selected', { exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(all).not.toBeChecked();
  await showRest(list);
  await all.check();
  await expect(list.getByText('100 selected', { exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Previous', exact: true }).click();
  await showRest(list);
  await all.uncheck();
  await expect(list.getByText('50 selected', { exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Unmanage 50', exact: true }).click();
  await expect(page.locator('[data-asset-manage-preview]')).toContainText('Will change');
  await expect(all).toBeDisabled();
  await expect(list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true })).toBeDisabled();
  await all.focus();
  await all.press('Space');
  await expect(list.getByText('50 selected', { exact: true })).toBeVisible();
});

test('select all can clear a selected asset whose managed state becomes unknown', async ({ page }) => {
  const { rows } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'All 103', exact: true }).click();
  const first = list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true });
  await first.check();
  Object.assign(rows[0], { managed: null });
  await list.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(first).toHaveAccessibleDescription('Managed state could not be read');
  const all = list.getByRole('checkbox', { name: 'Select all shown', exact: true });
  await showRest(list);
  await expect(all).toBeChecked({ indeterminate: true });
  await all.check();
  await expect(list.getByText('50 selected', { exact: true })).toBeVisible();
  await all.uncheck();
  await expect(first).not.toBeChecked();
  await expect(first).toBeDisabled();
  await all.check();
  await expect(list.getByText('49 selected', { exact: true })).toBeVisible();
});

test('C1: preview names, token use, left-outs, required reference, apply checks and exact plan Undo', async ({ page }) => {
  const { calls } = await setup(page, { requireRef: true, leftOut: true });
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'Unmanaged 2', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select printer-4f' }).check();
  await list.getByRole('checkbox', { name: 'Select cam-lobby-2' }).check();
  await list.getByRole('button', { name: 'Manage 2', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await expect(panel.getByRole('heading', { name: 'Manage 1 device' })).toBeVisible();
  await expect(panel).toContainText('1 more managed device counts toward your license');
  await expect(panel).toContainText('printer-4f');
  await expect(panel).toContainText('cam-lobby-2: No longer returned by the device inventory');
  await expect(panel).toContainText('Through the Infoblox API: the MCP has no tool');
  const apply = panel.getByRole('button', { name: 'Manage 1 device' });
  await expect(apply).toBeDisabled();
  await panel.getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await expect(apply).toBeEnabled();
  expect(calls.map(x => x.path)).toEqual(['/api/csp/assets/preview']);
  expect(calls[0].body).toEqual({ action: 'manage', cqids: ['cq-101', 'cq-102'] });
  await apply.click();
  await expect(panel).toContainText('Verified: 1 device changed.');
  for (const n of [1, 2, 3]) await expect(panel.getByText(`Check ${n} ✓`, { exact: true })).toBeVisible();
  expect(calls[1]).toEqual({ path: '/api/csp/assets/apply', body: { plan_id: 'server-plan' }, ref: 'CHG0012345' });
  await panel.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(panel).toContainText('Undo verified: 1 device changed.');
  expect(calls[2]).toEqual({ path: '/api/csp/assets/undo', body: { plan_id: 'server-plan' }, ref: 'CHG0012345' });
  await expect(panel.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('optional reference is shown, and Cancel sends no apply', async ({ page }) => {
  const { calls } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await expect(panel).toContainText('1 fewer managed device counts toward your license');
  await expect(panel.getByLabel('Change reference', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(calls.map(x => x.path)).toEqual(['/api/csp/assets/preview']);
  await expect(list.getByRole('button', { name: 'Unmanage 1', exact: true })).toBeFocused();
});

test('unconfirmed result never claims three checks or offers an unsafe Undo', async ({ page }) => {
  await setup(page, { unverified: true });
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await panel.getByRole('button', { name: 'Unmanage 1 device' }).click();
  await expect(panel).toContainText('Not confirmed yet: 1 device.');
  await expect(panel.getByText('Check 1 ✓', { exact: true })).toBeVisible();
  await expect(panel.getByText('Check 2 …', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('more than 100 selected is explained in the panel and cannot be sent', async ({ page }) => {
  test.setTimeout(60000);
  const { calls } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  for (let p = 0; p < 3; p++) {
    await expect(list.locator('tbody').getByRole('checkbox').first()).toHaveAccessibleName(`Select edge-gw-${String(p * 50 + 1).padStart(2, '0')}`);
    if (p < 2) { await showRest(list); await expect(list.locator('tbody tr')).toHaveCount(50); }
    for (const box of await list.locator('tbody').getByRole('checkbox').all()) await box.check();
    if (p < 2) await list.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await list.getByRole('button', { name: 'Unmanage 101', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await expect(panel).toContainText('No more than 100 devices can be unmanaged in one go. 101 are selected.');
  await expect(panel.getByRole('button', { name: 'Unmanage 101 devices' })).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('read-only tenant can preview but cannot apply', async ({ page }) => {
  const { calls } = await setup(page, { readOnly: true });
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await expect(panel).toContainText('is look only. Changes are off.');
  await expect(panel.getByRole('button', { name: 'Unmanage 1 device' })).toBeDisabled();
  expect(calls.map(x => x.path)).toEqual(['/api/csp/assets/preview']);
});

test('A1 B1 C1 fit desktop and phone in both themes', async ({ page }, testInfo) => {
  await setup(page, { leftOut: true });
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'Unmanaged 2', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select printer-4f' }).check();
  await list.getByRole('checkbox', { name: 'Select cam-lobby-2' }).check();
  await list.getByRole('button', { name: 'Manage 2', exact: true }).click();
  await expect(page.locator('[data-asset-manage-preview]')).toContainText('Will change');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await list.screenshot({ path: testInfo.outputPath(`asset-manage-${theme}-${width}.png`) });
      if (width === 1440) {
        const pairs = await list.evaluate(root => {
          const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
          const luminance = (value: string) => rgb(value).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          return ['.as-manage-primary', '.as-managed-switch [aria-pressed="true"]', '.as-manage-facts dt', '.as-manage-facts .text-warn'].map(selector => {
            const element = root.querySelector(selector)!;
            const foreground = getComputedStyle(element).color;
            let surface: Element | null = element;
            while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
            const background = getComputedStyle(surface!).backgroundColor;
            const a = luminance(foreground), b = luminance(background);
            return { selector, foreground, background, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          });
        });
        for (const pair of pairs) expect(pair.ratio, `${theme}: ${pair.selector}`).toBeGreaterThanOrEqual(4.5);
        await testInfo.attach(`contrast-${theme}`, { body: JSON.stringify(pairs, null, 2), contentType: 'application/json' });
      }
    }
  }
});

test('optional reference validation preserves the entered reference', async ({ page }) => {
  const { calls } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await panel.getByLabel('Change reference', { exact: true }).fill('CHG 0012');
  await expect(panel.getByRole('button', { name: 'Unmanage 1 device' })).toBeDisabled();
  await panel.getByLabel('Change reference', { exact: true }).fill('CHG0012');
  await expect(panel).toContainText('Optional. Recorded in Audit with this device change.');
  await panel.getByRole('button', { name: 'Unmanage 1 device' }).click();
  await expect(panel).toContainText('Verified: 1 device changed.');
  expect(calls[1].ref).toBe('CHG0012');
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Managed 100', exact: true })).toBeFocused();
});

test('Refresh updates selected action counts when a device changes state', async ({ page }) => {
  const { rows } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'All 103', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
  rows[0].managed = false;
  await list.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Manage 1', exact: true })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Unmanage 1', exact: true })).toHaveCount(0);
});

test('apply explains assets left out after the preview', async ({ page }) => {
  await setup(page, { applyLeftOut: true });
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'Unmanaged 2', exact: true }).click();
  await list.getByRole('checkbox', { name: 'Select printer-4f' }).check();
  await list.getByRole('checkbox', { name: 'Select cam-lobby-2' }).check();
  await list.getByRole('button', { name: 'Manage 2', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await panel.getByRole('button', { name: 'Manage 2 devices' }).click();
  await expect(panel).toContainText('Verified: 1 device changed.');
  await expect(panel).toContainText('cam-lobby-2: already managed');
});

for (const undo of [false, true]) {
  test(`review: ${undo ? 'Undo' : 'Apply'} moves focus to the displayed result`, async ({ page }) => {
    await setup(page);
    const list = page.locator('[data-panel-id="assets-list"]');
    await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
    await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
    const panel = page.locator('[data-asset-manage-preview]');
    await panel.getByRole('button', { name: 'Unmanage 1 device' }).click();
    await expect(panel).toContainText('Verified: 1 device changed.');
    if (undo) {
      await panel.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(panel).toContainText('Undo verified: 1 device changed.');
    }
    await expect(panel.getByRole('status')).toBeFocused();
  });
}

for (const action of ['manage', 'unmanage']) {
  test(`review: mixed selection sends only rows eligible for ${action}`, async ({ page }) => {
    const { calls } = await setup(page);
    const list = page.locator('[data-panel-id="assets-list"]');
    await list.getByRole('button', { name: 'All 103', exact: true }).click();
    await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
    await showRest(list); await list.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(list.locator('tbody').getByRole('checkbox').first()).toHaveAccessibleName('Select edge-gw-51');
    await showRest(list); await list.getByRole('button', { name: 'Next', exact: true }).click();
    await list.getByRole('checkbox', { name: 'Select printer-4f', exact: true }).check();
    const label = action === 'manage' ? 'Manage' : 'Unmanage';
    await list.getByRole('button', { name: `${label} 1`, exact: true }).click();
    const panel = page.locator('[data-asset-manage-preview]');
    await expect(panel).toContainText('Will change');
    expect(calls[0].body).toEqual({ action, cqids: [action === 'manage' ? 'cq-101' : 'cq-0'] });
    await expect(panel).toContainText('Left outNone');
  });
}

test('review: the 100 cap counts only the chosen action', async ({ page }) => {
  test.setTimeout(90000);
  const { calls } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await list.getByRole('button', { name: 'All 103', exact: true }).click();
  for (let p = 0; p < 3; p++) {
    await expect(list.locator('tbody').getByRole('checkbox').first()).toHaveAccessibleName(`Select edge-gw-${String(p * 50 + 1).padStart(2, '0')}`);
    if (p < 2) { await showRest(list); await expect(list.locator('tbody tr')).toHaveCount(50); }
    for (const box of await list.locator('tbody').getByRole('checkbox').all()) await box.check();
    if (p < 2) await list.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await list.getByRole('button', { name: 'Manage 2', exact: true }).click();
  const panel = page.locator('[data-asset-manage-preview]');
  await expect(panel.getByRole('button', { name: 'Manage 2 devices' })).toBeEnabled();
  expect(calls[0].body).toEqual({ action: 'manage', cqids: ['cq-101', 'cq-102'] });
  await expect(panel).toContainText('Left outNone');
});

for (const errorOn of ['apply', 'undo'] as const) {
  test(`review: ${errorOn} without an outcome preserves selection and avoids refresh`, async ({ page }) => {
    const { queries } = await setup(page, { errorOn });
    const list = page.locator('[data-panel-id="assets-list"]');
    await list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true }).check();
    await list.getByRole('button', { name: 'Unmanage 1', exact: true }).click();
    const panel = page.locator('[data-asset-manage-preview]');
    const readsBeforeApply = queries.length;
    await panel.getByRole('button', { name: 'Unmanage 1 device' }).click();
    let readsBeforeUndo = 0;
    if (errorOn === 'undo') {
      await expect(panel).toContainText('Verified: 1 device changed.');
      await expect(list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true })).toHaveCount(0);
      readsBeforeUndo = queries.length;
      await panel.getByRole('button', { name: 'Undo', exact: true }).click();
    }
    await expect(panel.getByRole('alert')).toHaveText('The saved plan is unavailable.');
    if (errorOn === 'apply') {
      await expect(list.getByRole('checkbox', { name: 'Select edge-gw-01', exact: true })).toBeChecked();
      expect(queries).toHaveLength(readsBeforeApply);
    } else {
      expect(queries).toHaveLength(readsBeforeUndo);
    }
  });
}

test('review: a coverage gap opens All from the default Managed view and a direct link', async ({ page }) => {
  const { queries } = await setup(page);
  const list = page.locator('[data-panel-id="assets-list"]');
  await expect(list.getByRole('button', { name: 'Managed 101', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: /^Coverage/ }).click();
  await page.locator('[data-panel-id="assets-coverage"]').getByRole('link').first().click();
  await expect(list.getByRole('button', { name: 'All 103', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(queries.some(u => u.searchParams.has('gap') && u.searchParams.get('managed') === 'all')).toBe(true);
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Coverage/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: /^Devices/ }).click();
  await expect(list.getByRole('button', { name: 'All 103', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await list.getByRole('button', { name: 'Managed 101', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Managed 101', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
