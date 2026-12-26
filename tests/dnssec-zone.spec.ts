import { test, expect } from './fixtures';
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
  test('DNSSEC in the list and on the zone page with ' + (failed ? 'a failed key read' : 'due and expired keys'), async ({ page }) => {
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
    const row = list.getByRole('row').filter({ hasText: 'External' });
    const other = list.getByRole('row').filter({ hasText: 'Internal' });
    await expect(other.getByRole('cell', { name: 'Not signed' })).toBeVisible();
    await expect(other).not.toContainText('KSK');
    const check = async (part: typeof row) => {
      await expect(part).toContainText('Signed');
      await expect(part).toContainText('Roll due Dec 31, 2025');
      await expect(part).toContainText('Rolls Jan 15, 2026');
      await expect(part).toContainText(failed ? "Couldn't read key status" : 'ZSK 198 expired');
      if (!failed) await expect(part).toContainText('KSK 105 active');
    };
    await check(row);
    await expect(list.locator('[data-via]')).toContainText(via.why);
    await row.getByRole('link').click();
    const item = page.locator('[data-item-page="zone"]');
    await check(item);
    await expect(item.locator('[data-via]')).toContainText(via.why);
    await page.goBack();
    await page.getByRole('tab', { name: 'Zone details' }).click();
    const details = page.locator('[data-panel-id="dns-zones"]');
    const external = details.locator('[data-ev-row]').filter({ hasText: 'External' });
    await expect(external).toContainText('DNSSEC signed');
    await external.click();
    await expect(details.locator('.dns-zone')).toContainText(failed ? "Couldn't read key status" : 'ZSK 198 expired');
    await expect(details.locator('[data-via]')).toContainText(via.why);
    await page.getByRole('tab', { name: 'Zones', exact: true }).click();
    await other.getByRole('link').click();
    await expect(item).toContainText('Not signed');
    await expect(item).not.toContainText('KSK');
    expect([...new Set(reads)]).toEqual(['GET ' + signed.id]);
  });
}
