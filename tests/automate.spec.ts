import { test, expect } from './fixtures';
import { installBaselineWorld, openJob, shownJob } from './page-fixtures';
import { expectStep, nextStep, startJob } from './wizard-helpers';

// The Automate page: pick a job, Preview, Build, and the item appears under Made
// with Bloxsmith on this page. Get an IP address and Add a DNS name are Get an
// address's forms since 2026-12-01; their specs are selfservice-*.spec.ts,
// dhcp-reservation.spec.ts and automate-one-list.spec.ts. The recorded jobs
// here are Make a new network, Set up a branch office and Get a demo ready. Remove for the whole job is on Made with
// Bloxsmith, where it lists what is still there before deleting it.
// The server side (recording exact IDs, removing only those) is pinned by
// go/internal/server/desk_test.go; this pins what a person sees and clicks.

function json(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const HERE = 'tenant-a/-';
const RUN = {
  tenant: HERE,
  id: 'r-20261105-120000-ab12',
  job: 'ip',
  title: 'IP address for printer-02: 10.2.1.7',
  created: '2026-11-05T12:00:00Z',
  status: 'built',
  objects: [{ id: 'ipam/address/a1', kind: 'address', label: '10.2.1.7', state: 'created' }],
};

// The made list under the form is fetched once it scrolls into view.
async function madeList(page: import('@playwright/test').Page) {
  // Scroll the list itself into view: a form that grows after a scroll to the
  // bottom would push it out of view again, and then it never loads.
  const list = page.locator('[data-panel-id="automate-recent"]');
  await list.scrollIntoViewIfNeeded();
  return list;
}

const BLOCKS = { blocks: [{ id: 'ipam/address_block/b1', address: '10.9.0.0', cidr: 16, name: 'lab-block' }] };

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/desk/spaces', (route) => json(route, { spaces: [
    { id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '250 of 256 addresses free' },
  ] }));
  await page.route('**/api/ipam/subnets*', (route) => json(route, { subnets: [
    { id: 'ipam/subnet/s2', address: '10.2.1.0', cidr: 24, name: 'office-b' },
  ] }));
  await page.route('**/api/ipam/blocks*', (route) => json(route, BLOCKS));
});

// Make a new network up to its Preview button: a space, a block and a size.
async function fillNetwork(page: import('@playwright/test').Page) {
  const job = await startJob(page, 'network');
  await expect(job.getByRole('combobox', { name: 'IP space' }).locator('option[value="ipam/ip_space/a"]')).toBeAttached();
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await job.getByRole('combobox', { name: 'Address block' }).selectOption('ipam/address_block/b1');
  await nextStep(job, 3, 'Details');
  await job.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  return job;
}

test('make a new network: preview, build, then remove it', async ({ page }) => {
  const NET = { ...RUN, job: 'network', title: 'Network 10.9.4.0/26', objects: [{ id: 'ipam/subnet/n1', kind: 'subnet', label: '10.9.4.0/26', state: 'created' }] };
  let runs: unknown[] = [];
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs }));
  await page.route('**/api/desk/run', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    posted.push(body);
    if (body.dry) return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } });
    runs = [NET];
    return json(route, { ok: true, run: NET });
  });
  await page.route('**/api/desk/remove', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.dry) return json(route, { dry_run: true, run: NET, would_remove: [{ id: 'ipam/subnet/n1', label: '10.9.4.0/26', exists: true }] });
    runs = [{ ...NET, status: 'removed', objects: [{ ...NET.objects[0], state: 'removed' }] }];
    return json(route, { ok: true, run: runs[0] });
  });

  const job = await fillNetwork(page);
  await expect((await madeList(page)).getByText('Nothing made on this page is still in this account.')).toBeVisible();
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  const preview = job.locator('[data-write-preview]');
  await expect(preview).toContainText('Preview. Nothing has been changed yet.');
  await expect(preview).toContainText('Make network 10.9.4.0/26');
  await expect(preview).toContainText('64 addresses, in 10.9.0.0/16 (65,536 addresses), lab-block.');
  expect(posted[0]).toEqual({ job: 'network', dry: true, input: { space: 'ipam/ip_space/a', block_id: 'ipam/address_block/b1', cidr: 26, name: '' } });

  await job.getByRole('button', { name: 'Build it', exact: true }).click();
  await expect(job.getByText('Done. 10.9.4.0/26 is made. Remove it any time from Made with Bloxsmith.')).toBeVisible();
  expect(posted[1]).toMatchObject({ job: 'network', dry: false });

  const made = await madeList(page);
  await expect(made.locator('[data-made-recent] li')).toHaveCount(1);
  await expect(made.locator('[data-made-recent]')).toContainText('10.9.4.0/26');
  await made.getByRole('link', { name: 'See everything made' }).click();

  const row = page.locator(`[data-run="${NET.id}"]`);
  await expect(row).toContainText('Network 10.9.4.0/26');
  await expect(row).toContainText('Built');

  await row.getByRole('button', { name: 'Remove' }).click();
  const plan = row.locator('[data-remove-plan]');
  await expect(plan).toContainText('Preview. Nothing has been changed yet.');
  await expect(plan).toContainText('Delete 10.9.4.0/26');
  await plan.getByRole('button', { name: 'Make this change' }).click();
  // The job's line goes once nothing is left; the thing it made now reads Deleted.
  await expect(row.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(page.locator('[data-made-item]')).toHaveCount(0);
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.locator('[data-made-item]').filter({ hasText: '10.9.4.0/26' })).toContainText('Deleted');
});

