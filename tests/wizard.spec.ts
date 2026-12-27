import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { chosen, expectStep, fillRecord, nextStep, pickNetwork, startJob, wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

const ACCOUNT = 'wizard-account/-';
// The account the shared fixtures say changes go to; the record form checks that its answer names it.
const FORM_ACCOUNT = 'baseline-tenant/-';
const SPACE = 'ipam/ip_space/wizard';
const BLOCK = 'ipam/address_block/wizard';
const SUBNET = 'ipam/subnet/wizard';
const ZONE = 'dns/auth_zone/wizard';
// Reserve an IP is the one job here with steps: four of them (one address, no
// count). Add a DNS record is one short form (two-clicks.spec.ts).
const ALLOCATE = '**/api/selfservice/allocate';

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: ACCOUNT, tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: SPACE, name: 'Wizard space', yours: false }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.30.0.0', cidr: 16 }] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: SUBNET, address: '10.30.1.0', cidr: 24 }] } }));
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: ZONE, fqdn: 'wizard.example.' }] } }));
});

async function details(page: Page) {
  const box = await startJob(page, 'ip');
  await pickNetwork(box, SPACE, SUBNET);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('test-printer');
  return box;
}

const record = (page: Page) => fillRecord(page, ZONE, 'test-printer', '10.30.1.7');

function result(body: { dry: boolean; count?: number }) {
  const addresses = Array.from({ length: body.count || 1 }, (_, i) => ({ address: `10.30.1.${7 + i}` }));
  return body.dry ? {
    ok: true, dry_run: true, addresses,
    record: { name_in_zone: 'test-printer', type: 'A', rdata: { address: '10.30.1.7' } },
  } : { ok: true, addresses };
}

test('Reserve an IP: four steps, automatic Preview, then the last button and its result', async ({ page }) => {
  const posts: { dry: boolean }[] = [];
  await page.route(ALLOCATE, (r) => {
    const body = r.request().postDataJSON();
    posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await expect(box.getByRole('group', { name: 'IP space', exact: true })).toHaveCount(0);
  expect(posts).toEqual([]);
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ dry: true });
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 4, 'Address reserved');
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({ dry: false });
  await expect(box.getByRole('link', { name: 'Open history' })).toHaveAttribute('href', '#made');
  await expect(box.getByRole('button', { name: 'Start another', exact: true })).toBeVisible();
});

test('Built keeps partial-failure warnings and the reply’s write route', async ({ page }) => {
  await page.route('**/api/mcp/write-status', (r) => r.fulfill({ json: { mcp: true } }));
  await page.route(ALLOCATE, (r) => {
    const body = r.request().postDataJSON();
    return r.fulfill({ json: body.dry ? result(body) : {
      ok: true, addresses: [{ address: '10.30.1.9' }], warning: 'The name could not be set', _via: { mcp: 1, api: 0 },
    } });
  });
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 4, 'Address reserved');
  await expect(box.getByRole('status')).toHaveText('Done. 10.30.1.9 is yours. Note: The name could not be set.');
  await expect(box.locator('[data-via]')).toHaveText('Made through the Infoblox MCP');
});

test('a new record says when the reverse record it asked for was made', async ({ page }) => {
  const posts: Record<string, unknown>[] = [];
  await page.route('**/api/dns/records', (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: { ok: true, account: FORM_ACCOUNT, record: { type: 'A' }, ...(body.dry ? { reverse_zone: 'found' } : {}) } });
  });
  const form = await record(page);
  await form.getByRole('checkbox', { name: 'Also add the reverse record (PTR)' }).check();
  await expect.poll(() => posts.at(-1)).toMatchObject({ dry: true, create_ptr: true });
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(form.locator('.inline-change > [role="status"]')).toHaveText('Created the A record test-printer.wizard.example in wizard.example, and its reverse record.');
  expect(posts.at(-1)).toMatchObject({ dry: false, create_ptr: true });
  await expect(form.getByRole('link', { name: 'Remove what was made' })).toHaveAttribute('href', '#made');
});

