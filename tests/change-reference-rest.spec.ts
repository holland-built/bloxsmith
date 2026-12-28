import { openOverviewDetails } from './overview-details';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld, openTask, addressItem, recordItem } from './page-fixtures';
import { checkWizard } from './wizard-helpers';
import { openEvent, siteReview, stubBlockCheck } from './block-helpers';
import type { Locator, Page, Route } from '@playwright/test';

const TENANT = 'reference-rest/-';
const REF = 'CHG0012345';
const NAME = 'ticket.example.com';
const ID = 'dns/record/ticket';
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
type Write = { path: string; body: Record<string, unknown>; ref?: string };

async function setup(page: Page, required: boolean) {
  await installBaselineWorld(page);
  await page.route('**/api/views**', (r) => json(r, { views: [] }));
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: TENANT, writable: true, require_ref: required }));
  const writes: Write[] = [];
  function write(route: Route, body: unknown = { ok: true }, status = 200) {
    const ref = route.request().headers()['x-change-ref'];
    writes.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON(), ref });
    return required && !ref
      ? json(route, { ok: false, error: 'needs a change reference. Nothing was changed.' }, 428)
      : json(route, body, status);
  }
  return { writes, write };
}

async function gate(scope: Locator, label: string, required: boolean, verb: string, fieldScope = scope) {
  const button = scope.getByRole('button', { name: label, exact: true });
  await expect(button).toBeVisible();
  const box = fieldScope.getByLabel('Change reference', { exact: true });
  if (required) {
    await expect(box).toHaveCount(1);
    await expect(box).toBeVisible();
    await box.fill('');
    await expect(button).toBeDisabled();
    await expect(scope.getByText(`Add a change reference to ${verb}.`, { exact: true })).toBeVisible();
    await box.fill('CHG 12');
    await box.blur();
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    await expect(button).toBeDisabled();
    await box.fill(REF);
  } else {
    await expect(box).toHaveCount(0);
    await expect(scope.getByText(/^Add a change reference to /)).toHaveCount(0);
  }
  await expect(button).toBeEnabled();
  await button.click();
}

function headers(writes: Write[], required: boolean) {
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.map((w) => w.ref)).toEqual(writes.map(() => required ? REF : undefined));
}

async function made(page: Page, container = false) {
  await page.route('**/api/desk/runs', (r) => json(r, { tenant: TENANT, runs: [{
    id: 'made-ticket', source: 'dns', status: 'built', tenant: TENANT, created: '2026-12-09T10:00:00Z',
    objects: [{ kind: container ? 'ip_space' : 'dns_record', id: container ? 'ipam/ip_space/ticket' : ID, label: NAME, state: 'created' }],
  }] }));
  await page.goto('/#made');
  const row = page.locator('[data-made-item]').filter({ hasText: NAME }).first();
  await row.getByRole('button', { name: `Undo ${NAME}`, exact: true }).click();
  return row;
}

test('one reference box gates every incidents row', async ({ page }) => {
  await setup(page, true);
  const names = [NAME, 'second.example.com'];
  await page.route(/\/api\/actions(\?.*)?$/, (r) => json(r, { availability: 'ok', actions:
    names.map((title, i) => ({ id: `ticket-${i}`, title, status: i ? 'resolved' : 'active', priority: 'high', type: 'investigation' })),
  }));
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  const panel = page.locator('[data-panel-id="incidents-soc-queue"]');
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  const buttons = rows.getByRole('button', { name: /^(Resolve|Reopen)$/ });
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) await expect(button).toBeDisabled();
  const box = page.getByLabel('Change reference', { exact: true });
  await expect(box).toHaveCount(1);
  await expect(box).toBeVisible();
  await box.fill('CHG 12');
  await box.blur();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  for (const button of await buttons.all()) await expect(button).toBeDisabled();
  await box.fill(REF);
  for (const button of await buttons.all()) await expect(button).toBeEnabled();
  await box.fill('');
  for (const button of await buttons.all()) await expect(button).toBeDisabled();
});

