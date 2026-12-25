import { pickOption } from './pick-option';
import { goToWizardStep, newEditorItem, checkWizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

function json(route: import('@playwright/test').Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

test('the Editor asks for devices and still sends the prefix', async ({ page }) => {
  await installBaselineWorld(page);
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/edit/subnet', (route) => {
    posted.push(JSON.parse(route.request().postData() || '{}'));
    return json(route, { ok: true, dry_run: true });
  });
  await page.goto('/#editor?type=subnet');
  await newEditorItem(page);
  await pickOption(page.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/baseline-1');
  await pickOption(page.getByRole('combobox', { name: 'Address block' }), 'ipam/address_block/baseline-1');
  const devices = page.getByRole('spinbutton', { name: 'How many devices need an address?' });
  await devices.fill('50');
  await expect(page.getByText('64 addresses, 62 usable by devices')).toBeVisible();
  await checkWizard(page);
  await expect.poll(() => posted.length).toBeGreaterThan(0);
  expect(posted[0]).toMatchObject({ block_id: 'ipam/address_block/baseline-1', cidr: 26, dry: true });
});

test('Editor: after picking an existing subnet and going back to a new one, the devices box is empty', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/edit/subnet/find*', (r) => r.fulfill({ json: { items: [
    { id: 'ipam/subnet/c2', label: '10.3.0.0/16 — branch-lan', fields: { block_id: 'ipam/address_block/9', cidr: 16, name: 'branch-lan', comment: '', tags: '' } } ] } }));
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/edit/subnet', (route) => {
    posted.push(JSON.parse(route.request().postData() || '{}'));
    return json(route, { ok: true, dry_run: true });
  });
  await page.goto('/#editor?type=subnet');
  await newEditorItem(page);
  await page.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  await goToWizardStep(page, 2);
  await page.getByPlaceholder('Find by name, comment or full network address').fill('branch');
  await page.getByRole('button', { name: '10.3.0.0/16 — branch-lan' }).click();
  await expect(page.getByRole('button', { name: 'Delete Network' })).toBeVisible();
  await page.getByRole('button', { name: 'Make a new one', exact: true }).click();
  await goToWizardStep(page, 3);
  const devices = page.getByRole('spinbutton', { name: 'How many devices need an address?' });
  await expect(devices).toHaveValue('');
  await expect(page.locator('[data-size-words]')).toHaveCount(0);
});

test('Editor: an IPv6 address block takes a prefix, not a device count', async ({ page }) => {
  await installBaselineWorld(page);
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/edit/address_block', (route) => {
    posted.push(JSON.parse(route.request().postData() || '{}'));
    return json(route, { ok: true, dry_run: true });
  });
  await page.goto('/#editor?type=address_block');
  await newEditorItem(page);
  await page.getByRole('textbox', { name: 'Address', exact: true }).fill('2001:db8::');
  await expect(page.getByRole('spinbutton', { name: /How many devices/ })).toHaveCount(0);
  await page.getByRole('spinbutton', { name: 'Size: the number after the slash' }).fill('56');
  await expect(page.getByText('/56 is 4,722,366,482,869,645,213,696 addresses')).toBeVisible();
  await pickOption(page.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  await checkWizard(page);
  await expect.poll(() => posted.length).toBeGreaterThan(0);
  expect(posted[0]).toMatchObject({ address: '2001:db8::', cidr: 56, space: 'ipam/ip_space/baseline-1' });
});

test('Editor: Tags finds an existing block by its exact address and size, not a device count', async ({ page }) => {
  await installBaselineWorld(page);
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/retag/block', (r) => { posted.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, dry_run: true } }); });
  await page.goto('/#editor?type=tags');
  await goToWizardStep(page, 2);
  await expect(page.getByRole('spinbutton', { name: /How many devices/ })).toHaveCount(0);
  // The block is picked from the chosen IP space's list (audit R2-D3), so its size is the block's own.
  await pickOption(page.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  await pickOption(page.getByRole('combobox', { name: 'Address block' }), { label: '10.10.0.0/16 (65,536 addresses), baseline-block' });
  await checkWizard(page);
  await expect.poll(() => posted.length).toBeGreaterThan(0);
  expect(posted[0]).toMatchObject({ address: '10.10.0.0', cidr: 16 });
});
