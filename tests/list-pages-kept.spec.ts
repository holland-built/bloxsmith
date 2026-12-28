import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { forward, next, previous, range } from './pager';

// What turning a page must not lose: rows the server still has, a form somebody
// is filling in, ticks, the rows on screen when the next read fails, and the way
// Back. The plain paging is in list-pages.spec.ts. Every answer is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const two = (i: number) => String(i).padStart(3, '0');
const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);
const event = (i: number) => ({ qname: `name-${two(i)}.example`, event_time: new Date(FIXED_NOW.getTime() - i * 3000).toISOString(), severity: 'HIGH', policy_action: 'BLOCK', device: 'workstation', network: 'Office network', feed_name: 'baseline-feed', threat_indicator: `seen-${i}` });
const EVENTS = Array.from({ length: 130 }, (_, i) => event(i));
const hub = (events: object[]) => ({ availability: 'ok', complete: false, truncated: true, counted: 130, returned: events.length, events, blocked: 130, logged: 0, counts: { critical: 0, high: 130, medium: 0, low: 0 } });
const LOOK_AND_CHANGE = { known: true, tenant: 'mock/-', label: 'Mock', writable: true };

async function world(page: Page) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: LOOK_AND_CHANGE }));
}

async function security(page: Page) {
  await world(page);
  const w = { failing: false, all: 0 };
  await page.route('**/api/hub/security*', (r) => {
    const url = r.request().url();
    if (url.includes('severity=high')) return r.fulfill({ json: hub(EVENTS) });
    if (!url.includes('list=all')) return r.fulfill({ json: hub(EVENTS.slice(0, 50)) });
    w.all += 1;
    return r.fulfill({ json: w.failing ? { availability: 'error', reason: 'Test reason', events: [], counts: {} } : hub(EVENTS) });
  });
  return w;
}
const events = (page: Page) => page.locator('[data-sec-list]');

test('Security expands one device and feed in batches, reaching every request', async ({ page }) => {
  const w = await security(page);
  await page.goto('/#security');
  const list = events(page);
  await expect(list.locator('.group-bar')).toContainText('130 requests');
  expect(w.all).toBe(1);
  await expect(list.getByRole('button', { name: 'workstation' })).toHaveAttribute('aria-expanded', 'true');
  await list.getByRole('button', { name: 'Matched baseline-feed', exact: true }).click();
  const names = list.locator('tr[data-list-row] .sec-name');
  await expect(names).toHaveCount(10);
  for (let count = 10; count < EVENTS.length; count += 25) {
    const amount = Math.min(25, EVENTS.length - count);
    await list.getByRole('button', { name: `Show ${amount} more` + (EVENTS.length - count > 25 ? ` of ${EVENTS.length - count}` : ''), exact: true }).click();
    await expect(names).toHaveCount(count + amount);
  }
  await expect(names).toHaveText(EVENTS.map(e => e.qname));
  expect(w.all).toBe(1);
});

test('Security retains the newest requests on failure and retries the older ones', async ({ page }) => {
  const w = await security(page);
  w.failing = true;
  await page.goto('/#security');
  const list = events(page);
  const retry = list.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  expect(w.all).toBe(1);
  await list.getByLabel('Filter requests').fill('name-04');
  await expect(list.locator('tr[data-list-row] .sec-name')).toHaveText(EVENTS.slice(40, 50).map(e => e.qname));
  await expect(list).toContainText('Searched only the newest 50 of 130 events.');
  w.failing = false;
  await retry.click();
  await expect(list.locator('[data-sec-searched]')).not.toContainText('could not be read');
  await list.getByLabel('Filter requests').fill('name-129');
  await expect(list.locator('tr[data-list-row] .sec-name')).toHaveText('name-129.example');
  await expect(retry).toHaveCount(0);
  expect(w.all).toBe(2);
});

