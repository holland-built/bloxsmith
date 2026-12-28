import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { next } from './pager';

test.use({ timezoneId: 'America/New_York', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const MANY = 620;
const at = (min: number) => new Date(FIXED_NOW.getTime() - min * 60_000).toISOString();
const two = (i: number) => String(i).padStart(3, '0');
const subnets = Array.from({ length: MANY }, (_, i) => ({ id: `ipam/subnet/m${i}`, addr: `10.${100 + Math.floor(i / 250)}.${i % 250}.0`, cidr: 24, name: `net-${two(i)}`, site: '–', total: 1000, used: 999 - i, util: Math.round((999 - i) / 10) }));
const zones = Array.from({ length: MANY }, (_, i) => ({ id: `dns/auth_zone/z${i}`, fqdn: `zone-${two(i)}.example.`, view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false }));
const events = Array.from({ length: MANY }, (_, i) => ({ qname: `name-${two(i)}.example`, event_time: at(i / 20), severity: 'HIGH', policy_action: 'BLOCK', device: `device-${i}`, network: 'Office network', feed_name: 'baseline-feed', threat_indicator: `seen-${i}` }));

async function world(page: Page) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installBaselineWorld(page);
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...structuredClone(dataPayload()), subnets, zones, _totals: { ...dataPayload()._totals, degraded: false, subnets: MANY, subnetsWarn: 300 } } }));
  await page.route('**/api/hub/security*', (r) => r.fulfill({ json: { availability: 'ok', complete: true, truncated: false, total: MANY, counted: MANY, returned: MANY, events, blocked: MANY, logged: 0, counts: { critical: 0, high: MANY, medium: 0, low: 0 } } }));
}

test('Networks searches all 5,000 rows, including collapsed groups, without paging', async ({ page }) => {
  await world(page);
  const large = Array.from({ length: 5000 }, (_, i) => ({
    ...subnets[0], id: 'ipam/subnet/large-' + i, name: 'office-' + i,
    addr: '10.' + Math.floor(i / 250) + '.' + i % 250 + '.0', used: i < 2 ? 500 : 490, util: i < 2 ? 50 : 49,
  }));
  const base = dataPayload();
  await page.route('**/api/data*', r => r.fulfill({ json: {
    ...base, subnets: large, _totals: { ...base._totals, subnets: large.length, subnetsWarn: 0, degraded: false },
  } }));
  await page.goto('/#network');
  const list = page.locator('.quick-nets');
  const rows = list.locator('tr[data-list-row]');
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  await expect(list.getByRole('button', { name: /Needs a look/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('button', { name: /^(Next|Previous)$/ })).toHaveCount(0);
  const filter = list.getByLabel('Filter networks');
  await filter.fill('office-4999');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('10.19.249.0/24');
  await page.reload();
  await expect(filter).toHaveValue('office-4999');
  await expect(rows).toHaveCount(1);
  await filter.fill('office-');
  await expect(list.getByRole('button', { name: 'Show 25 more' }).first()).toBeVisible();
  await expect(list.locator('.net-bar')).toContainText('5,000');
  const before = await rows.count();
  expect(before).toBeLessThanOrEqual(25);
  await list.getByRole('button', { name: 'Show 25 more' }).first().click();
  await expect(rows).toHaveCount(before + 25);
  await filter.fill('');
  await expect(rows).toHaveCount(2);
});

test('one group starts open, limits rows and returns focus after Escape', async ({ page }) => {
  await world(page);
  const base = dataPayload();
  const subnets = Array.from({ length: 5000 }, (_, i) => ({
    id: 'ipam/subnet/quiet-' + i, name: 'office-' + i, cidr: 24,
    addr: '10.' + Math.floor(i / 250) + '.' + i % 250 + '.0', used: 25, total: 254, util: 10,
  }));
  await page.route('**/api/data*', r => r.fulfill({ json: {
    ...base, subnets, _totals: { ...base._totals, subnets: subnets.length, subnetsWarn: 0, subnetsCrit: 0 },
  } }));
  await page.goto('/#network?group=use');
  const list = page.locator('.quick-nets');
  const group = list.getByRole('button', { name: 'Under 50%' });
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  const rows = list.locator('tr[data-list-row]');
  await expect(rows).toHaveCount(10);
  const row = rows.first().getByRole('button');
  await row.press('Enter');
  const close = list.getByRole('button', { name: 'Close details', exact: true });
  await expect(close).toHaveText('Close');
  await close.press('Escape');
  await expect(close).toHaveCount(0);
  await expect(row).toBeFocused();
  await group.click();
  await expect(rows).toHaveCount(0);
});

test('DNS searches all 5,000 zones and restores the selected match after Back and reload', async ({ page }) => {
  await world(page);
  const large = Array.from({ length: 5000 }, (_, i) => ({
    ...zones[0], id: 'dns/auth_zone/large-' + i, fqdn: 'site-' + i + '.corp.example.',
    issues: i < 6 ? ['TTL Too Low'] : [], anomaly: i < 6, ttl: i < 6 ? 30 : 3600,
  }));
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: large } }));
  await page.goto('/#dns');
  const list = page.locator('[data-panel-id="dns-zones"]');
  const rows = list.locator('tr[data-list-row]');
  const filter = list.getByLabel('Filter zones');
  await expect(list.locator('.zone-bar')).toContainText('5,000');
  await expect(rows).toHaveCount(3);
  await expect(list.getByRole('button', { name: /^(Next|Previous)$/ })).toHaveCount(0);
  await filter.fill('site-4999');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('site-4999.corp.example');
  await rows.getByRole('button').click();
  const details = list.locator('.group-details');
  await expect(details).toContainText('site-4999.corp.example');
  await page.evaluate(() => { window.location.hash = '#reports'; });
  await expect(list).toHaveCount(0);
  await page.goBack();
  await expect(details).toContainText('site-4999.corp.example');
  await page.reload();
  await expect(filter).toHaveValue('site-4999');
  await expect(rows).toHaveCount(1);
  await expect(details).toContainText('site-4999.corp.example');
  await filter.fill('site-49');
  const more = list.getByRole('button', { name: /^Show 25 more of 101$/ }).first();
  await expect(more).toBeVisible();
  const before = await rows.count();
  expect(before).toBeLessThan(111);
  await more.click();
  await expect(rows).toHaveCount(before + 25);
});

