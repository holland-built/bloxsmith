import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, startJob, wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

const ACCOUNT = 'wizard-account/-';
const SPACE = 'ipam/ip_space/wizard';
const BLOCK = 'ipam/address_block/wizard';
const SUBNET = 'ipam/subnet/wizard';
const ZONE = 'dns/auth_zone/wizard';
const TEMPLATE = 'amer/lab/wizard.yaml';
const jobs = [
  ['ip', 'Get an IP address', 'Get the address'],
  ['dns', 'Add a DNS name', 'Create'],
  ['network', 'Make a new network', 'Build it'],
  ['branch', 'Set up a branch office', 'Build it'],
  ['demo', 'Get a demo ready', 'Build it'],
] as const;

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: SPACE, name: 'Wizard space', yours: false }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.30.0.0', cidr: 16 }] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: SUBNET, address: '10.30.1.0', cidr: 24 }] } }));
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: ZONE, fqdn: 'wizard.example.' }] } }));
  await page.route('**/api/templates', (r) => r.fulfill({ json: [{ name: TEMPLATE, site: 'Wizard branch', type: 'site', valid: true }] }));
});

async function details(page: Page, id = 'network') {
  const box = await startJob(page, id);
  if (id === 'dns') await box.getByRole('combobox', { name: 'Zone', exact: true }).selectOption(ZONE);
  else await box.getByRole('combobox', { name: 'IP space', exact: true }).selectOption(SPACE);
  if (id === 'ip') await box.getByRole('combobox', { name: 'Network', exact: true }).selectOption(SUBNET);
  if (id === 'network') await box.getByRole('combobox', { name: 'Address block', exact: true }).selectOption(BLOCK);
  await nextStep(box, 3, 'Details');
  if (id === 'dns') {
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('printer');
    await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.1.7');
  } else if (id === 'branch') {
    await box.getByRole('combobox', { name: 'Site template' }).selectOption(TEMPLATE);
    await box.getByRole('textbox', { name: 'Site name' }).fill('test-branch');
  } else if (id === 'demo') {
    await box.getByRole('textbox', { name: 'Customer or call name' }).fill('test-call');
    await box.getByRole('checkbox', { name: /Include a demo DNS server/ }).uncheck();
  } else await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('test-printer');
  return box;
}

function result(body: { dry: boolean }) {
  return body.dry ? {
    ok: true, dry_run: true, addresses: [{ address: '10.30.1.7' }],
    record: { name_in_zone: 'printer', type: 'A', rdata: { address: '10.30.1.7' } },
    would_create: { address: '10.30.1.16', cidr: 28 },
    subnets: [{ address: '10.30.1.0/24', name: 'test-branch', id: '(dry-run)' }],
  } : { ok: true, addresses: [{ address: '10.30.1.7' }], run: { objects: [{ kind: 'subnet', label: '10.30.1.16/28' }] } };
}

for (const [id, label, apply] of jobs) {
  test(`${label}: five steps, automatic Preview, then ${apply} and Built`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    const endpoint = id === 'ip' ? '/api/selfservice/allocate' : id === 'dns' ? '/api/dns/records' : '/api/desk/run';
    await page.route(`**${endpoint}`, (r) => {
      const body = r.request().postDataJSON();
      posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page, id);
    await expect(box.getByRole('combobox', { name: 'IP space', exact: true })).toHaveCount(0);
    expect(posts).toEqual([]);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ dry: true });
    await expect(box.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
    await box.getByRole('button', { name: apply, exact: true }).click();
    await expectStep(box, 5, 'Built');
    expect(posts).toHaveLength(2);
    expect(posts[1]).toMatchObject({ dry: false });
    await expect(box.getByRole('link', { name: 'Remove what was made' })).toHaveAttribute('href', '#made');
  });
}

test('step counts, keyboard focus, and the missing-answer reason follow the current step', async ({ page }) => {
  await page.goto('/#automate?job=ip');
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('radio')).toHaveCount(5);
  await expect(box.getByRole('radio', { name: 'Get an IP address' })).toBeChecked();
  const bar = box.getByRole('list', { name: 'Steps', exact: true });
  for (const button of await bar.getByRole('button').all()) await expect(button).toBeDisabled();
  await box.getByRole('button', { name: 'Next', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expectStep(box, 2, 'Where');
  await expect(box.getByRole('heading', { name: 'Where', exact: true })).toBeFocused();
  const next = box.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription('To preview, pick an IP space and pick a network.');
  await expect(bar.getByRole('button').nth(0)).toBeEnabled();
  await expect(bar.getByRole('button').nth(2)).toBeDisabled();
  await bar.getByRole('button').nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('heading', { name: 'What do you want to do' })).toBeFocused();
});