test('Security restores the filter, group and selected request after Back', async ({ page }) => {
  await security(page);
  await page.goto('/#security');
  const list = events(page);
  await list.getByLabel('Group by').selectOption({ label: 'Name' });
  await list.getByLabel('Filter requests').fill('name-129');
  await list.locator('tr[data-list-row] button').click();
  await expect(list.locator('aside')).toContainText('name-129.example');
  await page.evaluate(() => { window.location.hash = '#security?severity=high'; });
  await expect(list.locator('[data-landing-filter]')).toBeVisible();
  await list.getByLabel('Filter requests').fill('name-001');
  await expect(list.locator('tr[data-list-row]')).toContainText('name-001.example');
  await page.goBack();
  await expect(list.locator('[data-landing-filter]')).toHaveCount(0);
  await expect(list.getByLabel('Filter requests')).toHaveValue('name-129');
  await expect(list.getByLabel('Group by')).toHaveValue('name');
  await expect(list.locator('aside')).toContainText('name-129.example');
});

test('a form keeps what was typed when its row is filtered out', async ({ page }) => {
  await world(page);
  const base = dataPayload();
  const subnets = Array.from({ length: 40 }, (_, i) => ({ id: `ipam/subnet/m${i}`, addr: `10.100.${i}.0`, cidr: 24, name: `net-${two(i)}`, site: '–', total: 1000, used: 999 - i, util: Math.round((999 - i) / 10) }));
  const zones = Array.from({ length: 40 }, (_, i) => ({ id: `dns/auth_zone/z${i}`, fqdn: `zone-${two(i)}.example.`, view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false }));
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...structuredClone(base), subnets, zones, _totals: { ...base._totals, degraded: false, subnets: 40, subnetsWarn: 40 } } }));

  await page.goto('/#dns');
  const dns = panel(page, 'dns-zones');
  const filter = dns.getByLabel('Filter zones');
  await filter.fill('zone-000');
  await dns.locator('tr[data-list-row]').getByRole('button').click();
  await dns.getByRole('button', { name: 'Add record', exact: true }).click();
  const name = dns.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('half-typed');
  await dns.getByLabel('Value').fill('192.0.2.10');
  await filter.fill('zone-039');
  await expect(dns.locator('tr[data-list-row]')).toHaveCount(1);
  await expect(dns.locator('tr[data-list-row]')).toContainText('zone-039');
  await expect(name).toHaveValue('half-typed');
  await expect(dns.locator('.inline-change h3')).toContainText('zone-000');
  await filter.fill('');
  await expect(name).toBeVisible();
  await expect(name).toHaveValue('half-typed');
  await expect(dns.getByLabel('Value')).toHaveValue('192.0.2.10');

  await page.goto('/#network');
  const nets = panel(page, 'network-exhaustion');
  await nets.locator('tr[data-list-row]').first().click({ timeout: 20_000 });
  await nets.getByRole('button', { name: 'Return an IP' }).click();
  const ip = nets.getByPlaceholder('Full IP address');
  await ip.fill('10.100.0.77');
  const netFilter = nets.getByLabel('Filter networks');
  await netFilter.fill('10.100.1.0');
  await expect(nets.locator('tr[data-list-row]').first()).toContainText('10.100.1.0');
  await expect(ip).toHaveValue('10.100.0.77');
  await expect(nets.locator('.group-details')).toContainText('10.100.0.0/24');
  await netFilter.fill('');
  await expect(ip).toBeVisible();
  await expect(ip).toHaveValue('10.100.0.77');
});

test('a link to one record finds it past the first 200, and opens it on its page', async ({ page }) => {
  await world(page);
  const ZONE = { id: 'dns/auth_zone/z1', fqdn: 'example.com.', view: 'v1' };
  const records = Array.from({ length: 450 }, (_, i) => ({ id: `r-${i}`, type: 'A', name_in_zone: `host-${two(i)}`, ttl: 300, dns_rdata: `192.0.2.${i % 250}`, comment: '' }));
  const reads: number[] = [];
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [ZONE], views: [{ id: 'v1', name: 'inside' }] } }));
  await page.route('**/api/dns/records*', (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('_offset') || 0);
    reads.push(from);
    return r.fulfill({ json: { records: records.slice(from, from + 200), total: records.length } });
  });
  await page.goto('/#automate?job=records&zone=example.com&view=v1&record_id=r-430');
  const row = page.locator('[data-record-row]').filter({ hasText: 'host-430' });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.getByRole('textbox').first()).toBeVisible();
  expect(new Set(reads)).toEqual(new Set([0, 200, 400]));
});