test('changing an answer after Preview takes the Build button away', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/desk/run', (route) => json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } }));
  const job = await fillNetwork(page);
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  await job.getByRole('button', { name: 'Back', exact: true }).click();
  await expectStep(job, 3, 'Details');
  await job.getByPlaceholder('e.g. demo-lab').fill('changed');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
});

test('a slow Preview from a job left behind never appears in the new job', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/desk/run', async (route) => {
    await held;
    return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } });
  });
  const job = await fillNetwork(page);
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(job.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
  await page.evaluate(() => { window.location.hash = 'automate?job=dns'; });
  const other = shownJob(page);
  await expect(other).toHaveAttribute('data-automate-job', 'dns');
  release();
  await expectStep(other, 1, 'What do you want to do');
  await expect(other.locator('[data-write-preview]')).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
});

test('a run that could not be fully removed says so and offers Remove again', async ({ page }) => {
  const stuck = { ...RUN, status: 'remove-failed', error: '1 item(s) could not be removed. Remove again to retry them.',
    objects: [{ ...RUN.objects[0], state: 'failed', error: 'delete failed (500)' }] };
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [stuck] }));
  await page.goto('/#automate');
  const row = (await madeList(page)).locator(`[data-run="${RUN.id}"]`);
  await expect(row).toContainText('Some items were not confirmed as removed');
  await expect(row).toContainText('10.2.1.7: could not be removed (delete failed (500))');
  await expect(row.getByRole('button', { name: 'Remove' })).toBeVisible();
});

test('a failed Remove says which items are unknown, refused or never sent', async ({ page }) => {
  const cases = [
    { outcome: 'unknown', status: 'Some items may or may not have been removed', item: '10.2.1.7: result unknown' },
    { outcome: 'refused', status: 'Infoblox refused to remove some items', item: '10.2.1.7: could not be removed' },
    { outcome: 'not-sent', status: 'Some items were kept, and their delete was never sent', item: '10.2.1.7: not removed, the delete was never sent' },
  ];
  for (const c of cases) {
    const stuck = { ...RUN, status: 'remove-failed', error: '1 item(s) need checking.',
      objects: [{ ...RUN.objects[0], state: 'failed', outcome: c.outcome, error: 'the reason' }] };
    await page.unroute('**/api/desk/runs');
    await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [stuck] }));
    await page.goto('/#automate');
    await page.reload();
    const row = (await madeList(page)).locator(`[data-run="${RUN.id}"]`);
    await expect(row).toContainText(c.status);
    await expect(row).toContainText(c.item);
  }
});

