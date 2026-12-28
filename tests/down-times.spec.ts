import { test, expect } from './fixtures';
import { FIXED_NOW, HOST_TRIAGE, dataPayload, installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';

// How long things have been offline or affected (the owner's pick, 2026-12-28):
// a column of its own on Servers, longest first, and a bold duration with its
// start under it on each Overview line. Only true times: Infoblox's own say
// "since", and what Bloxsmith noticed says "first seen".
const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const HOUR = 3600, DAY = 24 * HOUR;
const ago = (s: number) => new Date(FIXED_NOW.getTime() - s * 1000).toISOString();
const NAMES: [string, string, number?][] = [
  ['hq-ns1', 'online'], ['store-117', 'offline', 42 * 60], ['hq-ns2', 'online'], ['lab-ns1', 'offline'],
  ['branch-dns-04', 'offline', 96 * DAY], ['dc1-ns1', 'online'], ['dc2-dhcp-01', 'offline', 3 * DAY],
];
const HOSTS = NAMES.map(([name, status, gone], i) => ({ ...HOST_TRIAGE.rows[0], id: `infra/host/t-${i}`, name, status, ophid: String(i + 1).padStart(32, 'a'), location: '', ip: `10.40.0.${i + 1}`, ...(gone && { offline_since: ago(gone) }) }));
const list = (page: Page) => page.locator('[data-server-list]');
const names = (page: Page) => list(page).locator('tbody tr td:first-child');
const heads = (page: Page) => list(page).locator('thead th');
const gone = (page: Page, name: string) => list(page).locator('tr', { hasText: name }).locator('td').nth(2);
const line = (page: Page, key: string) => page.locator(`[data-problem="${key}"]`);
const SINCE = /^since \w{3} \d{1,2}, (\d{4}, )?\d{1,2}:\d\d [AP]M$/;

async function world(page: Page, hosts: object[]) {
  await installBaselineWorld(page);
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, total: hosts.length, rows: hosts }));
  await page.route('**/api/host-metrics*', (r) => json(r, { availability: 'ok', metrics: [{ host: 't-2', host_name: 'hq-ns2', metric_name: 'host_memory', avg_value: 85 }] }));
  await page.route('**/api/hub/health*', (r) => json(r, []));
}

test('Servers: the longest offline first, each with its start, and one without a time says so', async ({ page }) => {
  await world(page, HOSTS);
  await page.goto('/#infra');
  await expect(heads(page)).toHaveText(['Server', 'State', /^Offline for/, 'IP']);
  await expect(list(page).getByRole('columnheader', { name: 'Offline for' })).toHaveAttribute('aria-sort', 'descending');
  await expect(names(page)).toHaveText(['branch-dns-04', 'dc2-dhcp-01', 'store-117', 'lab-ns1', 'hq-ns2', 'dc1-ns1', 'hq-ns1']);
  await expect(list(page).locator('[data-server-count]')).toHaveText('7 servers · 4 offline · 1 with a warning');
  await expect(list(page).locator('tr', { hasText: 'branch-dns-04' }).locator('td').nth(1)).toHaveText('Offline');
  await expect(gone(page, 'branch-dns-04')).toContainText('96 days');
  await expect(gone(page, 'branch-dns-04').locator('small')).toHaveText(SINCE);
  await expect(gone(page, 'dc2-dhcp-01')).toContainText('3 days');
  await expect(gone(page, 'store-117')).toContainText('42 min');
  await expect(gone(page, 'lab-ns1')).toContainText('Not known');
  await expect(gone(page, 'lab-ns1').locator('small')).toHaveText('Infoblox gave no time');
  for (const fine of ['hq-ns1', 'hq-ns2', 'dc1-ns1']) await expect(gone(page, fine)).toHaveText('');
  // The start sits under the duration, smaller.
  const [long, small] = await gone(page, 'branch-dns-04').evaluate((td) => {
    const r = document.createRange(); r.selectNodeContents(td.firstChild!);
    return [r.getBoundingClientRect().bottom, td.querySelector('small')!.getBoundingClientRect().top];
  });
  expect(small).toBeGreaterThanOrEqual(long - 2);
  // The other way round, the shortest first and the rest still after.
  await list(page).getByRole('button', { name: 'Offline for' }).click();
  await expect(names(page)).toHaveText(['store-117', 'dc2-dhcp-01', 'branch-dns-04', 'lab-ns1', 'hq-ns2', 'dc1-ns1', 'hq-ns1']);
});