test('a link to a record past the first 200 does not open over a form somebody opened meanwhile', async ({ page }) => {
  await world(page);
  const records = Array.from({ length: 250 }, (_, i) => ({ id: `r-${i}`, type: 'A', name_in_zone: `host-${two(i)}`, ttl: 300, dns_rdata: `192.0.2.${i % 250}`, comment: '' }));
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'example.com.', view: 'v1' }], views: [{ id: 'v1', name: 'inside' }] } }));
  await page.route('**/api/dns/records*', async (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('_offset') || 0);
    if (from) await held;
    return r.fulfill({ json: { records: records.slice(from, from + 200), total: 250 } });
  });
  await page.goto('/#automate?job=records&zone=example.com&view=v1&record_id=r-230');
  const row = page.locator('[data-record-row]').filter({ hasText: 'host-003' });
  await row.getByRole('button', { name: 'Edit or delete' }).click({ timeout: 20_000 });
  await row.getByLabel('Value').fill('192.0.2.99');
  const second = page.waitForResponse((r) => r.url().includes('_offset=200'));
  release();
  await second;
  await expect(range(page.locator('[data-result-of="records"]'))).not.toContainText('Loading');
  await expect(row.getByLabel('Value')).toHaveValue('192.0.2.99');
  await expect(page.locator('[data-record-row]').filter({ hasText: 'host-230' })).toHaveCount(0);
});

test('a link to a record that is gone stops reading when a read adds nothing, and says so', async ({ page }) => {
  await world(page);
  const record = (i: number) => ({ id: `r-${i}`, type: 'A', name_in_zone: `host-${two(i)}`, ttl: 300, dns_rdata: '192.0.2.1', comment: '' });
  const first = Array.from({ length: 200 }, (_, i) => record(i));
  let later = 0;
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'example.com.', view: 'v1' }], views: [{ id: 'v1', name: 'inside' }] } }));
  // One record was added ahead of the first 200 after they were read.
  await page.route('**/api/dns/records*', (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('_offset') || 0);
    if (!from) return r.fulfill({ json: { records: first, total: 201 } });
    later += 1;
    return r.fulfill({ json: { records: from === 200 ? [record(199), record(200)] : [record(200)], total: 202 } });
  });
  await page.goto('/#automate?job=records&zone=example.com&view=v1&record_id=r-gone');
  await expect(page.getByRole('alert')).toHaveText('That record was not found. It may have been deleted.', { timeout: 20_000 });
  expect(later).toBe(2);
});

