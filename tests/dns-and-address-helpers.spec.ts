import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { openTask, installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, pickNetwork, startJob } from './wizard-helpers';

// These checks need every page available and a writable, synthetic account.
test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// Three helpers taken from a colleague's Infoblox CSP tool (2026-11-09):
// the DNS form refuses a record that already exists, both forms can make the
// reverse (PTR) record, and Reserve an IP can give the address its DNS name
// in the same step.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ZONES = { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'example.com.' }] };

test('the DNS form says a record already exists, and offers no Create', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/dns/records', (r) =>
    r.fulfill(json({ ok: false, duplicate: true, error: 'That A record already exists: host1 10.0.0.5. Nothing was created.' }, 409)),
  );
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'record');
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await panel.getByPlaceholder('host or @').fill('host1');
  await panel.getByPlaceholder('192.0.2.10').fill('10.0.0.5');
  await panel.getByRole('button', { name: 'Preview' }).click();
  await expect(panel.getByText('That A record already exists: host1 10.0.0.5. Nothing was created.')).toBeVisible();
  // Create appears only after a clean preview.
  await expect(panel.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
});

test('the DNS form offers the reverse record in the preview, and sends it only when ticked', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/dns/records', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    return r.fulfill(json({ ok: true, dry_run: true, record: { name_in_zone: 'host1', type: 'A' }, reverse_zone: 'found' }));
  });
  const panel = await startJob(page, 'dns');
  // The reverse record is offered in the preview now, not on the form.
  await expect(panel.getByRole('checkbox', { name: 'Also create the reverse (PTR) record' })).toHaveCount(0);

  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await nextStep(panel, 3, 'Details');
  await panel.getByPlaceholder('host or @').fill('host1');
  await panel.getByRole('textbox', { name: 'Value', exact: true }).fill('10.0.0.5');
  await nextStep(panel, 4, 'Check what will be made');
  const preview = panel.locator('[data-write-preview]');
  await expect(preview).toContainText('Add DNS name host1.example.com pointing to 10.0.0.5');
  await expect(preview.locator('[data-checked-against]')).toHaveText(/No identical record exists in example\.com\./);
  expect(sent.at(-1)).toMatchObject({ dry: true, type: 'A' });
  expect(sent.at(-1)!.create_ptr).toBeUndefined();
  await preview.getByRole('checkbox', { name: /^Add the reverse record \(PTR\) for 10\.0\.0\.5/ }).check();
  await panel.getByRole('button', { name: 'Create', exact: true }).click();
  await expectStep(panel, 5, 'Built');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.at(-1)).toMatchObject({ dry: false, type: 'A', create_ptr: true });
});

test('a DNS form edit after Preview takes the preview away', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/dns/records', (r) => r.fulfill(json({ ok: true, dry_run: true, record: { name_in_zone: 'host1', type: 'A' } })));
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'record');
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await panel.getByPlaceholder('host or @').fill('host1');
  await panel.getByPlaceholder('192.0.2.10').fill('10.0.0.5');
  await panel.getByRole('button', { name: 'Preview' }).click();
  await expect(panel.getByText(/No identical record exists/)).toBeVisible();
  // The sentence must not vouch for a record nobody checked.
  await panel.getByPlaceholder('host or @').fill('host2');
  await expect(panel.getByText(/No identical record exists/)).toHaveCount(0);
  await expect(panel.getByText(/host2\.example\.com/)).toHaveCount(0);
});