test('Servers: the times move on with the page left open', async ({ page }) => {
  await world(page, HOSTS);
  await page.goto('/#infra');
  await expect(gone(page, 'store-117')).toContainText('42 min');
  // The next draw is the header clock's, within 15 seconds; the page reads again after 30.
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 5 * 60 * 1000));
  await expect(gone(page, 'store-117')).toContainText('47 min', { timeout: 20_000 });
});

test('Servers: no column when every server is fine', async ({ page }) => {
  await world(page, HOSTS.filter((h) => h.status === 'online'));
  await page.goto('/#infra');
  await expect(names(page)).toHaveText(['hq-ns2', 'dc1-ns1', 'hq-ns1']);
  await expect(heads(page)).toHaveText(['Server', 'State', 'IP']);
});

test("a server's own page says how long it has been offline", async ({ page }) => {
  await installBaselineWorld(page);
  let since: string | undefined = ago(96 * DAY);
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ id: 'infra/host/t-4', display_name: 'branch-dns-04', ip_address: '10.40.0.5', composite_status: 'offline', offline_since: since }] }));
  const fact = page.locator('[data-server-facts] div', { has: page.locator('dt', { hasText: /^Offline for$/ }) }).locator('dd');
  await page.goto('/#dossier?kind=server&q=branch-dns-04');
  await expect(fact).toHaveText(/^96 days, since /);
  since = undefined;
  await page.reload();
  await expect(fact).toHaveText('Not known. Infoblox gave no time');
});

async function overview(page: Page) {
  await installBaselineWorld(page);
  const base = dataPayload();
  await page.route('**/api/data*', (r) => json(r, { ...structuredClone(base), hosts: HOSTS, _totals: { ...base._totals, hosts: HOSTS.length } }));
  await page.route('**/api/hub/security*', (r) => json(r, { events: [{ event_time: ago(40 * 60), severity: 'high', qname: 'bad.example' }, { event_time: ago(5 * 60), severity: 'critical', qname: 'bad.example' }], counts: { critical: 1, high: 1 }, counted: 2, blocked: 2, severe_since: ago(40 * 60), complete: true, truncated: false, availability: 'ok' }));
  await page.route('**/api/csp/asset-connectors*', (r) => json(r, { status: 'ok', connectors: [
    { name: 'azure-prod', state: 'failing', first_seen: FIXED_NOW.getTime() / 1000 - 10 * DAY }, { name: 'dns-lab', state: 'failing', first_seen: FIXED_NOW.getTime() / 1000 - 2 * DAY },
  ] }));
}

test('Overview: each line has its duration over where it comes from, in one column', async ({ page }) => {
  await overview(page);
  await page.goto('/#overview');
  const servers = line(page, 'servers-offline');
  await expect(servers.locator('strong')).toHaveText('4 servers are offline', { timeout: 20_000 });
  await expect(servers).toContainText('branch-dns-04, dc2-dhcp-01, store-117, lab-ns1');
  await expect(servers.locator('a')).toHaveAttribute('href', '#infra?status=offline');
  await expect(servers.locator('.ov-go')).toHaveText('Open servers');
  await expect(servers.locator('[data-age] b')).toHaveText('96 days');
  await expect(servers.locator('[data-age] small')).toHaveText(/^longest known, since \w{3} \d{1,2}(, \d{4})?$/);
  // Separate events are not one long problem: a time, and no duration.
  await expect(line(page, 'security').locator('[data-age]')).toHaveText(/^oldest \d{1,2}:\d\d [AP]M$/);
  await expect(line(page, 'device-syncs').locator('[data-age] b')).toHaveText('10 days');
  await expect(line(page, 'device-syncs').locator('[data-age] small')).toHaveText(/^first seen \w{3} \d{1,2}(, \d{4})?$/);
  // One column: every time ends at the same place, bold over smaller.
  const ends = await page.locator('[data-problem] [data-age]:has(small)').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().right)));
  expect(ends.length).toBeGreaterThan(1);
  expect(new Set(ends).size).toBe(1);
  expect(await servers.locator('[data-age] b').evaluate((b) => [Number(getComputedStyle(b).fontWeight), b.getBoundingClientRect().bottom <= b.nextElementSibling!.getBoundingClientRect().top + 2])).toEqual([600, true]);
});

