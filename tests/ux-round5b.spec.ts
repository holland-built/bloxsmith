import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';

// UX round 5, ids 1, 2, 3, 5, 9, 10 and 11 of that round's list. Every answer is
// made up; nothing here writes. The page's day starts at midnight UTC.
test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (hours: number) => new Date(FIXED_NOW.getTime() - hours * 3_600_000).toISOString();
const change = (id: string, hours: number, over: object = {}) => ({ id, ts: ago(hours), user: 'pat@example.com', who_kind: 'person', who_role: '', action: 'UPDATE', resource: 'roamingdevice',
  resource_name: '', resource_id: '', resource_desc: '', resource_path: '', result: 'success', ...over });
const read = (rows: object[], truncated = false) => ({ count: rows.length, rows, status: 'ok', truncated });

async function history(page: Page, all: object, people: object = all) {
  await installBaselineWorld(page);
  await page.clock.setFixedTime(FIXED_NOW);
  const asked: string[] = [];
  await page.route('**/api/csp-audit*', (r) => { asked.push(r.request().url()); return json(r, r.request().url().includes('kind=people') ? people : all); });
  await page.goto('/#history');
  await expect(table(page)).toBeVisible({ timeout: 20_000 });
  return asked;
}
const table = (page: Page) => page.getByRole('table', { name: 'All changes, by kind of item' });
const day = (page: Page, name: string) => page.getByRole('group', { name: 'Which changes' }).getByRole('button', { name, exact: true });

test('1: a change whose item was not recorded says so, and opens everything the Portal recorded', async ({ page }) => {
  await history(page, read([change('audit-1', 1), change('audit-2', 2)]));
  const row = table(page).locator('tr.chg-row').first();
  await expect(row).toContainText('Changed Roaming device');
  await expect(row).toContainText('Identity not recorded · Copy audit ID');
  const open = row.getByRole('button', { name: 'Changed Roaming device' });
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  const facts = table(page).locator('[data-change-facts]');
  await expect(facts).toHaveCount(1);
  await expect(facts).toContainText('Identity not recorded: Infoblox gave no name or ID');
  await expect(facts).toContainText('UPDATE roamingdevice');
  await expect(facts).toContainText('Jan 1, 2026, 11:00:00 AM UTC');
  // The audit ID in full, to copy.
  await expect(facts.locator('div', { hasText: 'Audit ID' }).last()).toContainText('audit-1');
  await expect(facts.getByRole('button', { name: "Copy the audit entry's ID, audit-1" })).toBeVisible();
  // The row itself closes it again, and its links do not.
  await row.locator('td').last().click();
  await expect(facts).toHaveCount(0);
});