test('Devices: a next page that fails to load leaves the list and its pager, and Next asks again; a reload opens the same page', async ({ page }) => {
  await world(page);
  const rows = Array.from({ length: 130 }, (_, i) => ({ cqid: `cq/d-${i}`, name: `device-${two(i)}`, type: 'Gateway', provider: 'AWS', vendor: 'v', managed: true, last_seen: '2026-01-01T09:00:00.000' }));
  let bad = false;
  await page.route('**/api/csp/assets?*', (r) => {
    const at = Number(new URL(r.request().url()).searchParams.get('page') ?? 0);
    if (bad && at > 0) return r.fulfill({ json: { availability: 'error', reason: 'timed out', rows: [], total: null } });
    return r.fulfill({ json: { availability: 'ok', rows: rows.slice(at * 50, at * 50 + 50), total: 130, has_more: (at + 1) * 50 < 130, page: at, page_size: 50, counts: { managed: 130, unmanaged: 0, all: 130 } } });
  });
  await page.goto('/#assets');
  const list = panel(page, 'assets-list');
  await expect(range(list)).toHaveText('1 to 10 of 130 devices', { timeout: 20_000 });
  await forward(list, 4);
  bad = true;
  await next(list).click();
  await expect(list.getByRole('alert')).toHaveText("Couldn't load more: timed out");
  await expect(range(list)).toHaveText('41 to 50 of 130 devices');
  await expect(list.getByRole('cell', { name: 'device-040', exact: true })).toBeVisible();
  await expect(next(list)).toBeFocused();
  // Back a page still works, and so does trying again.
  await previous(list).click();
  await expect(range(list)).toHaveText('31 to 40 of 130 devices');
  await expect(list.getByRole('alert')).toHaveCount(0);
  await forward(list, 1);
  await next(list).click();
  await expect(list.getByRole('alert')).toBeVisible();
  bad = false;
  await next(list).click();
  await expect(range(list)).toHaveText('51 to 60 of 130 devices');
  await expect(list.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(range(list)).toHaveText('51 to 60 of 130 devices', { timeout: 20_000 });
  await expect(list.getByRole('cell', { name: 'device-050', exact: true })).toBeVisible();
  await page.reload();
  await expect(list.getByRole('cell', { name: 'device-050', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(range(list)).toHaveText('51 to 60 of 130 devices');
});

test('unused networks: with a filter Next goes on to the next networks read, and the line says which were looked at', async ({ page }) => {
  await world(page);
  const unused = Array.from({ length: 120 }, (_, i) => ({ id: `u-${i}`, name: i % 10 === 0 ? `lab-${two(i)}` : `other-${two(i)}`, addr: `10.60.${i}.0`, cidr: 24, total: 256, used: 2, util: 1, site: 'Lab', cloud: '' }));
  await page.route('**/api/ipam/subnets/unused*', (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('offset') || 0);
    return r.fulfill({ json: { subnets: unused.slice(from, from + 50), offset: from, limit: 50, more: from + 50 < 120 } });
  });
  await page.goto('/#network?unused=1');
  const list = panel(page, 'network-exhaustion');
  const names = list.locator('tr[data-list-row]');
  await expect(names).toHaveCount(10, { timeout: 20_000 });
  await list.getByRole('textbox', { name: 'Filter these networks' }).fill('lab-');
  await expect(names).toHaveCount(5);
  await expect(list).toContainText('The filter looks at networks 1 to 50 only.');
  await next(list).click();
  await expect(list).toContainText('The filter looks at networks 51 to 100 only.');
  await expect(names).toHaveCount(5);
  await expect(names.first()).toContainText('10.60.50.0');
  await next(list).click();
  // The last read holds 20, and the line does not claim 50.
  await expect(list).toContainText('The filter looks at networks 101 to 120 only.');
  await expect(names).toHaveCount(2);
  await expect(next(list)).toHaveAttribute('aria-disabled', 'true');
  await previous(list).click();
  await expect(names.first()).toContainText('10.60.50.0');
});

test('unused networks: the line says how many were really read when a read brings fewer than 50', async ({ page }) => {
  await world(page);
  const subnets = Array.from({ length: 40 }, (_, i) => ({ id: `u-${i}`, name: `lab-${two(i)}`, addr: `10.60.${i}.0`, cidr: 24, total: 256, used: 2, util: 1, site: 'Lab', cloud: '' }));
  await page.route('**/api/ipam/subnets/unused*', (r) => r.fulfill({ json: { subnets, offset: 0, limit: 50, more: true } }));
  await page.goto('/#network?unused=1');
  await expect(panel(page, 'network-exhaustion')).toContainText('The filter looks at networks 1 to 40 only.', { timeout: 20_000 });
});

test('unused networks: an open Reserve form stays while the next 50 load, and when they fail', async ({ page }) => {
  await world(page);
  const unused = Array.from({ length: 90 }, (_, i) => ({ id: `u-${i}`, name: `lab-${two(i)}`, addr: `10.60.${i}.0`, cidr: 24, total: 256, used: 2, util: 1, site: 'Lab', cloud: '' }));
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  let bad = false;
  await page.route('**/api/ipam/subnets/unused*', async (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get('offset') || 0);
    if (from) await held;
    if (bad && from) return r.fulfill({ status: 404, json: { error: 'Test reason' } });
    return r.fulfill({ json: from ? { subnets: unused.slice(40), offset: 50, limit: 50, more: false } : { subnets: unused.slice(0, 40), offset: 0, limit: 50, more: true } });
  });
  let offers = 0;
  await page.route('**/api/selfservice/allocate*', (r) => { offers += 1; return r.fulfill({ json: { ok: true, account: 'mock/-', addresses: [{ address: `10.60.30.${offers}` }] } }); });
  await page.goto('/#network?unused=1&page=4');
  const list = panel(page, 'network-exhaustion');
  await expect(range(list)).toContainText('31 to 40', { timeout: 20_000 });
  await list.locator('tr[data-list-row]').first().locator('[data-row-menu]').click();
  await page.getByRole('menuitem', { name: 'Reserve next free' }).click();
  const form = list.locator('.inline-change');
  await expect(form).toContainText('10.60.30.1 offered');
  await next(list).click();
  await expect(range(list)).toContainText('Loading');
  await expect(range(list)).toContainText('31 to 40');
  await expect(form).toContainText('10.60.30.1 offered');
  release();
  await expect(range(list)).toContainText('51 to 60');
  await expect(form).toBeHidden();
  await previous(list).click();
  await expect(form).toBeVisible();
  await expect(form).toContainText('10.60.30.1 offered');
  expect(offers).toBe(1);
  // A read that fails leaves the rows and the form, and Next asks again.
  await expect(range(list)).not.toContainText('Loading');
  bad = true;
  await next(list).click();
  await expect(list.locator('[data-list-old]')).toBeVisible();
  await expect(range(list)).toContainText('31 to 40');
  await expect(form).toBeVisible();
  bad = false;
  await next(list).click();
  await expect(range(list)).toContainText('51 to 60');
});

test('Compare views: the count under what differs says what its rows are', async ({ page }) => {
  await world(page);
  const rec = (i: number, v: string) => ({ name: `app-${i}`, type: 'A', data: v, ttl: 300 });
  const different = Array.from({ length: 13 }, (_, i) => ({ name: `app-${i}`, type: 'A', what: 'value', a: [rec(i, '10.0.0.1'), rec(i, '10.0.0.2')], b: [rec(i, '10.0.0.3'), rec(i, '10.0.0.4')] }));
  const zone = { fqdn: 'lab.example.', records: 26, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false };
  const base = dataPayload();
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...structuredClone(base), zones: [{ ...zone, id: 'dns/auth_zone/a', view: 'inside' }, { ...zone, id: 'dns/auth_zone/b', view: 'outside' }] } }));
  await page.route('**/api/dns/zone-compare*', (r) => r.fulfill({ json: { status: 'ok', a: { records: 26, complete: true }, b: { records: 26, complete: true }, same: 0, only_a: [], only_b: [], different } }));
  await page.goto('/#dns');
  await page.getByRole('button', { name: 'Compare views' }).click({ timeout: 20_000 });
  const box = page.getByRole('region', { name: 'Compare a zone in two views' });
  await box.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(range(box)).toHaveText('1 to 12 of 13 names and types that differ');
});