test('the Automate group opens Quick jobs from the side menu and phone menu', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const rail = page.locator('[data-job-rail]');
  await rail.getByRole('button', { name: 'Automate pages' }).click();
  await rail.getByRole('link', { name: 'Quick jobs', exact: true }).click();
  await expect(page).toHaveURL(/#automate$/);
  await expect(shownJob(page)).toHaveAttribute('data-automate-job', 'ip');
  await expect(page.getByRole('heading', { name: 'Quick jobs', level: 1 })).toBeVisible();
  await expect(page.locator('[data-about-page="Quick jobs"]')).toContainText('Changes your Infoblox');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'All pages', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Quick jobs', exact: true }).click();
  await expect(page).toHaveURL(/#automate$/);
  await expect(shownJob(page)).toHaveAttribute('data-automate-job', 'ip');
});

test('your IP space is first and picked for you, with the reason shown', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/desk/spaces', (route) => json(route, { spaces: [
    { id: 'ipam/ip_space/mine', name: 'team-lab', yours: true, reason: 'Named for you' },
    { id: 'ipam/ip_space/big', name: 'Big Lab', yours: false, reason: '5,000 of 6,000 addresses free' },
  ] }));
  const job = await startJob(page, 'network');
  // A short list keeps the reason in brackets; a long one shows it on the right.
  const space = job.getByRole('combobox', { name: 'IP space' });
  await expect(space).toHaveValue('ipam/ip_space/mine');
  await expect(space.locator('option')).toHaveText([
    'Pick an IP space', 'team-lab (Named for you)', 'Big Lab (5,000 of 6,000 addresses free)']);
  await space.selectOption('ipam/ip_space/big');
  await expect(space).toHaveValue('ipam/ip_space/big');
  // The buttons above the list are gone.
  await expect(job.getByText('Suggested:')).toHaveCount(0);
  await expect(job.getByRole('button', { name: /team-lab|Big Lab/ })).toHaveCount(0);
});

test('make a new network: pick a block and say how many devices need an address', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/desk/run', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    posted.push(body);
    return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } });
  });
  await page.goto('/#automate');
  const job = await openJob(page, 'Make a new network');
  await expect(job.getByRole('combobox', { name: 'IP space' }).locator('option[value="ipam/ip_space/a"]')).toBeAttached();
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await job.getByRole('combobox', { name: 'Address block' }).selectOption('ipam/address_block/b1');
  await nextStep(job, 3, 'Details');
  await job.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(job.getByRole('option', { name: '10.9.0.0/16 (65,536 addresses), lab-block' })).toBeAttached();
  await nextStep(job, 3, 'Details');
  const devices = job.getByRole('spinbutton', { name: 'How many devices need an address?' });
  // 300 devices is more than the biggest network this form makes (/24), so it
  // says so and there is nothing to preview.
  await devices.fill('300');
  await expect(job.locator('[data-size-words]')).toHaveText('That is more than this form can make. The biggest network here holds 254 devices (/24).');
  await expect(job.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  // 180 devices needs a /24.
  await devices.fill('180');
  await expect(job.locator('[data-size-words]')).toHaveText('256 addresses, 254 usable by devices');
  // 1 device still gets the smallest network offered, a /29.
  await devices.fill('1');
  await expect(job.locator('[data-size-words]')).toHaveText('8 addresses, 6 usable by devices');
  await devices.fill('50');
  await expect(job.locator('[data-size-words]')).toHaveText('64 addresses, 62 usable by devices');
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(job.locator('[data-write-preview]')).toContainText('Make network 10.9.4.0/2664 addresses, in 10.9.0.0/16 (65,536 addresses), lab-block.');
  expect(posted[0]).toEqual({ job: 'network', dry: true, input: { space: 'ipam/ip_space/a', block_id: 'ipam/address_block/b1', cidr: 26, name: '' } });
});

