import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { allPages, range } from './pager';

// The Best practices page lists design problems first, then the checks it
// couldn't tell, then the ones that passed. A check that couldn't see all its
// data never shows as passed.

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const checks = [
  { id: 'dhcp-aap', severity: 'medium', status: 'passed', title: 'No DHCP HA group uses Advanced Active/Passive', why: 'x', items: [] },
  {
    id: 'gm-resilience', severity: 'high', status: 'unknown', title: 'Grid Masters with no HA and no candidate', why: 'x', items: [],
    reason: "2 grids couldn't be checked: not all of their members are visible in the Portal, so a candidate may exist.",
  },
  {
    id: 'hosts-down', severity: 'high', status: 'problem', title: '2 on-prem hosts are offline or in error',
    why: "A host that's down serves nothing.", link: '#infra',
    items: [{ name: 'nios-x-dal-3', detail: 'offline' }, { name: 'nios-x-lon-2', detail: 'error' }],
  },
];

const rowsOf = (page: Page) => page.locator('[data-panel-id="bp-checks"] [data-check-row]');
const detail = (page: Page) => page.locator('[data-panel-id="bp-checks"] .ev-detail');

test('problems come first and show what is affected beside the list; the rest say passed or couldn\'t tell', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks })));
  await page.goto('/#best-practices');
  await expect(page.getByRole('heading', { level: 1, name: 'Setup check' })).toBeVisible();
  const rows = rowsOf(page);
  await expect(rows).toHaveCount(3);
  expect(await rows.nth(1).locator('.bp-ring').evaluate(el => parseFloat(getComputedStyle(el).borderRadius) >= Math.max(el.clientWidth, el.clientHeight) / 2)).toBe(true);
  // The count is the row's one number, and is said once.
  await expect(rows.nth(0).locator('.ev-number')).toHaveText('2 affected');
  await expect(rows.nth(0).locator('.ev-name')).toHaveText('On-prem hosts are offline or in error');
  await expect(rows.nth(0)).toContainText('High');
  await expect(rows.nth(1).locator('.ev-name')).toHaveText('Grid Masters with no HA and no candidate');
  await expect(rows.nth(1)).toContainText("Couldn't tell");
  await expect(rows.nth(1)).toContainText('not all of their members are visible');
  await expect(rows.nth(2).locator('.ev-name')).toHaveText('No DHCP HA group uses Advanced Active/Passive');
  await expect(rows.nth(2)).toContainText('Passed');

  // The first problem is open beside the list.
  const affected = detail(page).getByRole('list', { name: '2 on-prem hosts are offline or in error' });
  await expect(affected.getByRole('listitem')).toHaveText(['nios-x-dal-3offline', 'nios-x-lon-2error']);
  await expect(detail(page).getByRole('link', { name: 'View servers' })).toHaveAttribute('href', '#infra');
  // One that couldn't tell says why, and claims nothing.
  await rows.nth(1).getByRole('button').click();
  await expect(detail(page)).toContainText('not all of their members are visible');
  await expect(detail(page)).not.toContainText('Passed');
  await expect(affected).toHaveCount(0);
});

test('a long list of affected items comes in pages, and every item can be reached', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const items = Array.from({ length: 50 }, (_, i) => ({ name: `test-host-${i}`, detail: 'offline' }));
  await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks: [{ ...checks[2], title: '50 on-prem hosts are offline or in error', items }] })));
  await page.goto('/#best-practices');
  const affected = page.getByRole('list', { name: '50 on-prem hosts are offline or in error' });
  await expect(range(detail(page))).toHaveText('1 to 12 of 50 affected items');
  expect(await allPages(detail(page), affected.locator('.bp-item-name'))).toEqual(items.map((i) => i.name));
});

test('the headline numbers come first: to fix, couldn\'t tell and passed, each out of the checks run', async ({ page }) => {
  await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks })));
  await page.goto('/#best-practices');
  const glance = page.getByRole('region', { name: 'Checks at a glance' });
  const num = (t: string) => glance.locator(`[data-tile="${t}"] .bp-num`);
  await expect(num('fix')).toHaveText('1 of 3');
  await expect(glance.locator('[data-tile="fix"]')).toContainText('1 high');
  await expect(num('unknown')).toHaveText('1 of 3');
  await expect(num('passed')).toHaveText('1 of 3');
  // One cell per check, in list order; the one that couldn't tell is its own state.
  await expect(glance.locator('.bp-cell')).toHaveCount(3);
  await expect(glance.locator('.bp-cell').nth(1)).toHaveClass(/unknown/);
});

// A low-severity problem is still a problem. The strip drew it pale grey,
// which read as neutral beside the red one (fix 6, 2026-11-24). Every problem
// cell now takes the problem colour; the tile's "1 high · 1 low" carries the
// severity.
test('every problem in the strip is drawn in the problem colour, whatever its severity', async ({ page }) => {
  const mixed = [
    { id: 'hosts-down', severity: 'high', status: 'problem', title: '2 hosts are offline', why: 'x', items: [] },
    { id: 'zones', severity: 'low', status: 'problem', title: '3 zones have no secondary', why: 'x', items: [] },
    { id: 'aap', severity: 'medium', status: 'passed', title: 'No DHCP HA group uses AAP', why: 'x', items: [] },
  ];
  await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks: mixed })));
  await page.goto('/#best-practices');
  const cells = page.getByRole('region', { name: 'Checks at a glance' }).locator('.bp-cell');
  await expect(cells).toHaveCount(3);
  const bg = (i: number) => cells.nth(i).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(1)).toBe(await bg(0));
  expect(await bg(2)).not.toBe(await bg(0));
});

test('Help opens the section for this page', async ({ page }) => {
  await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks })));
  await page.goto('/#best-practices');
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog')).toContainText('Help: Setup check');
  await expect(page.getByRole('dialog')).toContainText('What it is for: Find problems in your Infoblox setup.');
  await expect(page.getByRole('dialog')).toContainText("Passed means the whole list was checked and no problem was found. Couldn't tell means the data was missing, incomplete or unable to prove the answer.");
});

test('with the backend unreachable, no check claims to have passed', async ({ page }) => {
  // The e2e server points at an address that never answers, so every read fails.
  await page.goto('/#best-practices');
  const rows = rowsOf(page);
  // The server allows 12 seconds for an unreachable upstream.
  await expect(rows).toHaveCount(9, { timeout: 20_000 });
  await expect(rows.filter({ hasText: 'Passed' })).toHaveCount(0);
  await expect(rows.filter({ hasText: "Couldn't tell" })).toHaveCount(9);
  const glance = page.getByRole('region', { name: 'Checks at a glance' });
  await expect(glance.locator('[data-tile="passed"] .bp-num')).toHaveText('0 of 9');
  await expect(glance.locator('[data-tile="unknown"] .bp-num')).toHaveText('9 of 9');
});
