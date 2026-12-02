import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { openJob, shownJob } from './page-fixtures';

// Automate is one page and one list of jobs (owner's pick A 1, 2026-12-01).
// Get an address, Provision and the Editor became jobs on it, and every old
// address still opens the matching job with the same things filled in.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const SPACE = 'ipam/ip_space/1';
const SUBNET = 'ipam/subnet/1';

async function fakeLists(page: Page) {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [{ id: SPACE, name: 'acme-systems' }] })));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
  await page.route('**/api/ipam/subnets*', (r) =>
    r.fulfill(json({ subnets: [{ id: SUBNET, address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] })),
  );
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json({ views: [], zones: [{ id: 'dns/auth_zone/1', fqdn: 'corp.example.', name: 'corp.example.' }] })));
  await page.route('**/api/desk/runs*', (r) => r.fulfill(json({ tenant: 't1', runs: [] })));
}

const OLD = [
  ['/#selfservice', 'ip', 'Get an IP address'],
  ['/#selfservice?task=record', 'dns', 'Add a DNS name'],
  ['/#selfservice?task=records', 'records', 'Change a DNS record'],
  ['/#selfservice?task=addresses', 'giveback', 'Give back an address'],
  ['/#provision', 'network', 'Make a new network'],
  ['/#editor', 'edit', 'Edit anything else'],
] as const;

for (const [from, job, title] of OLD) {
  test(`${from} opens ${title} on Automate`, async ({ page }) => {
    await fakeLists(page);
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`#automate\\?job=${job}(&|$)`));
    await expect(shownJob(page)).toHaveAttribute('data-automate-job', job);
    await expect(shownJob(page).getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Automate jobs' }).getByRole('link', { name: title, exact: true })).toHaveAttribute('aria-current', 'page');
  });
}

test('#provision opens the full form, and Fewer options goes back to the short one', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#provision');
  const job = shownJob(page);
  await expect(job.locator('[data-provision-page]')).toBeVisible();
  await job.getByRole('button', { name: 'Fewer options' }).click();
  await expect(job.locator('[data-provision-page]')).toBeHidden();
  await expect(job.getByRole('button', { name: 'More options' })).toBeVisible();
});

test('an Editor link keeps what it asked for', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#editor?type=address_block');
  await expect(page).toHaveURL(/#automate\?job=edit&type=address_block$/);
  await expect(shownJob(page).getByRole('button', { name: 'Address block', exact: true })).toHaveClass(/pick-on/);
});

test('an old link followed while the app is open opens its job too', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#overview');
  await page.evaluate(() => { window.location.hash = '#editor?type=host'; });
  await expect(page).toHaveURL(/#automate\?job=edit&type=host$/);
  await expect(shownJob(page).getByRole('button', { name: 'Host', exact: true })).toHaveClass(/pick-on/);
  // Back leaves the job rather than landing on the old address again.
  await page.goBack();
  await expect(page).toHaveURL(/#overview$/);
});

test('the page menu no longer lists Get an address, Provision or Editor', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  await expect(shownJob(page)).toHaveAttribute('data-automate-job', 'ip');
  for (const name of ['Get an address', 'Provision', 'Editor']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('the job list is a list of links, and picking one moves focus to its heading', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  const nav = page.getByRole('navigation', { name: 'Automate jobs' });
  await expect(nav.getByRole('link')).toHaveText([
    'Describe a job', 'Get an IP address', 'Add a DNS name', 'Make a new network', 'Set up a branch office', 'Get a demo ready',
    'Give back an address', 'Change a DNS record', 'Edit anything else', 'Made with Bloxsmith',
  ]);
  await expect(nav.getByRole('link', { name: 'Made with Bloxsmith' })).toHaveAttribute('href', '#made');
  await nav.getByRole('link', { name: 'Add a DNS name' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Add a DNS name' })).toBeFocused();
  await expect(nav.getByRole('link', { name: 'Add a DNS name' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current]')).toHaveCount(1);
});

test('on a phone the list folds to the job and Pick another job', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeLists(page);
  await page.goto('/#automate?job=dns');
  const nav = page.getByRole('navigation', { name: 'Automate jobs' });
  await expect(nav).toBeHidden();
  const pick = page.getByRole('button', { name: 'Pick another job' });
  await expect(pick).toHaveAttribute('aria-expanded', 'false');
  await pick.click();
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: 'Give back an address' }).click();
  await expect(nav).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name: 'Give back an address' })).toBeFocused();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(wide).toBe(false);
});

// ---- the same preview, from the list and from an old link ----

