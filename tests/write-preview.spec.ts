import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, startJob } from './wizard-helpers';

// These checks need every page available and a writable, synthetic account.
test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// Every write preview is one ticked list (owner's pick, mockup A 1,
// 2026-12-02, ui/src/components/WritePreview.jsx): one line per write the run
// really makes, optional ones tickable, a plain "checked" sentence, the
// technical detail as a plain list, and a button that counts the ticks.
// Ticking or unticking a line changes what is sent, not only the words.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const MAC = '02:42:0a:00:00:07';
const ZONES = { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'demo.test.' }] };
const ZERO = { spaces: 1, networks: 0, ranges: 0, reservations: 0, hosts: 0, age_seconds: 0 };

async function openAddress(page: import('@playwright/test').Page, reverse = 'found') {
  const sent: Record<string, any>[] = [];
  await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/1', name: 'demo-space' }] })));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
  await page.route('**/api/ipam/subnets*', (r) =>
    r.fulfill(json({ subnets: [{ id: 'ipam/subnet/1', address: '10.250.1.0', cidr: 24, name: 'demo', utilization: { free: 200 } }] })));
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/selfservice/allocate', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    return b.dry
      ? r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.250.1.1' }], checked: ZERO, skipped: [], warnings: [],
        fixed_address: { dry_run: true, address: '10.250.1.1', mac: MAC, name: 'voip-desk-7' },
        record: { dry_run: true, ...b.dns }, reverse_zone: reverse }))
      : r.fulfill(json({ ok: true, addresses: [{ address: '10.250.1.1' }], fixed_address: { ok: true, address: '10.250.1.1', mac: MAC }, record: { ok: true } }));
  });
  const panel = await startJob(page, 'ip');
  await pickOption(panel.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/1');
  await pickOption(panel.getByRole('combobox', { name: 'Network', exact: true }), 'ipam/subnet/1');
  await nextStep(panel, 3, 'Details');
  await panel.getByPlaceholder('host-01').fill('voip-desk-7');
  await panel.getByRole('checkbox', { name: 'Lock to one device (MAC address)' }).check();
  await panel.getByRole('textbox', { name: 'Device MAC address' }).fill(MAC);
  await panel.getByRole('checkbox', { name: 'Also give it a DNS name' }).check();
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await nextStep(panel, 4, 'Check what will be made');
  await expect(panel.locator('[data-write-preview]')).toBeVisible();
  return { panel, sent, preview: panel.locator('[data-write-preview]') };
}