test('Leases: with a filter on, the count under the list is of the leases that match', async ({ page }) => {
  await world(page);
  const rows = Array.from({ length: 60 }, (_, i) => ({ address: `10.5.0.${i + 1}`, hostname: `${i < 24 ? 'laptop' : 'phone'}-${i}`, ends: '2027-01-01T00:00:00Z', hardware: 'aa', state: 'used' }));
  await page.route('**/api/csp/dhcp-leases*', (r) => r.fulfill({ json: { status: 'ok', count: 60, rows, truncated: true, limit: 60 } }));
  await page.goto('/#network?focus=leases');
  const card = panel(page, 'network-dhcp-leases');
  await expect(range(card)).toHaveText('1 to 12 of 60 loaded leases', { timeout: 20_000 });
  await card.getByLabel('Search address, hostname, MAC').fill('laptop');
  await expect(range(card)).toHaveText('1 to 12 of 24 matching leases');
  await expect(card).toContainText('24 of the first 60 read');
});

test('Website suggestions: ticks stay through pages and a refresh, except where the warning changed', async ({ page }) => {
  await world(page);
  const busiest = Array.from({ length: 30 }, (_, i) => `site-${two(i)}.example.com`);
  let risky: object[] = [];
  const sent: any[] = [];
  await page.route('**/api/lists/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/lists/'.length);
    const send = (body: object) => route.fulfill({ json: { ok: true, tenant: 'mock/-', ...body } });
    if (path === 'targets') return send({ lists: [{ id: 42, name: 'Office websites' }] });
    if (path === 'suggestions') return send({ busiest, inforank: [], risky, unchecked: [] });
    if (path === 'watches') return send({ watches: {} });
    if (path === 'proposals') return send({ proposals: [] });
    const body = route.request().postDataJSON();
    sent.push(body);
    return send({ list: { id: 42, name: 'Office websites' }, account: 'mock/-', to_add: body.domains, drop: [], policies_known: true, other_policies: [], fingerprint: 'f', dry_run: true });
  });
  await page.goto('/#security?tab=suggestions');
  const table = page.getByRole('table', { name: 'Suggested websites' });
  const box = table.locator('xpath=..');
  await table.getByLabel('site-001.example.com').check({ timeout: 20_000 });
  await table.getByLabel('site-002.example.com').check();
  await forward(box, 1);
  await table.getByLabel('site-013.example.com').check();
  // What is ticked where nobody can see it is named.
  await expect(box).toContainText('Selected on other pages (2) site-001.example.com, site-002.example.com');
  risky = [{ domain: 'site-002.example.com', class: 'Phishing', level: 3 }];
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(box).toContainText('Selected on other pages (1) site-001.example.com');
  await expect(table.getByLabel('site-013.example.com')).toBeChecked();
  await previous(box).click();
  await expect(table).toContainText('Risky');
  await expect(table.getByLabel('site-001.example.com')).toBeChecked();
  await expect(table.getByLabel('site-002.example.com')).not.toBeChecked();
  await page.getByRole('combobox', { name: 'Custom list' }).selectOption('42');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent.at(-1).domains.toSorted()).toEqual(['site-001.example.com', 'site-013.example.com']);
});