test('make a new network for AWS: preview lists the held addresses, fewer devices, no /29', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/ipam/blocks*', (route) => json(route, { blocks: [
    { id: 'ipam/address_block/b1', address: '10.9.0.0', cidr: 16, name: 'lab-block' } ] }));
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/desk/run', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    posted.push(body);
    const held = body.input.cloud === 'aws' ? [
      { address: '10.9.4.33', label: 'Kept by AWS: router' },
      { address: '10.9.4.34', label: 'Kept by AWS: DNS' },
      { address: '10.9.4.35', label: 'Kept by AWS: future use' }] : undefined;
    return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.32', cidr: body.input.cidr, held } });
  });
  await page.goto('/#automate');
  const job = await openJob(page, 'Make a new network');
  await expect(job.getByRole('combobox', { name: 'IP space' }).locator('option[value="ipam/ip_space/a"]')).toBeAttached();
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await job.getByRole('combobox', { name: 'Address block' }).selectOption('ipam/address_block/b1');
  await nextStep(job, 3, 'Details');
  const devices = job.getByRole('spinbutton', { name: 'How many devices need an address?' });
  const forWhat = job.getByRole('group', { name: 'This network is for' });
  await expect(forWhat.getByRole('radio', { name: 'None' })).toBeChecked();

  // None: 1 device still gets a /29 and nothing is held.
  await devices.fill('1');
  await expect(job.locator('[data-size-words]')).toHaveText('8 addresses, 6 usable by devices');
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(job.locator('[data-write-preview]')).toContainText('Make network 10.9.4.32/298 addresses');
  await expect(job.locator('[data-held]')).toHaveCount(0);
  expect(posted[0].input).toEqual({ space: 'ipam/ip_space/a', block_id: 'ipam/address_block/b1', cidr: 29, name: '' });

  await job.getByRole('button', { name: 'Back', exact: true }).click();
  // AWS: the /29 becomes a /28, the smallest AWS allows, and 1 device cannot get a /29.
  // The size line counts the 3 addresses AWS keeps.
  await forWhat.getByRole('radio', { name: 'AWS' }).check();
  await expect(job.locator('[data-size-words]')).toHaveText('16 addresses, 11 usable by devices after 3 held back');
  // 12 devices plus AWS's 3 do not fit a /28 (14), so the size goes up to /27.
  await devices.fill('12');
  await expect(job.locator('[data-size-words]')).toHaveText('32 addresses, 27 usable by devices after 3 held back');
  await devices.fill('1');
  await expect(job.locator('[data-size-words]')).toHaveText('16 addresses, 11 usable by devices after 3 held back');
  // An empty box is no size, cloud or not.
  await devices.fill('');
  await expect(job.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  // A count typed before picking the cloud is kept, and the size grows to fit it.
  await forWhat.getByRole('radio', { name: 'None' }).check();
  await devices.fill('12');
  await expect(job.locator('[data-size-words]')).toHaveText('16 addresses, 14 usable by devices');
  await forWhat.getByRole('radio', { name: 'AWS' }).check();
  await expect(devices).toHaveValue('12');
  await expect(job.locator('[data-size-words]')).toHaveText('32 addresses, 27 usable by devices after 3 held back');
  await devices.fill('1');
  await expect(job.getByText('AWS does not allow a network smaller than /28')).toBeVisible();
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  const line = job.locator('[data-write-line="held"]');
  await expect(line).toContainText('Hold back 3 addresses for AWS');
  await expect(line).toContainText('10.9.4.33 (router), 10.9.4.34 (DNS), 10.9.4.35 (future use)');
  await expect(job.locator('[data-held]')).toHaveText('AWS keeps these in every network. That leaves 11 for devices.');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  expect(posted[1].input).toEqual({ space: 'ipam/ip_space/a', block_id: 'ipam/address_block/b1', cidr: 28, name: '', cloud: 'aws' });
});

// Remove sends the preview's ticked list, so an item it could not check, or
// showed as already gone, is not deleted (safety review, 2026-12-02).
test('Remove deletes only what its preview ticked', async ({ page }) => {
  const objs = [
    { id: 'ipam/address/a1', kind: 'address', label: 'address 10.9.4.5', state: 'created' },
    { id: 'dns/record/r1', kind: 'dns_record', label: 'DNS name one', state: 'created' },
    { id: 'ipam/address/a2', kind: 'address', label: 'address 10.9.4.6', state: 'created' },
  ];
  const net = { ...RUN, job: 'ip', title: 'Three things', objects: objs };
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [net] }));
  await page.route('**/api/desk/remove', (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    posts.push(b);
    if (b.dry === false) return json(route, { ok: true, run: { ...net, status: 'removed' } });
    return json(route, { dry_run: true, run: net, would_remove: [
      { id: 'ipam/address/a1', label: 'address 10.9.4.5', exists: true, status: 200 },
      { id: 'dns/record/r1', label: 'DNS name one', exists: false, gone: false, status: 500 },
      { id: 'ipam/address/a2', label: 'address 10.9.4.6', exists: false, gone: true, status: 404 } ] });
  });
  await page.goto('/#made');
  const row = page.locator(`[data-run="${RUN.id}"]`);
  await row.getByRole('button', { name: 'Remove' }).click();
  const plan = row.locator('[data-remove-plan]');
  await expect(plan.locator('[data-write-line="dns/record/r1"]')).toContainText('Could not check it, so it is left as it is.');
  await plan.getByRole('button', { name: 'Make this change' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({ run: RUN.id, dry: false, ids: ['ipam/address/a1'] });
});