test('Reserve an IP can give the address its DNS name in the same step', async ({ page }) => {
  await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/1', name: 'acme-systems' }] })));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
  await page.route('**/api/ipam/subnets*', (r) =>
    r.fulfill(json({ subnets: [{ id: 'ipam/subnet/1', address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] })),
  );
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/selfservice/allocate', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.0.42.1' }], record: { dry_run: true } }));
  });
  const panel = await startJob(page, 'ip');
  await pickNetwork(panel, 'ipam/ip_space/1', 'ipam/subnet/1');
  const dnsBox = panel.getByRole('checkbox', { name: 'Also give it a DNS name' });

  // One address gets one name: with a count of 2 the page says why there is no option.
  await panel.getByRole('button', { name: 'Change how many', exact: true }).click();
  await expectStep(panel, 2, 'How many addresses?');
  await panel.getByRole('spinbutton', { name: 'How many addresses' }).fill('2');
  await nextStep(panel, 3, 'Name the device');
  await expect(dnsBox).toHaveCount(0);
  await expect(panel.getByText('A device and a DNS name can be added when you take one address.')).toBeVisible();
  await panel.getByRole('button', { name: 'Change how many', exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'How many addresses' }).fill('1');
  await nextStep(panel, 3, 'Name the device');

  await dnsBox.check();
  await panel.getByRole('textbox', { name: 'Name (optional)' }).fill('printer-3');
  // Preview waits for a zone, so a half-filled DNS name is never sent.
  await expect(panel.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
  await pickOption(panel.getByRole('combobox', { name: 'Zone', exact: true }), 'dns/auth_zone/z1');
  await panel.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = panel.locator('[data-write-preview]');
  await expect(preview).toContainText('Take 10.0.42.1 and name it printer-3');
  await expect(preview).toContainText('Add DNS name printer-3.example.com pointing to 10.0.42.1');
  expect(sent.at(-1)).toMatchObject({ dry: true, dns: { zone_id: 'dns/auth_zone/z1', name: 'printer-3', type: 'A' } });
  await preview.getByRole('checkbox', { name: /^Add the reverse record \(PTR\)/ }).check();
  await panel.locator('.wizard-nav').getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(panel, 5, 'Address reserved');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.at(-1)).toMatchObject({ dry: false, dns: { zone_id: 'dns/auth_zone/z1', name: 'printer-3', type: 'A', create_ptr: true } });
});

// Forward and reverse zones in one list made it too long to search (owner,
// 2026-11-09). Each zone picker now lists one kind, and every one can search.
const MIXED = {
  zones: [
    { id: 'dns/auth_zone/f1', fqdn: 'example.com.' },
    { id: 'dns/auth_zone/f2', fqdn: 'lab.example.com.' },
    { id: 'dns/auth_zone/r1', fqdn: '10.in-addr.arpa.' },
    { id: 'dns/auth_zone/r2', fqdn: '8.b.d.0.1.0.0.2.ip6.arpa.' },
  ],
};
const optionValues = (sel: import('@playwright/test').Locator) =>
  sel.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean));

test('the DNS form lists forward zones, and only reverse zones for PTR', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(MIXED)));
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'record');
  const zone = panel.getByRole('combobox', { name: 'Zone' });
  await expect.poll(() => optionValues(zone)).toEqual(['dns/auth_zone/f1', 'dns/auth_zone/f2']);
  await pickOption(zone, 'dns/auth_zone/f1');
  await pickOption(panel.getByRole('combobox', { name: 'Type' }), 'PTR');
  // The forward zone no longer fits, so it is dropped rather than kept out of sight.
  await expect(zone).toHaveValue('');
  await expect.poll(() => optionValues(zone)).toEqual(['dns/auth_zone/r1', 'dns/auth_zone/r2']);
  // Two zones is too short a list to search, so it is a plain dropdown.
  expect(await zone.evaluate((el) => el.tagName)).toBe('SELECT');
  await pickOption(zone, { label: '8.b.d.0.1.0.0.2.ip6.arpa.' });
  await expect(zone).toHaveValue('dns/auth_zone/r2');
});

test('Manage Records switches between forward and reverse zones', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(MIXED)));
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'records');
  const zone = panel.getByRole('combobox', { name: 'Zone' });
  await expect.poll(() => optionValues(zone)).toEqual(['dns/auth_zone/f1', 'dns/auth_zone/f2']);
  await panel.getByRole('radio', { name: 'Reverse zones' }).check();
  await expect.poll(() => optionValues(zone)).toEqual(['dns/auth_zone/r1', 'dns/auth_zone/r2']);
  // A list of eight or fewer is a plain dropdown (FilterSelect SEARCH_FROM).
  expect(await zone.evaluate((el) => el.tagName)).toBe('SELECT');
});

test('the page is named for the menu button, and its lists are pickers', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(MIXED)));
  await page.goto('/#selfservice');
  // The page title follows the selected job.
  await expect(page.getByRole('heading', { level: 1, name: 'Reserve an IP' })).toBeVisible();
  const get = await openTask(page, 'address');
  await expect(get.getByRole('heading', { level: 2, name: 'Reserve an IP' })).toBeVisible();
  // The baseline lists are short, so each is a plain dropdown with no search box.
  await get.getByText('More options').click();
  await expect(get.getByRole('combobox', { name: 'Address block', exact: true })).toBeAttached();
  const manage = await openTask(page, 'addresses');
  await expect(manage.getByRole('combobox', { name: 'IP space', exact: true })).toBeAttached();
  await expect(manage.getByRole('combobox', { name: 'Network', exact: true })).toBeAttached();
});