test('DNS drops the selected zone, filter and draft when accounts change', async ({ page }) => {
  await world(page);
  await page.goto('/#dns');
  const list = page.locator('[data-panel-id="dns-zones"]');
  const filter = list.getByLabel('Filter zones');
  await filter.fill('zone-619');
  await list.locator('tr[data-list-row]').getByRole('button').click();
  const row = list.locator('tr[data-list-row]').getByRole('button');
  await expect(list.locator('.group-details a', { hasText: 'See its records' })).toHaveCSS('font-weight', '600');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await row.press('Enter');
  await list.getByRole('button', { name: 'Add record' }).click();
  await list.getByRole('textbox', { name: 'Name', exact: true }).fill('first-account');
  await filter.fill('zone-618');
  await expect(list.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('first-account');
  await expect(filter).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: 'other-tenant' })));
  await expect(filter).toHaveValue('');
  await expect(list.locator('.inline-change')).toHaveCount(0);
  await expect(list.locator('.group-details')).toHaveCount(0);
  await expect(page).toHaveURL(/#dns$/);
});

for (const hash of ['#security', '#security?severity=high']) {
  test(`${hash} searches all 5,000 requests without rendering every device`, async ({ page }) => {
    await world(page);
    const requests = Array.from({ length: 5000 }, (_, i) => ({ ...events[0], device: 'device-' + i, qname: 'request-' + i + '.test' }));
    await page.route('**/api/hub/security*', r => r.fulfill({ json: {
      availability: 'ok', truncated: true, counted: requests.length, returned: requests.length, events: requests,
      blocked: requests.length, logged: 0, counts: { critical: 0, high: requests.length },
    } }));
    await page.goto('/' + hash);
    const list = page.locator('[data-sec-list]');
    const filter = list.getByLabel('Filter requests');
    const rows = list.locator('tr[data-list-row]');
    await expect(list.getByLabel('Group by')).toHaveValue('device');
    await expect(list.locator('.group-bar')).toContainText('5,000');
    await expect(next(list)).toHaveCount(0);
    await expect(rows).toHaveCount(0);
    await filter.fill('request-');
    await expect(rows).toHaveCount(25);
    await list.getByRole('button', { name: 'Show 25 more of 4,975 groups' }).click();
    await expect(rows).toHaveCount(25);
    await expect(list.getByRole('button', { name: 'device-49', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await filter.fill('device-4999');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('request-4999.test');
    await rows.getByRole('button').click();
    await expect(list.locator('aside')).toContainText('device-4999');
    await page.evaluate(() => { window.location.hash = '#reports'; });
    await expect(list).toHaveCount(0);
    await page.goBack();
    await expect(filter).toHaveValue('device-4999');
    await expect(list.locator('aside')).toContainText('request-4999.test');
    await page.reload();
    await expect(filter).toHaveValue('device-4999');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('request-4999.test');
  });
}

test('one device previews four threat lists with an aligned button for the rest', async ({ page }) => {
  await world(page);
  const requests = events.slice(0, 22).map((e, i) => ({ ...e, device: 'desk', feed_name: 'list-' + i }));
  await page.route('**/api/hub/security*', r => r.fulfill({ json: {
    availability: 'ok', complete: true, counted: 22, returned: 22, events: requests,
    blocked: 22, logged: 0, counts: { critical: 0, high: 22 },
  } }));
  await page.goto('/#security');
  const list = page.locator('[data-sec-list]');
  const children = list.getByRole('button', { name: /^Matched list-/ });
  await expect(children).toHaveCount(4);
  const more = list.getByRole('button', { name: 'Show 18 more threat lists' });
  await expect(more).toBeVisible();
  expect(Math.abs((await children.first().locator('..').locator('..').boundingBox())!.height - 41)).toBeLessThanOrEqual(0.5);
  const arrow = await children.first().locator('[aria-hidden]').boundingBox();
  expect((await more.boundingBox())!.x).toBeCloseTo(arrow!.x + arrow!.width, 0);
  await more.click();
  await expect(children).toHaveCount(22);
});
