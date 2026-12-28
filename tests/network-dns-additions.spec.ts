import { test, expect } from './fixtures';
import { range } from './pager';

// Network and DNS additions (2026-11-17), each pinned against the old code:
//  1. "Show unused networks" on the Network table: IPv4 /30 or larger with
//     only the network and broadcast address in use, paged from the server
//     across the whole tenant (2026-11-18); /31, /32 and IPv6 are said to be
//     not checked;
//  4. the cloud beside the name on networks and zones (AWS / Azure / GCP);
//  8. "Compare views" on the DNS tab for a zone that lives in two views.

function fulfillJson(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const OK_META = { subnets: 'ok', leases: 'ok', dnsViews: 'ok', zones: 'ok', hosts: 'ok', secPolicies: 'ok', feeds: 'ok', auditLogs: 'ok' };
const dataPayload = (over: Record<string, unknown>) => ({
  subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [], _totals: {}, _meta: OK_META, ...over,
});

const SUBNETS = [
  { id: 's1', name: 'empty-24', addr: '10.0.0.0', cidr: 24, total: 256, used: 2, util: 1, site: 'HQ' },
  { id: 's2', name: 'busy-24', addr: '10.0.1.0', cidr: 24, total: 256, used: 50, util: 20, site: 'HQ',
    cloud: 'AWS', cloud_detail: 'Zone us-east-1a · subnet-0123456789abcdef0' },
  { id: 's3', name: 'empty-30', addr: '10.0.2.0', cidr: 30, total: 4, used: 2, util: 50, site: 'HQ',
    cloud: 'Azure', cloud_detail: 'Subscription 11111111-2222-3333-4444-555555555555 · resource group team-a-rg' },
  { id: 's4', name: 'link-31', addr: '10.1.2.4', cidr: 31, total: 2, used: 2, util: 100, site: 'HQ' },
  { id: 's5', name: 'v6', addr: '2001:db8:80a0::', cidr: 44, total: 0, used: 0, util: 0, site: 'HQ' },
];

async function network(page: import('@playwright/test').Page, totals = { subnets: 72599, subnetsUnused: 47661 }) {
  await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
  await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({
    subnets: SUBNETS, _totals: totals,
  })));
  await page.goto('/#network');
}

const table = (page: import('@playwright/test').Page) => page.locator('[data-panel-id="network-exhaustion"]');

// One page of the server's unused list (GET /api/ipam/subnets/unused), already
// in the table's row shape. Page 1 is full (50 rows, more pages); page 2 is the
// last (3 rows).
const unusedRow = (i: number, page: number) => ({
  id: `u${page}-${i}`, name: '', addr: `10.${50 + page}.${i}.0`, cidr: 24, total: 256, used: 2, util: 1, site: 'Lab', cloud: '',
});
async function unusedPages(page: import('@playwright/test').Page) {
  const asked: string[] = [];
  await page.route('**/api/ipam/subnets/unused*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') || 0);
    asked.push(String(offset));
    const n = offset === 0 ? 50 : 3;
    return fulfillJson(route, {
      subnets: Array.from({ length: n }, (_, i) => unusedRow(i, offset / 50)), offset, limit: 50, more: offset === 0,
    });
  });
  return asked;
}