async function previewReservation(page: Page, from: 'list' | 'link') {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/selfservice/allocate', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    return r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.0.42.7' }], fixed_address: { dry_run: true, address: '10.0.42.7', mac: 'aa:bb:cc:dd:ee:01', name: 'printer-3' } }));
  });
  let job;
  if (from === 'list') {
    await page.goto('/#overview');
    await page.goto('/#automate');
    job = await openJob(page, 'Get an IP address');
    await job.getByRole('combobox', { name: 'IP space' }).selectOption(SPACE);
    await job.getByRole('combobox', { name: 'Subnet' }).selectOption(SUBNET);
    await job.getByText('More options').click();
    await job.getByRole('checkbox', { name: 'Lock to one device (MAC address)' }).check();
  } else {
    await page.goto('about:blank');
    await page.goto(`/#selfservice?space=${encodeURIComponent(SPACE)}&subnet=${encodeURIComponent(SUBNET)}&network=10.0.42.0%2F24&reserve=1`);
    job = shownJob(page);
    // The link opens More options and ticks the lock by itself.
    await expect(job.getByRole('checkbox', { name: 'Lock to one device (MAC address)' })).toBeChecked();
    await expect(job.getByRole('combobox', { name: 'Subnet' })).toHaveValue(SUBNET);
  }
  await job.getByPlaceholder('host-01').fill('printer-3');
  await job.getByRole('textbox', { name: 'Device MAC address' }).fill('aa:bb:cc:dd:ee:01');
  await job.getByRole('button', { name: 'Preview' }).click();
  await expect(job.getByText(/Only the device aa:bb:cc:dd:ee:01 will get it from DHCP/)).toBeVisible();
  return sent;
}

test('a MAC reservation previews the same from the list and from an old link, and writes nothing', async ({ page }) => {
  await fakeLists(page);
  const fromList = await previewReservation(page, 'list');
  await page.unroute('**/api/selfservice/allocate');
  const fromLink = await previewReservation(page, 'link');
  expect(fromList).toHaveLength(1);
  expect(fromLink).toHaveLength(1);
  expect(fromList[0]).toMatchObject({ dry: true, count: 1, dhcp: { mac: 'aa:bb:cc:dd:ee:01', name: 'printer-3' } });
  expect(fromLink[0]).toEqual(fromList[0]);
});

async function previewRecord(page: Page, from: 'list' | 'link') {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/dns/records', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill(json({ ok: true, dry_run: true, record: { name_in_zone: 'printer-3', type: 'A', rdata: { address: '10.0.42.7' }, ttl: 600 } }));
  });
  let job;
  if (from === 'list') {
    await page.goto('/#automate');
    job = await openJob(page, 'Add a DNS name');
  } else {
    // A fresh load, as when the link is opened from a bookmark or another page.
    await page.goto('about:blank');
    await page.goto('/#selfservice?task=record');
    job = shownJob(page);
  }
  await job.getByRole('combobox', { name: 'Zone' }).selectOption('dns/auth_zone/1');
  await job.getByPlaceholder('host or @').fill('printer-3');
  await job.getByPlaceholder('e.g. 192.0.2.10').fill('10.0.42.7');
  await job.getByText('More options').click();
  await job.getByLabel('TTL (optional)').fill('600');
  await job.getByRole('button', { name: 'Preview' }).click();
  await expect.poll(() => sent.length).toBe(1);
  return sent;
}

test('a DNS record with its own TTL previews the same from the list and from an old link, and writes nothing', async ({ page }) => {
  await fakeLists(page);
  const fromList = await previewRecord(page, 'list');
  await page.unroute('**/api/dns/records');
  const fromLink = await previewRecord(page, 'link');
  expect(fromList[0]).toMatchObject({ dry: true, ttl: 600 });
  expect(fromLink[0]).toEqual(fromList[0]);
});

// ---- the header box looks up a device name ----

test('printer-02 in the header box is looked up, never asked', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/query', (r) => { asked += 1; return r.fulfill(json({ answer: 'x' })); });
  await page.goto('/#overview');
  const box = page.locator('[data-onebox]');
  await box.fill('printer-02');
  await expect(page.getByText('Enter: Look it up')).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/#dossier\?q=printer-02$/);
  expect(asked).toBe(0);
});

test('Automate has no Find box, and no bar above the list: Describe a job is its first row', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  await expect(page.getByRole('textbox', { name: /^Find/ })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Automate jobs' });
  const row = nav.getByRole('link').first();
  await expect(row).toHaveText('Describe a job');
  await expect(row).toHaveAttribute('href', '#automate?job=describe');
  // The describe box is not above the list any more; it is a job like the others.
  await expect(page.getByRole('heading', { level: 2, name: 'Get an IP address' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Describe the job' })).toHaveCount(0);
  // Styled like any other row.
  const look = (l: import('@playwright/test').Locator) => l.evaluate((el) => {
    const c = getComputedStyle(el);
    return [c.fontSize, c.paddingLeft, c.paddingTop, c.color, c.fontWeight];
  });
  expect(await look(row)).toEqual(await look(nav.getByRole('link', { name: 'Add a DNS name' })));
  await row.click();
  const pane = page.locator('[data-automate-job="describe"]');
  await expect(page.getByRole('heading', { level: 2, name: 'Describe a job' })).toBeFocused();
  await expect(pane.getByRole('textbox', { name: 'Describe the job' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Plan it' })).toBeVisible();
  await expect(row).toHaveAttribute('aria-current', 'page');
});

test('on a phone Describe a job is one more choice under Pick another job', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeLists(page);
  await page.goto('/#automate?job=dns');
  await page.getByRole('button', { name: 'Pick another job' }).click();
  await page.getByRole('navigation', { name: 'Automate jobs' }).getByRole('link', { name: 'Describe a job' }).click();
  await expect(page.locator('[data-automate-job="describe"]').getByRole('button', { name: 'Plan it' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});