for (const id of ['ip', 'dns']) {
  test(`${id}: the check offers both copy recipes`, async ({ page }) => {
    await page.route(id === 'ip' ? ALLOCATE : '**/api/dns/records', (r) => r.fulfill({ json: { ...result(r.request().postDataJSON()), ...(id === 'dns' ? { account: FORM_ACCOUNT } : {}) } }));
    const box = id === 'ip' ? await details(page) : await record(page);
    if (id === 'ip') {
      await expect(box.locator('[data-terraform], [data-ansible]')).toHaveCount(0);
      await nextStep(box, 3, 'Check what will be made');
    }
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
  await page.route(ALLOCATE, (r) => {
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
  await nextStep(box, 2, 'Name the device');
  await nextStep(box, 3, 'Check what will be made');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 4, 'Address reserved');
  expect(requests).toEqual([
    { dry: true, subnet_id: SUBNET, count: 1, name: '' },
    { dry: false, subnet_id: SUBNET, count: 1, name: '' },
  ]);
});

test('a bad MAC is linked to its explanation', async ({ page }) => {
  const address = await details(page);
  const mac = address.getByRole('textbox', { name: 'Device MAC address' });
  await mac.fill('aa:bb');
  await expect(mac).toHaveAttribute('aria-invalid', 'true');
  await expect(mac).toHaveAccessibleDescription('Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.');
  await expect(address.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
});

for (const restart of ['browser Back', 'Start another']) {
  test(`${restart} after Built clears the finished job without another preview or write`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    await page.route(ALLOCATE, (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page);
    await nextStep(box, 3, 'Check what will be made');
    await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
    await expectStep(box, 4, 'Address reserved');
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
  await page.route(ALLOCATE, (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 4, 'Address reserved');
  await page.reload();
  await expectStep(wizard(page), 1, 'Choose a network');
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

test('an address that names no job lists every job, one press each', async ({ page }) => {
  for (const at of ['/#automate', '/#automate?step=2']) {
    await page.goto(at);
    const list = page.getByRole('navigation', { name: 'What do you want to do' });
    await expect(list.getByRole('link')).toHaveText(['Reserve an IP', 'Add a DNS record', 'Return an IP', 'Edit DNS record', 'Describe a job']);
    await expect(wizard(page)).toHaveCount(0);
  }
  for (const [id, label] of [['ip', 'Reserve an IP'], ['dns', 'Add a DNS record'], ['describe', 'Describe a job'], ['giveback', 'Return an IP'], ['records', 'Edit DNS record']]) {
    await page.goto('/#overview');
    await page.goto('/#automate');
    await page.getByRole('navigation', { name: 'What do you want to do' }).getByRole('link', { name: label }).click();
    await expect(page.locator(`[data-automate-job="${id}"]:visible`)).toBeVisible();
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: the step numbers stay visible`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
    await page.goto('/#automate?job=ip');
    const track = wizard(page).locator('.wizard-bar .wizard-num').last();
    const trackColour = theme === 'light' ? 'rgb(128, 128, 128)' : 'rgb(119, 119, 119)';
    await expect.poll(() => track.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(trackColour);
    // Changing only the mark token must recolour the number's ring; field edges are unrelated.
    await track.evaluate(el => el.style.setProperty('--color-chart-other', 'rgb(123, 124, 125)'));
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).borderTopColor)).toBe('rgb(123, 124, 125)');
    await track.evaluate(el => el.style.removeProperty('--color-chart-other'));
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).borderTopColor)).toBe(trackColour);
  });
}

test('step counts, keyboard focus, and the missing-answer reason follow the current step', async ({ page }) => {
  await page.goto('/#automate?job=ip');
  const box = wizard(page);
  // Its only IP space is picked, its network still needed.
  await expectStep(box, 1, 'Choose a network');
  await expect(chosen(box, 'IP space')).toHaveAttribute('data-value', SPACE);
  const bar = box.getByRole('list', { name: 'Steps', exact: true });
  for (const button of await bar.getByRole('button').all()) await expect(button).toBeDisabled();
  const next = box.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription('To preview, pick a network.');
  await pickNetwork(box, SPACE, SUBNET);
  await expect(box.getByRole('heading', { name: 'Name the device', exact: true })).toBeFocused();
  await expect(bar.getByRole('button').nth(0)).toBeEnabled();
  await expect(bar.getByRole('button').nth(2)).toBeDisabled();
  await bar.getByRole('button').nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(box, 1, 'Choose a network');
  await expect(box.getByRole('heading', { name: 'Choose a network' })).toBeFocused();
});

test('Back clears Preview and changing an answer requires a fresh Preview', async ({ page }) => {
  const posts: { dry: boolean; name: string }[] = [];
  await page.route(ALLOCATE, (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    return r.fulfill({ json: { ...result(body), reverse_zone: 'only-in-the-reply' } });
  });
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await expectStep(box, 2, 'Name the device');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('changed-printer');
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toBeVisible();
  expect(posts.map((p) => p.name)).toEqual(['test-printer', 'changed-printer']);
  expect(posts.every((p) => p.dry)).toBe(true);
  const draft = await page.evaluate(() => JSON.stringify(localStorage));
  expect(draft).toContain('changed-printer');
  expect(draft).not.toContain('dry_run');
  expect(draft).not.toContain('only-in-the-reply');
});

for (const theme of ['light', 'dark']) for (const width of [1440]) {
  test(`Allow changes keeps its choice card in ${theme} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.route('**/api/vault/write-target*', r => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Wizard account', writable: false } }));
    await page.route(ALLOCATE, r => r.fulfill({ json: result(r.request().postDataJSON()) }));
    const box = await details(page);
    await nextStep(box, 3, 'Check what will be made');
    await expect(box.locator('.wizard-access .astryx-switch')).toHaveCount(1);
    const allow = box.getByRole('switch', { name: 'Allow changes' });
    await allow.scrollIntoViewIfNeeded();
    const phase = process.env.SWITCH_SHOTS_PHASE;
    if (phase) await page.screenshot({ path: `/private/tmp/astryx-switches-shots/fix-${phase}-${theme}-${width}-wizard.png` });
    const card = box.locator('.wizard-access .wizard-choice');
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS('padding', '12px');
    await expect(card).toHaveCSS('border-top-width', '1px');
    await expect(card).toHaveCSS('border-radius', '9px');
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
  await page.route(ALLOCATE, (r) => {
    const body = r.request().postDataJSON();
    if (!body.dry) writes.push(body);
    return r.fulfill({ json: result(body) });
  });
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.getByRole('button', { name: 'Preview only, changes are off', exact: true })).toBeDisabled();
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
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
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
  await again.click();
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toBeEnabled();
  expect(permissions).toEqual([{ id: ACCOUNT, writable: true }]);
  expect(writes).toEqual([]);
});

test('safe answers survive reload, resume at the address step, and stay with their account', async ({ page }) => {
  const box = await details(page);
  await expect(page).toHaveURL(/#automate\?job=ip&step=2$/);
  await expect.poll(() => page.evaluate((account) => localStorage.getItem(`bloxsmith:wizard:${encodeURIComponent(account)}:job-ip`), ACCOUNT)).toContain('test-printer');
  await page.reload();
  await expectStep(box, 2, 'Name the device');
  await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: 'other-account', tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: 'other-account', runs: [] } }));
  await page.reload();
  // The network and the name are not carried over, so the first unanswered question is asked.
  await expectStep(box, 1, 'Choose a network');
  expect(await page.evaluate(() => localStorage.getItem('bloxsmith:wizard:other-account:job-ip') ?? '')).not.toContain('test-printer');
});

test('an empty IP space list gives a next step and keeps Next disabled', async ({ page }) => {
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [] } }));
  const box = await startJob(page, 'ip');
  await expect(box.getByText('You have no IP spaces yet. Create one in Infoblox first, then come back.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
});

test('an empty DNS zone list gives a next step and keeps Create off', async ({ page }) => {
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [] } }));
  await page.goto('/#automate?job=dns');
  const form = page.locator('[data-add-record]');
  await expect(form.getByText('You have no DNS zones yet. Create one in Infoblox first, then come back.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
});

for (const id of ['ip', 'dns']) test(`${id}: a failed check uses plain words and writes nothing`, async ({ page }) => {
  let posts = 0;
  await page.route(id === 'ip' ? ALLOCATE : '**/api/dns/records', (r) => {
    posts++;
    expect(r.request().postDataJSON().dry).toBe(true);
    return r.fulfill({ status: 502, json: { ok: false, error: 'HTTP 502' } });
  });
  const said = 'Bloxsmith could not reach the service. Check your connection. Try again.';
  if (id === 'dns') {
    const form = await record(page);
    await expect(form.locator('.inline-change > [role="status"]')).toHaveText(said);
    await expect(form.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
    const before = posts;
    await form.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => posts).toBe(before + 1);
    return;
  }
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await expect(box.getByRole('alert')).toHaveText(said);
  await expect(box).not.toContainText('HTTP 502');
  await expect(box.getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(() => posts).toBe(2);
});

test('ip: a late check and browser Back keep the answers, and the saved device step checks once more', async ({ page }) => {
  const posts: { dry: boolean }[] = [];
  let release = () => {}, answered = 0;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(ALLOCATE, async (r) => {
    const body = r.request().postDataJSON(); posts.push(body);
    if (posts.length === 1) await held;
    await r.fulfill({ json: result(body) }); answered++;
  });
  try {
    const box = await details(page);
    await nextStep(box, 3, 'Check what will be made');
    await expect.poll(() => posts.length).toBe(1);
    await page.goBack();
    await expect(page).toHaveURL(/job=ip&step=2$/);
    await expectStep(box, 2, 'Name the device');
    release();
    await expect.poll(() => answered).toBe(1);
    await page.waitForTimeout(300);
    await expectStep(box, 2, 'Name the device');
    await expect(box.locator('[data-write-preview]')).toHaveCount(0);
    // To another job and back with the browser: the answers are still here.
    await page.evaluate(() => { location.hash = '#automate?job=dns'; });
    await expect(page.locator('[data-add-record]:visible')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/job=ip&step=2$/);
    await expectStep(wizard(page), 2, 'Name the device');
    await expect(wizard(page).getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
    await nextStep(wizard(page), 3, 'Check what will be made');
    await expect(wizard(page).locator('[data-write-preview]')).toBeVisible();
    expect(posts.map((p) => p.dry)).toEqual([true, true]);
  } finally { release(); }
});

test('ip: a Back that lands before the page has seen its own step forward still goes back', async ({ page }) => {
  // The first listener on the page: the step forward is taken back before anything else hears of it.
  await page.addInitScript(() => {
    let once = false;
    window.addEventListener('hashchange', (e) => {
      if (once || !/job=ip&step=3$/.test(location.hash)) return;
      once = true;
      e.stopImmediatePropagation();
      location.hash = '#automate?job=ip&step=2';
    });
  });
  await page.route(ALLOCATE, (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
  const box = await details(page);
  await box.getByRole('button', { name: /^(Next|Preview)$/ }).click();
  await expect(page).toHaveURL(/job=ip&step=2$/);
  await expectStep(box, 2, 'Name the device');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
});

for (const way of ['one step back', 'back to the start', 'the menu']) {
  test(`ip: ${way} while the change is sent keeps the step, and its result shows once`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(ALLOCATE, async (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      if (!body.dry) await held;
      await r.fulfill({ json: result(body) });
    });
    try {
      const box = await details(page);
      await nextStep(box, 3, 'Check what will be made');
      await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
      await expect.poll(() => posts.length).toBe(2);
      if (way === 'one step back') await page.goBack();
      else await page.evaluate((to) => { location.hash = to; }, `#automate?job=ip${way === 'the menu' ? '' : '&step=1'}`);
      await page.waitForTimeout(500);
      await expectStep(wizard(page), 3, 'Check what will be made');
      await expect(wizard(page).getByRole('button', { name: 'Working…', exact: true })).toBeDisabled();
      await expect(page).toHaveURL(/job=ip&step=3$/);
      release();
      await expectStep(wizard(page), 4, 'Address reserved');
      await expect(page).toHaveURL(/job=ip&step=4$/);
      expect(posts.map((p) => p.dry)).toEqual([true, false]);
    } finally { release(); }
  });
}

test('dns: a link opened while a record is sent waits for its result, and Add another opens it', async ({ page }) => {
  let release = () => {}, writes = 0;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/dns/records', async (r) => {
    const body = r.request().postDataJSON();
    if (!body.dry) { writes++; await held; }
    await r.fulfill({ json: { ...result(body), account: FORM_ACCOUNT } });
  });
  try {
    const form = await record(page);
    await form.getByRole('button', { name: 'Create', exact: true }).click();
    await expect.poll(() => writes).toBe(1);
    await page.evaluate(() => { location.hash = '#automate?job=dns&zone=wizard.example&name_in_zone=next-one'; });
    await expect(form).toContainText('Sending…');
    release();
    await expect(form).toContainText('Created the A record test-printer.wizard.example');
    await form.getByRole('button', { name: 'Add another' }).click();
    await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('next-one');
    await expect(form.getByRole('combobox', { name: 'Zone', exact: true })).toHaveValue(ZONE);
    expect(writes).toBe(1);
  } finally { release(); }
});

test('ip: a link opened after a finished job is where the next one starts', async ({ page }) => {
  await page.route(ALLOCATE, (r) => r.fulfill({ json: result(r.request().postDataJSON()) }));
  const box = await details(page);
  await nextStep(box, 3, 'Check what will be made');
  await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
  await expectStep(box, 4, 'Address reserved');
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toHaveText('Overview');
  await page.goto(`/#automate?job=ip&space=${encodeURIComponent(SPACE)}&subnet=${encodeURIComponent(SUBNET)}`);
  await expectStep(wizard(page), 1, 'Choose a network');
  await expect(chosen(wizard(page), 'IP space')).toHaveAttribute('data-value', SPACE);
  await expect(chosen(wizard(page), 'Network')).toHaveAttribute('data-value', SUBNET);
  await nextStep(wizard(page), 2, 'Name the device');
  await expect(wizard(page).getByRole('textbox', { name: /^Name/ })).toHaveValue('');
});

for (const earlier of [2, 3]) {
  test(`ip: clicking step ${earlier} from the result starts fresh and the next check previews once`, async ({ page }) => {
    const posts: { dry: boolean }[] = [];
    await page.route(ALLOCATE, (r) => {
      const body = r.request().postDataJSON(); posts.push(body);
      return r.fulfill({ json: result(body) });
    });
    const box = await details(page);
    await nextStep(box, 3, 'Check what will be made');
    await box.getByRole('button', { name: 'Reserve an IP', exact: true }).click();
    await expectStep(box, 4, 'Address reserved');
    await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button').nth(earlier - 1).click();
    await pickNetwork(wizard(page), SPACE, SUBNET);
    await nextStep(box, 3, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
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
    await expectStep(box, 2, 'Name the device');
    await expect(box.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue('test-printer');
    expect(await name!.evaluate(el => el.isConnected)).toBe(true);
  } finally { release(); }
});

for (const id of ['ip', 'dns']) {
  test(`${id} fits 1024px`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.route(ALLOCATE, (r) => r.fulfill({ json: result({ dry: true }) }));
    await page.route('**/api/dns/records', (r) => r.fulfill({ json: { ...result({ dry: true }), account: FORM_ACCOUNT } }));
    const box = id === 'ip' ? await details(page) : await record(page);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const bounds = (await box.locator(id === 'ip' ? '.wizard' : '.inline-change').boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(1024);
    };
    await fits();
    if (id === 'dns') return;
    await box.getByRole('button', { name: 'Back', exact: true }).click();
    await expectStep(box, 1, 'Choose a network');
    await fits();
    await nextStep(box, 2, 'Name the device');
    await nextStep(box, 3, 'Check what will be made');
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await fits();
  });
}
