import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { openTask, addressItem, recordItem } from './page-fixtures';
import { expectBoundedScroll } from './scroll-box-helpers';
import type { Page, Route } from '@playwright/test';

// Covers ManageRecordsPanel + ManageAddressesPanel in ui/src/tabs/SelfService.jsx.
// Everything the panels fetch is stubbed via page.route() — no live tenant data,
// no real write ever leaves the browser. Selectors/copy are taken verbatim from
// that file (row markup around line 410-480, truncNote() at line 242, the
// held-snapshot guard in runApply() around line 322).

const ZONE = { id: 'zone1', fqdn: 'example.com' };
const SPACE = { id: 'space1', name: 'Default' };
const SUBNET = { id: 'subnet1', address: '10.0.0.0', cidr: 24, name: 'sub' };

function rowLocator(page: Page, rdata: string) {
  // Each record is its own table body (UX round 5, B 1), with its Edit form under its row.
  return page.locator('[data-record-row]').filter({ hasText: rdata });
}

async function stubZones(page: Page) {
  await page.route('**/api/dns/zones*', (route) => route.fulfill({ json: { zones: [ZONE] } }));
}

async function stubIpamPickers(page: Page) {
  await page.route('**/api/ipam/spaces*', (route) => route.fulfill({ json: { spaces: [SPACE] } }));
  await page.route('**/api/ipam/subnets*', (route) => route.fulfill({ json: { subnets: [SUBNET] } }));
}

// Deletes go through Made with Bloxsmith: a check (dry), whose confirm code the
// delete must send back. Returns the live delete bodies.
async function stubMadeDelete(page: Page, made = false, rec?: Parameters<typeof recordItem>[0] | Parameters<typeof addressItem>[0]) {
  const live: Record<string, unknown>[] = [];
  await page.route('**/api/made/delete', (route) => {
    const b = route.request().postDataJSON();
    if (b.dry) {
      return route.fulfill({ json: { ok: true, dry_run: true, kind: b.kind, id: b.id, label: b.id, ...(rec && { item: 'address' in rec ? addressItem(rec) : recordItem(rec) }), made, changed: false,
        gone: false, blocked: '', confirm: 'code-1', ...(made ? { made_on: '2026-11-13T10:00:00Z' } : {}) } });
    }
    live.push(b);
    return route.fulfill({ json: { ok: true, already_gone: false } });
  });
  return live;
}

async function selectZone(page: Page) {
  const card = await openTask(page, 'records');
  await pickOption(card.locator('select'), ZONE.id);
}

async function selectSpaceAndSubnet(page: Page) {
  const card = await openTask(page, 'addresses');
  await pickOption(card.locator('select').first(), SPACE.id);
  await pickOption(card.locator('select').nth(1), SUBNET.id);
}

// Change buttons are on only for an account known to allow changes.
test.beforeEach(({ page }) => page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: 't/-', label: 'T', writable: true } })));