// The owner, 2026-12-28: pages, not a box that scrolls inside the page.
for (const [hash, tab] of [['network', /^Leases/], ['network', /^IP spaces/], ['security', /^Exposure/], ['infra', /^Health/], ['incidents', null], ['overview', null], ['daily', null], ['audit', null]] as const) {
  test(`#${hash}${tab ? ` ${tab.source.slice(1)}` : ''}: no list scrolls inside its own box`, async ({ page }) => {
    await world(page);
    const many = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
    const ok = (rows: object[]) => ({ availability: 'ok', status: 'ok', complete: true, count: rows.length, rows, data: { rows, count: rows.length } });
    await page.route('**/api/csp/dhcp-leases*', (r) => r.fulfill({ json: ok(many(160, (i) => ({ address: `10.5.0.${i + 1}`, hostname: `laptop-${i}`, ends: '2027-01-01T00:00:00Z', hardware: 'aa', state: 'used' }))) }));
    await page.route('**/api/csp/exposures*', (r) => r.fulfill({ json: ok(many(60, (i) => ({ id: `e${i}`, title: `Exposure ${i}`, status: 'open' }))) }));
    await page.route('**/api/csp/exposed-hostnames*', (r) => r.fulfill({ json: ok(many(60, (i) => ({ hostname: `host-${i}.example.com` }))) }));
    await page.route('**/api/csp/onprem-hosts*', (r) => r.fulfill({ json: ok(many(60, (i) => ({ app_count: 1, apps: [], name: `host-${i}`, ophid: `o-${i}` }))) }));
    await page.route('**/api/incidents*', (r) => r.fulfill({ json: { incidents: [], signals: many(60, (i) => ({ category: 'dns-ttl-anomaly', entity_id: `zone-${i}`, entity_type: 'zone', severity: 'warn', message: `Zone ${i}`, detected_at: 1_767_225_600 })), signals_total: 60, signals_truncated: false, signals_degraded: false, _meta: {} } }));
    await page.goto(`/#${hash}`);
    if (tab) await page.getByRole('tab', { name: tab }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main :is(table, li, p):visible').first()).toBeVisible({ timeout: 20_000 });
    const boxes = await page.locator('main').evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.scrollHeight > n.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)).map((n) => `${n.closest('[data-panel-id]')?.getAttribute('data-panel-id')}: ${n.className}`));
    expect(boxes).toEqual([]);
  });
}
