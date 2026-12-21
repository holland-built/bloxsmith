import { pickOption } from './pick-option';
import { expectStep, nextStep, pickNetwork, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { installBaselineWorld, openJob, shownJob } from './page-fixtures';

// The five quick jobs share one wizard. Old addresses still open their
// matching job; the existing full forms keep their explicit links.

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
  ['/#provision', 'network', 'Create a network'],
  ['/#editor', 'edit', 'Create or edit an item'],
] as const;

for (const [from, job, title] of OLD) {
  test(`${from} opens ${title} on Automate`, async ({ page }) => {
    await fakeLists(page);
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`#automate\\?job=${job}(&|$)`));
    await expect(shownJob(page)).toHaveAttribute('data-automate-job', job);
    if (job === 'ip') {
      await expect(page.locator('main h1')).toHaveText(title);
      await expectStep(shownJob(page), 1, 'Choose a network');
    } else if (job === 'dns') {
      await expectStep(shownJob(page), 1, 'What do you want to do');
      await expect(shownJob(page).getByRole('radio', { name: title, exact: true })).toBeChecked();
    } else if (job === 'edit') {
      await expectStep(wizard(page), 1, 'What kind of thing');
    } else {
      await expect(shownJob(page).getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
      await expect(page.locator('main h1')).toHaveText(title);
    }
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

test('the New menu names each job once and links to it', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#made');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const items = page.getByRole('menu', { name: 'New' }).getByRole('menuitem');
  expect(await items.evaluateAll((els) => els.map((el) => [el.textContent, el.getAttribute('href')]))).toEqual([
    ['IP address', '#automate?job=ip'], ['DNS record', '#automate?job=dns&step=2'], ['Network', '#automate?job=network'],
    ['Site', '#automate?job=branch'], ['Blocked website', '#lists'], ['Describe it to AI', '#automate?job=describe'],
    ['Return an IP', '#automate?job=giveback'], ['Edit a DNS record', '#automate?job=records'],
    ['Create or edit any item', '#automate?job=edit'], ['Delete any item', '#made?other=1'],
  ]);
  for (const name of ['Provision', 'Editor']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('five plain choices share one steps bar and a pick moves to Where', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('radio')).toHaveCount(5);
  for (const name of ['Reserve an IP', 'Add a DNS record', 'Create a network', 'Build a site', 'Build a demo']) {
    await expect(box.getByRole('radio', { name, exact: true })).toBeVisible();
  }
  // A choice opens its Where step; the chooser is no longer on screen.
  await box.getByRole('radio', { name: 'Add a DNS record' }).click();
  await expect(page).toHaveURL(/#automate\?job=dns&step=2$/);
  await expectStep(wizard(page), 2, 'Where');
  await expect(wizard(page).getByRole('combobox', { name: 'Zone', exact: true })).toBeVisible();
  await expect(wizard(page).getByRole('combobox', { name: 'IP space', exact: true })).toHaveCount(0);
  await expect(wizard(page).getByRole('heading', { name: 'Where', exact: true })).toBeFocused();
});

test('at 1024 wide the choices and steps stay in one column without sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await fakeLists(page);
  await page.goto('/#automate?job=dns');
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await nextStep(box, 2, 'Where');
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('radio', { name: 'Add a DNS record' })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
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
    await nextStep(job, 2, 'How many addresses?');
    await nextStep(job, 3, 'Name the device');
    await expect(job.getByText('This address is for one device, so its MAC address is needed.')).toBeVisible();
  }
  await job.getByPlaceholder('host-01').fill('printer-3');
  await job.getByRole('textbox', { name: 'Device MAC address' }).fill('aa:bb:cc:dd:ee:01');
  await nextStep(job, 4, 'Check what will be made');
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
  let job;
  if (from === 'list') {
    await page.goto('/#automate');
    job = await openJob(page, 'Add a DNS record');
  } else {
    // A fresh load, as when the link is opened from a bookmark or another page.
    await page.goto('about:blank');
    await page.goto('/#selfservice?task=record');
    job = shownJob(page);
    await nextStep(job, 2, 'Where');
  }
  await pickOption(job.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/1');
  await nextStep(job, 3, 'Details');
  await job.getByPlaceholder('host or @').fill('printer-3');
  await job.getByPlaceholder('e.g. 192.0.2.10').fill('10.0.42.7');
  await job.getByLabel('Lifetime in seconds (optional)').fill('600');
  await nextStep(job, 4, 'Check what will be made');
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

test('Describe a job keeps its direct link outside the five quick choices', async ({ page }) => {
  await fakeLists(page);
  await page.goto('/#automate');
  await expect(wizard(page).getByRole('radio')).toHaveCount(5);
  await expect(page.getByRole('textbox', { name: /^Find/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Describe the job' })).toHaveCount(0);
  await page.goto('/#automate?job=describe');
  const pane = page.locator('[data-automate-job="describe"]');
  await expect(pane.getByRole('textbox', { name: 'Describe the job' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Plan it' })).toBeVisible();
});
