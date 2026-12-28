import { test, expect, setRefreshEvery } from './fixtures';
import { dataPayload, installBaselineWorld } from './page-fixtures';

test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1440, height: 900 } });

const signed = {
  id: 'dns/auth_zone/edge', fqdn: 'edge.example.', view: 'External', dnssec_status: 'SIGNED',
  ttl: 3600, neg_ttl: 900, issues: [], primary_type: 'cloud', disabled: false,
  dnssec_keys: [
    { type: 'KSK', key_id: 105, next_rollover_event: '2025-12-31T12:00:00Z' },
    { type: 'ZSK', key_id: 214, next_rollover_event: '2026-01-15T12:00:00Z' },
  ],
};
const unsigned = { ...signed, view: 'Internal', id: 'dns/auth_zone/internal', dnssec_status: 'UNSIGNED', dnssec_keys: [] };
const via = { mcp: 0, api: 1, why: "the MCP didn't answer" };
const keys = [
  { type: 'KSK', key_id: 105, status: 'ACTIVE' },
  { type: 'ZSK', key_id: 214, status: 'PUBLISHED' },
  { type: 'ZSK', key_id: 198, status: 'INACTIVE' },
];

for (const failed of [false, true]) {
  test('DNSSEC in the list and on the zone page with ' + (failed ? 'a failed key read' : 'overdue changes and retired keys'), async ({ page }) => {
    await page.clock.install();
    await installBaselineWorld(page);
    const reads: string[] = [];
    await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: [signed, unsigned] } }));
    await page.route('**/api/item/zone?*', r => r.fulfill({ json: {
      availability: 'ok', rows: [new URL(r.request().url()).searchParams.get('id') === signed.id ? signed : unsigned],
    } }));
    await page.route('**/api/item/zone-keys?*', r => {
      reads.push(r.request().method() + ' ' + new URL(r.request().url()).searchParams.get('id'));
      return r.fulfill({ json: { _via: via, availability: failed ? 'error' : 'ok', rows: failed ? [] : keys } });
    });
    await page.goto('/#dns');
    const list = page.locator('.quick-zones');
    await list.getByLabel('Filter zones').fill('edge');
    const row = list.locator('.group-details');
    const other = list.locator('[data-list-row]', { hasText: 'Internal' }).getByRole('button');
    await other.click();
    await expect(row).toContainText(/Not signed|Signed\s*No/);
    await expect(row).not.toContainText('KSK');
    await list.locator('[data-list-row]', { hasText: 'External' }).getByRole('button').click();
    const check = async (part: typeof row) => {
      await expect(part).toContainText('Signed');
      await expect(part).toContainText('Rollover date Dec 31, 2025');
      await expect(part).toContainText('Next rollover Jan 15, 2026');
      await expect(part).toContainText(failed ? "Couldn't read key status" : 'ZSK 198 Retired');
      if (!failed) {
        await expect(part).toContainText('KSK 105 Active');
        await expect(part).toContainText('ZSK 214 Published');
      }
    };
    await check(row);
    await page.clock.fastForward(61_000);
    await expect(list.locator('[data-via]')).toContainText(via.why);
    await row.getByRole('link', { name: 'See its records' }).click();
    const item = page.locator('[data-item-page="zone"]');
    await check(item);
    await expect(item.locator('[data-via]')).toContainText(via.why);
    await page.goBack();
    await check(row);
    await expect(list.locator('[data-via]')).toContainText(via.why);
    await other.click();
    await row.getByRole('link', { name: 'See its records' }).click();
    await expect(item).toContainText('Not signed');
    await expect(item).not.toContainText('KSK');
    expect(reads).toEqual(['GET ' + signed.id]);
  });
}

test('605 signed zones only read settled rows, twice at most in parallel and once per refresh', async ({ page }) => {
  await installBaselineWorld(page);
  const zones = Array.from({ length: 605 }, (_, i) => ({
    ...signed, id: 'dns/auth_zone/' + i, fqdn: 'zone-' + String(i).padStart(3, '0') + '.example.',
  }));
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones } }));
  const reads: number[] = [];
  let active = 0, peak = 0;
  await page.route('**/api/item/zone-keys?*', async r => {
    const id = new URL(r.request().url()).searchParams.get('id')!;
    reads.push(Number(id.split('/').pop()));
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 80));
    active--;
    await r.fulfill({ json: { availability: 'ok', rows: keys } });
  });
  await page.goto('/#dns');
  const list = page.locator('.quick-zones');
  const find = list.getByLabel('Filter zones');
  const detail = list.locator('.group-details');
  await find.fill('zone-000');
  await list.locator('[data-list-row] button').first().click();
  await expect(detail).toContainText('KSK 105 Active');
  await find.fill('zone-60');
  const rows = list.locator('[data-list-row] button');
  await expect(rows).toHaveCount(5);
  await rows.evaluateAll(buttons => buttons.forEach(b => (b as HTMLButtonElement).click()));
  await expect(detail).toContainText('zone-604');
  await expect(detail).toContainText('KSK 105 Active');
  await expect.poll(() => active).toBe(0);
  expect(reads).toEqual([0, 604]);
  expect(peak).toBeLessThanOrEqual(2);
  expect(reads.filter((id, i) => reads.indexOf(id) !== i)).toEqual([]);
  // Refresh is in the footer. Bring the same zone back on screen before
  // requiring its next read, since clicking the footer can scroll the page.
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await detail.scrollIntoViewIfNeeded();
  await expect.poll(() => reads.filter(id => id === 604).length).toBe(2);
  expect(peak).toBeLessThanOrEqual(2);
});