test.describe('ManageRecordsPanel', () => {
  test('read-only record types get no Edit/Delete controls (D2)', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const soa = { id: 'rec-soa', type: 'SOA', name_in_zone: '@', ttl: 3600, dns_rdata: 'ns1.example.com. admin.example.com. 1 2 3 4 5', comment: '' };
    const a = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: 'web' };
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [soa, a] } }));

    await page.goto('/#selfservice');
    await selectZone(page);

    const soaRow = rowLocator(page, soa.dns_rdata);
    await expect(soaRow.getByText('look only type')).toBeVisible();
    await expect(soaRow.getByRole('button', { name: 'Edit or delete' })).toHaveCount(0);
    await expect(soaRow.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);

    const aRow = rowLocator(page, a.dns_rdata);
    await expect(aRow.getByRole('button', { name: 'Edit or delete' })).toBeVisible();
    // Delete is inside Edit, never beside it.
    await expect(aRow.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
    await aRow.getByRole('button', { name: 'Edit or delete' }).click();
    await expect(aRow.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  });

  // UX round 2: the list names its columns, and a long SRV name wraps.
  test('the record list names its columns and wraps a long name instead of cutting it off', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const srv = { id: 'rec-srv', type: 'SRV', name_in_zone: '_ldap._tcp.24cbd7ee-1a2b-4c5d-8e9f-0123456789ab._sites.dc', ttl: 600, dns_rdata: '0 100 389 dc2.example.com.', comment: '' };
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [srv] } }));
    await page.goto('/#selfservice');
    await selectZone(page);
    await expect(page.locator('[data-record-heads]')).toHaveText(/Name\s*Type\s*TTL\s*Value\s*Comment/);
    const name = rowLocator(page, srv.dns_rdata).locator('[data-record-name]');
    await expect(name).toHaveText(srv.name_in_zone);
    // Wrapped, not clipped: every letter is painted inside the box.
    const [scroll, client] = await name.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(scroll).toBeLessThanOrEqual(client);
  });

  test('truncation note shown for {truncated:true}', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const recs = [
      { id: 'r1', type: 'A', name_in_zone: 'a1', ttl: 300, dns_rdata: '192.0.2.1', comment: '' },
      { id: 'r2', type: 'A', name_in_zone: 'a2', ttl: 300, dns_rdata: '192.0.2.2', comment: '' },
    ];
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: recs, limit: 2, truncated: true } }));

    await page.goto('/#selfservice');
    await selectZone(page);

    await expect(page.getByText('Showing 2 of at least 2 records')).toBeVisible();
  });

  test('shows "showing N of M" note when total is present', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const recs = [
      { id: 'r1', type: 'A', name_in_zone: 'a1', ttl: 300, dns_rdata: '192.0.2.1', comment: '' },
      { id: 'r2', type: 'A', name_in_zone: 'a2', ttl: 300, dns_rdata: '192.0.2.2', comment: '' },
      { id: 'r3', type: 'A', name_in_zone: 'a3', ttl: 300, dns_rdata: '192.0.2.3', comment: '' },
    ];
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: recs, limit: 200, total: 5 } }));

    await page.goto('/#selfservice');
    await selectZone(page);

    await expect(page.getByText('showing 3 of 5')).toBeVisible();
  });

  test('no truncation note when data carries neither field', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const recs = [{ id: 'r1', type: 'A', name_in_zone: 'a1', ttl: 300, dns_rdata: '192.0.2.1', comment: '' }];
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: recs } }));

    await page.goto('/#selfservice');
    await selectZone(page);

    await expect(rowLocator(page, '192.0.2.1')).toBeVisible();
    await expect(page.getByText(/showing/i)).toHaveCount(0);
  });

  test('held snapshot: Preview and Apply carry identical `expected`, id in body not URL', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const original = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: 'web' };
    const patchBodies: any[] = [];
    const patchUrls: string[] = [];

    await page.route('**/api/dns/records*', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return route.fulfill({ json: { records: [original] } });
      }
      if (req.method() === 'PATCH') {
        patchUrls.push(req.url());
        const body = JSON.parse(req.postData() || '{}');
        patchBodies.push(body);
        return route.fulfill({ json: { would_update: { ...body } } });
      }
      return route.continue();
    });

    await page.goto('/#selfservice');
    await selectZone(page);

    const row = rowLocator(page, original.dns_rdata);
    await row.getByRole('button', { name: 'Edit or delete' }).click();
    const valueInput = row.locator('input').first();
    await valueInput.fill('203.0.113.5');
    await row.getByRole('button', { name: 'Preview' }).click();

    await expect.poll(() => patchBodies.length).toBe(1);
    expect(patchBodies[0].dry).toBe(true);
    expect(patchBodies[0].id).toBe('rec-a');
    expect(patchUrls[0]).not.toContain('rec-a'); // id travels in the body, never the URL
    expect(new URL(patchUrls[0]).pathname).toBe('/api/dns/records');
    expect(patchBodies[0].expected).toEqual({ value: '192.0.2.10', ttl: 300, comment: 'web' });

    await row.getByRole('button', { name: 'Make this change' }).click();

    await expect.poll(() => patchBodies.length).toBe(2);
    expect(patchBodies[1].dry).toBe(false);
    expect(patchUrls[1]).not.toContain('rec-a');
    // Core guard: Apply must reuse the exact snapshot Preview held, never a
    // freshly re-read one, even though value/ttl/comment moved on to the edit.
    expect(patchBodies[1].expected).toEqual(patchBodies[0].expected);
    expect(patchBodies[1].expected).toEqual({ value: '192.0.2.10', ttl: 300, comment: 'web' });

    // Apply success closes the edit row (setEditingId(null) fires in the same
    // tick), and the confirmation now lives at panel level so it survives
    // that unmount instead of dying with the row.
    await expect(row.getByRole('button', { name: 'Edit or delete' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Make this change' })).toHaveCount(0);
    await expect(page.getByText('DNS record updated.')).toBeVisible();
  });

  test('409 conflict from Apply surfaces the error and leaves the row unchanged', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const original = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: 'web' };
    const conflictMsg = 'record changed since it was read — re-fetch and retry';

    await page.route('**/api/dns/records*', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return route.fulfill({ json: { records: [original] } });
      }
      if (req.method() === 'PATCH') {
        const body = JSON.parse(req.postData() || '{}');
        if (body.dry === true) {
          return route.fulfill({ json: { would_update: { ...body } } });
        }
        return route.fulfill({ status: 409, json: { error: conflictMsg, current: { ...original, dns_rdata: '198.51.100.9' } } });
      }
      return route.continue();
    });

    await page.goto('/#selfservice');
    await selectZone(page);

    const row = rowLocator(page, original.dns_rdata);
    await row.getByRole('button', { name: 'Edit or delete' }).click();
    await row.locator('input').first().fill('203.0.113.5');
    await row.getByRole('button', { name: 'Preview' }).click();
    await expect(row.getByRole('button', { name: 'Make this change' })).toBeVisible();
    await row.getByRole('button', { name: 'Make this change' }).click();

    await expect(page.getByText(conflictMsg)).toBeVisible();
    // Nothing was committed: the row's displayed value is still the original.
    await expect(rowLocator(page, original.dns_rdata)).toBeVisible();
    await expect(rowLocator(page, '198.51.100.9')).toHaveCount(0);
  });

  test('two-click delete arm: first click checks and arms, second click deletes once with the check\'s code', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const rec = { id: 'rec-del', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' };
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [rec] } }));
    const deletes = await stubMadeDelete(page, false, rec);

    await page.goto('/#selfservice');
    await selectZone(page);

    const row = rowLocator(page, rec.dns_rdata);
    await row.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await row.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(row.getByRole('button', { name: 'Confirm delete' })).toBeVisible();
    await expect(row.getByText(`Not made by Bloxsmith. Are you sure? This deletes A www -> ${rec.dns_rdata}`)).toBeVisible();
    expect(deletes).toHaveLength(0);

    await row.getByRole('button', { name: 'Confirm delete' }).click();

    await expect.poll(() => deletes.length).toBe(1);
    expect(deletes[0]).toEqual({ kind: 'dns_record', id: rec.id, dry: false, confirm: 'code-1' });
    await expect(page.getByText('DNS record deleted.')).toBeVisible();
  });

  test('the delete confirm stays open past 4s and Cancel closes it with no DELETE fired', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const rec = { id: 'rec-del2', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.11', comment: '' };
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [rec] } }));
    const deletes = await stubMadeDelete(page, false, rec);

    await page.goto('/#selfservice');
    await selectZone(page);

    const row = rowLocator(page, rec.dns_rdata);
    await row.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Confirm delete' })).toBeVisible();

    await page.waitForTimeout(4300); // a real wait: there used to be a 4000ms auto-disarm timer

    await expect(row.getByRole('button', { name: 'Confirm delete' })).toBeVisible();
    // The confirm's own Cancel; the open Edit form's button also says Cancel.
    await row.getByRole('group', { name: /This deletes/ }).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Confirm delete' })).toHaveCount(0);
    expect(deletes).toHaveLength(0);
  });

  test('cancelling a Delete keeps what was typed in Edit', async ({ page }) => {
    await stubZones(page);
    await stubIpamPickers(page);
    const rec = { id: 'rec-keep', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.12', comment: 'old' };
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [rec] } }));
    const deletes = await stubMadeDelete(page, false, rec);

    await page.goto('/#selfservice');
    await selectZone(page);
    const row = rowLocator(page, rec.dns_rdata);
    await row.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await row.getByLabel('Comment', { exact: true }).fill('typed, not saved');
    const del = row.getByRole('button', { name: 'Delete', exact: true });
    await del.click();
    const box = row.getByRole('group', { name: /This deletes/ });
    await expect(box).toBeVisible();
    await box.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(box).toHaveCount(0);
    await expect(del).toBeFocused();
    await expect(row.getByLabel('Comment', { exact: true })).toHaveValue('typed, not saved');
    expect(deletes).toHaveLength(0);
  });
});