test('Get an IP address lists every write, reads plainly, and has no raw JSON', async ({ page }) => {
  const { preview } = await openAddress(page);
  await expect(preview.getByText('Preview. Nothing has been changed yet.')).toBeVisible();
  await expect(preview.locator('[data-write-line] label > span > span:first-child')).toHaveText([
    'Reserve 10.250.1.1 for voip-desk-7',
    'Add DNS name voip-desk-7.demo.test pointing to 10.250.1.1',
    'Add the reverse record (PTR) for 10.250.1.1',
  ]);
  // The required write is ticked and cannot be unticked.
  const reserve = preview.getByRole('checkbox', { name: /^Reserve 10\.250\.1\.1 for voip-desk-7/ });
  await expect(reserve).toBeChecked();
  await expect(reserve).toBeDisabled();
  // The checked sentence reads plainly with zero ranges.
  await expect(preview.locator('[data-checked-against]')).toContainText(
    `Nothing in 10.250.1.0/24 uses 10.250.1.1: no DHCP range, reservation or host overlaps it. ${MAC} has no reservation yet.`);
  await expect(preview).not.toContainText('Checked against');
  // Technical detail is folded under a plain list, never JSON.
  await expect(preview.locator('pre')).toHaveCount(0);
  await expect(preview).not.toContainText('{');
  await preview.getByText('What Bloxsmith sends to Infoblox').click();
  await expect(preview.getByRole('listitem').filter({ hasText: 'Create a DHCP fixed address: 10.250.1.1, matched on MAC' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Change the form' })).toBeVisible();
});

test('Get an IP address: unticking the DNS name removes it from the request, and the checked list counts the changes', async ({ page }) => {
  const { panel, preview, sent } = await openAddress(page);
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(preview.getByRole('button', { name: 'Get the address', exact: true })).toBeEnabled();
  // The preview asked with the DNS name, so its line could be offered.
  expect(sent.at(-1)).toMatchObject({ dry: true, dns: { zone_id: 'dns/auth_zone/z1', name: 'voip-desk-7', type: 'A' } });
  await preview.getByRole('checkbox', { name: /^Add DNS name/ }).uncheck();
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await preview.getByRole('button', { name: 'Get the address' }).click();
  await expectStep(panel, 5, 'Built');
  await expect(page.getByText(`Done. 10.250.1.1 is reserved for the device ${MAC}.`)).toBeVisible();
  const made = sent.at(-1)!;
  expect(made.dry).toBe(false);
  expect(made.dns).toBeUndefined();
  expect(made.dhcp).toMatchObject({ mac: MAC, address: '10.250.1.1' });
});

test('Get an IP address: ticking the reverse record adds it to the request, by keyboard', async ({ page }) => {
  const { panel, preview, sent } = await openAddress(page);
  const ptr = preview.getByRole('checkbox', { name: /^Add the reverse record \(PTR\) for 10\.250\.1\.1/ });
  await expect(ptr).not.toBeChecked();
  await ptr.focus();
  await page.keyboard.press('Space');
  await expect(ptr).toBeChecked();
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await preview.getByRole('button', { name: 'Get the address' }).click();
  await expectStep(panel, 5, 'Built');
  await expect(page.getByText(/^Done\. 10\.250\.1\.1 is reserved/)).toBeVisible();
  expect(sent.at(-1)).toMatchObject({ dry: false, dns: { zone_id: 'dns/auth_zone/z1', name: 'voip-desk-7', create_ptr: true } });
});

test('Get an IP address: with no reverse zone the PTR line says so and cannot be ticked', async ({ page }) => {
  const { preview } = await openAddress(page, 'none');
  const ptr = preview.getByRole('checkbox', { name: /^Add the reverse record \(PTR\)/ });
  await expect(ptr).toBeDisabled();
  await expect(ptr).not.toBeChecked();
  await expect(preview.locator('[data-write-line="ptr"] [data-line-off]')).toHaveText(
    'No reverse zone covers 10.250.1.1 yet, so this cannot be made. To offer it, add the reverse zone 1.250.10.in-addr.arpa under Edit anything else, then preview again.');
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(preview.getByRole('button', { name: 'Get the address', exact: true })).toBeEnabled();
});

test('Add a DNS name: the reverse record line adds create_ptr only when ticked', async ({ page }) => {
  const sent: Record<string, any>[] = [];
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/dns/records', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    return r.fulfill(json(b.dry ? { ok: true, dry_run: true, record: { name_in_zone: 'www', type: 'A' }, reverse_zone: 'found' } : { ok: true, record: { id: 'r1' } }));
  });
  const panel = await startJob(page, 'dns');
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await nextStep(panel, 3, 'Details');
  await panel.getByPlaceholder('host or @').fill('www');
  await panel.getByRole('textbox', { name: 'Value', exact: true }).fill('10.250.1.10');
  // The reverse record is offered in the preview, not as a box on the form.
  await expect(panel.getByRole('checkbox', { name: 'Also create the reverse (PTR) record' })).toHaveCount(0);
  await nextStep(panel, 4, 'Check what will be made');
  await expect(panel.locator('[data-write-preview]')).toBeVisible();
  const preview = panel.locator('[data-write-preview]');
  expect(sent.at(-1).create_ptr).toBeUndefined();
  await expect(preview.getByRole('checkbox', { name: /^Add DNS name www\.demo\.test pointing to 10\.250\.1\.10/ })).toBeDisabled();
  await expect(preview.locator('[data-checked-against]')).toHaveText(/No identical record exists in demo\.test\./);
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await preview.getByRole('checkbox', { name: /^Add the reverse record \(PTR\) for 10\.250\.1\.10/ }).check();
  await preview.getByRole('button', { name: 'Create' }).click();
  await expectStep(panel, 5, 'Built');
  await expect(panel.getByText('Done. www.demo.test now points to 10.250.1.10, and its reverse record is made.')).toBeVisible();
  expect(sent.at(-1)).toMatchObject({ dry: false, name_in_zone: 'www', create_ptr: true });
});

test('Change the form takes focus back to the form', async ({ page }) => {
  const { panel, preview } = await openAddress(page);
  await preview.getByRole('button', { name: 'Change the form' }).click();
  await expectStep(panel, 3, 'Details');
  await expect(panel.getByRole('heading', { name: 'Details', exact: true })).toBeFocused();
  await expect(panel.getByPlaceholder('host-01')).toHaveValue('voip-desk-7');
});