test('one reference box when Editor Check preview and Delete are armed', async ({ page }) => {
  await setup(page, true);
  await page.route('**/api/edit/dns_zone/zone-1', (r) => json(r, { ok: true, dry_run: true, would_update: { comment: 'changed' } }));
  await page.route('**/api/made/delete', (r) => json(r, { ok: true, made: false, label: NAME, confirm: 'checked-code' }));
  await page.goto('/#editor?type=dns_zone&id=zone-1&comment=changed');
  await checkWizard(page);
  const box = page.getByLabel('Change reference', { exact: true });
  await expect(box).toHaveCount(1);
  await expect(box).toBeVisible();
  await page.getByRole('button', { name: 'Delete DNS zone', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'Permanently delete', exact: true });
  await expect(confirm).toBeVisible();
  await expect(box).toHaveCount(1);
  await expect(confirm).toBeDisabled();
  await box.fill('CHG 12');
  await expect(confirm).toBeDisabled();
  await box.fill(REF);
  await expect(confirm).toBeEnabled();
  await page.getByRole('group').filter({ has: confirm }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(box).toHaveCount(1);
  await expect(box).toBeVisible();
  await expect(box).toHaveValue(REF);
});

for (const otherRow of [false, true]) test(`one reference box when Self-Service switches edit and delete on ${otherRow ? 'another' : 'the same'} row`, async ({ page }) => {
  await setup(page, true);
  const records = [
    { id: ID, type: 'A', name_in_zone: 'ticket', ttl: 300, dns_rdata: '192.0.2.10', comment: '' },
    { id: 'dns/record/second', type: 'A', name_in_zone: 'second', ttl: 300, dns_rdata: '192.0.2.11', comment: '' },
  ];
  await page.route('**/api/dns/zones*', (r) => json(r, { zones: [{ id: 'zone1', fqdn: 'example.com' }] }));
  await page.route('**/api/dns/records*', (r) => json(r, r.request().method() === 'PATCH'
    ? { ok: true, would_update: { comment: 'changed' } } : { records }));
  await page.route('**/api/made/delete', (r) => json(r, { ok: true, made: true, label: NAME, item: recordItem(records.find((x) => x.id === r.request().postDataJSON().id)!), confirm: 'checked-code' }));
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'records');
  await pickOption(panel.locator('select').first(), 'zone1');
  const box = page.getByLabel('Change reference', { exact: true });
  await panel.getByRole('button', { name: 'Edit or delete', exact: true }).first().click();
  await panel.getByLabel('Comment', { exact: true }).fill('changed');
  await panel.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box).toHaveCount(1);
  // A record's Delete is inside its Edit (UX round 2). For another row, its Edit
  // opens first, which closes this one; on the same row the form stays open.
  const row = (i: number) => panel.locator('[data-record-row]').nth(i);
  if (otherRow) await row(1).getByRole('button', { name: 'Edit or delete', exact: true }).click();
  const del = panel.getByRole('button', { name: 'Delete', exact: true });
  await del.click();
  const confirm = panel.getByRole('button', { name: 'Confirm delete', exact: true });
  await expect(confirm).toBeVisible();
  await expect(box).toHaveCount(1);
  // One confirm at a time: the open edit steps aside with what was typed.
  await expect(panel.getByLabel('Comment', { exact: true })).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Make this change', exact: true })).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await box.fill(REF);
  await expect(confirm).toBeEnabled();
  await panel.getByRole('group', { name: /This deletes/ }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  if (otherRow) {
    // The next preview's one box keeps the reference typed in the confirm.
    await panel.getByLabel('Comment', { exact: true }).fill('again');
  } else {
    // What was typed is back; its confirm needs a fresh preview.
    await expect(panel.getByLabel('Comment', { exact: true })).toHaveValue('changed');
    await expect(box).toHaveCount(0);
  }
  await panel.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box).toHaveCount(1);
  await expect(box).toBeVisible();
  await expect(box).toHaveValue(REF);
});