test.describe('ManageAddressesPanel', () => {
  test('two-click release: says Bloxsmith made it, then deletes that exact address with the code', async ({ page }) => {
    await stubIpamPickers(page);
    const addr = { id: 'ipam/address/1', address: '10.0.0.5', state: 'used', name: 'host-1', comment: '' };
    await page.route('**/api/ipam/addresses*', (route) => route.fulfill({ json: { addresses: [addr] } }));
    const deletes = await stubMadeDelete(page, true, addr);

    await page.goto('/#selfservice');
    await selectSpaceAndSubnet(page);

    const card = await openTask(page, 'addresses');
    const row = card.locator('.rounded-surface.border.border-border.p-2').filter({ hasText: addr.address });

    await row.getByRole('button', { name: 'Return', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Confirm return' })).toBeVisible();
    await expect(row.getByText(/^Made by Bloxsmith on .+\. Safe to delete\. This returns 10\.0\.0\.5/)).toBeVisible();
    expect(deletes).toHaveLength(0);

    await row.getByRole('button', { name: 'Confirm return' }).click();

    await expect.poll(() => deletes.length).toBe(1);
    expect(deletes[0]).toEqual({ kind: 'address', id: addr.id, dry: false, confirm: 'code-1' });
  });
});

test('a release is off while the permission cannot be read, and comes back by itself', async ({ page }) => {
  let readable = true;
  await page.route('**/api/vault/write-target*', (r) => (readable ? r.fallback() : r.fulfill({ status: 500, body: '' })));
  await stubIpamPickers(page);
  await page.route('**/api/ipam/addresses*', (r) => r.fulfill({ json: { addresses: [{ id: 'ipam/address/1', address: '10.0.0.5', state: 'used', name: 'host-1', comment: '' }] } }));
  const deletes = await stubMadeDelete(page, true, { address: '10.0.0.5', name: 'host-1' });
  await page.goto('/#selfservice');
  await selectSpaceAndSubnet(page);
  const card = await openTask(page, 'addresses');
  await card.getByRole('button', { name: 'Return', exact: true }).click();
  const confirm = card.getByRole('button', { name: 'Confirm return' });
  await expect(confirm).toBeEnabled();
  readable = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(confirm).toBeDisabled();
  readable = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(confirm).toBeEnabled();
  expect(deletes).toHaveLength(0);
});

test.describe('long lists', () => {
  // Zone records are the page's main list since UX round 5 (the owner's pick B 1):
  // 25 rows that grow with the page, then Show 25 more. Addresses keep their box.
  test('addresses stop at a set height and scroll inside, and records grow with the page 25 at a time', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await stubZones(page);
    await stubIpamPickers(page);
    const records = Array.from({ length: 60 }, (_, i) => ({ id: `rec-${i}`, type: 'A', name_in_zone: `host-${i}`, ttl: 300, dns_rdata: `192.0.2.${i}`, comment: '' }));
    const addresses = Array.from({ length: 60 }, (_, i) => ({ id: `ipam/address/${i}`, address: `10.0.0.${i + 1}`, state: 'used', name: `host-${i}`, comment: '' }));
    await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records } }));
    await page.route('**/api/ipam/addresses*', (route) => route.fulfill({ json: { addresses } }));
    await page.goto('/#selfservice');

    await selectZone(page);
    const recordRows = page.locator('section[data-result-of="records"] [data-record-row]');
    await expect(recordRows).toHaveCount(25);
    await expect(page.locator('section[data-result-of="records"] [data-record-table]')).toHaveCSS('overflow-y', 'visible');
    await page.locator('section[data-result-of="records"]').getByRole('button', { name: 'Show 25 more' }).click();
    await expect(recordRows).toHaveCount(50);

    await selectSpaceAndSubnet(page);
    const addressList = page.locator('section[data-result-of="addresses"] .flex.flex-col.gap-1\\.5');
    await expect(addressList.locator(':scope > div')).toHaveCount(60);
    await expectBoundedScroll(addressList, addressList.locator(':scope > div').last(), 420);
  });
});