test('Remove says when a network will be kept because it holds other things', async ({ page }) => {
  const net = { ...RUN, job: 'network', title: 'Network demo', objects: [{ id: 'ipam/subnet/s9', kind: 'subnet', label: '10.9.4.0/26', state: 'created' }] };
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [net] }));
  await page.route('**/api/desk/remove', (route) => json(route, { dry_run: true, run: net, would_remove: [
    { id: 'ipam/subnet/s9', label: '10.9.4.0/26', exists: true, blocked: 'This network now holds 2 address(es) this change did not make, so it was not deleted. Release them first.' } ] }));
  await page.goto('/#made');
  const row = page.locator(`[data-run="${RUN.id}"]`);
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row.locator('[data-remove-plan]')).toContainText('Will be kept: This network now holds 2 address(es)');
});

const SITE_PLAN = {
  ok: true, dry_run: true,
  subnets: [{ address: '10.9.0.0/25', name: 'acme-bench', id: '(dry-run)' }, { address: '10.9.0.128/27', name: 'acme-mgmt', id: '(dry-run)' }],
  dhcp_ranges: [{ id: '(dry-run)', start: '10.9.0.20', end: '10.9.0.120' }],
  dns_zone_fqdn: 'acme.lab.example.com', dns_zone_created: true,
  hosts: [{ fqdn: 'acme-jump01.acme.lab.example.com', id: '(dry-run)' }],
};

test('set up a branch office: preview lists what the template will make', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/templates', (route) => json(route, [
    { name: 'amer/lab/site-amer-lab.yaml', site: 'amer-lab', region: 'Americas', environment: 'lab', type: 'site', valid: true },
    { name: 'dns/corp.yaml', site: '', type: 'dns', valid: true },
  ]));
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/desk/run', async (route) => {
    posted.push(JSON.parse(route.request().postData() || '{}'));
    return json(route, SITE_PLAN);
  });
  await page.goto('/#automate');
  await openJob(page, 'Set up a branch office');
  const job = page.locator('[data-automate-job]:not([hidden])');
  await expect(job.getByRole('combobox', { name: 'IP space' }).locator('option[value="ipam/ip_space/a"]')).toBeAttached();
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await nextStep(job, 3, 'Details');
  await expect(job.getByRole('combobox', { name: 'Site template' }).locator('option')).toHaveCount(2); // placeholder + the one site template
  await job.getByRole('combobox', { name: 'Site template' }).selectOption('amer/lab/site-amer-lab.yaml');
  await job.getByRole('textbox', { name: 'Site name' }).fill('Acme Boston');
  await expect(job.getByRole('textbox', { name: 'Site name' })).toHaveValue('acme-boston');
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  const preview = job.locator('[data-write-preview]');
  await expect(preview.locator('[data-write-line] label > span > span:first-child')).toHaveText([
    'Make network 10.9.0.0/25 named acme-bench',
    'Make network 10.9.0.128/27 named acme-mgmt',
    'Add DHCP range 10.9.0.20 to 10.9.0.120',
    'Make DNS zone acme.lab.example.com',
    'Add host acme-jump01.acme.lab.example.com',
  ]);
  await expect(preview.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  await expect(preview).not.toContainText('{');
  expect(posted[0]).toEqual({ job: 'branch', dry: true, input: { template: 'amer/lab/site-amer-lab.yaml', site: 'acme-boston', space: 'ipam/ip_space/a', space_name: 'Amsterdam Lab' } });
});

test('get a demo ready: preview lists sample names and says when the server cannot start', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  const posted: Record<string, unknown>[] = [];
  await page.route('**/api/desk/run', async (route) => {
    posted.push(JSON.parse(route.request().postData() || '{}'));
    return json(route, { ...SITE_PLAN, sample_names: [{ label: 'www.acme.lab.example.com A 10.9.0.10' }],
      server: { ready: false, why: 'Set up the demo server first: a join token is required.' } });
  });
  await page.goto('/#automate');
  await openJob(page, 'Get a demo ready');
  const job = page.locator('[data-automate-job]:not([hidden])');
  await expect(job.getByRole('combobox', { name: 'IP space' }).locator('option[value="ipam/ip_space/a"]')).toBeAttached();
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await nextStep(job, 3, 'Details');
  await job.getByRole('textbox', { name: 'Customer or call name' }).fill('acme-bank');
  await job.getByRole('radio', { name: 'Europe' }).check();
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  const preview = job.locator('[data-write-preview]');
  await expect(preview).toContainText('Add DNS name www.acme.lab.example.com pointing to 10.9.0.10');
  await expect(preview.locator('[data-write-line="sample-ptr"] [data-line-off]')).toContainText('cannot make reverse records for its sample names yet');
  await expect(preview.getByRole('checkbox', { name: /^Add the reverse records \(PTR\)/ })).toBeDisabled();
  await expect(preview.locator('[data-write-line="server"]')).toContainText('It cannot start yet: Set up the demo server first');
  expect(posted[0]).toEqual({ job: 'demo', dry: true, input: { space: 'ipam/ip_space/a', space_name: 'Amsterdam Lab', customer: 'acme-bank', region: 'emea', include_server: true } });
});

