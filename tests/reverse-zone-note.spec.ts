import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { openTask } from './page-fixtures';

// Infoblox makes the reverse (PTR) record only when a reverse zone covers the
// address. Every A or AAAA preview now says whether one does (reverse_zone,
// go/internal/edit/reverse.go), and with none the preview's PTR line says so
// and cannot be ticked (ui/src/lib/writeLines.js ptrLine).

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ZONES = { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'example.com.' }] };
const OFF = (a: string, zone: string) => `No reverse zone covers ${a} yet, so this cannot be made. To offer it, add the reverse zone ${zone} under Create or edit an item, then preview again.`;

test('Reserve an IP: the preview warns when no reverse zone covers the address', async ({ page }) => {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/1', name: 'acme-systems' }] })));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
  await page.route('**/api/ipam/subnets*', (r) =>
    r.fulfill(json({ subnets: [{ id: 'ipam/subnet/1', address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] })),
  );
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/selfservice/allocate', (r) =>
    r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.0.42.1' }], record: { dry_run: true }, reverse_zone: 'none' })),
  );
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'address');
  await pickOption(panel.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/1');
  await panel.getByText('More options').click();
  await panel.getByRole('checkbox', { name: 'Also give it a DNS name' }).check();
  await panel.getByPlaceholder('host-01').fill('printer-3');
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await panel.getByRole('button', { name: 'Preview' }).click();
  const line = panel.locator('[data-write-line="ptr"]');
  await expect(line.locator('[data-line-off]')).toHaveText(OFF('10.0.42.1', '42.0.10.in-addr.arpa'));
  await expect(line.locator('[data-line-off]')).toHaveClass(/text-warn/);
  await expect(line.getByRole('checkbox')).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Make these 2 changes' })).toBeVisible();
});

test('Create a DNS record: the preview warns when no reverse zone covers the address, and drops it after an edit', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json(ZONES)));
  await page.route('**/api/dns/records', (r) =>
    r.fulfill(json({ ok: true, dry_run: true, record: { name_in_zone: 'host1', type: 'A' },
      reverse_zone: 'none' })),
  );
  await page.goto('/#selfservice');
  const panel = await openTask(page, 'record');
  await pickOption(panel.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await panel.getByPlaceholder('host or @').fill('host1');
  await panel.getByPlaceholder('192.0.2.10').fill('10.0.0.5');
  await panel.getByRole('button', { name: 'Preview' }).click();
  const note = panel.locator('[data-write-line="ptr"] [data-line-off]');
  await expect(note).toHaveText(OFF('10.0.0.5', '0.0.10.in-addr.arpa'));
  await panel.getByPlaceholder('192.0.2.10').fill('10.0.0.6');
  await expect(note).toHaveCount(0);
});
