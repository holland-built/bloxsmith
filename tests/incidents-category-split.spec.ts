import { openFindings } from './findings';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// A partial list cannot support a severity breakdown of the entire category.
const sig = (category: string, severity: string, i: number) => ({
  category, severity, entity_id: `ipam/subnet/${category}-${i}`, entity_type: 'subnet',
  message: `row ${i}`, detected_at: 1789908095, source: 'network',
});

function incidents(opts: { count: number; signals: object[]; truncated: boolean }) {
  return {
    _meta: { leases: 'ok', subnets: 'ok', zones: 'ok' },
    incidents: [{ category: 'subnet-utilization', key: 'subnet-utilization', count: opts.count, severity: 'crit', entity_type: 'subnet', message: `${opts.count} subnet utilization`, sample_entities: [], first_detected_at: 1789908095 }],
    signals: opts.signals,
    signals_total: opts.count,
    signals_truncated: opts.truncated,
    signals_degraded: false,
    snoozes: {},
  };
}

const category = (page: import('@playwright/test').Page) =>
  page.locator('[data-findings] select option[value="subnet-utilization"]');

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('a category shows how its total splits by severity, matching the severity filter', async ({ page }) => {
  const rows = [sig('subnet-utilization', 'crit', 1), sig('subnet-utilization', 'crit', 2), sig('subnet-utilization', 'warn', 3)];
  await page.route('**/api/incidents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(incidents({ count: 3, signals: rows, truncated: false })) }));
  await page.goto('/#incidents');
  await openFindings(page);
  await expect(category(page)).toContainText('3');
  await expect(category(page)).toContainText('2 critical, 1 medium');
  // The severity filter counts the same rows.
  await page.locator('[data-findings]').getByLabel('Severity').selectOption('crit');
  await expect(page.locator('[data-finding]')).toHaveCount(2);
});

test('when the list is capped, the category names the worst severity instead of a split that cannot add up', async ({ page }) => {
  const rows = [sig('subnet-utilization', 'crit', 1), sig('subnet-utilization', 'warn', 2)];
  await page.route('**/api/incidents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(incidents({ count: 40, signals: rows, truncated: true })) }));
  await page.goto('/#incidents');
  await openFindings(page);
  await expect(category(page)).toContainText('40');
  await expect(category(page)).toContainText('worst: critical');
  await expect(category(page)).not.toContainText('1 critical');
});

test('a row the severity filter does not count (unknown severity) makes the category name the worst instead', async ({ page }) => {
  const rows = [sig('subnet-utilization', 'crit', 1), sig('subnet-utilization', 'mystery', 2)];
  await page.route('**/api/incidents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(incidents({ count: 2, signals: rows, truncated: false })) }));
  await page.goto('/#incidents');
  await openFindings(page);
  await expect(category(page)).toContainText('worst: critical');
  await expect(category(page)).not.toContainText('unknown');
});

test('a screen reader hears the split, not the old worst-severity word first', async ({ page }) => {
  const rows = [sig('subnet-utilization', 'crit', 1), sig('subnet-utilization', 'crit', 2), sig('subnet-utilization', 'warn', 3)];
  await page.route('**/api/incidents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(incidents({ count: 3, signals: rows, truncated: false })) }));
  await page.goto('/#incidents');
  await openFindings(page);
  await expect(category(page)).toHaveAccessibleName('Network filling up · 3 · 2 critical, 1 medium');
});