test('a demo kit shows its demo server building, and a failed join points at the token', async ({ page }) => {
  const kit = { ...RUN, id: 'r-kit', job: 'demo', title: 'Demo for acme-bank', objects: [
    { id: 'dns/record/r1', kind: 'dns_record', label: 'www.acme.lab.example.com A 10.9.0.10', state: 'created' },
    { id: 'c-20261105-120000', kind: 'demo_server', label: 'demo server', state: 'created' }] };
  let status = 'building';
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [kit], demo: {
    'c-20261105-120000': { change: 'c-20261105-120000', status, ip: '10.99.0.7',
      error: status === 'failed' ? 'join: the VM did not join the Portal in time' : '' } } }));
  await page.goto('/#automate');
  const line = (await madeList(page)).locator('[data-demo-server="c-20261105-120000"]');
  await expect(line).toContainText('demo server 10.99.0.7: building, about 15 minutes in all');
  status = 'failed';
  await page.reload();
  await madeList(page);
  await expect(line).toContainText('did not finish');
  await expect(line).toContainText('If the join token has expired');
});

test('demo servers from the Demo server page are listed and removed only on request', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [], older_demos: [
    { change: 'c-20261101-100000', status: 'ready', ip: '10.99.0.5', created: '2026-11-01T10:00:00Z' }] }));
  let body: Record<string, unknown> = {};
  await page.route('**/api/desk/remove', async (route) => {
    body = JSON.parse(route.request().postData() || '{}');
    return json(route, { dry_run: true, would_remove: [{ id: 'c-20261101-100000', label: 'demo server 10.99.0.5', exists: true,
      parts: ['VM 211 (nios-demo) with its disk and seed', 'Reserved address 10.99.0.5'] }] });
  });
  await page.goto('/#made');
  const older = page.locator('[data-older-demos]');
  await expect(older).toContainText('Demo server 10.99.0.5');
  await older.getByRole('button', { name: 'Remove' }).click();
  await expect(older.locator('[data-remove-plan]')).toContainText('VM 211 (nios-demo) with its disk and seed');
  expect(body).toEqual({ demo_change: 'c-20261101-100000', dry: true });
});

