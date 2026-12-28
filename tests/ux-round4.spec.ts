import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { dataPayload, FIXED_NOW, HOST_TRIAGE, installBaselineWorld } from './page-fixtures';

// UX round 4: the blind usability fixes. The numbers in the names are the items
// in that round's list. Every answer is made up; nothing here writes.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const ZONE = { id: 'dns/auth_zone/z9', fqdn: 'aws.private.', view: 'dns/view/v1', view_name: 'Internal DNS', primary_type: 'cloud', disabled: false, ttl: 900, neg_ttl: 86400, issues: ['High Neg-TTL'] };

async function zonePage(page: Page) {
  await installBaselineWorld(page);
  await page.route('**/api/item/zone?*', (r) => json(r, { availability: 'ok', offset: 0, rows: [ZONE] }));
  await page.goto('/#dossier?kind=zone&q=aws.private.&id=dns%2Fauth_zone%2Fz9');
  return page.locator('[data-item-page="zone"]');
}

test('2: a zone page is its records: one line and a closed fold above them, and Add a DNS record as its one button', async ({ page }) => {
  const zone = await zonePage(page);
  const add = zone.getByRole('button', { name: 'Add a DNS record', exact: true });
  await expect(add).toHaveClass(/bg-accent/);
  await expect(zone.getByText('View records')).toHaveCount(0);
  await expect(zone.locator('[data-zone-line]')).toContainText('Internal DNS');
  const fold = zone.locator('[data-zone-settings]');
  await expect(fold).not.toHaveAttribute('open', '');
  await expect(zone.locator('[data-item-details]')).toBeHidden();
  const records = zone.getByRole('region', { name: 'Records', exact: true });
  await expect(records).toBeVisible();
  const y = async (l: typeof add) => (await l.boundingBox())!.y;
  expect(await y(fold)).toBeLessThan(await y(records));
  expect(await y(add)).toBeLessThan(await y(records));
});