test('5: Today lists only changes since local midnight, from the reads already made', async ({ page }) => {
  const asked = await history(page, read([change('t1', 1), change('t2', 11.5), change('y1', 12.5, { action: 'DELETE' })]));
  await expect(table(page).locator('th[scope="row"]')).toHaveCount(3);
  const before = asked.length;
  await day(page, 'Today').click();
  await expect(page).toHaveURL(/#history\?day=today$/);
  await expect(day(page, 'Today')).toHaveAttribute('aria-pressed', 'true');
  await expect(table(page).locator('th[scope="row"]')).toHaveCount(2);
  // The totals are today's too: yesterday's deletion is not counted.
  await expect(page.locator('[data-changes-cell="deletions"]')).toHaveAttribute('data-state', 'none');
  await expect(page.locator('[data-changes-cell="deletions"]')).toContainText('of 2 by people today');
  await expect(page.locator('[data-changes-people-list] .chg-row')).toHaveCount(2);
  expect(asked.length).toBe(before);
  await day(page, 'Last 24 hours').click();
  await expect(table(page).locator('th[scope="row"]')).toHaveCount(3);
  expect(asked.length).toBe(before);
});

test('5: a cut-off read is whole for Today when it goes back past midnight, and says partial when it does not', async ({ page }) => {
  await history(page, read([change('t1', 1), change('y1', 13)], true));
  await expect(day(page, 'Last 24 hours (partial)')).toBeVisible();
  await day(page, 'Today').click();
  await expect(day(page, 'Today')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  await expect(page.locator('[data-changes-cap]')).toHaveCount(0);

  await page.unroute('**/api/csp-audit*');
  await page.route('**/api/csp-audit*', (r) => json(r, read([change('t1', 1), change('t2', 3)], true)));
  await page.reload();
  await expect(day(page, 'Today (partial)')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-window]')).toHaveText('Newest 2, back to 9:00 AM (partial)');
  await expect(page.locator('[data-changes-cell="deletions"]')).toHaveAttribute('data-state', 'unknown');
});

test('5: Today merges people from both reads and keeps their own coverage', async ({ page }) => {
  const newer = change('recent', 1, { user: 'test.operator@example.com', action: 'DELETE' });
  const older = change('earlier', 3);
  const previous = change('previous', 13);
  await history(page, read([newer, older], true), read([older, previous], true));
  await day(page, 'Today').click();
  const people = table(page).locator('[data-changes-people-list]');
  await expect(people.locator('th[scope="row"]')).toHaveText(['test.operator@example.com', 'pat@example.com']);
  await expect(people.locator('h2 + span')).toHaveText('2 · 1 deleted');
  await expect(page.locator('[data-changes-cell="deletions"] .ov-num')).toHaveText('1');
  await expect(day(page, 'Today (partial)')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-cap]')).toBeVisible();
  await expect(page.locator('[data-changes-people-cap]')).toHaveCount(0);
});

test('5: Today says nothing changed only when the read covers it', async ({ page }) => {
  await history(page, read([change('y1', 13)]));
  await day(page, 'Today').click();
  await expect(page.getByText('Nothing changed today, as of 12:00 PM.')).toBeVisible();
});

test('5: a read from before midnight never says nothing changed today; it says when it was read and offers Refresh', async ({ page }) => {
  // Automatic refresh off, so nothing replaces that read by itself.
  await page.addInitScript(() => localStorage.setItem('refreshEvery', 'off'));
  await installBaselineWorld(page);
  await page.clock.install({ time: Date.parse('2026-01-01T23:50:00Z') });
  await page.route('**/api/csp-audit*', (r) => json(r, read([change('y1', -3)])));
  await page.goto('/#history');
  await expect(table(page)).toBeVisible({ timeout: 20_000 });
  await page.clock.runFor(20 * 60_000); // 12:10 AM the next day
  await day(page, 'Today').click();
  const note = page.locator('[data-changes-before-today]');
  await expect(note).toHaveText('Changes not read since midnight. Last read Jan 1, 2026, 11:50 PM. Refresh');
  await expect(page.getByText(/Nothing changed today/)).toHaveCount(0);
  await expect(page.locator('[data-changes-cell]')).toHaveCount(0);
  // The same answer again, now read today, is one that can say it.
  await note.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Nothing changed today, as of 12:10 AM.')).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('5: a read sent before midnight that answers after it never says nothing changed today', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('refreshEvery', 'off'));
  await installBaselineWorld(page);
  await page.clock.install({ time: Date.parse('2026-01-01T23:59:58Z') });
  const waiting: Array<() => void> = [];
  await page.route('**/api/csp-audit*', async (r) => {
    await new Promise<void>((go) => waiting.push(go));
    await json(r, read([change('y1', -3)]));
  });
  await page.goto('/#history');
  await expect.poll(() => waiting.length).toBeGreaterThanOrEqual(2);
  await page.clock.runFor(5_000); // 12:00:03 AM or later, the next day
  waiting.forEach((go) => go());
  await day(page, 'Today').click();
  await expect(page.locator('[data-changes-before-today]')).toContainText('Changes not read since midnight.');
  await expect(page.getByText(/Nothing changed today/)).toHaveCount(0);
});

test('5: a people read that repeats a change does not claim an exact count', async ({ page }) => {
  await history(page, read([change('a', 1), change('b', 2)]), read([change('a', 1), change('a', 1), change('b', 2)]));
  await expect(page.locator('[data-changes-people-list]')).toContainText('Changes by people2+');
  await expect(page.locator('[data-changes-people-list] .chg-row')).toHaveCount(2);
});

test('1: open details close when a new read replaces a record that has no ID', async ({ page }) => {
  await history(page, read([change('', 2, { action: 'UPDATE' }), change('kept', 3)]));
  await page.unroute('**/api/csp-audit*');
  await page.route('**/api/csp-audit*', (r) => json(r, read([change('', 1, { action: 'DELETE' }), change('', 2, { action: 'UPDATE' }), change('kept', 3)])));
  const rows = table(page).locator('tr.chg-row');
  await rows.nth(0).locator('.chg-open').click();
  await rows.nth(1).locator('.chg-open').click();
  await expect(table(page).locator('[data-change-facts]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(rows).toHaveCount(3);
  // The one with an ID is still the same record, and stays open.
  await expect(table(page).locator('[data-change-facts]')).toHaveCount(1);
  await expect(table(page).locator('[data-change-facts]')).toContainText('kept');
});

test('2: a failing device sync shows before the fold, and the grouped zones stay on screen in two columns', async ({ page }) => {
  await installBaselineWorld(page);
  await page.clock.setFixedTime(FIXED_NOW);
  const base = dataPayload();
  const zones = Array.from({ length: 10 }, (_, i) => ({ ...base.zones[0], id: `dns/auth_zone/g${i}`, fqdn: `z${i}.example.`, issues: ['High Neg-TTL'] }));
  await page.route('**/api/data*', (r) => json(r, { ...base, zones }));
  await page.route('**/api/csp/asset-connectors*', (r) => json(r, { availability: 'ok', truncated: false, connectors: [{ id: 'c1', name: 'Lab sync', state: 'failing' }, { id: 'c2', name: 'Branch sync', state: 'failing' }] }));
  await page.goto('/#overview');
  const syncs = page.locator('[data-problem="device-syncs"]');
  await expect(syncs).toContainText('2 connections', { timeout: 20_000 });
  await expect(syncs).toContainText('Device syncs are failing');
  const group = page.locator('[data-problem="zones:High Neg-TTL"]');
  await group.locator('th button').click();
  await expect(group.locator('li')).toHaveCount(3);
  await group.getByRole('button', { name: 'and 7 more' }).click();
  await expect(group.locator('li a')).toHaveCount(10);
});

test('2: a partly working sync is listed, never All clear', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp/asset-connectors*', (r) => json(r, { availability: 'ok', truncated: false, connectors: [{ id: 'c1', name: 'Lab sync', state: 'partial' }] }));
  await page.goto('/#overview');
  await expect(page.locator('[data-problem="device-syncs"]')).toContainText('Device sync is partly working', { timeout: 20_000 });
});

// ---- Security, Requests ----

const ev = (qname: string, min: number, policy_action = 'BLOCK') => ({ qname, event_time: ago(min / 60), severity: 'HIGH', policy_action, device: 'laptop-a', network: 'Office', feed_name: 'feed', threat_indicator: qname });
const NEWEST = Array.from({ length: 50 }, (_, i) => ev(`new-${i}.example.`, i / 10));
const OLDER = [...NEWEST, ev('older.example.', 40), ev('older-logged.example.', 41, 'LOG')];
const hub = (events: object[]) => ({ availability: 'ok', complete: false, truncated: true, counted: 52, returned: events.length, events, blocked: 51, logged: 1, counts: { critical: 0, high: 52, medium: 0, low: 0 } });
const list = (page: Page) => page.locator('[data-sec-list]');
const names = (page: Page) => list(page).locator('tr[data-sec-row] td:first-child');

async function security(page: Page, rest: (r: Route) => unknown) {
  await installBaselineWorld(page);
  await page.clock.setFixedTime(FIXED_NOW);
  const asked: string[] = [];
  await page.route('**/api/hub/security*', (r) => {
    const all = r.request().url().includes('list=all');
    if (all) asked.push(r.request().url());
    return all ? rest(r) : json(r, hub(NEWEST));
  });
  await page.goto('/#security');
  await expect(names(page).first()).toBeVisible({ timeout: 20_000 });
  return asked;
}

test('3: a filter looks through every event counted, with one more read', async ({ page }) => {
  const asked = await security(page, (r) => json(r, hub(OLDER)));
  expect(asked).toHaveLength(0);
  const response = list(page).getByRole('group', { name: 'Response' });
  await expect(response.getByRole('button')).toHaveText(['All', 'Blocked', 'Logged']);
  const box = list(page).getByLabel('Filter names or devices');
  await expect(box).toHaveAttribute('placeholder', 'Filter the newest 52 events');
  await box.pressSequentially('older');
  await expect(names(page)).toHaveText(['older.example.', 'older-logged.example.']);
  await expect(list(page).locator('[data-sec-searched]')).toHaveText('');
  // A response only an older event has can be picked too.
  await box.fill('');
  await response.getByRole('button', { name: /^Logged\b/ }).click();
  await expect(response.getByRole('button', { pressed: true })).toHaveText('Logged (1)');
  await expect(names(page)).toHaveText(['older-logged.example.']);
  expect(asked.length).toBeLessThanOrEqual(2);
});

test('3: when the rest cannot be read, an empty result says it covers only the newest events', async ({ page }) => {
  await security(page, (r) => json(r, { availability: 'error', reason: 'Test reason', events: [], counts: {} }));
  await list(page).getByLabel('Filter names or devices').fill('older');
  await expect(list(page)).toContainText('No names match “older” in the newest 50 events.');
  await expect(list(page).locator('[data-sec-searched]')).toHaveText('Searched only the newest 50 of 52 events. The rest could not be read.');
});

test('3: a filtered list from a good read is not called old when the short read fails', async ({ page }) => {
  await security(page, (r) => json(r, hub(OLDER)));
  await list(page).getByLabel('Filter names or devices').fill('older');
  await expect(names(page)).toHaveText(['older.example.', 'older-logged.example.']);
  await page.unroute('**/api/hub/security*');
  let failed = 0;
  await page.route('**/api/hub/security*', (r) => {
    if (r.request().url().includes('list=all')) return json(r, hub(OLDER));
    failed += 1;
    return json(r, { availability: 'error', reason: 'Test reason', events: [], counts: {} });
  });
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect.poll(() => failed).toBeGreaterThan(0);
  await expect(names(page)).toHaveText(['older.example.', 'older-logged.example.']);
  await expect(page.locator('[data-shared-read]')).toHaveCount(0);
  // The short list is on screen again once the filter goes, and says it is old.
  await list(page).getByLabel('Filter names or devices').fill('');
  await expect(page.locator('[data-shared-read="old"]')).toBeVisible();
});

// ---- Morning review, Risky names, Portal audit ----

test('9: Morning review shows each network with its prefix, and Used % puts the fullest first', async ({ page }) => {
  await installBaselineWorld(page);
  const base = dataPayload();
  const net = (id: string, addr: string, cidr: number, total: number, used: number, util: number) => ({ ...base.subnets[0], id, addr, cidr, total, used, util });
  const subnets = [net('a', '10.1.0.0', 28, 16, 4, 25), net('b', '10.2.0.0', 24, 256, 203, 79)];
  await page.route('**/api/data*', (r) => json(r, { ...base, subnets, _totals: { ...base._totals, subnets: 2, subnetsCrit: 0, subnetsWarn: 1 } }));
  await page.goto('/#daily');
  await expect(page.locator('[data-daily-tile="subnets"]')).toContainText('None ≥90% full', { timeout: 20_000 });
  const panel = page.locator('[data-panel-id="daily-top-capacity-risks"]');
  const cells = panel.locator('tbody tr td:first-child a');
  await expect(cells).toHaveText(['10.1.0.0/28', '10.2.0.0/24']);
  await panel.getByRole('button', { name: 'Used %' }).click();
  await expect(cells).toHaveText(['10.2.0.0/24', '10.1.0.0/28']);
  await expect(panel.getByRole('heading', { name: 'Fullest networks' })).toBeVisible();
  await panel.getByRole('button', { name: 'Used %' }).click();
  await expect(panel.getByRole('heading', { name: 'Emptiest networks' })).toBeVisible();
  // More networks than were read: the list speaks only for those.
  await page.unroute('**/api/data*');
  await page.route('**/api/data*', (r) => json(r, { ...base, subnets, _totals: { ...base._totals, subnets: 9000, subnetsCrit: 0, subnetsWarn: 1 } }));
  await page.reload();
  await expect(panel).toContainText('top 10 of the networks read', { timeout: 20_000 });
  await panel.getByRole('button', { name: 'Used %' }).click();
  await panel.getByRole('button', { name: 'Used %' }).click();
  await expect(panel.getByRole('heading', { name: 'Emptiest of the networks read' })).toBeVisible();
});

test('10: names with a record are ones to verify, with no red', async ({ page }) => {
  await installBaselineWorld(page);
  const entry = (name: string, status: string) => ({ name, rows: [2], risk: 'Critical', usedBy: 'Outlook', policy: { status: 'none' }, records: { status, places: status === 'found' ? [{ id: name, platform: 'uddi', view: 'default', zone: 'corp.example', type: 'A', value: '10.1.2.3' }] : [] } });
  await page.route('**/api/protected-names/comparison**', (r) => json(r, r.request().url().includes('/dhcp') ? { ok: true, errors: [], names: {} }
    : { ok: true, checked_at: ago(1), distinct_names: 2, zones_checked: 3, errors: [], grids: [], wildcards: [], names: [entry('autodiscover', 'found'), entry('isatap', 'none')] }));
  await page.goto('/#protected-names');
  const screen = page.getByRole('region', { name: 'Risky names on this account' });
  await expect(screen.locator('.pn-sum')).toHaveText('1 name to verify · 1 with a DNS record · 0 configured in DHCP · 1 clear', { timeout: 20_000 });
  const used = await screen.evaluate((el) => {
    const probe = document.createElement('i');
    el.append(probe);
    const read = (token: string) => { probe.style.color = `var(${token})`; return getComputedStyle(probe).color; };
    const red = [read('--color-crit'), read('--pill-crit-fg')];
    probe.remove();
    return [...el.querySelectorAll('.pn-sum, .pn-sum *, .ev-row *')].filter((n) => red.includes(getComputedStyle(n).color)).map((n) => n.textContent);
  });
  expect(used).toEqual([]);
});

test('11: the Portal audit shows the whole name of an automated account', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/csp-audit*', (r) => json(r, read([change('a1', 1, { user: 'provider_id.x', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin' })])));
  await page.goto('/#audit');
  await page.getByRole('tab', { name: 'Portal audit' }).click();
  const who = page.getByRole('button', { name: 'Cloud discovery (automatic)' });
  await expect(who).toBeVisible({ timeout: 20_000 });
  const clipped = await who.evaluate((el) => {
    const cell = el.closest('td')!.getBoundingClientRect(), box = el.closest('span')!;
    return box.scrollWidth > box.clientWidth + 1 || el.getBoundingClientRect().right > cell.right + 1;
  });
  expect(clipped).toBe(false);
});