test('after Preview, Get an IP address offers the same change as an Ansible playbook', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/ipam/spaces*', (route) => json(route, { spaces: [{ id: 'ipam/ip_space/a', name: 'Amsterdam Lab' }] }));
  await page.route('**/api/selfservice/allocate', (route) => json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.7' }] }));
  const job = await startJob(page, 'ip');
  await expect(job.locator('[data-ansible]')).toHaveCount(0);
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await job.getByRole('combobox', { name: 'Network' }).selectOption('ipam/subnet/s2');
  await nextStep(job, 3, 'Details');
  await job.getByRole('button', { name: 'Next', exact: true }).click();
  await job.getByText('Run this from Ansible instead').click();
  await job.getByRole('button', { name: 'Copy as Ansible playbook' }).click();
  await expect(job.locator('[data-ansible]').getByRole('status')).toContainText('Copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain('infoblox.universal_ddi.ipam_address:');
  expect(clip).toContain('next_available_id: "ipam/subnet/s2"');
});

test('Plan it opens the job with the answers filled in, and builds nothing', async ({ page }) => {
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  let built = false;
  await page.route('**/api/desk/run', (route) => { built = true; return json(route, {}); });
  await page.route('**/api/desk/plan', (route) => json(route, { unclear: 'the Thursday date', jobs: [
    { job: 'demo', answers: { customer: 'acme-bank', region: 'emea', include_server: false }, says: 'A demo for acme-bank in Europe' },
  ] }));
  await page.goto('/#automate?job=describe');
  await page.getByRole('textbox', { name: 'Describe the job' }).fill('demo for acme bank in europe, no server, on Thursday');
  await page.getByRole('button', { name: 'Plan it' }).click();
  const plan = page.locator('[data-plan]');
  await expect(plan).toContainText('Get a demo ready');
  await expect(plan).toContainText('Not planned: the Thursday date');
  await plan.getByRole('button', { name: 'Open this job' }).click();
  const job = page.locator('[data-automate-job]:not([hidden])');
  await nextStep(job, 2, 'Where');
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await nextStep(job, 3, 'Details');
  await expect(job.getByRole('textbox', { name: 'Customer or call name' })).toHaveValue('acme-bank');
  await expect(job.getByRole('radio', { name: 'Europe' })).toBeChecked();
  await expect(job.getByRole('checkbox', { name: /Include a demo DNS server/ })).not.toBeChecked();
  expect(built).toBe(false);
});

test('Remove is off, with the reason, when the change is not known to be on this account', async ({ page }) => {
  let tenant = HERE;
  let posts = 0;
  const { tenant: _recorded, ...unrecorded } = RUN;
  await page.route('**/api/desk/runs', (route) => json(route, { tenant, runs: [
    { ...RUN, id: 'r-here' }, { ...RUN, id: 'r-other', tenant: 'tenant-b/-' }, { ...unrecorded, id: 'r-old' },
    { ...RUN, id: 'r-done', tenant: 'tenant-b/-', status: 'removed', objects: [{ ...RUN.objects[0], state: 'removed' }] }],
    older_demos: [{ change: 'c-20261101-100000', status: 'ready', ip: '10.99.0.5', created: '2026-11-01T10:00:00Z' }] }));
  await page.route('**/api/desk/remove', (route) => { posts += 1; return json(route, { dry_run: true, would_remove: [] }); });
  await page.goto('/#made');
  const remove = (id: string) => page.locator(`[data-run="${id}"]`).getByRole('button', { name: 'Remove' });

  await expect(remove('r-here')).toBeEnabled();
  await expect(remove('r-other')).toBeDisabled();
  await expect(remove('r-other')).toHaveAccessibleDescription('Made on another account');
  await expect(page.locator('[data-run="r-other"]').getByText('Made on another account')).toBeVisible();
  await expect(remove('r-old')).toBeDisabled();
  await expect(remove('r-old')).toHaveAccessibleDescription('Account not recorded. Remove it in the Infoblox Portal.');
  await expect(page.locator('[data-run="r-old"]').getByText('Account not recorded. Remove it in the Infoblox Portal.')).toBeVisible();
  // Nothing left to remove: no button, so no reason either.
  await expect(remove('r-done')).toHaveCount(0);
  // (A job with nothing left has no line of its own now, so there is no card to hold a reason.)
  await expect(page.locator('[data-run="r-done"]')).toHaveCount(0);
  // A demo server from the Demo server page is never stranded.
  await expect(remove('c-20261101-100000')).toBeEnabled();

  tenant = '';
  await page.reload();
  for (const id of ['r-here', 'r-other', 'r-old', 'c-20261101-100000']) {
    await expect(remove(id)).toBeDisabled();
    await expect(remove(id)).toHaveAccessibleDescription('Cannot tell which account this is.');
  }
  expect(posts).toBe(0);
});

test('an older demo server is removed only on its own account, and an unrecorded demo points to the Demo server page', async ({ page }) => {
  const { tenant: _recorded, ...unrecorded } = RUN;
  const kit = { ...unrecorded, id: 'r-kit', objects: [{ id: 'c-kit', kind: 'demo_server', label: 'demo server', state: 'created' }] };
  let status = 'ready';
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [kit], demo: { 'c-kit': { change: 'c-kit', status } }, older_demos: [
    { change: 'c-here', status: 'ready', tenant: HERE }, { change: 'c-other', status: 'ready', tenant: 'tenant-b/-' }, { change: 'c-old', status: 'ready', tenant: '' }] }));
  await page.goto('/#made');
  const remove = (id: string) => page.locator(`[data-run="${id}"]`).getByRole('button', { name: 'Remove' });
  await expect(remove('c-here')).toBeEnabled();
  await expect(remove('c-old')).toBeEnabled();
  await expect(remove('c-other')).toBeDisabled();
  await expect(remove('c-other')).toHaveAccessibleDescription('Made on another account');
  await expect(remove('r-kit')).toHaveAccessibleDescription('Account not recorded. Tear down its demo server on the Demo server page.');
  // Once that server is gone, what is left is in the Portal.
  status = 'removed';
  await page.reload();
  // Its server now reads Deleted, so the job's line shows under All, not under Still there.
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'All', exact: true }).click();
  await expect(remove('r-kit')).toHaveAccessibleDescription('Account not recorded. Remove it in the Infoblox Portal.');
});

