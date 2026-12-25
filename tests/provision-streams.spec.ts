import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  // These tests are about the plain space list, so the ranked list is turned off.
  await page.route('**/api/desk/spaces*', (route) => route.fulfill({ status: 404, body: '{}' }));
});

// The server-sent-event body shape the driver parses: one JSON object per
// `data:` line. A frame carrying `template` updates a row; a frame carrying
// `done` ends the run; a frame carrying `error` without `template` aborts it.
const sse = (...frames: unknown[]) => frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('');

async function stubStream(page: import('@playwright/test').Page, path: string, body: string) {
  const seen: string[] = [];
  await page.route(`**${path}*`, (route) => {
    seen.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body });
  });
  return seen;
}

async function openMode(page: import('@playwright/test').Page) {
  const job = 'network';
  await page.goto(`/#automate?job=${job}&more=1`);
  await expect(page.locator(`[data-automate-job="${job}"] [data-provision-page]`)).toBeVisible();
  await expect(page.locator('[data-panel-id="provision-subnet-request"]')).toBeVisible();
  await expect(page.locator('[data-layout-arrange], [data-panel-menu-toggle]')).toHaveCount(0);
  const space = page.getByRole('main').getByRole('combobox').first();
  await pickOption(space, { label: 'Baseline Space' });
}

// The subnet stream's dry run ends with the network it would make
// (go/internal/server/provision.go), which the preview lists as its one change.
const SUBNET_RUN = sse(
  { step: '[DRY-RUN] Would create 10.9.0.0/24' },
  { done: true, subnet: { id: null, address: '10.9.0.0', cidr: 24 } },
);

test('Subnet mode previews and applies against /api/provision/stream', async ({ page }) => {
  const seen = await stubStream(page, '/api/provision/stream', SUBNET_RUN);
  await openMode(page);

  await page.getByRole('button', { name: 'Preview', exact: true }).first().click();
  await expect.poll(() => seen.length, { message: 'preview never opened the stream' }).toBeGreaterThan(0);
  expect(seen[0], 'preview must run with dry=1').toContain('dry=1');

  await expect(page.locator('[data-write-line="network"]')).toContainText('Make network 10.9.0.0/24');
  await page.getByRole('button', { name: 'Make this change', exact: true }).click();
  await expect.poll(() => seen.length).toBeGreaterThan(1);
  expect(seen[1], 'apply must run with dry=0').toContain('dry=0');
});

test('Subnet mode: a preview that could not check keeps Provision off', async ({ page }) => {
  const msg = "Couldn't check which addresses are free, so no network is offered. Couldn't read every network, so nothing is offered: a missing one could already use the addresses.";
  const seen = await stubStream(page, '/api/provision/stream', sse(
    { step: 'Resolving block ipam/address_block/blk-1…' },
    { step: '[DRY-RUN] ' + msg },
    { done: true, check_failed: true, message: msg, subnet: null },
  ));
  await openMode(page);
  await page.getByRole('button', { name: 'Preview', exact: true }).first().click();
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  // PreviewApply shows the apply button only after a good preview.
  await expect(page.getByRole('alert').filter({ hasText: msg })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Create network|Make (this change|these \d+ changes))$/ })).toHaveCount(0);
  expect(seen.length, 'nothing may be applied').toBe(1);
});
