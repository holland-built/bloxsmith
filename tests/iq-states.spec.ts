import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const states = { active: 'Active', in_progress: 'In progress', needs_review: 'Needs review', resolved: 'Resolved', accepted_risk: 'Risk accepted' };
const labels = { ...states, analyzing: 'Analyzing', expired: 'Expired' };
for (const [id, label] of Object.entries(labels)) test(`IQ status ${id}`, async ({ page }) => {
  await installBaselineWorld(page);
  const closed = ['expired', 'accepted_risk', 'resolved'].includes(id);
  const action = { id, title: 'Example action', status: closed ? 'active' : 'resolved', status_key: id, status_label: label, status_category: closed ? 'closed' : 'open' };
  await page.route('**/api/actions', r => r.fulfill({ json: { actions: [action], availability: 'ok' } }));
  await page.route('**/api/actions/*/states', r => r.fulfill({ json: { states, fallback: false } }));
  const writes: unknown[] = [];
  await page.route('**/api/actions/*/status', r => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ status: 502, json: { outcome: 'unknown', ok: false } });
  });
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  const panel = page.locator('[data-panel-id="incidents-soc-queue"]');
  await expect(panel).toContainText(closed ? '0 open · 1 closed' : '1 open · 0 closed');
  await expect(panel.locator('tbody')).toContainText(label);
  await panel.getByRole('button', { name: 'Change status' }).click();
  const select = page.getByLabel('New status');
  await expect(select.locator('option')).toHaveText(Object.entries(states).filter(([key]) => key !== id).map(([, word]) => word));
  const next = id === 'in_progress' ? 'needs_review' : 'in_progress';
  await select.selectOption(next);
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Change status for this incident' }).click();
  await expect(page.getByRole('dialog', { name: 'No clear answer from Infoblox' })).toBeVisible();
  expect(writes).toEqual([{ status: next }]);
});