test('a job still going or needing attention stays on Automate, above the newest three', async ({ page }) => {
  const obj = (id: string, state = 'created') => ({ id: `ipam/address/${id}`, kind: 'address', label: id, state });
  const run = (id: string, over: object) => ({ ...RUN, id, title: id, objects: [obj(id)], ...over });
  await page.route('**/api/desk/runs', (route) => json(route, { tenant: HERE, runs: [
    run('r-building', { status: 'building', objects: [] }),
    run('r-removing', { status: 'removing' }),
    run('r-stuck', { status: 'remove-failed', error: 'One item was refused.', objects: [obj('10.2.1.8', 'failed')] }),
    run('r-half', { status: 'failed', error: 'Stopped part way.' }),
    run('r-cleared', { status: 'failed', objects: [obj('10.2.1.9', 'removed')] }),
    run('r-empty', { status: 'failed', error: 'Nothing was made.', objects: [] }),
    run('r-elsewhere', { status: 'failed', error: 'Stopped part way.', tenant: 'tenant-b/-' }),
    run('r-demo', { objects: [{ id: 'c-1', kind: 'demo_server', label: 'demo server', state: 'created' }] }),
    run('r-ok', {}),
  ], demo: { 'c-1': { change: 'c-1', status: 'failed', error: 'the VM did not start' } } }));
  await page.goto('/#automate');
  const made = await madeList(page);
  await expect(made.locator('[data-run]')).toHaveCount(5);
  for (const id of ['r-cleared', 'r-empty', 'r-elsewhere']) await expect(made.locator(`[data-run="${id}"]`)).toHaveCount(0);
  for (const id of ['r-building', 'r-removing', 'r-stuck', 'r-half', 'r-demo']) await expect(made.locator(`[data-run="${id}"]`)).toBeVisible();
  await expect(made.locator('[data-run="r-stuck"]')).toContainText('One item was refused.');
  await expect(made.locator('[data-run="r-stuck"]').getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(made.locator('[data-run="r-half"]')).toContainText('Did not finish');
  await expect(made.locator('[data-run="r-half"]').getByRole('button', { name: 'Remove' })).toBeEnabled();
  // Below them, only what is not already shown above.
  await expect(made.locator('[data-made-recent] li')).toHaveCount(1);
  await expect(made.locator('[data-made-recent] li')).toContainText('r-ok');
  const top = await made.locator('[data-recent-changes]').boundingBox();
  const rest = await made.locator('[data-made-recent]').boundingBox();
  expect(top!.y).toBeLessThan(rest!.y);
});

test('Demo data reuses the seed form and Get a demo ready selects the existing demo job', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const rail = page.locator('[data-job-rail]');
  await rail.getByRole('button', { name: 'Demo pages' }).click();
  await rail.getByRole('link', { name: 'Demo data', exact: true }).click();
  await expect(page).toHaveURL(/#demo-data$/);
  await expect(page.getByRole('heading', { name: 'Demo data', level: 1 })).toBeVisible();
  await expect(page.locator('[data-provision-page] [data-card-grid]')).toBeVisible();
  await expect(page.locator('[data-panel-id="provision-seed-request"]')).toContainText('Multi-region demo data');
  await expect(page.locator('[data-panel-id="provision-subnet-request"]')).toHaveCount(0);
  await expect(page.locator('[data-about-page="Demo data"]')).toContainText('Changes your Infoblox');
  await rail.getByRole('link', { name: 'Get a demo ready', exact: true }).click();
  await expect(page).toHaveURL(/#automate\?job=demo$/);
  await expect(shownJob(page)).toHaveAttribute('data-automate-job', 'demo');
  await expect(page.getByRole('heading', { name: 'Get a demo ready', level: 1 })).toBeVisible();
  await expect(rail.getByRole('link', { name: 'Get a demo ready', exact: true })).toHaveAttribute('aria-current', 'page');
});
