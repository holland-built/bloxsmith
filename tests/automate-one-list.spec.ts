import { pickOption } from './pick-option';
import { expectStep, nextStep, pickNetwork, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { installBaselineWorld, openJob, shownJob } from './page-fixtures';

// Every job has one address. Old addresses still open their matching job; the
// existing full forms keep their explicit links.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const SPACE = 'ipam/ip_space/1';
const SUBNET = 'ipam/subnet/1';

async function fakeLists(page: Page) {
  await installBaselineWorld(page);
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [{ id: SPACE, name: 'acme-systems' }] })));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: [{ id: SPACE, name: 'acme-systems' }] })));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
  await page.route('**/api/ipam/subnets*', (r) =>
    r.fulfill(json({ subnets: [{ id: SUBNET, address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] })),
  );
  await page.route('**/api/dns/zones*', (r) => r.fulfill(json({ views: [], zones: [{ id: 'dns/auth_zone/1', fqdn: 'corp.example.', name: 'corp.example.' }] })));
  await page.route('**/api/desk/runs*', (r) => r.fulfill(json({ tenant: 't1', runs: [] })));
}

const OLD = [
  ['/#selfservice', 'ip', 'Reserve an IP'],
  ['/#selfservice?task=record', 'dns', 'Add a DNS record'],
  ['/#selfservice?task=records', 'records', 'Edit DNS record'],
  ['/#selfservice?task=addresses', 'giveback', 'Return an IP'],
  ['/#editor', 'edit', 'Create or edit an item'],
] as const;

for (const [from, job, title] of OLD) {
  test(`${from} opens ${title} on Automate`, async ({ page }) => {
    await fakeLists(page);
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`#automate\\?job=${job}(&|$)`));
    await expect(shownJob(page)).toHaveAttribute('data-automate-job', job);
    if (job === 'ip') {
      await expect(page.locator('.calm-top h1')).toHaveText(title);
      await expectStep(shownJob(page), 1, 'Choose a network');
    } else if (job === 'dns') {
      await expect(page.locator('.calm-top h1')).toHaveText(title);
      await expect(shownJob(page).getByRole('heading', { name: 'New record', exact: true })).toBeVisible();
      await expect(wizard(page)).toHaveCount(0);
    } else if (job === 'edit') {
      await expectStep(wizard(page), 1, 'What kind of thing');
    } else {
      await expect(shownJob(page).getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
      await expect(page.locator('.calm-top h1')).toHaveText(title);
    }
  });
}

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

test('History keeps the old New menu and editor links out of the way', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#made');
  await expect(page.getByRole('tab', { name: 'Made in Bloxsmith' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'New', exact: true })).toHaveCount(0);
  for (const name of ['Provision', 'Editor']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('Make a change lists every job, and one press opens it', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  const list = page.locator('[data-job-choices]');
  await expect(list.getByRole('link')).toHaveText(['Reserve an IP', 'Add a DNS record', 'Return an IP', 'Edit DNS record', 'Describe a job']);
  await list.getByRole('link', { name: 'Add a DNS record' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#automate\?job=dns$/);
  await expect(list).toHaveCount(0);
  const form = shownJob(page);
  await expect(form.getByRole('combobox', { name: 'Zone', exact: true })).toBeFocused();
  await expect(form.getByRole('combobox', { name: 'IP space', exact: true })).toHaveCount(0);
});

test('at 1024 wide the job list and the record form fit without sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await fakeLists(page);
  for (const [at, shown] of [['/#automate', '[data-job-choices]'], ['/#automate?job=dns', '[data-add-record]']]) {
    await page.goto(at);
    await expect(page.locator(shown)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  }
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
    job = await openJob(page, 'Reserve an IP');
    await pickNetwork(job, SPACE, SUBNET);
  } else {
    await page.goto('about:blank');
    await page.goto(`/#selfservice?space=${encodeURIComponent(SPACE)}&subnet=${encodeURIComponent(SUBNET)}&network=10.0.42.0%2F24&reserve=1`);
    job = shownJob(page);
    await expect(job.getByRole('group', { name: 'Network', exact: true }).locator('[aria-pressed="true"]')).toHaveAttribute('data-value', SUBNET);
    await nextStep(job, 2, 'Name the device');
    await expect(job.getByText('This address is for one device, so its MAC address is needed.')).toBeVisible();
  }
  await job.getByPlaceholder('host-01').fill('printer-3');
  await job.getByRole('textbox', { name: 'Device MAC address' }).fill('aa:bb:cc:dd:ee:01');
  await nextStep(job, 3, 'Check what will be made');
  await expect(job.getByText(/DHCP gives it only to aa:bb:cc:dd:ee:01/)).toBeVisible();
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
  // A fresh load, as when the link is opened from a bookmark or another page.
  await page.goto('about:blank');
  await page.goto(from === 'list' ? '/#automate' : '/#selfservice?task=record');
  const job = from === 'list' ? await openJob(page, 'Add a DNS record') : shownJob(page);
  await pickOption(job.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/1');
  await job.getByPlaceholder('host or @').fill('printer-3');
  await job.getByPlaceholder('e.g. 192.0.2.10').fill('10.0.42.7');
  await job.getByLabel('TTL in seconds (optional)').fill('600');
  await expect.poll(() => sent.at(-1)?.ttl).toBe(600);
  return sent;
}

test('a DNS record with its own TTL previews the same from the list and from an old link, and writes nothing', async ({ page }) => {
  await fakeLists(page);
  const fromList = await previewRecord(page, 'list');
  await page.unroute('**/api/dns/records');
  const fromLink = await previewRecord(page, 'link');
  expect(fromList.at(-1)).toMatchObject({ dry: true, ttl: 600 });
  expect(fromLink.at(-1)).toEqual(fromList.at(-1));
  expect([...fromList, ...fromLink].every((b) => b.dry === true)).toBe(true);
});

// ---- the search looks up a device name ----

test('printer-02 in the search is looked up, never asked', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/query', (r) => { asked += 1; return r.fulfill(json({ answer: 'x' })); });
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const box = page.getByRole('combobox', { name: 'Search tabs, IP or hostname' });
  await box.fill('printer-02');
  await expect(page.getByRole('listbox', { name: 'Results' }).getByRole('option')).toHaveText([/^Search everything for printer-02/]);
  await box.press('Enter');
  await expect(page).toHaveURL(/#dossier\?q=printer-02$/);
  expect(asked).toBe(0);
});

test('Describe a job keeps its direct link on the list of jobs', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  await expect(page.locator('[data-job-choices]').getByRole('link', { name: 'Describe a job' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Find/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Describe the job' })).toHaveCount(0);
  await page.goto('/#automate?job=describe');
  const pane = page.locator('[data-automate-job="describe"]');
  await expect(pane.getByRole('textbox', { name: 'Describe the job' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Plan it' })).toBeVisible();
});
