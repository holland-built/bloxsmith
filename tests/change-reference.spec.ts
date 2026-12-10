import { test, expect } from './fixtures';
import { installBaselineWorld, openTask } from './page-fixtures';

// Require a change reference (mockups/change-reference.html): with the setting
// off Get an address shows no box; with it on the box appears next to Apply,
// Apply waits for a valid number, and the server's refusal is shown in words.

function json(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const LAST = (tenant: string) =>
  JSON.stringify({ [tenant]: { space: 'ipam/ip_space/b', subnet: 'ipam/subnet/s2' } });

async function setUp(page: import('@playwright/test').Page, requireRef: boolean) {
  await installBaselineWorld(page);
  await page.route('**/api/desk/spaces*', (route) => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/api/ipam/spaces*', (route) => json(route, { spaces: [{ id: 'ipam/ip_space/b', name: 'Berlin Office' }] }));
  await page.route('**/api/ipam/blocks*', (route) => json(route, { blocks: [] }));
  await page.route('**/api/ipam/subnets*', (route) => json(route, { subnets: [
    { id: 'ipam/subnet/s2', address: '10.2.1.0', cidr: 24, name: 'office-b' },
  ] }));
  await page.route('**/api/vault/write-target*', (route) => json(route, {
    known: true, tenant: 't1/-', label: 'Acme', writable: true, require_ref: requireRef,
  }));
  await page.route('**/api/selfservice/allocate', async (route) => {
    const body = route.request().postDataJSON() as { dry?: boolean };
    if (body.dry) return json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.5' }] });
    if (!route.request().headers()['x-change-ref']) {
      return json(route, { ok: false, error: 'needs a change reference. Nothing was changed.' }, 428);
    }
    return json(route, { ok: true, addresses: [{ address: '10.2.1.5' }] });
  });
  await page.goto('/#overview');
  const t = await page.evaluate(async () => (await (await fetch('/api/vault/status')).json()).active as string);
  await page.evaluate((v) => localStorage.setItem('bloxsmith.allocate.last', v), LAST(t));
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'address');
  await panel.getByRole('button', { name: 'Preview' }).click();
  return panel;
}

test('setting off: no change reference box at Apply', async ({ page }) => {
  const panel = await setUp(page, false);
  await expect(panel.getByRole('button', { name: 'Make this change' })).toBeEnabled();
  await expect(panel.getByLabel('Change reference')).toHaveCount(0);
});

test('setting on: the box shows and Apply waits for a valid number', async ({ page }) => {
  const panel = await setUp(page, true);
  const apply = panel.getByRole('button', { name: 'Make this change' });
  await expect(panel.getByLabel('Change reference')).toBeVisible();
  await expect(apply).toBeDisabled();
  await expect(panel.getByText('Add a change reference to apply.')).toBeVisible();

  const box = panel.getByLabel('Change reference');
  await box.fill('CHG 0012');
  await box.blur();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(apply).toBeDisabled();

  await box.fill('CHG0012345');
  await expect(apply).toBeEnabled();
});

test('setting on: a refusal from the server is shown as its sentence', async ({ page }) => {
  // Without the header the server refuses; this forces a refusal after Apply.
  const panel = await setUp(page, true);
  await page.route('**/api/selfservice/allocate', (route) => {
    const body = route.request().postDataJSON() as { dry?: boolean };
    if (body.dry) return json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.5' }] });
    return json(route, { ok: false, error: 'needs a change reference. Nothing was changed.' }, 428);
  });
  await panel.getByLabel('Change reference').fill('CHG0012345');
  await panel.getByRole('button', { name: 'Make this change' }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'needs a change reference. Nothing was changed.' })).toBeVisible();
});

// Pictures of the built page for the mockup comparison: mockups/ (not committed).
for (const on of [false, true]) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    test(`picture: setting ${on ? 'on' : 'off'} at ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const panel = await setUp(page, on);
      await panel.getByRole('button', { name: 'Make this change' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `mockups/change-reference-built-${on ? 'on' : 'off'}-${w}.png` });
    });
  }
}