test('a complete key list needs no extra read and a denied read names the permission problem', async ({ page }) => {
  await installBaselineWorld(page);
  const reads: string[] = [];
  const complete = { ...signed, id: 'dns/auth_zone/complete', fqdn: 'complete.example.', dnssec_keys: keys };
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: [complete, signed] } }));
  await page.route('**/api/item/zone-keys?*', r => {
    reads.push(new URL(r.request().url()).searchParams.get('id')!);
    return r.fulfill({ json: { availability: 'error', status: 403 } });
  });
  await page.goto('/#dns');
  const list = page.locator('.quick-zones');
  await list.getByLabel('Filter zones').fill('example');
  await list.locator('[data-list-row]', { hasText: 'complete.example' }).getByRole('button').click();
  await expect(list.locator('.group-details')).toContainText('KSK 105 Active');
  await list.locator('[data-list-row]', { hasText: 'edge.example' }).getByRole('button').click();
  await expect(list.locator('.group-details')).toContainText("You don't have permission to see this. Check the key in Settings.");
  expect(reads).toEqual([signed.id]);
});

test('automatic key refresh keeps the last state until the new answer and respects Off', async ({ page }) => {
  await page.clock.install();
  await installBaselineWorld(page);
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: [signed] } }));
  let reads = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/item/zone-keys?*', async r => {
    const status = ++reads === 1 ? 'ACTIVE' : 'INACTIVE';
    if (reads > 1) await pending;
    await r.fulfill({ json: { availability: 'ok', rows: [{ ...keys[0], status }] } });
  });
  await page.goto('/#dns?find=edge');
  await page.locator('.quick-zones [data-list-row] button').first().click();
  const row = page.locator('.quick-zones .group-details');
  await expect(row).toContainText('KSK 105 Active');
  await page.clock.fastForward(301_000);
  await expect.poll(() => reads).toBe(2);
  await expect(row).toContainText('KSK 105 Active');
  release();
  await expect(row).toContainText('KSK 105 Retired');
  await setRefreshEvery(page, 'Off');
  await page.clock.fastForward(301_000);
  await page.waitForTimeout(400);
  expect(reads).toBe(2);
});

test('an account switch drops key answers, including a read still in flight', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: [signed] } }));
  let reads = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/item/zone-keys?*', async r => {
    const first = ++reads === 1;
    if (first) await pending;
    await r.fulfill({ json: { availability: 'ok', rows: first ? keys : [{ ...keys[0], status: 'INACTIVE' }] } });
  });
  await page.goto('/#dns?find=edge');
  await page.locator('.quick-zones [data-list-row] button').first().click();
  await expect.poll(() => reads).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  release();
  // The account feed stays blank until the replacement dashboard has answered.
  await page.getByRole('button', { name: 'Refresh now' }).click();
  const row = page.locator('.quick-zones .group-details');
  await page.locator('.quick-zones').getByLabel('Filter zones').fill('edge');
  await page.locator('.quick-zones [data-list-row] button').first().click();
  await expect(row).toContainText('KSK 105 Retired');
  await expect(row).not.toContainText('KSK 105 Active');
  expect(reads).toBe(2);
});

test('a late vault lock reply cannot disable key reads after refresh', async ({ page }) => {
  await installBaselineWorld(page);
  let reads = 0;
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones: [signed] } }));
  await page.route('**/api/item/zone-keys?*', r => ++reads === 1
    ? r.fulfill({ status: 503, json: { locked: true } })
    : r.fulfill({ json: { availability: 'ok', rows: keys } }));
  await page.goto('/#dns?find=edge');
  await page.locator('.quick-zones [data-list-row] button').first().click();
  await expect(page.locator('.quick-zones .group-details')).toContainText("Couldn't read key status");
  expect(reads).toBe(1);
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.locator('.quick-zones .group-details')).toContainText('KSK 105 Active');
  expect(reads).toBe(2);
});

// UX round 3, item 6: the Zones tab opened A to Z on reverse zones saying Fine
// while other zones had problems. Flagged zones come first, A to Z within.
test('the Zones tab lists flagged zones before fine ones', async ({ page }) => {
  await installBaselineWorld(page);
  const zone = (id: string, fqdn: string, more = {}) => ({ id: `dns/auth_zone/${id}`, fqdn, view: 'default', dnssec_status: 'UNSIGNED', ttl: 3600, neg_ttl: 900, issues: [], anomaly: false, ...more });
  const zones = [
    zone('r1', '0.10.in-addr.arpa.'), zone('r2', '0.11.in-addr.arpa.'), zone('f1', 'apple.example.'),
    zone('z1', 'zulu.example.', { issues: ['High Neg-TTL'], anomaly: true }), zone('b1', 'bravo.example.', { issues: ['High Neg-TTL'], anomaly: true }),
  ];
  await page.route('**/api/data*', r => r.fulfill({ json: { ...dataPayload(), zones } }));
  await page.goto('/#dns');
  const names = page.locator('.quick-zones [data-list-row] button');
  await expect(names).toContainText(['bravo.example', 'zulu.example']);
  await expect(names).toHaveCount(2);
});