test('Overview at phone width: the times stay inside the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await overview(page);
  await page.goto('/#overview');
  await expect(line(page, 'servers-offline').locator('[data-age] b')).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // The words keep the width; the time is under them.
  expect(await line(page, 'servers-offline').locator('strong').evaluate((e) => e.parentElement!.clientWidth)).toBeGreaterThan(150);
});

test('the other pages say it in the same words, and only where there is a time', async ({ page }) => {
  await installBaselineWorld(page);
  const seen = FIXED_NOW.getTime() / 1000 - 10 * DAY;
  const words = /10 days, first seen Dec 22, 2025/;
  await page.route('**/api/csp/asset-connectors*', (r) => json(r, { availability: 'ok', truncated: false, counts: { failing: 1, ok: 1 }, connectors: [
    { name: 'azure-prod', type: 'Microsoft Azure', state: 'failing', word: 'Failing', first_seen: seen, message: 'Access denied.' },
    { name: 'aws-prod', type: 'Amazon Web Services', state: 'ok', word: 'Working', message: '' }] }));
  await page.route('**/api/best-practices*', (r) => json(r, { first_seen: { 'hosts-down': seen }, checks: [
    { id: 'hosts-down', severity: 'high', status: 'problem', title: '1 server is offline', why: 'x', items: [{ name: 'branch-dns-04', detail: 'offline', offline_since: ago(96 * DAY) }] }] }));
  await page.route('**/api/hub/health*', (r) => json(r, [{ name: 'DNS', status: 'warn', statusLabel: '0 of 1 up', meta: '1 stopped', availability: 'ok', not_running: [{ name: 'DNS', state: 'stopped', host: 'hq-ns1', ip: '10.40.0.1', first_seen: seen }] }]));
  await page.route('**/api/item/network?*', (r) => json(r, { availability: 'ok', rows: [{ id: 'ipam/subnet/x', address: '10.20.1.0', cidr: 24, name: 'Branch Wi-Fi', utilization: { utilization: 79, total: 254, used: 201, free: 53 } }] }));
  let asked = 0;
  await page.route('**/api/incidents*', (r) => { asked++; return json(r, { signals: [{ category: 'subnet-utilization', severity: 'medium', entity_type: 'subnet', entity_id: 'ipam/subnet/x', entity_name: 'Branch Wi-Fi', message: 'Branch Wi-Fi at 79% utilization', detected_at: seen }], signals_total: 1, categories: [], _meta: {} }); });

  await page.goto('/#assets?tab=connections');
  await expect(page.locator('main')).toContainText(/Failing for 10 days, first seen Dec 22, 2025/, { timeout: 20_000 });
  await expect(page.locator('main')).not.toContainText('Working for');
  await page.goto('/#best-practices');
  await expect(page.locator('main')).toContainText(words);
  await expect(page.locator('main')).toContainText(/offline · 96 days, since Sep 27, 2025/);
  await page.goto('/#infra?service=DNS&status=down');
  await expect(page.locator('[data-services-down="DNS"]')).toContainText(words);
  await expect(page.locator('main')).toContainText('DNS');
  asked = 0;
  await page.goto('/#dossier?kind=network&q=10.20.1.0/24&id=ipam/subnet/x');
  await expect(page.locator('[data-item-details]')).toContainText('79% full');
  expect(asked).toBe(0); // a network's page does not read the whole list of incidents
  await page.goto('/#incidents');
  await expect(page.locator('main')).toContainText('10 days');
});