test('11: a zone page has its name in the top bar, DNS lit in the menu, and a link back to the zone list filtered to it', async ({ page }) => {
  const zone = await zonePage(page);
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('aws.private.');
  await expect(page.getByRole('link', { name: 'DNS', exact: true })).toHaveAttribute('aria-current', 'page');
  const back = zone.locator('[data-item-back]');
  await expect(back).toHaveText('Back to DNS zones');
  await page.route('**/api/data*', r => json(r, { ...dataPayload(), zones: [ZONE] }));
  await back.click();
  await expect(page).toHaveURL(/#dns\?find=aws\.private$/);
  await expect(page.getByLabel('Filter zones')).toHaveValue('aws.private');
  await expect(page.locator('.quick-zones tr[data-list-row]').first()).toContainText('aws.private');
});

test('11: a server page lights Servers and links back to the server list filtered to it', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/host-triage*', (r) => json(r, HOST_TRIAGE));
  await page.route('**/api/item/server?*', (r) => json(r, { availability: 'ok', rows: [{ id: 'infra/host/triage-1', display_name: 'nios-x-dal-2', ip_address: '10.20.4.18', composite_status: 'online' }] }));
  await page.goto('/#dossier?kind=server&q=nios-x-dal-2');
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('nios-x-dal-2');
  await expect(page.getByRole('link', { name: 'Servers', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.locator('[data-item-back]').click();
  await expect(page).toHaveURL(/#infra\?find=nios-x-dal-2$/);
  await expect(page.getByLabel('Filter servers')).toHaveValue('nios-x-dal-2');
  await expect(page.locator('[data-server-list] tbody tr')).toHaveCount(1);
});

// ---- Security, Requests ----

type Event = { qname: string; event_time: string; severity: string; policy_action: string; device: string; network: string; feed_name: string; threat_indicator: string };
const at = (min: number) => new Date(FIXED_NOW.getTime() - min * 60_000).toISOString();
const ev = (qname: string, min: number, policy_action: string): Event =>
  ({ qname, event_time: at(min), severity: 'HIGH', policy_action, device: `device-${min}`, network: 'Office network', feed_name: 'baseline-feed', threat_indicator: qname });
const EVENTS = [ev('blocked-one.example.', 1, 'BLOCK'), ev('logged-one.example.', 2, 'LOG'), ev('blocked-two.example.', 3, 'BLOCK')];
const hub = (events: Event[], more: object = {}) => ({ availability: 'ok', complete: true, truncated: false, total: events.length, counted: events.length, returned: events.length, events,
  blocked: events.filter((e) => e.policy_action === 'BLOCK').length, logged: events.filter((e) => e.policy_action === 'LOG').length,
  counts: { critical: 0, high: events.length, medium: 0, low: 0 }, ...more });
const secList = (page: Page) => page.locator('[data-sec-list]');
const secNames = (page: Page) => secList(page).locator('tr[data-sec-row] td:first-child');

async function security(page: Page, body: unknown = hub(EVENTS)) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  await page.route('**/api/hub/security*', (r) => json(r, body));
  await page.goto('/#security');
  await expect(secNames(page).first()).toBeVisible({ timeout: 20_000 });
}

test('3: a name opens its details in place, and Block stands apart from the lookups', async ({ page }) => {
  await security(page);
  await secList(page).getByRole('button', { name: 'logged-one.example.', exact: true }).click();
  await expect(page).toHaveURL(/#security$/);
  const detail = secList(page).getByRole('region', { name: 'logged-one.example. details' });
  await expect(detail).toBeVisible();
  const actions = detail.locator('.sec-actions > *');
  // Seen and the lookups first, then Block on its own, last.
  await expect(actions.last()).toHaveAttribute('data-sec-change', '');
  await expect(actions.last().getByRole('button', { name: /^Block / })).toBeVisible();
  await expect(detail.locator('.sec-actions [data-sec-change] a')).toHaveCount(0);
  // Pressing the name again closes it.
  await secList(page).getByRole('button', { name: 'logged-one.example.', exact: true }).click();
  await expect(detail).toHaveCount(0);
});

test('8: Blocked and Logged can be listed on their own, and typing blocked finds the blocked ones', async ({ page }) => {
  // blocked-one was blocked once and logged once.
  await security(page, hub([...EVENTS, ev('blocked-one.example.', 4, 'LOG')]));
  const response = secList(page).getByRole('group', { name: 'Response' });
  await expect(response.getByRole('button')).toHaveText(['All', 'Blocked (2)', 'Logged (2)']);
  await secList(page).getByLabel('Filter names or devices').fill('blocked');
  await expect(response.getByRole('button')).toHaveText(['All', 'Blocked', 'Logged']);
  await expect(secNames(page)).toHaveText(['blocked-one.example.', 'blocked-two.example.']);
  await secList(page).getByLabel('Filter names or devices').fill('');
  await response.getByRole('button', { name: 'Logged (2)', exact: true }).click();
  await expect(secNames(page)).toHaveText(['logged-one.example.', 'blocked-one.example.']);
  // Logged only picks requests: the name with both shows its logged one alone, in its row and its details.
  const both = secList(page).locator('tr[data-sec-row="blocked-one.example."]');
  await expect(both.locator('td').nth(2)).toHaveText('Logged');
  await expect(both.locator('td').nth(3)).toHaveText('1 request');
  await secList(page).getByRole('button', { name: 'blocked-one.example.', exact: true }).click();
  const detail = secList(page).getByRole('region', { name: 'blocked-one.example. details' });
  await expect(detail.locator('[data-response]')).toHaveAttribute('data-response', 'Logged');
  await expect(detail).not.toContainText('Other requests for this name');
  await response.getByRole('button', { name: 'All', exact: true }).click();
  await expect(secNames(page)).toHaveCount(3);
  await expect(both.locator('td').nth(3)).toHaveText('2 requests');
});

test('8: on a busy hour the filter box says how many events it looks through', async ({ page }) => {
  await security(page, hub(EVENTS, { truncated: true, counted: 5000, total: 5000 }));
  await expect(secList(page).getByLabel('Filter names or devices')).toHaveAttribute('placeholder', 'Filter the newest 5,000 events');
});

// ---- History ----

const agoIso = (ms: number) => new Date(Date.now() - ms).toISOString();
const row = (over: object) => ({ id: 'x', ts: agoIso(60_000), user: 'provider_id.discovery', who_kind: 'service', who_role: 'Cloud Discovery', action: 'UPDATE', resource: 'subnet', resource_name: '', resource_id: '', resource_desc: '', result: 'success', ...over });
const UUID = '2f34e1ed-e8cb-4a1b-9c2d-0123456789ab';

async function history(page: Page) {
  await installBaselineWorld(page);
  const automatic = Array.from({ length: 30 }, (_, i) => row({ id: `a${i}`, ts: agoIso((i + 1) * 60_000), resource_name: `net-${i}` }));
  const people = [
    row({ id: 'p1', ts: agoIso(5 * 3_600_000), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice', resource_path: `/api/atcep/v1/roaming_devices/${UUID}` }),
    row({ id: 'p2', ts: agoIso(6 * 3_600_000), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice' }),
  ];
  await page.route('**/api/csp-audit*', (route) => route.request().url().includes('kind=people')
    ? json(route, { count: people.length, rows: people, status: 'ok', truncated: false })
    : json(route, { count: automatic.length, rows: automatic, status: 'ok', truncated: true }));
  await page.goto('/#history');
}

test('5: the automated tally says the time it covers, and the people read leads the table', async ({ page }) => {
  await history(page);
  await expect(page.locator('[data-changes-automated]')).toHaveText(/^30 of the 30 changes since (yesterday )?\d{1,2}:\d\d\s?[AP]M are automated$/);
  await expect(page.locator('[data-changes-people-pick]')).toHaveCount(0);
  await expect(page.locator('[data-changes-window]')).toBeVisible();
  await expect(page.locator('[data-changes-cap]')).toBeVisible();
  const table = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(table.locator('th[scope="row"]')).toHaveText(['pat@example.com', 'pat@example.com']);
  await expect(table).not.toContainText('net-');
  const group = table.locator('[data-changes-group] h2 button');
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await group.press('Enter');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(table).toContainText('net-0');
  await expect(table.locator('[data-changes-group] .chg-row')).toHaveCount(12);
  await group.press('Space');
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(table).not.toContainText('net-0');
});

test("6: a roaming device change with no item ID offers the ID from its address, else the audit entry's", async ({ page }) => {
  await history(page);
  const people = page.locator('[data-changes-people-list]');
  await expect(people.locator('[data-item-id]')).toHaveAttribute('data-item-id', UUID);
  await expect(people.locator('[data-item-id]')).toHaveText('Copy ID');
  await expect(people.locator('[data-audit-id]')).toHaveAttribute('data-audit-id', 'p2');
  await expect(people.locator('[data-audit-id]')).toHaveText('Copy audit ID');
  await expect(people).not.toContainText(UUID);
});

// ---- Addresses ----

test('12: the network count says only what the filter matches, and no total it does not know', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#network');
  const bar = page.locator('.net-bar');
  await expect(bar).toContainText('3 networks in');
  // 10.20.0.0/24 is 85% full: the 98% one is outside the filter, so it is not counted.
  await page.getByLabel('Filter networks').fill('10.20.0.0');
  await expect(bar).toContainText(/1 networks? in 1/);
  await expect(page.locator('.quick-nets tr[data-list-row] [data-state="crit"]')).toHaveCount(0);
  await expect(bar).not.toContainText('nearly full');
  // With no total in the answer, the count does not make one up from what was read.
  const data = dataPayload();
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...data, _totals: { ...data._totals, subnets: undefined } } }));
  await page.reload();
  await page.getByLabel('Filter networks').fill('10.20.0.0');
  await expect(bar).toContainText(/1 networks? in 1/);
  await expect(page.locator('[data-net-partial]')).toContainText('How many there are in all is not known');
});

// ---- Risky names ----

test('7: the risk tag wraps inside its own column and never covers the record count', async ({ page }) => {
  await installBaselineWorld(page);
  const place = { id: 'a1', platform: 'uddi', grid: '', view: 'Internal', zone: 'corp.example', type: 'CNAME', value: 'mail.corp.example' };
  const names = ['autodiscover', 'tftp', 'wpad'].map((name) => ({ name, rows: [3], risk: 'Critical', usedBy: `${name} is looked up by devices`, mitigation: 'A', policy: { status: 'unchecked' }, records: { status: 'found', places: [place] } }));
  const dns = { ok: true, checked_at: '2026-12-05T12:00:00Z', workbook_rows: 3, distinct_names: 3, zones_checked: 1, reverse_zones: 0, errors: [], grids: [], wildcards: [], names };
  await page.route('**/api/protected-names/comparison**', (r) => json(r, r.request().url().includes('/dhcp') ? { ok: true, errors: [], names: {} } : dns));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#protected-names');
  const facts = page.locator('.ev-row .pn-facts').first();
  await expect(facts.locator('.ev-tag')).toHaveText('Critical if misdirected');
  const tag = (await facts.locator('.ev-tag').boundingBox())!;
  const records = (await facts.locator('> span').nth(1).boundingBox())!;
  expect(tag.x + tag.width).toBeLessThanOrEqual(records.x);
});

// ---- Search result ----

test('10: the Checked line keeps its place while a source is still being read', async ({ page }) => {
  await installBaselineWorld(page);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/dossier?*', async (r) => { await held; await r.fulfill({ json: { availability: 'ok', rows: [] } }).catch(() => {}); });
  await page.goto('/#dossier?q=10.1.2.3');
  const line = page.locator('.sr-main [data-checked]');
  await expect(line).toHaveText('Checking…');
  const before = (await line.boundingBox())!;
  release();
  await expect(line).toHaveText(/^Checked /);
  const after = (await line.boundingBox())!;
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
});

// ---- Monthly report ----

test('15: the monthly report leads with its figures; how long it took sits under them', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#value');
  const facts = page.locator('[data-report-facts]');
  const security = page.locator('[data-panel-id="value-security"]');
  await expect(facts).toContainText('Took', { timeout: 20_000 });
  const f = (await facts.boundingBox())!;
  const s = (await security.boundingBox())!;
  expect(f.y).toBeGreaterThan(s.y + s.height - 1);
  // A part that could not be read is still said above the figures.
  const missing = page.locator('[data-report-missing]');
  if (await missing.count()) expect((await missing.boundingBox())!.y).toBeLessThan(s.y);
});
