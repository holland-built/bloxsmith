import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, HOST_TRIAGE, installBaselineWorld } from './page-fixtures';

// Long names wrap inside their column. Before this, one long IP space name made
// the Addresses table wider than the page and pushed each row's menu off screen.
const LONG = 'Example Headquarters Building Seven (N_000000001)-NetworkVendor_Discovery_Job';
const ZONE = `${'0.'.repeat(28)}8.b.d.0.1.0.0.2.ip6.arpa.`;
const json = (r: Route, body: unknown) => r.fulfill({ json: body });

async function world(page: Page) {
  await installBaselineWorld(page);
  const base: any = dataPayload();
  await page.route('**/api/data*', (r) => json(r, {
    ...base,
    zones: base.zones.map((z: any, i: number) => (i ? z : { ...z, fqdn: ZONE, name: ZONE })),
  }));
  await page.route('**/api/csp/host-triage*', (r) => json(r, { ...HOST_TRIAGE, rows: HOST_TRIAGE.rows.map((h, i) => (i ? h : { ...h, name: LONG.replaceAll(' ', '_') })) }));
  const twin = (space: string, name: string, id: string) => ({ id: space, name, ranges: [{ kind: 'subnet', id, prefix: '10.30.0.0/24' }] });
  await page.route('**/api/ipam/overlaps*', (r) => json(r, { status: 'ok', groups: [{ prefix: '10.30.0.0/24', members: [
    twin('ipam/ip_space/a', LONG, 'ipam/subnet/baseline-3'), twin('ipam/ip_space/b', 'Other', 'ipam/subnet/twin')] }] }));
}

for (const width of [1280, 1440]) for (const [tab, long] of [['network', LONG], ['dns', ZONE.slice(0, 20)], ['infra', LONG.replaceAll(' ', '_')]] as const) {
  test(`${tab}: a long name does not push the last column off a ${width} wide screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page);
    await page.goto(`/#${tab}`);
    if (tab === 'dns') await page.getByLabel('Filter zones').fill(long);
    const table = page.locator('main table').first();
    await expect(table.getByText(long).first()).toBeVisible({ timeout: 20_000 });
    const [box, main] = [await table.boundingBox(), await page.locator('main').boundingBox()];
    expect(box!.x + box!.width).toBeLessThanOrEqual(main!.x + main!.width);
    if (tab === 'infra') return;
    const row = table.locator('tbody tr').filter({ hasText: long }).first();
    await expect(row.locator('td').last()).toBeInViewport({ ratio: 1 });
    await expect(row.getByRole('button').first()).toBeInViewport({ ratio: 1 });
  });
}
