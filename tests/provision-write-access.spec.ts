import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

import { nextStep, pickNetwork, startJob } from './wizard-helpers';
import type { Page } from '@playwright/test';

// The same permission switch is available at review in Reserve an IP.
async function review(page: Page) {
  await page.route('**/api/desk/spaces*', r => json(r, { spaces: [{ id: 'ipam/ip_space/a', name: 'Lab' }] }));
  await page.route('**/api/ipam/subnets*', r => json(r, { subnets: [{ id: 'ipam/subnet/s2', address: '192.0.2.0', cidr: 24 }] }));
  await page.route('**/api/selfservice/allocate', r => json(r, { ok: true, dry_run: true, addresses: [{ address: '192.0.2.7' }] }));
  const job = await startJob(page, 'ip');
  await pickNetwork(job, 'ipam/ip_space/a', 'ipam/subnet/s2');
  await nextStep(job, 3, 'Check what will be made');
  await expect(job.locator('[data-write-preview]')).toBeVisible();
}

const READ_ONLY = { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false };
const WRITABLE = { ...READ_ONLY, writable: true };

function json(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('an admin switches the tenant to read-write after a confirm step, and the notice goes away', async ({ page }) => {
  let writable = false;
  const posted: unknown[] = [];
  await page.route('**/api/vault/write-target*', (route) => json(route, writable ? WRITABLE : READ_ONLY));
  await page.route('**/api/vault/tenant-writable', async (route) => {
    posted.push(route.request().postDataJSON());
    writable = true;
    return json(route, { ok: true });
  });
  await review(page);

  await page.getByRole('switch', { name: 'Allow changes' }).click();
  // Nothing is sent until the operator confirms.
  expect(posted).toEqual([]);
  await expect(page.getByText(/create and delete real DNS zones, networks, address blocks, DHCP ranges and\s+host records in Baseline Tenant/)).toBeVisible();
  await page.getByRole('button', { name: 'Yes, allow changes' }).click();

  // The tenant named on screen is the one sent, so a tenant switch in another
  // tab cannot turn this into a grant for a different tenant.
  expect(posted).toEqual([{ writable: true, id: 'baseline-tenant/-' }]);
  await expect(page.getByText('Look only. To continue, allow changes for Baseline Tenant and preview again.')).toHaveCount(0);
});

test('Cancel leaves the tenant read-only and sends nothing', async ({ page }) => {
  const posted: unknown[] = [];
  await page.route('**/api/vault/write-target*', (route) => json(route, READ_ONLY));
  await page.route('**/api/vault/tenant-writable', (route) => { posted.push(1); return json(route, { ok: true }); });
  await review(page);

  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(posted).toEqual([]);
  await expect(page.getByText('Look only. To continue, allow changes for Baseline Tenant and preview again.')).toBeVisible();
});

test('a refused switch says why', async ({ page }) => {
  await page.route('**/api/vault/write-target*', (route) => json(route, READ_ONLY));
  await page.route('**/api/vault/tenant-writable', (route) => json(route, { ok: false, error: 'admin required' }, 403));
  await review(page);

  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await page.getByRole('button', { name: 'Yes, allow changes' }).click();
  await expect(page.getByText('admin required')).toBeVisible();
  await expect(page.getByText('Look only. To continue, allow changes for Baseline Tenant and preview again.')).toBeVisible();
});

test('a writable tenant shows no notice', async ({ page }) => {
  await review(page);
  await expect(page.getByText(/is look only/)).toHaveCount(0);
});