test('Show unused networks pages through every unused network in the tenant, not just the loaded ones', async ({ page }) => {
  const asked = await unusedPages(page);
  await network(page);
  const box = table(page).getByRole('link', { name: /unused/ });
  await expect(box).toBeVisible({ timeout: 20_000 });
  await box.click();
  await expect(page).toHaveURL(/unused=1/);
  const rows = table(page).locator('tr[data-list-row]');
  await expect(range(table(page))).toHaveText('1 to 10 of 47,661 unused networks');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('10.50.0.0');
  // The loaded networks are not what is listed: 10.0.0.0 is unused and loaded.
  await expect(rows.filter({ hasText: '10.0.0.0/' })).toHaveCount(0);
  await expect(table(page)).toContainText('47,661 unused across all networks');
  await expect(table(page)).toContainText('The filter looks at networks 1 to 50 only');
  await expect(table(page)).toContainText('/31, /32 and IPv6 networks were not checked');
  await expect(table(page).getByRole('textbox', { name: 'Filter these networks' })).toBeVisible();
  await expect(table(page).getByRole('combobox')).toHaveCount(0);
  await expect(table(page).getByRole('button', { name: 'Previous' })).toBeDisabled();

  // Five pages to one read of the server, then the next read.
  for (let i = 0; i < 4; i++) await table(page).getByRole('button', { name: 'Next', exact: true }).click();
  await expect(range(table(page))).toHaveText('41 to 50 of 47,661 unused networks');
  await expect(rows.last()).toContainText('10.50.49.0');
  expect(asked).toEqual(['0']);
  await table(page).getByRole('button', { name: 'Next', exact: true }).click();
  await expect(range(table(page))).toHaveText('51 to 53 of 47,661 unused networks');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('10.51.0.0');
  await expect(table(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  expect(asked).toEqual(['0', '50']);

  await table(page).getByRole('button', { name: 'Previous' }).click();
  await expect(range(table(page))).toHaveText('41 to 50 of 47,661 unused networks');
  await expect(rows.first()).toContainText('10.50.40.0');

  // Back to every network: the table of loaded networks returns, filter and all.
  await table(page).getByRole('link', { name: 'Show all networks' }).click();
  await expect(page).not.toHaveURL(/unused=1/);
  await table(page).getByLabel('Filter networks').fill('10.0.');
  await expect(rows.filter({ hasText: '10.0.0.0' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '10.0.1.0' })).toHaveCount(1);
  await expect(table(page).getByRole('textbox', { name: 'Filter networks' })).toBeVisible();
  await expect(table(page).getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
});

test('networks show which cloud they came from, with the account in the details', async ({ page }) => {
  await network(page);
  const rows = table(page).locator('tr[data-list-row]');
  await table(page).getByLabel('Filter networks').fill('10.0.');
  await rows.filter({ hasText: '10.0.1.0' }).click();
  await expect(table(page).locator('.group-details')).toContainText('AWS Zone us-east-1a · subnet-0123456789abcdef0');
  await table(page).getByRole('button', { name: /^Show tiny networks/ }).click();
  // The address keeps them, so Back, a reload and a shared link do too.
  await expect(page).toHaveURL(/links=1/);
  await page.reload();
  await expect(table(page).getByRole('button', { name: 'Hide tiny networks' })).toBeVisible({ timeout: 20_000 });
  await rows.filter({ hasText: '10.0.2.0' }).click();
  await expect(table(page).locator('.group-details')).toContainText('Azure Subscription 11111111');
});

const ZONES = [
  { id: 'dns/auth_zone/a', fqdn: 'lab.example.', view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false,
    cloud: 'GCP', cloud_detail: 'Project example-project' },
  { id: 'dns/auth_zone/b', fqdn: 'lab.example.', view: 'outside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false },
  { id: 'dns/auth_zone/c', fqdn: 'solo.example.', view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false },
];

async function dns(page: import('@playwright/test').Page) {
  await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
  await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({ zones: ZONES })));
  await page.goto('/#dns');
}

const zoneCard = (page: import('@playwright/test').Page) => page.locator('[data-panel-id="dns-zones"]');

test('zones show which cloud they came from', async ({ page }) => {
  await dns(page);
  await zoneCard(page).getByLabel('Filter zones').fill('lab');
  await zoneCard(page).locator('[data-list-row]', { hasText: 'inside' }).getByRole('button').click();
  const details = zoneCard(page).locator('.group-details');
  await expect(details).toContainText('GCP');
  await expect(details).toContainText('Project example-project');
});

const COMPARE = {
  status: 'partial',
  a: { records: 4, complete: true, note: '' },
  b: { records: 1000, complete: false, note: 'Infoblox stopped answering after 1,000 records, so the rest were not compared.' },
  same: 2,
  only_a: [{ name: 'old', type: 'CNAME', data: 'www.lab.example.', ttl: 300 }],
  only_b: [{ name: 'new', type: 'TXT', data: '"hello"', ttl: 300 }],
  different: [
    { name: 'app', type: 'A', what: 'value', a: [{ name: 'app', type: 'A', data: '10.0.0.3', ttl: 3600 }], b: [{ name: 'app', type: 'A', data: '10.0.0.30', ttl: 3600 }] },
    { name: 'mail', type: 'A', what: 'ttl', a: [{ name: 'mail', type: 'A', data: '10.0.0.2', ttl: 3600 }], b: [{ name: 'mail', type: 'A', data: '10.0.0.2', ttl: 60 }] },
  ],
};

test('Compare views lists what differs for a zone in two views, and says when a read stopped early', async ({ page }) => {
  let asked = '';
  await page.route('**/api/dns/zone-compare*', (route) => { asked = route.request().url(); return fulfillJson(route, COMPARE); });
  await dns(page);
  await zoneCard(page).getByRole('button', { name: 'Compare views' }).click();
  const box = page.getByRole('region', { name: 'Compare a zone in two views' });
  await expect(box.getByLabel('Zone')).toHaveValue('lab.example.');
  await expect(box.getByLabel('First view')).toHaveValue('dns/auth_zone/a');
  await expect(box.getByLabel('Second view')).toHaveValue('dns/auth_zone/b');
  await box.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(box).toContainText('Same in both: 2');
  await expect(box).toContainText('Only in inside: 1');
  await expect(box).toContainText('Only in outside: 1');
  await expect(box).toContainText('Different: 2');
  await expect(box).toContainText('Infoblox stopped answering after 1,000 records');
  await expect(box.getByRole('table', { name: 'Only in inside' })).toContainText('old');
  await expect(box.getByRole('table', { name: 'Only in outside' })).toContainText('new');
  const diff = box.getByRole('table', { name: 'Different' });
  await expect(diff.locator('tbody tr').filter({ hasText: 'app' })).toContainText('10.0.0.30');
  await expect(diff.locator('tbody tr').filter({ hasText: 'mail' })).toContainText('60');
  expect(asked).toContain('a=dns%2Fauth_zone%2Fa');
  expect(asked).toContain('b=dns%2Fauth_zone%2Fb');
});

const allowMockChanges = async (page: import('@playwright/test').Page) => {
  await page.route('**/api/vault/write-target*', route => fulfillJson(route, { known: true, tenant: 'mock/-', writable: true }));
  await page.route('**/api/mcp/write-status*', route => fulfillJson(route, { mcp: true }));
};

test('DNS inline Create waits for the edited value and uses its preview account', async ({ page }) => {
  await allowMockChanges(page);
  const sent: object[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/dns/records', async route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (!body.dry) await pending;
    return fulfillJson(route, { ok: true, record: body, account: 'mock/-' });
  });
  await dns(page);
  await zoneCard(page).getByLabel('Filter zones').fill('lab');
  await zoneCard(page).locator('[data-list-row]', { hasText: 'inside' }).getByRole('button').click();
  await zoneCard(page).locator('.group-details').getByRole('button', { name: 'Add record', exact: true }).click();
  const panel = page.locator('.inline-change');
  const create = panel.getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await panel.getByRole('textbox', {name:'Name',exact:true}).fill('www');
  await panel.getByLabel('Value').fill('192.0.2.10');
  await expect(create).toBeEnabled();
  await panel.getByRole('textbox', {name:'Name',exact:true}).fill('www ');
  await expect(create).toBeEnabled();
  await panel.getByLabel('Value').fill('');
  await expect(create).toBeDisabled();
  await panel.getByLabel('Value').fill('192.0.2.11');
  await create.click();
  await expect(zoneCard(page).getByRole('button', { name: 'Add record', exact: true })).toBeDisabled();
  await expect(zoneCard(page).locator('[data-list-row]', { hasText: 'outside' }).getByRole('button')).toBeDisabled();
  finish();
  await expect(panel).toContainText('Created the A record');
  expect(sent.at(-1)).toMatchObject({ dry: false, account: 'mock/-', zone_id: ZONES[0].id, value: '192.0.2.11' });
});

test('network offers the next free address before reserving it', async ({ page }) => {
  await allowMockChanges(page);
  const sent: object[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/selfservice/allocate', async route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (!body.dry) await pending;
    return fulfillJson(route, { ok: true, addresses: [{ address: '10.0.0.20' }], account: 'mock/-' });
  });
  await network(page, { subnets: SUBNETS.length, subnetsUnused: 2 });
  await table(page).getByLabel('Filter networks').fill('10.0.');
  const nets = page.locator('.quick-nets');
  const networkRow = nets.locator('tr[data-list-row]').filter({ hasText: '10.0.0.0' }).last();
  await networkRow.click();
  await nets.getByRole('button', { name: 'Reserve an IP' }).click();
  const panel = page.locator('.inline-change');
  await expect(panel).toContainText('10.0.0.20 offered');
  expect(sent).toEqual([{ dry: true, subnet_id: 's1', count: 1 }]);
  const other = nets.locator('tr[data-list-row]', { hasText: '10.0.1.0' }).getByRole('button');
  await expect(other).toBeEnabled();
  await panel.getByRole('button', { name: 'Reserve', exact: true }).click();
  // Keep the target on screen while the write is pending.
  await expect(other).toBeDisabled();
  await expect(nets.getByLabel('Filter networks')).toBeDisabled();
  await expect(nets.getByLabel('Group by')).toBeDisabled();
  finish();
  await expect(panel).toContainText('Reserved 10.0.0.20');
  expect(sent[1]).toMatchObject({ dry: false, account: 'mock/-', subnet_id: 's1', count: 1 });
});
