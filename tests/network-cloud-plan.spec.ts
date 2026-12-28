import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { allPages, range } from './pager';
import { installBaselineWorld } from './page-fixtures';

// Every /api/ response is faked. go/internal/dashboard/cloudplan_test.go is the
// server's half: matching, tags, paging and what counts as incomplete.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/ipam/cloud-plan/spaces', (r) =>
    r.fulfill({ json: { status: 'ok', spaces: [{ id: 'a', name: 'NIOS Plan' }, { id: 'b', name: 'Lab Plan' }] } }));
});

type Page = import('@playwright/test').Page;
const panel = (page: Page) => page.locator('[data-panel-id="network-cloud-plan"]');
const pick = (page: Page, id: string) => pickOption(panel(page).getByLabel('Planned IP space'), id);
const row = (id: string, state: string, prefix: string, extra = {}) =>
  ({ id, state, prefix, plan_name: '', cloud: '', account: '', network: '', cloud_name: '', owner: '', detail: '', matches: 0, ...extra });
const built = { cloud: 'AWS', plan_name: 'web tier', matches: 2 };
const report = {
  status: 'ok', planned: 2, discovered: 3,
  totals: { built: 2, not_built: 1, not_planned: 1, ambiguous: 2 },
  rows: [
    row('c3', 'not_planned', '10.9.0.0/24', { cloud: 'AWS', account: 'Unknown', network: 'AWS_vpc-3' }),
    row('p2', 'not_built', '10.0.2.0/24', { plan_name: 'db tier' }),
    row('c1', 'built', '10.0.1.0/24', { ...built, account: '123456789012', network: 'AWS_vpc-1' }),
    row('c2', 'built', '10.0.1.0/24', { ...built, account: 'Unknown', network: 'AWS_vpc-2' }),
  ],
};
const serve = (page: Page, body: unknown) =>
  page.route('**/api/ipam/cloud-plan?*', (r) => r.fulfill({ json: body as object }));

test('nothing is compared until a space is picked; then all three states, and totals match rows', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/ipam/cloud-plan?*', (r) => { asked++; return r.fulfill({ json: report }); });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await expect(panel(page).getByText('Pick the IP space that holds your plan.')).toBeVisible();
  expect(asked).toBe(0);
  await pick(page, 'a');
  const body = panel(page).locator('tbody tr');
  await expect(body).toHaveCount(4);
  await expect(panel(page)).toContainText('AWS_vpc-1');
  await expect(panel(page)).toContainText('AWS_vpc-2');
  await expect(body.filter({ hasText: 'Unknown' })).toHaveCount(2);
  await expect(body.filter({ hasText: '2 places' })).toHaveCount(2);
  for (const [name, n] of [['All', 4], ['Not planned', 1], ['Not built', 1], ['Built', 2], ['Check', 2]] as const) {
    const b = panel(page).getByRole('button', { name: `${n} ${name}`, exact: true });
    await b.click();
    await expect(body).toHaveCount(n);
  }
});

test('an incomplete read says so and shows no rows or states', async ({ page }) => {
  await serve(page, { status: 'incomplete', error: "Couldn't read every network and IP space, so nothing is compared." });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  await expect(panel(page)).toContainText('Incomplete');
  await expect(panel(page)).toContainText('nothing is compared');
  await expect(panel(page).locator('tbody tr')).toHaveCount(0);
  await expect(panel(page)).not.toContainText(/Not built|Not planned/);
});

test('a failed request is incomplete too', async ({ page }) => {
  await page.route('**/api/ipam/cloud-plan?*', (r) => r.fulfill({ status: 500, json: { error: 'boom' } }));
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  await expect(panel(page)).toContainText('Incomplete');
  await expect(panel(page).locator('tbody tr')).toHaveCount(0);
});

test('an API fallback says which reads went to the API and why', async ({ page }) => {
  await serve(page, { ...report, _via: { mcp: 1, api: 1, why: "the MCP didn't answer",
    by: [{ path: '/api/ddi/v1/ipam/subnet', what: 'subnets', mcp: 0, api: 1, why: "the MCP didn't answer" }] } });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  await expect(panel(page).locator('[data-via]')).toHaveText("From the Infoblox MCP, and the Infoblox API for subnets: the MCP didn't answer");
});

test('empty plan and empty discovery are said plainly', async ({ page }) => {
  await serve(page, { status: 'ok', planned: 0, discovered: 0, rows: [], totals: { built: 0, not_built: 0, not_planned: 0, ambiguous: 0 } });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  await expect(panel(page)).toContainText('This IP space has no networks.');
  await expect(panel(page)).toContainText('No cloud networks have been discovered.');
});

test('a late reply for the space you left never replaces the one you picked', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((res) => { release = res; });
  let answered = () => {};
  const lateSent = new Promise<void>((res) => { answered = res; });
  const only = (prefix: string) => ({ ...report, rows: [row(prefix, 'not_built', prefix)], totals: { built: 0, not_built: 1, not_planned: 0, ambiguous: 0 } });
  let aCalls = 0;
  await page.route('**/api/ipam/cloud-plan?*', async (r) => {
    if (new URL(r.request().url()).searchParams.get('space') === 'b') return r.fulfill({ json: only('172.16.0.0/24') });
    if (++aCalls === 1) return r.fulfill({ json: report });
    await held;
    await r.fulfill({ json: only('10.111.0.0/24') }).catch(() => {});
    answered();
  });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  await expect(panel(page)).toContainText('10.0.1.0/24');
  await panel(page).getByRole('button', { name: 'Refresh' }).click();
  await expect(panel(page)).not.toContainText('10.0.1.0/24');
  await pick(page, 'b');
  await expect(panel(page)).toContainText('172.16.0.0/24');
  release();
  await lateSent;
  await page.waitForTimeout(500);
  await expect(panel(page).locator('tbody tr')).toHaveCount(1);
  await expect(panel(page)).toContainText('172.16.0.0/24');
  await expect(panel(page)).not.toContainText('10.111.0.0/24');
});

test('every row can be reached, by paging or by search', async ({ page }) => {
  const rows = Array.from({ length: 650 }, (_, i) =>
    row(`n${i}`, 'not_planned', `10.${Math.floor(i / 256)}.${i % 256}.0/24`, { network: `vpc-${i}` }));
  await serve(page, { ...report, rows, totals: { built: 0, not_built: 0, not_planned: 650, ambiguous: 0 } });
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  await pick(page, 'a');
  const body = panel(page).locator('tbody tr');
  await expect(body).toHaveCount(12);
  await expect(range(panel(page))).toHaveText('1 to 12 of 650 networks');
  const all = await allPages(panel(page), body);
  for (const r of rows) expect(all.filter((t) => t.includes(r.prefix)), r.prefix).toHaveLength(1);
  await expect(panel(page)).toContainText('10.2.137.0/24');
  await panel(page).getByLabel('Search networks').fill('vpc-649');
  await expect(body).toHaveCount(1);
  await expect(panel(page)).toContainText('10.2.137.0/24');
});