// UX round 3, item 11: a zone's records opened under the title Edit DNS record.
test('a zone opened for its records is titled Records in the zone until Edit is pressed', async ({ page }) => {
  await stubZones(page);
  await stubIpamPickers(page);
  const rec = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' };
  await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [rec] } }));
  await page.goto('/#automate?job=records&zone=example.com&zone_id=zone1');
  const title = page.locator('.calm-top h1');
  await expect(title).toHaveText('Records in example.com');
  await rowLocator(page, rec.dns_rdata).getByRole('button', { name: 'Edit or delete', exact: true }).click();
  await expect(title).toHaveText('Edit DNS record');
  await rowLocator(page, rec.dns_rdata).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(title).toHaveText('Records in example.com');
});

// UX round 3, item 14: SRV names broke mid-word across four lines.
test('a long SRV name wraps at its dots, in two lines at most', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubZones(page);
  await stubIpamPickers(page);
  const srv = { id: 'rec-srv', type: 'SRV', name_in_zone: '_ldap._tcp.Default-First-Site-Name._sites.gc', ttl: 600, dns_rdata: '0 100 3268 dc2.example.com.', comment: '' };
  await page.route('**/api/dns/records*', (route) => route.fulfill({ json: { records: [srv] } }));
  await page.goto('/#selfservice');
  await selectZone(page);
  const name = rowLocator(page, srv.dns_rdata).locator('[data-record-name]');
  await expect(name).toHaveText(srv.name_in_zone);
  // Each line ends at a dot or at the end of the name, never inside a label.
  // Every character is measured, in whatever element holds it.
  const lines = await name.evaluate((el) => {
    const text = el.textContent ?? '';
    const range = document.createRange();
    const ends: number[] = [];
    let top = -1;
    let at = 0;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (let i = 0; i < (node.textContent ?? '').length; i++, at++) {
        range.setStart(node, i); range.setEnd(node, i + 1);
        const y = Math.round(range.getBoundingClientRect().top);
        if (top !== -1 && y > top) ends.push(at - 1);
        top = y;
      }
    }
    return { measured: at, count: ends.length + 1, breaks: ends.map((i) => text[i]) };
  });
  expect(lines.measured).toBe(srv.name_in_zone.length);
  // Too long for the column: it does wrap, in two lines, at a dot.
  expect(lines.count).toBe(2);
  for (const ch of lines.breaks) expect(ch).toBe('.');
});
