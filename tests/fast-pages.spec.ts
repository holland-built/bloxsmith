import { test, expect } from './fixtures';
import { HOST_TRIAGE, installBaselineWorld } from './page-fixtures';

test('Servers and both DNS visits draw before another slow answer could arrive', async ({ page }) => {
  await installBaselineWorld(page);
  // Include the part switches that the vault sends with its account check.
  await page.route('**/api/vault/status', route => route.fulfill({ json: {
    active: 'baseline-tenant', ready: true, unlocked: true, exists: true, vaultMode: true,
    tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }],
    groups: { dashboard: true, automation: true, reports: true },
  } }));
  const slow = 2000;
  const reads: string[] = [];
  const answered: string[] = [];
  const zones = '/api/data?only=zones';
  const hosts = '/api/csp/host-triage';
  for (const path of [zones, hosts]) {
    await page.route(url => url.pathname + url.search === path, async route => {
      reads.push(route.request().method() + ' ' + path);
      await new Promise(resolve => setTimeout(resolve, slow));
      await route.fulfill({ json: path === hosts ? HOST_TRIAGE : {
        zones: [{ id: 'z', fqdn: 'warm.example.test.', view: 'default', issues: ['TTL Too Low'], anomaly: true, ttl: 30 }],
        _meta: { zones: 'ok' }, _cut: { zones: 1 },
      } });
      answered.push(path);
    });
  }
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toBeVisible();
  await expect.poll(() => answered.length, { timeout: 15000 }).toBe(2);
  const go = async (id: string, row: string) => {
    const link = page.locator(`nav a[href="#${id}"]`);
    await link.click();
    await expect(page.locator(row).first()).toBeVisible({ timeout: slow / 2 });
  };
  const zoneRow = '[data-panel-id="dns-zones"] tr[data-list-row="z"]';
  await go('dns', zoneRow);
  await expect(page.locator(zoneRow)).toContainText('warm.example.test');
  await expect(page.locator('[data-panel-id="dns-zones"]')).toContainText('There may be more');
  await go('infra', '[data-server-list] tbody tr');
  await go('dns', zoneRow);
  expect(reads.sort()).toEqual(['GET ' + hosts, 'GET ' + zones].sort());
});
