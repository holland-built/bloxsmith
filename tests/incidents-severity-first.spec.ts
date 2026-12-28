import { openFindings } from './findings';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('the severity filter sits above the findings and narrows them', async ({ page }) => {
  await page.goto('/#incidents');
  const list = await openFindings(page);
  const rows = list.locator('[data-finding]');
  const severity = list.getByLabel('Severity');
  await expect(rows).toHaveCount(2);
  expect((await severity.boundingBox())!.y).toBeLessThan((await rows.first().boundingBox())!.y);
  await severity.selectOption('crit');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('baseline-net-c');
  await expect(rows).not.toContainText('other.example.');
  await list.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(rows).toHaveCount(2);
});

const action = (id: string, status: string, priority: string) => ({
  id, status, priority, title: `Action ${id}`, type: 'investigation', last_activity: '2025-12-31T10:00:00Z',
});

test('each IQ action says its state, open ones first, with the action that fits', async ({ page }) => {
  await page.route(/\/api\/actions(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true, availability: 'ok', actions_truncated: false,
        actions: [action('a1', 'resolved', 'high'), action('a2', 'resolved', 'low'), action('a3', 'active', 'low'), action('a4', 'resolved', 'medium')],
      }),
    }),
  );
  await page.goto('/#incidents');
  const queue = page.locator('[data-panel-id="incidents-soc-queue"]');
  const rows = queue.getByRole('row');
  await expect(rows).toHaveCount(5);
  // The one open action leads, and it is the only row offering Resolve.
  await expect(rows.nth(1)).toContainText('Action a3');
  await expect(rows.nth(1)).toContainText('Open');
  await expect(queue.getByRole('button', { name: 'Resolve' })).toHaveCount(1);
  for (const i of [2, 3, 4]) await expect(rows.nth(i)).toContainText('Resolved');
  // Open and resolved add up to the rows the queue holds.
  await expect(queue).toContainText('1 open · 3 resolved');
});

test('an action with no status is counted as unknown, not as open', async ({ page }) => {
  await page.route(/\/api\/actions(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true, availability: 'ok', actions_truncated: false,
        actions: [action('a1', '', 'high'), action('a2', 'resolved', 'low')],
      }),
    }),
  );
  await page.goto('/#incidents');
  const queue = page.locator('[data-panel-id="incidents-soc-queue"]');
  await expect(queue).toContainText('0 open · 1 resolved · 1 unknown');
});