test('Back clears Preview and changing an answer requires a fresh Preview', async ({ page }) => {
  const posts: { dry: boolean; input: { name: string } }[] = [];
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await expectStep(box, 3, 'Details');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('changed-printer');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  expect(posts.map((p) => p.input.name)).toEqual(['test-printer', 'changed-printer']);
  expect(posts.every((p) => p.dry)).toBe(true);
  const draft = await page.evaluate(() => JSON.stringify(localStorage));
  expect(draft).not.toContain('would_create');
  expect(draft).not.toContain('10.30.1.16');
});

test('a read-only Preview offers Allow changes in place and confirms the named account', async ({ page }) => {
  let writable = false;
  const permissions: unknown[] = [];
  const writes: unknown[] = [];
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Wizard account', writable } }));
  await page.route('**/api/vault/tenant-writable', (r) => {
    permissions.push(r.request().postDataJSON()); writable = true;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON();
    if (!body.dry) writes.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeDisabled();
  const allow = box.getByRole('switch', { name: 'Allow changes' });
  await expect(allow).toHaveAttribute('aria-checked', 'false');
  await allow.click();
  await expect(box).toContainText('Only do this on a tenant you own. You can switch it back in Settings.');
  await expect(box).toContainText('Wizard account');
  expect(permissions).toEqual([]);
  expect(writes).toEqual([]);
  await box.getByRole('button', { name: 'Yes, allow changes' }).click();
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
  expect(permissions).toEqual([{ id: ACCOUNT, writable: true }]);
  expect(writes).toEqual([]);
});

test('safe answers survive reload, resume at the address step, and stay with their account', async ({ page }) => {
  const box = await details(page);
  await expect(page).toHaveURL(/#automate\?job=network&step=3$/);
  await expect.poll(() => page.evaluate((account) => localStorage.getItem(`bloxsmith:wizard:${encodeURIComponent(account)}:job-network`), ACCOUNT)).toContain('test-printer');
  await page.reload();
  await expectStep(box, 3, 'Details');
  await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: 'other-account', tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: 'other-account', runs: [] } }));
  await page.reload();
  await expectStep(box, 2, 'Where');
  await expect(box.getByRole('combobox', { name: 'IP space', exact: true })).toHaveValue('');
});

test('an empty IP space list gives a next step and keeps Next disabled', async ({ page }) => {
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [] } }));
  const box = await startJob(page, 'network');
  await expect(box.getByText('You have no IP spaces yet. Create one in Infoblox first, then come back.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

test('an empty DNS zone list gives a next step and keeps Next disabled', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [] } }));
  const box = await startJob(page, 'dns');
  await expect(box.getByText('You have no DNS zones yet. Create one in Infoblox first, then come back.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

test('a failed Preview uses plain words and offers a fresh Preview without writing', async ({ page }) => {
  let posts = 0;
  await page.route('**/api/desk/run', (r) => {
    posts++;
    expect(r.request().postDataJSON().dry).toBe(true);
    return r.fulfill({ status: 502, json: { ok: false, error: 'HTTP 502' } });
  });
  const box = await details(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('alert')).toHaveText('Bloxsmith could not reach the service. Check your connection. Try again.');
  await expect(box).not.toContainText('HTTP 502');
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(() => posts).toBe(2);
});

for (const id of jobs.map(([id]) => id)) {
  test(`${id} fits 390px through Where, Details and Preview`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/desk/run', (r) => r.fulfill({ json: result({ dry: true }) }));
    await page.route('**/api/selfservice/allocate', (r) => r.fulfill({ json: result({ dry: true }) }));
    await page.route('**/api/dns/records', (r) => r.fulfill({ json: result({ dry: true }) }));
    const box = await details(page, id);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const bounds = (await box.locator('.wizard').boundingBox())!;
      expect(bounds.width).toBeLessThanOrEqual(390);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    };
    await fits();
    await box.getByRole('button', { name: 'Back', exact: true }).click();
    await expectStep(box, 2, 'Where');
    await fits();
    await nextStep(box, 3, 'Details');
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await fits();
  });
}
