import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const signal = (severity: string, i: number) => ({
  category: 'subnet-utilization', severity, entity_id: 'ipam/subnet/branch-' + i,
  entity_type: 'subnet', message: 'Branch ' + i + ' at 91% utilization',
  detected_at: 1789908095, source: 'network',
});

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('signals outside the inventory remain grouped by severity', async ({ page }) => {
  await page.route('**/api/incidents*', r => r.fulfill({ json: {
    incidents: [], signals: [signal('crit', 1), signal('critical', 2), signal('warn', 3)],
    signals_total: 3, signals_truncated: false, signals_degraded: false,
  } }));
  await page.goto('/#incidents');
  const rows = page.locator('[data-problem^="signals:subnet-utilization:"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Critical,');
  await expect(rows.last()).toContainText('Medium,');
  await rows.first().locator('th button').click();
  await expect(rows.first().locator('li')).toContainText(['Branch 1', 'Branch 2']);
  await expect(rows.first()).not.toContainText('Branch 3');
  await rows.last().locator('th button').click();
  await expect(rows.last().locator('li')).toContainText('Branch 3');
});

test('a capped list names the loaded count and keeps its problems visible', async ({ page }) => {
  await page.route('**/api/incidents*', r => r.fulfill({ json: {
    incidents: [], signals: [signal('crit', 1), signal('warn', 2)],
    signals_total: 40, signals_truncated: true, signals_degraded: false,
  } }));
  await page.goto('/#incidents');
  const list = page.getByRole('region', { name: 'Needs a look' });
  await expect(list.locator('[data-beside]')).toContainText('Showing 2 of 40 findings');
  await expect(list).toContainText(/Problem list.*not fully checked/);
  await expect(list.locator('[data-problem^="signals:subnet-utilization:"]')).toHaveCount(2);
  await expect(list).not.toContainText(/All clear|0 problems/);
});

test('a failed refresh labels the earlier problems and retains their details', async ({ page }) => {
  await page.route('**/api/incidents*', r => r.fulfill({ json: {
    incidents: [], signals: [signal('crit', 1)], signals_total: 1,
    signals_truncated: false, signals_degraded: false,
  } }));
  await page.goto('/#incidents');
  const row = page.locator('[data-problem="signals:subnet-utilization:crit"]');
  await expect(row).toBeVisible();
  await page.route('**/api/incidents*', r => r.fulfill({ status: 502, json: { error: 'upstream down' } }));
  await page.getByRole('button', { name: 'Refresh now' }).first().click();
  await expect(page.locator('[data-beside]')).toContainText('Last check failed. Showing earlier findings.');
  await row.locator('th button').click();
  await expect(row.locator('li')).toContainText('Branch 1');
});