for (const required of [true, false]) {
  const setting = required ? 'required' : 'off';

  test(`A Security Block, again after a refusal, again after no clear answer, and Unblock: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    await page.route('**/api/hub/security*', (r) => json(r, {
      availability: 'ok', complete: true, total: 1, counted: 1,
      events: [{ qname: NAME, policy_action: 'log', severity: 'high', event_time: '2026-12-10T10:00:00Z' }],
      counts: { high: 1 },
    }));
    let listed = false;
    await stubBlockCheck(page, () => ({ account: TENANT, listed }));
    await page.route('**/api/*block-domain', (r) => {
      const outcome = writes.length === 0 ? 'rejected' : writes.length === 1 ? 'unverified' : 'verified';
      listed = outcome === 'verified';
      return write(r, { outcome, ...(outcome === 'verified' ? {} : { error: outcome === 'rejected' ? 'Test refusal. Nothing was changed.' : 'Test pending check.' }) });
    });
    await page.goto('/#security');
    const row = await openEvent(page, NAME);
    // The row opens the review; the reference is asked for there, beside the button that sends.
    for (const [label, verb] of [['Block', 'block'], ['Try again', 'block'], ['Check the list', 'block'], ['Unblock', 'unblock']]) {
      await row.getByRole('button', { name: `${label} ${NAME}`, exact: true }).click();
      await gate(siteReview(page), verb === 'block' ? 'Add it to the list' : 'Take it off the list', required, verb);
      await siteReview(page).getByRole('button', { name: 'Close', exact: true }).click();
    }
    await expect.poll(() => writes.length).toBe(4);
    expect(writes.map((w) => w.path)).toEqual(['/api/block-domain', '/api/block-domain', '/api/block-domain', '/api/unblock-domain']);
    headers(writes, required);
  });

  for (const resolved of [false, true]) test(`B Incidents ${resolved ? 'Reopen' : 'Resolve'}: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    await page.route(/\/api\/actions(\?.*)?$/, (r) => json(r, { availability: 'ok', actions: [
      { id: 'ticket-action', title: NAME, status: resolved ? 'resolved' : 'active', priority: 'high', type: 'investigation' },
    ] }));
    await page.route('**/api/actions/ticket-action/status', (r) => write(r));
    await page.goto('/#incidents');
    await openOverviewDetails(page);
    const row = page.locator('[data-panel-id="incidents-soc-queue"] tbody tr').filter({ hasText: NAME });
    await gate(row, resolved ? 'Reopen' : 'Resolve', required, resolved ? 'reopen' : 'resolve', page.locator('[data-panel-id="incidents-soc-queue"]'));
    // The row's button opens the review; the write leaves only from there.
    const review = page.getByRole('dialog', { name: `${resolved ? 'Reopen' : 'Resolve'} this incident?` });
    await expect(review).toBeVisible();
    await expect(review.getByText(REF, { exact: true })).toHaveCount(required ? 1 : 0);
    expect(writes).toEqual([]);
    await review.getByRole('button', { name: `${resolved ? 'Reopen' : 'Resolve'} this incident` }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].body).toEqual({ status: resolved ? 'active' : 'resolved' });
    headers(writes, required);
  });

  test(`C Made Delete it and Try again: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    await page.route('**/api/made/delete', (r) => r.request().postDataJSON().dry
      ? json(r, { ok: true, made: true, label: NAME, confirm: 'checked-code' })
      // A clear refusal: only that may be sent again (no clear answer is looked at first).
      : write(r, writes.length === 0 ? { ok: false, error: 'Test upstream refusal.' } : { ok: true }, writes.length === 0 ? 400 : 200));
    const row = await made(page);
    await gate(row, 'Delete it', required, 'delete');
    await gate(row, 'Try again', required, 'delete');
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1].body).toEqual({ kind: 'dns_record', id: ID, dry: false, confirm: 'checked-code' });
    headers(writes, required);
  });

  test(`C DeleteInside and Try the rest again: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    let childAlive = true;
    await page.route('**/api/made/delete', (r) => {
      const b = r.request().postDataJSON();
      if (b.dry) return json(r, { ok: true, made: true, label: b.kind === 'ip_space' ? NAME : '10.1.0.0/16', confirm: `checked-${b.id}`,
        blocked: b.kind === 'ip_space' && childAlive ? 'This IP space still holds an address block.' : '',
        inside: b.kind === 'ip_space' && childAlive ? [{ kind: 'address_block', id: 'ipam/address_block/ticket', label: '10.1.0.0/16', made: true }] : [],
        more: 0, unlisted: 0,
      });
      if (writes.length === 0) return write(r, { ok: false, error: 'Test upstream refusal.' }, 502);
      if (b.kind === 'address_block') childAlive = false;
      return write(r);
    });
    const row = await made(page, true);
    await row.getByRole('button', { name: 'Delete what is inside, then this IP space', exact: true }).click();
    const box = row.locator('[data-delete-inside]');
    await gate(box, 'Delete 2 items', required, 'delete');
    await expect(box).toHaveAttribute('data-delete-inside', 'done');
    await gate(box, 'Try the rest again', required, 'delete');
    await expect(box).toContainText('Done: 2 deleted');
    expect(writes).toHaveLength(3);
    headers(writes, required);
  });

  for (const release of [false, true]) test(`C Self-Service ${release ? 'release' : 'delete'}: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    await page.route('**/api/dns/zones*', (r) => json(r, { zones: [{ id: 'zone1', fqdn: 'example.com' }] }));
    await page.route('**/api/dns/records*', (r) => json(r, { records: [{ id: ID, type: 'A', name_in_zone: 'ticket', ttl: 300, dns_rdata: '192.0.2.10', comment: '' }] }));
    await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: 'space1', name: 'Default' }] }));
    await page.route('**/api/ipam/subnets*', (r) => json(r, { subnets: [{ id: 'subnet1', address: '10.0.0.0', cidr: 24 }] }));
    await page.route('**/api/ipam/addresses*', (r) => json(r, { addresses: [{ id: 'ipam/address/ticket', address: '10.0.0.5', state: 'used', name: 'ticket' }] }));
    await page.route('**/api/made/delete', (r) => r.request().postDataJSON().dry
      ? json(r, { ok: true, made: true, label: NAME, item: release ? addressItem({ address: '10.0.0.5', name: 'ticket' }) : recordItem({ name_in_zone: 'ticket', type: 'A', dns_rdata: '192.0.2.10' }), confirm: 'checked-code' }) : write(r));
    await page.goto('/#selfservice');
    const panel = await openTask(page, release ? 'addresses' : 'records');
    await pickOption(panel.locator('select').first(), release ? 'space1' : 'zone1');
    if (release) await pickOption(panel.locator('select').nth(1), 'subnet1');
    // A record's Delete is inside its Edit.
    if (!release) await panel.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await panel.getByRole('button', { name: release ? 'Return' : 'Delete', exact: true }).click();
    await gate(panel, release ? 'Confirm return' : 'Confirm delete', required, release ? 'return' : 'delete');
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].body).toEqual({ kind: release ? 'address' : 'dns_record', id: release ? 'ipam/address/ticket' : ID, dry: false, confirm: 'checked-code' });
    headers(writes, required);
  });

  test(`D Editor Permanently delete: reference ${setting}`, async ({ page }) => {
    const { writes, write } = await setup(page, required);
    await page.route('**/api/made/delete', (r) => r.request().postDataJSON().dry
      ? json(r, { ok: true, made: false, label: NAME, confirm: 'checked-code' }) : write(r, { ok: true, already_gone: false }));
    await page.goto('/#editor?type=dns_zone&id=zone-1');
    await page.getByRole('button', { name: 'Delete DNS zone', exact: true }).click();
    await gate(page.locator('[role="group"]').filter({ has: page.getByRole('button', { name: 'Permanently delete', exact: true }) }).last(), 'Permanently delete', required, 'delete');
    await expect.poll(() => writes.length).toBe(1);
    await expect(page.getByText('DNS zone deleted.', { exact: true })).toBeVisible();
    headers(writes, required);
  });
}
