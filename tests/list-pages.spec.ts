import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { everyPage, next, previous, range } from './pager';

// "Why is there infinite scrolling for things with lots of events" (the owner,
// 2026-12-28). A long list is pages of what fits one screen, so the pager stays
// put. The rows, the counts and the clamping are also pinned without a browser
// in ui/src/lib/evidenceRows.test.js. Every answer is made up.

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

const LISTS: { name: string; hash: string; list: string; row: string; filter: string; first: string; last: string; what: string; size?: number; under?: number }[] = [
  { name: 'Security', hash: '#security', list: '[data-sec-list]', row: 'tr[data-sec-row]', filter: 'Filter names or devices', first: 'name-000.example', last: 'name-619.example', what: 'names' },
  { name: "Security from Overview's Open events", hash: '#security?severity=high', list: '[data-sec-list]', row: 'tr[data-sec-row]', filter: 'Filter names or devices', first: 'name-000.example', last: 'name-619.example', what: 'names' },
];

for (const { name, hash, list: at, row, filter, first, last, what, size = 12, under } of LISTS) {
  test(`${name}: every page of ${MANY} fits one screen, Next reaches the last row, the filter finds it, and Back returns to the page`, async ({ page }) => {
    await world(page);
    await page.goto(`/${hash}`);
    const list = page.locator(at);
    const lastFrom = Math.floor((MANY - 1) / size) * size + 1;
    const rows = list.locator(row);
    await expect(rows.first()).toContainText(first, { timeout: 20_000 });
    await expect(range(list)).toHaveText(`1 to ${size} of ${MANY} ${what}`);
    await expect(previous(list)).toHaveAttribute('aria-disabled', 'true');
    await page.waitForLoadState('networkidle');

    const heights = new Set<number>();
    const tops = new Set<number>();
    const seen: string[] = [];
    await everyPage(list, async () => {
      heights.add(await page.evaluate(() => document.documentElement.scrollHeight));
      if (await rows.count() === size) tops.add(Math.round(await next(list).evaluate((b) => b.getBoundingClientRect().top + window.scrollY)));
      seen.push(...await rows.locator('td:first-child').allTextContents());
    });
    expect(Math.max(...heights)).toBeLessThanOrEqual(900 * (under ?? 1.1));
    expect(tops.size, 'the pager does not move').toBe(1);
    expect(Math.max(...tops), 'the pager is on the first screen').toBeLessThanOrEqual(900 - 24);
    expect(seen).toHaveLength(MANY);
    expect(new Set(seen).size, 'no row is on two pages').toBe(MANY);
    await expect(rows.last()).toContainText(last);
    await expect(range(list)).toHaveText(`${lastFrom} to ${MANY} of ${MANY} ${what}`);
    // The last press keeps the keyboard, on a button that now does nothing.
    await expect(next(list)).toBeFocused();
    await expect(next(list)).toHaveAttribute('aria-disabled', 'true');

    // Away and Back, and a reload: the same page.
    await page.evaluate(() => { window.location.hash = '#reports'; });
    await expect(list).toHaveCount(0);
    await page.goBack();
    await expect(range(list)).toHaveText(`${lastFrom} to ${MANY} of ${MANY} ${what}`);
    await page.reload();
    await expect(range(list)).toHaveText(`${lastFrom} to ${MANY} of ${MANY} ${what}`, { timeout: 20_000 });
    await previous(list).click();
    await expect(range(list)).toHaveText(`${lastFrom - size} to ${lastFrom - 1} of ${MANY} ${what}`);

    // The filter looks at every page, and what it finds starts at the first one.
    await list.getByLabel(filter).fill(last.replace('/24', ''));
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(last);
    await list.getByLabel(filter).fill('');
    await expect(range(list)).toHaveText(`1 to ${size} of ${MANY} ${what}`);
  });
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
  expect(await rows.count()).toBeLessThanOrEqual(202);
  await list.getByRole('button', { name: 'Show 25 more' }).first().click();
  await expect(rows).toHaveCount(227);
  await filter.fill('');
  await expect(rows).toHaveCount(2);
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
  const more = list.getByRole('button', { name: 'Show 25 more', exact: true }).first();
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
  await list.getByRole('button', { name: 'Add record' }).click();
  await list.getByRole('textbox', { name: 'Name', exact: true }).fill('first-account');
  await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('bx:tenant-changed'), { tenant: 'other-tenant' })));
  await expect(filter).toHaveValue('');
  await expect(list.locator('.inline-change')).toHaveCount(0);
  await expect(list.locator('.group-details')).toHaveCount(0);
  await expect(page).toHaveURL(/#dns$/);
});
