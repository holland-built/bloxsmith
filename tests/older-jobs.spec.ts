import { test, expect } from './fixtures';
import { ACCOUNT, json, networkWorld, switchAccount } from './network-world';

test('a saved lab previews removal on its own account and stops after a switch', async ({ page }) => {
  const w = await networkWorld(page);
  const sent: unknown[] = [];
  const build = { id: 'old-1', tenant: ACCOUNT, status: 'built', cidr: '10.20.0.0/24', input: { customer: 'Example', cloud: 'aws' } };
  await page.route('**/api/demo-data', r => json(r, { ok: true, ready: false }));
  await page.route('**/api/lab/state', r => json(r, { builds: [build] }));
  await page.route('**/api/lab/teardown', r => {
    sent.push(r.request().postDataJSON());
    return json(r, { ok: true, dry_run: true, account: ACCOUNT, plan: { removes: ['Grid network 10.20.0.0/24'], left: [], keeps: 'Parent stays' } });
  });
  await page.goto('/#made');
  await page.getByText('Older labs and personal examples', { exact: true }).click();
  await page.getByRole('button', { name: 'Example', exact: true }).click();
  await page.getByRole('button', { name: 'Tear down', exact: true }).click();
  await expect(page.getByText('Grid network 10.20.0.0/24')).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Delete these' });
  await expect(confirm).toBeEnabled();
  await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other', writable: true });
  await expect(confirm).toBeHidden();
  expect(sent).toEqual([{ id: build.id, dry: true }]);
});

test('personal examples use the confirmation returned by the removal preview', async ({ page }) => {
  await networkWorld(page);
  const sent: unknown[] = [];
  const space = { id: 'ipam/ip_space/old', kind: 'ip_space', name: 'old-examples' };
  await page.route('**/api/lab/state', r => json(r, { builds: [] }));
  await page.route('**/api/demo-data', r => json(r, { ok: true, name: space.name, ready: sent.length < 2 }));
  await page.route('**/api/demo-data/remove', r => {
    const body = r.request().postDataJSON();
    sent.push(body);
    return json(r, body.dry ? { ok: true, dry_run: true, confirm: 'test-confirm', name: 'old-examples-now', would_remove: [space] } : { ok: true, removed: [space] });
  });
  await page.goto('/#made');
  await page.getByText('Older labs and personal examples', { exact: true }).click();
  const pane = page.locator('[data-demo-data]');
  await pane.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(pane.getByText('Delete IP space old-examples', { exact: true })).toBeVisible();
  // Its name is the one in the answer that gave the code.
  await expect(pane.locator('strong').first()).toHaveText('old-examples-now');
  expect(sent).toEqual([{ dry: true }]);
  await pane.getByRole('button', { name: 'Make this change' }).click();
  await expect(page.getByText('Done. Your demo data is deleted.')).toBeVisible();
  expect(sent.at(-1)).toEqual({ dry: false, confirm: 'test-confirm' });
});
