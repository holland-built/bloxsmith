import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { chosen, detailsTitle, expectStep, NETWORK, nextStep, pickBlock, pickNetwork, pickTemplate, resultTitle, SITE, startJob, wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

const ACCOUNT = 'wizard-account/-';
const SPACE = 'ipam/ip_space/wizard';
const BLOCK = 'ipam/address_block/wizard';
const SUBNET = 'ipam/subnet/wizard';
const ZONE = 'dns/auth_zone/wizard';
const TEMPLATE = 'amer/lab/wizard.yaml';
const jobs = [
  ['ip', 'Reserve an IP', 'Reserve an IP'],
  ['dns', 'Add a DNS record', 'Create'],
  ['network', 'Create a network', NETWORK],
  ['branch', 'Build a site', SITE],
  ['demo', 'Build a demo', 'Build it'],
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
  if (id === 'ip') {
    await pickNetwork(box, SPACE, SUBNET);
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('test-printer');
    return box;
  }
  if (id === 'branch') {
    await pickTemplate(box, SPACE, TEMPLATE);
    await box.getByRole('textbox', { name: 'Site name' }).fill('test-branch');
    return box;
  }
  if (id === 'dns') await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  else if (id === 'network') await pickBlock(box, SPACE, BLOCK);
  else await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
  await nextStep(box, 3, detailsTitle(id));
  if (id === 'dns') {
    await box.getByRole('textbox', { name: 'Name', exact: true }).fill('printer');
    await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.1.7');
  } else if (id === 'demo') {
    await box.getByRole('textbox', { name: 'Customer or call name' }).fill('test-call');
    await box.getByRole('checkbox', { name: /Include a demo DNS server/ }).uncheck();
  } else await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('test-printer');
  return box;
}

function result(body: { dry: boolean; count?: number }) {
  const addresses = Array.from({ length: body.count || 1 }, (_, i) => ({ address: `10.30.1.${7 + i}` }));
  return body.dry ? {
    ok: true, dry_run: true, addresses,
    record: { name_in_zone: 'printer', type: 'A', rdata: { address: '10.30.1.7' } },
    would_create: { address: '10.30.1.16', cidr: 28 },
    subnets: [{ address: '10.30.1.0/24', name: 'test-branch', id: '(dry-run)' }],
  } : { ok: true, addresses, run: { objects: [{ kind: 'subnet', label: '10.30.1.16/28' }] } };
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
    await expect(box.getByRole('group', { name: 'IP space', exact: true })).toHaveCount(0);
    expect(posts).toEqual([]);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ dry: true });
    await expect(box.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
    await box.getByRole('button', { name: apply, exact: true }).click();
    await expectStep(box, 5, resultTitle(id));
    expect(posts).toHaveLength(2);
    expect(posts[1]).toMatchObject({ dry: false });
    await expect(box.getByRole('link', { name: ['ip', 'network', 'branch'].includes(id) ? 'Open history' : 'Remove what was made' })).toHaveAttribute('href', '#made');
    await expect(box.getByRole('button', { name: 'Start another', exact: true })).toBeVisible();
  });
}

test('Built keeps partial-failure warnings and the reply’s write route', async ({ page }) => {
  await page.route('**/api/mcp/write-status', (r) => r.fulfill({ json: { mcp: true } }));
  await page.route('**/api/selfservice/allocate', (r) => {
    const body = r.request().postDataJSON();
    return r.fulfill({ json: body.dry ? result(body) : {
      ok: true, addresses: [{ address: '10.30.1.9' }], warning: 'The name could not be set', _via: { mcp: 1, api: 0 },
    } });
  });
  const box = await details(page, 'ip');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 5, 'Address reserved');
  await expect(box.getByRole('status')).toHaveText('Done. 10.30.1.9 is yours. Note: The name could not be set.');
  await expect(box.locator('[data-via]')).toHaveText('Made through the Infoblox MCP');
});

