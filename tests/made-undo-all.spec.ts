import { test, expect } from './fixtures';

// Undo all on Made with Bloxsmith (owner, 2026-12-09): one summary from each
// item's own check, one confirmation, then one delete at a time, newest first.
// Every call is faked; nothing reaches Infoblox.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const mk = (id: string, created: string, objects: any[], extra: any = {}) =>
  ({ id, title: 'Job ' + id, created, source: 'address', tenant: HERE, status: 'built', objects, ...extra });
const o = (kind: string, id: string, label: string, state = 'created') => ({ kind, id, label, state });

const RUNS = (empty = false) => ({
  tenant: HERE,
  runs: [
    mk('r-5', '2026-12-07T12:00:00Z', [o('subnet', 'ipam/subnet/s1', '10.250.1.0/24')]),
    mk('r-4', '2026-12-06T12:00:00Z', [o('dns_record', 'dns/record/n1', 'db01.example-lab.test. A'), o('address', 'ipam/address/a9', '10.251.0.9')]),
    mk('r-2', '2026-12-05T12:00:00Z', [o('custom_list', '42', 'lab-list'), o('policy_rule', '7/lab-list/action_log', 'lab-list, log, in policy 7')]),
  ].map((r) => (empty ? { ...r, objects: r.objects.map((x) => ({ ...x, state: 'removed' })) } : r)),
});

const CHECKS: Record<string, any> = {
  'ipam/subnet/s1': { gone: true, label: '10.250.1.0/24' },
  'dns/record/n1': { made: true, label: 'db01.example-lab.test. A' },
  'ipam/address/a9': { made: false, label: '10.251.0.9' },
  '42': { made: true, label: 'lab-list', blocked: 'Policy main still uses this list. Delete its rule first.' },
  '7/lab-list/action_log': { made: true, label: 'lab-list, log, in policy main' },
};

async function stub(page: import('@playwright/test').Page, opts: { writable?: boolean; empty?: boolean; failFirst?: string } = {}) {
  const live: string[] = [];
  let failed = false;
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'T', writable: opts.writable !== false })));
  await page.route('**/api/desk/runs', (r) => r.fulfill(json(RUNS(opts.empty))));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, gone: false, blocked: '', changed: false, confirm: `code-${b.id}`, ...CHECKS[b.id] }));
    if (opts.failFirst === b.id && !failed) { failed = true; return r.fulfill(json({ ok: false, error: 'the Grid said no' }, 409)); }
    live.push(b.id);
    return r.fulfill(json({ ok: true }));
  });
  return live;
}

test('Undo all: one summary, one confirmation, newest first, focus on Cancel, result announced', async ({ page }) => {
  const live = await stub(page);
  await page.goto('/#made');
  const button = page.getByRole('button', { name: 'Undo all (5)' });
  await button.click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('checked 5 items, newest first');
  await expect(box).toContainText('2 will be deleted. 2 stays. 1 is already gone.');
  await expect(box).toContainText('Deleting cannot be undone in the Grid.');
  await expect(box).toContainText('In the Grid: DNS name db01.example-lab.test. A');
  await expect(box).toContainText('Stays: Policy main still uses this list.');
  await expect(box).toContainText('Stays: Bloxsmith did not make it.');
  await expect(box).toContainText('Already gone');
  await expect(box.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(live).toHaveLength(0);
  // Double click: still one run.
  await box.getByRole('button', { name: 'Delete 2 items' }).dblclick();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 of 2 deleted' })).toBeVisible();
  expect(live).toEqual(['dns/record/n1', '7/lab-list/action_log']);
});

test('Undo all: a failed item is shown and retried alone, the rest are not held up', async ({ page }) => {
  const live = await stub(page, { failFirst: 'dns/record/n1' });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 1 of 2 deleted, 1 failed' })).toBeVisible();
  expect(live).toEqual(['7/lab-list/action_log']);
  await page.getByRole('button', { name: 'Try the failed one again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done: 2 of 2 deleted' })).toBeVisible();
  expect(live).toEqual(['7/lab-list/action_log', 'dns/record/n1']);
});

test('Undo all: a read-only account can see the check but cannot delete', async ({ page }) => {
  const live = await stub(page, { writable: false });
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  const box = page.getByRole('group', { name: 'Undo all' });
  await expect(box).toContainText('read-only');
  await expect(box.getByRole('button', { name: 'Delete 2 items' })).toBeDisabled();
  expect(live).toHaveLength(0);
});

test('Undo all: without a way to stop two tabs it does not run, and says so', async ({ page }) => {
  const live = await stub(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }));
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'cannot stop two tabs' })).toBeVisible();
  expect(live).toHaveLength(0);
});

test('Undo all: a failed lock request keeps the screen usable and says so', async ({ page }) => {
  const live = await stub(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: { request: () => Promise.reject(new Error('boom')) }, configurable: true }));
  await page.goto('/#made');
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Undo all stopped because of an error' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Undo all (5)' }).click();
  await expect(page.getByRole('group', { name: 'Undo all' })).toContainText('checked 5 items');
  expect(live).toHaveLength(0);
});

test('Undo all: hidden when nothing is left', async ({ page }) => {
  await stub(page, { empty: true });
  await page.goto('/#made');
  await expect(page.getByRole('heading', { level: 1, name: 'Made with Bloxsmith' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Undo all/ })).toHaveCount(0);
});