test('DNS Built says when the requested reverse record was made', async ({ page }) => {
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/dns/records', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: { ok: true, record: { type: 'A' }, ...(body.dry ? { reverse_zone: 'found' } : {}) } });
  });
  const box = await details(page, 'dns');
  await nextStep(box, 4, 'Check what will be made');
  await box.locator('[data-write-line="ptr"]').getByRole('checkbox').check();
  await box.getByRole('button', { name: 'Create', exact: true }).click();
  await expectStep(box, 5, 'Built');
  await expect(box.getByRole('status')).toContainText('printer.wizard.example now points to 10.30.1.7, and its reverse record is made.');
  expect(posts.at(-1)).toMatchObject({ dry: false, create_ptr: true });
});

for (const id of ['ip', 'dns', 'network']) {
  test(`${id}: the check step offers both copy recipes`, async ({ page }) => {
    const endpoint = id === 'ip' ? '/api/selfservice/allocate' : id === 'dns' ? '/api/dns/records' : '/api/desk/run';
    await page.route(`**${endpoint}`, (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
    const box = await details(page, id);
    await expect(box.locator('[data-terraform], [data-ansible]')).toHaveCount(0);
    await nextStep(box, 4, 'Check what will be made');
    for (const tool of ['Terraform', 'Ansible']) await expect(box.getByText(`Run this from ${tool} instead`, { exact: true })).toBeVisible();
  });
}

test('address-block filtering and automatic choice use the network shown in the preview', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  const networkReads: string[] = [];
  await page.route('**/api/ipam/subnets*', (r) => {
    networkReads.push(new URL(r.request().url()).searchParams.get('block') || '');
    return r.fulfill({ json: { subnets: [
      { id: 'small', address: '10.30.1.0', cidr: 29, utilization: { free: 1 } },
      { id: SUBNET, address: '10.30.2.0', cidr: 24, utilization: { free: 200 } },
    ] } });
  });
  await page.route('**/api/selfservice/allocate', (r) => {
    const body = r.request().postDataJSON(); requests.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await startJob(page, 'ip');
  await box.getByText('Show one address block only').click();
  await pickOption(box.getByRole('combobox', { name: 'Address block', exact: true }), BLOCK);
  await expect.poll(() => networkReads).toContain(BLOCK);
  const any = box.getByRole('group', { name: 'Network', exact: true }).locator('[aria-pressed="true"]');
  await expect(any).toContainText('Any network with room');
  await expect(any).toContainText('now 10.30.2.0/24');
  await nextStep(box, 2, 'How many addresses?');
  await box.getByRole('spinbutton', { name: 'How many addresses' }).fill('2');
  await nextStep(box, 3, 'Name the device');
  await nextStep(box, 4, 'Check what will be made');
  await box.getByRole('button', { name: 'Reserve 2 IPs', exact: true }).click();
  await expectStep(box, 5, 'Addresses reserved');
  expect(requests).toEqual([
    { dry: true, subnet_id: SUBNET, count: 2, name: '' },
    { dry: false, subnet_id: SUBNET, count: 2, name: '' },
  ]);
});

test('a bad MAC is linked to its explanation, and the size step shows the cloud size limit', async ({ page }) => {
  const address = await details(page, 'ip');
  const mac = address.getByRole('textbox', { name: 'Device MAC address' });
  await mac.fill('aa:bb');
  await expect(mac).toHaveAttribute('aria-invalid', 'true');
  await expect(mac).toHaveAccessibleDescription('Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.');
  await expect(address.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
  const network = await startJob(page, 'network');
  await pickBlock(network, SPACE, BLOCK);
  await network.getByRole('radio', { name: 'AWS', exact: true }).check();
  await expect(network).toContainText('AWS does not allow a network smaller than /28');
});

for (const restart of ['browser Back', 'Start another']) {
  test(`${restart} after Built clears the finished job without another preview or write`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    await page.route('**/api/selfservice/allocate', (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page, 'ip');
    await nextStep(box, 4, 'Check what will be made');
    await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
    await expectStep(box, 5, 'Address reserved');
    if (restart === 'browser Back') await page.goBack();
    else await box.getByRole('button', { name: 'Start another', exact: true }).click();
    await expectStep(wizard(page), 1, 'Choose a network');
    await expect(wizard(page).getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
    await expect(wizard(page).locator('[data-write-preview]')).toHaveCount(0);
    expect(posts.map((p) => p.dry)).toEqual([true, false]);
    await page.goBack();
    await expectStep(wizard(page), 1, 'Choose a network');
    expect(posts).toHaveLength(2);
    await pickNetwork(wizard(page), SPACE, SUBNET);
    await expect(wizard(page).getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('');
  });
}

test('reloading Built starts at the first step and never previews the finished job', async ({ page }) => {
  const posts: { dry: boolean }[] = [];
  await page.route('**/api/selfservice/allocate', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page, 'ip');
  await nextStep(box, 4, 'Check what will be made');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 5, 'Address reserved');
  await page.reload();
  await expectStep(wizard(page), 1, 'Choose a network');
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

for (const id of ['network', 'branch', 'demo']) {
  test(`${id}: More options reaches the longer form from the first step`, async ({ page }) => {
    await page.goto(`/#automate?job=${id}`);
    await expectStep(wizard(page), id === 'demo' ? 2 : 1, id === 'demo' ? 'Where' : id === 'network' ? 'Choose an address block' : 'Choose an IP space');
    await wizard(page).getByRole('link', { name: 'More options', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#automate\\?job=${id}&more=1$`));
    await expect(page.locator(`[data-automate-job="${id}"] [data-provision-page]`)).toBeVisible();
  });
}

test('More options carries the network answers to the longer form', async ({ page }) => {
  const box = await details(page, 'network');
  await box.getByRole('link', { name: 'More options', exact: true }).click();
  const form = page.locator('[data-provision-page]');
  await expect(form.getByRole('combobox', { name: 'IP space', exact: true })).toHaveValue(SPACE);
  await expect(form.getByRole('combobox', { name: 'Address block', exact: true })).toHaveValue(BLOCK);
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('test-printer');
});

test('Other things you can do opens Describe, Give back and Edit DNS record', async ({ page }) => {
  for (const [id, label] of [['describe', 'Describe a job'], ['giveback', 'Return an IP'], ['records', 'Edit DNS record']]) {
    await page.goto('/#automate?job=dns');
    await wizard(page).getByRole('navigation', { name: 'Other things you can do' }).getByRole('link', { name: label }).click();
    await expect(page.locator(`[data-automate-job="${id}"]`)).toBeVisible();
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: step numbers, selected menu row and hovered row stay visible`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
    await page.goto('/#automate');
    const track = wizard(page).locator('.wizard-bar .wizard-num').last();
    const selected = page.locator('[data-job-rail] .menu-page[aria-current="page"]');
    const hover = page.locator('[data-job-rail] .menu-page').filter({ hasText: /^Reserve an IP$/ });
    const trackColour = theme === 'light' ? 'rgb(134, 134, 139)' : 'rgb(98, 102, 109)';
    const picked = 'rgb(26, 48, 39)'; // the rail is dark in both themes
    await expect.poll(() => track.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(trackColour);
    // Changing only the mark token must recolour the number's ring; field edges are unrelated.
    await track.evaluate(el => el.style.setProperty('--color-chart-other', 'rgb(123, 124, 125)'));
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).borderTopColor)).toBe('rgb(123, 124, 125)');
    await track.evaluate(el => el.style.removeProperty('--color-chart-other'));
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).borderTopColor)).toBe(trackColour);
    await expect(selected).toHaveCSS('background-color', picked);
    await expect(selected).toHaveCSS('font-weight', '600');
    await hover.hover();
    await expect(hover).toHaveCSS('background-color', picked);
    // Only the current page carries the bright square.
    const mark = (el: Element) => getComputedStyle(el, '::after').backgroundColor;
    expect(await selected.evaluate(mark)).toBe('rgb(95, 237, 131)');
    expect(await hover.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none');
    await selected.hover();
    await expect(selected).toHaveCSS('background-color', picked);
  });
}

test('step counts, keyboard focus, and the missing-answer reason follow the current step', async ({ page }) => {
  await page.goto('/#automate?job=dns');
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('radio')).toHaveCount(5);
  await expect(box.getByRole('radio', { name: 'Add a DNS record' })).toBeChecked();
  const bar = box.getByRole('list', { name: 'Steps', exact: true });
  for (const button of await bar.getByRole('button').all()) await expect(button).toBeDisabled();
  await box.getByRole('button', { name: 'Next', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expectStep(box, 2, 'Where');
  await expect(box.getByRole('heading', { name: 'Where', exact: true })).toBeFocused();
  const next = box.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription('To preview, pick a DNS zone.');
  await expect(bar.getByRole('button').nth(0)).toBeEnabled();
  await expect(bar.getByRole('button').nth(2)).toBeDisabled();
  await bar.getByRole('button').nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(box, 1, 'What do you want to do');
  await expect(box.getByRole('heading', { name: 'What do you want to do' })).toBeFocused();
  // A job with its own first question opens there, with both answers still needed.
  await page.goto('/#automate?job=network');
  await expectStep(box, 1, 'Choose an address block');
  await box.getByRole('group', { name: 'IP space', exact: true }).getByRole('button').click();
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription('To preview, pick an address block.');
});

test('Back clears Preview and changing an answer requires a fresh Preview', async ({ page }) => {
  const posts: { dry: boolean; input: { name: string } }[] = [];
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await expectStep(box, 3, 'Name the network');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('changed-printer');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toBeVisible();
  expect(posts.map((p) => p.input.name)).toEqual(['test-printer', 'changed-printer']);
  expect(posts.every((p) => p.dry)).toBe(true);
  const draft = await page.evaluate(() => JSON.stringify(localStorage));
  expect(draft).not.toContain('would_create');
  expect(draft).not.toContain('10.30.1.16');
});

for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
  test(`Allow changes keeps its choice card in ${theme} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.route('**/api/vault/write-target*', r => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Wizard account', writable: false } }));
    await page.route('**/api/desk/run', r => r.fulfill({ json: result(r.request().postDataJSON()) }));
    const box = await details(page);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('.wizard-access .astryx-switch')).toHaveCount(1);
    const allow = box.getByRole('switch', { name: 'Allow changes' });
    await allow.scrollIntoViewIfNeeded();
    const phase = process.env.SWITCH_SHOTS_PHASE;
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/fix-${phase}-${theme}-${width}-wizard.png` });
    const card = box.locator('.wizard-access .wizard-choice');
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS('padding', '12px');
    await expect(card).toHaveCSS('border-top-width', '1px');
    await expect(card).toHaveCSS('border-radius', '10px');
    await expect(card.getByRole('switch', { name: 'Allow changes' })).toBeVisible();
    const colours = await card.locator('.astryx-switch').evaluate(track => {
      let surface = track.parentElement!;
      while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)' && surface.parentElement) surface = surface.parentElement;
      return { track: getComputedStyle(track).backgroundColor, surface: getComputedStyle(surface).backgroundColor };
    });
    const luminance = (colour: string) => {
      const rgb = colour.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => n / 255);
      return rgb.map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
        .reduce((sum, n, index) => sum + n * [.2126, .7152, .0722][index], 0);
    };
    const values = [luminance(colours.track), luminance(colours.surface)].sort((a, b) => a - b);
    const ratio = (values[1] + .05) / (values[0] + .05);
    await test.info().attach('off-track-contrast', { body: JSON.stringify({ theme, ...colours, ratio }), contentType: 'application/json' });
    expect(ratio).toBeGreaterThanOrEqual(3);
  });
}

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
  await expect(box.getByRole('button', { name: 'Preview only, changes are off', exact: true })).toBeDisabled();
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toHaveCount(0);
  const allow = box.getByRole('switch', { name: 'Allow changes' });
  await expect(allow).toHaveAttribute('aria-checked', 'false');
  await allow.click();
  await expect(box).toContainText('Only do this on an account you own. You can switch it back in Settings.');
  await expect(box).toContainText('Wizard account');
  expect(permissions).toEqual([]);
  expect(writes).toEqual([]);
  await box.getByRole('button', { name: 'Yes, allow changes' }).click();
  // Allowing changes throws the look-only review away: Apply needs a fresh one.
  const again = box.getByRole('button', { name: 'Preview', exact: true });
  await expect(again).toBeEnabled();
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toHaveCount(0);
  await again.click();
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toBeEnabled();
  expect(permissions).toEqual([{ id: ACCOUNT, writable: true }]);
  expect(writes).toEqual([]);
});

test('safe answers survive reload, resume at the address step, and stay with their account', async ({ page }) => {
  const box = await details(page);
  await expect(page).toHaveURL(/#automate\?job=network&step=3$/);
  await expect.poll(() => page.evaluate((account) => localStorage.getItem(`bloxsmith:wizard:${encodeURIComponent(account)}:job-network`), ACCOUNT)).toContain('test-printer');
  await page.reload();
  await expectStep(box, 3, 'Name the network');
  await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: 'other-account', tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: 'other-account', runs: [] } }));
  await page.reload();
  await expectStep(box, 1, 'Choose an address block');
  // This account has one space, so it is picked again; the block and the name are not carried over.
  await expect(box.getByRole('group', { name: 'Address block', exact: true })).toBeVisible();
  await expect(chosen(box, 'Address block')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('bloxsmith:wizard:other-account:job-network'))).not.toContain('test-printer');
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
  await expect(box.getByRole('button', { name: NETWORK, exact: true })).toHaveCount(0);
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(() => posts).toBe(2);
});

for (const option of ['a device', 'a DNS name']) {
  test(`two addresses leave out ${option} typed before, including after reload`, async ({ page }) => {
    const posts: Record<string, unknown>[] = [];
    await page.route('**/api/selfservice/allocate', (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page, 'ip');
    if (option === 'a device') await box.getByRole('textbox', { name: 'Device MAC address' }).fill('aa:bb:cc:dd:ee:01');
    else await box.getByRole('checkbox', { name: 'Also give it a DNS name', exact: true }).check();
    await expect(box.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled({ enabled: option === 'a device' });
    await box.getByRole('button', { name: 'Change how many' }).click();
    await box.getByRole('spinbutton', { name: 'How many addresses' }).fill('2');
    await nextStep(box, 3, 'Name the device');
    await expect(box.getByRole('checkbox', { name: 'Also give it a DNS name', exact: true })).toHaveCount(0);
    await expect(box.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled();
    await expect.poll(() => page.evaluate((account) => JSON.parse(localStorage.getItem(`bloxsmith:wizard:${encodeURIComponent(account)}:job-ip`) || '{}').count, ACCOUNT)).toBe('2');
    await page.reload();
    await expectStep(box, 3, 'Name the device');
    await expect(box.getByRole('textbox', { name: 'Device MAC address' })).toHaveCount(0);
    await expect(box.getByRole('combobox', { name: 'Zone', exact: true })).toHaveCount(0);
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(posts).toEqual([{ dry: true, subnet_id: SUBNET, count: 2, name: 'test-printer' }]);
  });
}

test('Back twice after choosing a different job reopens the saved Details step', async ({ page }) => {
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page, 'network');
  await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button').nth(0).click();
  await expectStep(wizard(page), 1, 'Choose an address block');
  await page.evaluate(() => { location.hash = '#automate?job=dns&step=2'; });
  await expectStep(wizard(page), 2, 'Where');
  await expect(page).toHaveURL(/job=dns&step=2$/);
  await page.goBack();
  await expect(page).toHaveURL(/job=network&step=1$/);
  await page.goBack();
  await expect(page).toHaveURL(/job=network&step=3$/);
  await expectStep(box, 3, 'Name the network');
  await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  expect(posts).toHaveLength(1);
});

test('ip: a late check and browser Back keep the answers, and the saved device step checks once more', async ({ page }) => {
  const posts: { dry: boolean }[] = [];
  let release = () => {}, answered = 0;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/selfservice/allocate', async (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    if (posts.length === 1) await held;
    await r.fulfill({ json: result(body) }); answered++;
  });
  try {
    const box = await details(page, 'ip');
    await nextStep(box, 4, 'Check what will be made');
    await expect.poll(() => posts.length).toBe(1);
    await page.goBack();
    await expect(page).toHaveURL(/job=ip&step=3$/);
    await expectStep(box, 3, 'Name the device');
    release();
    await expect.poll(() => answered).toBe(1);
    await page.waitForTimeout(300);
    await expectStep(box, 3, 'Name the device');
    await expect(box.locator('[data-write-preview]')).toHaveCount(0);
    // To another job and back with the browser: the answers are still here.
    await page.evaluate(() => { location.hash = '#automate?job=dns&step=2'; });
    await expectStep(wizard(page), 2, 'Where');
    await page.goBack();
    await expect(page).toHaveURL(/job=ip&step=3$/);
    await expectStep(wizard(page), 3, 'Name the device');
    await expect(wizard(page).getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
    await nextStep(wizard(page), 4, 'Check what will be made');
    await expect(wizard(page).locator('[data-write-preview]')).toBeVisible();
    expect(posts.map((p) => p.dry)).toEqual([true, true]);
  } finally { release(); }
});

test('ip: a Back that lands before the page has seen its own step forward still goes back', async ({ page }) => {
  // The first listener on the page: the step forward is taken back before anything else hears of it.
  await page.addInitScript(() => {
    let once = false;
    window.addEventListener('hashchange', (e) => {
      if (once || !/job=ip&step=4$/.test(location.hash)) return;
      once = true;
      e.stopImmediatePropagation();
      location.hash = '#automate?job=ip&step=3';
    });
  });
  await page.route('**/api/selfservice/allocate', (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
  const box = await details(page, 'ip');
  await box.getByRole('button', { name: /^(Next|Preview)$/ }).click();
  await expect(page).toHaveURL(/job=ip&step=3$/);
  await expectStep(box, 3, 'Name the device');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
});

for (const [id, path, apply] of [['ip', '/api/selfservice/allocate', 'Reserve an IP'], ['network', '/api/desk/run', NETWORK], ['dns', '/api/dns/records', 'Create']] as const)
for (const way of ['one step back', 'back to the start', 'the menu']) {
  test(`${id}: ${way} while the change is sent keeps the step, and its result shows once`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`**${path}`, async (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      if (!body.dry) await held;
      await r.fulfill({ json: result(body) });
    });
    try {
      const box = await details(page, id);
      await nextStep(box, 4, 'Check what will be made');
      await box.getByRole('button', { name: apply, exact: true }).click();
      await expect.poll(() => posts.length).toBe(2);
      if (way === 'one step back') await page.goBack();
      else await page.evaluate((to) => { location.hash = to; }, `#automate?job=${id}${way === 'the menu' ? '' : '&step=1'}`);
      await page.waitForTimeout(500);
      await expectStep(wizard(page), 4, 'Check what will be made');
      await expect(wizard(page).getByRole('button', { name: 'Working…', exact: true })).toBeDisabled();
      await expect(page).toHaveURL(new RegExp(`job=${id}&step=4$`));
      release();
      await expectStep(wizard(page), 5, resultTitle(id));
      await expect(page).toHaveURL(new RegExp(`job=${id}&step=5$`));
      expect(posts.map((p) => p.dry)).toEqual([true, false]);
    } finally { release(); }
  });
}

for (const id of ['dns', 'network']) test(`${id}: a link opened after a finished job is where the next one starts`, async ({ page }) => {
  await page.route('**/api/dns/records', (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
  await page.route('**/api/desk/run', (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
  const box = await details(page, id);
  await nextStep(box, 4, 'Check what will be made');
  await box.getByRole('button', { name: id === 'dns' ? 'Create' : NETWORK, exact: true }).click();
  await expectStep(box, 5, resultTitle(id));
  await page.goto('/#overview');
  await expect(page.locator('main h1').first()).toHaveText('Overview');
  await page.goto(id === 'dns' ? '/#automate?job=dns&zone=wizard.example' : `/#automate?job=network&space=${encodeURIComponent(SPACE)}&block=${encodeURIComponent(BLOCK)}`);
  if (id === 'dns') {
    await expectStep(wizard(page), 1, 'What do you want to do');
    await nextStep(wizard(page), 2, 'Where');
    await expect(wizard(page).getByRole('combobox', { name: 'Zone', exact: true })).toHaveValue(ZONE);
  } else {
    await expectStep(wizard(page), 1, 'Choose an address block');
    await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', SPACE);
    await expect(chosen(wizard(page), 'Address block')).toHaveAttribute('data-value', BLOCK);
    await nextStep(wizard(page), 2, 'How big should it be?');
  }
  await nextStep(wizard(page), 3, detailsTitle(id));
  await expect(wizard(page).getByRole('textbox', { name: /^Name/ })).toHaveValue('');
});

test('an address that names a step but no job asks what to do', async ({ page }) => {
  await page.goto('/#automate?step=2');
  await expectStep(wizard(page), 1, 'What do you want to do');
  await nextStep(wizard(page), 1, 'Choose a network');
});

for (const id of ['ip', 'dns']) for (const earlier of [2, 3]) {
  test(`${id}: clicking step ${earlier} from Built starts fresh and the next check previews once`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    const endpoint = id === 'ip' ? '/api/selfservice/allocate' : '/api/dns/records';
    await page.route(`**${endpoint}`, (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page, id);
    await nextStep(box, 4, 'Check what will be made');
    await box.getByRole('button', { name: id === 'ip' ? 'Reserve an IP' : 'Create', exact: true }).click();
    await expectStep(box, 5, resultTitle(id));
    await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button').nth(earlier - 1).click();
    if (id === 'ip') await pickNetwork(wizard(page), SPACE, SUBNET);
    else {
      await expectStep(wizard(page), 1, 'What do you want to do');
      await nextStep(wizard(page), 2, 'Where');
      await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
      await nextStep(box, 3, 'Details');
    }
    if (id === 'dns') await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.30.1.8');
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await expectStep(box, 4, 'Check what will be made');
    expect(posts.map(p => p.dry)).toEqual([true, false, true]);
  });
}

test('a later runs reply for a different account name does not replace the open wizard', async ({ page }) => {
  let release = () => {};
  let arrived = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/desk/runs*', async (r) => {
    await held;
    await r.fulfill({ json: { tenant: 'a-different-runs-name', runs: [] } });
    arrived = true;
  });
  try {
    const box = await details(page);
    const name = await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).elementHandle();
    release();
    await expect.poll(() => arrived).toBe(true);
    await expectStep(box, 3, 'Name the network');
    await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
    expect(await name!.evaluate(el => el.isConnected)).toBe(true);
  } finally { release(); }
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
    await expectStep(box, 2, { ip: 'How many addresses?', network: 'How big should it be?', branch: 'Choose a template' }[id as string] ?? 'Where');
    await fits();
    await nextStep(box, 3, detailsTitle(id));
    await nextStep(box, 4, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await fits();
  });
}
