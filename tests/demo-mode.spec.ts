import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installBaselineWorld, openJob, shownJob } from './page-fixtures';
import { expectStep, nextStep, wizard } from './wizard-helpers';

// Demo mode for sales engineers (mockup demo.html, picks B 1, C 1, D 1).
// "What is this Bloxsmith for?" is now in Settings; Finish setting up
// also offers permission, AI, demo server, branding and site templates.
// Demos and practice adds a demo space named after the person and three
// examples on Automate's jobs, which fill the form inside that demo data.
// My real network, the default, shows none of it.
// Each test names the check (chk3.md) it proves.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const REAL_SPACE = { id: 'ipam/ip_space/real', name: 'acme-systems' };
const DEMO_SPACE = { id: 'ipam/ip_space/demo', name: 'bloxsmith-demo-sholland' };
const DEMO = {
  ok: true, who: 'sholland', name: 'bloxsmith-demo-sholland', ready: true, partial: false,
  space: DEMO_SPACE,
  block: { id: 'ipam/address_block/demo', cidr: '10.250.0.0/16' },
  view: { id: 'dns/view/demo', name: 'bloxsmith-demo-sholland' },
  zone: { id: 'dns/auth_zone/demo', fqdn: 'sholland.bloxsmith-demo.test.' },
  subnet: { id: 'ipam/subnet/demo', cidr: '10.250.1.0/24' },
};
const MAKE_CODE = '0123456789abcdef';
const REMOVE_CODE = 'fedcba9876543210';
const NONE = { ...DEMO, ready: false, space: null, block: null, view: null, zone: null, subnet: null };

type World = { demo?: unknown; demoStatus?: number; writable?: boolean; purpose?: 'demo' | 'network' | null; zones?: unknown[]; holdPreview?: Promise<void> };

async function world(page: Page, w: World = {}) {
  const calls = { get: 0, posts: [] as { url: string; body: any }[], writes: [] as string[] };
  await installBaselineWorld(page);
  if (w.purpose) await page.addInitScript((p) => { try { localStorage.setItem('purpose', p); } catch { /* */ } }, w.purpose);
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [REAL_SPACE, DEMO_SPACE] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [REAL_SPACE, DEMO_SPACE] }));
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: r.request().url().includes(encodeURIComponent(DEMO_SPACE.id))
    ? [{ id: DEMO.block.id, address: '10.250.0.0', cidr: 16, name: 'bloxsmith-demo-sholland' }] : [] }));
  await page.route('**/api/ipam/subnets*', (r) => {
    const demo = r.request().url().includes(encodeURIComponent(DEMO_SPACE.id));
    return json(r, { subnets: demo
      ? [{ id: DEMO.subnet.id, address: '10.250.1.0', cidr: 24, name: 'demo', utilization: { free: 250 } }]
      : [{ id: 'ipam/subnet/real', address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] });
  });
  await page.route('**/api/ipam/addresses*', (r) => json(r, { addresses: [] }));
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [], zones: w.zones ?? [
    { id: 'dns/auth_zone/real', fqdn: 'corp.example.', name: 'corp.example.' },
    { id: DEMO.zone.id, fqdn: DEMO.zone.fqdn, name: DEMO.zone.fqdn },
  ] }));
  await page.route('**/api/dns/records*', (r) => {
    if (r.request().method() !== 'GET') { calls.writes.push(r.request().url()); return json(r, { ok: true, dry_run: true, would_create: {} }); }
    return json(r, { records: [] });
  });
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: 't1', runs: [] }));
  await page.route('**/api/vault/write-target', (r) => json(r, { known: true, tenant: 't1', label: 'Lab', writable: w.writable ?? true }));
  await page.route('**/api/selfservice/allocate', async (r) => {
    calls.writes.push(r.request().url());
    const body = r.request().postDataJSON();
    if (w.holdPreview) await w.holdPreview;
    return json(r, { ok: true, dry_run: body.dry !== false, would_allocate: 1, addresses: [{ address: '10.250.1.5' }] });
  });
  await page.route('**/api/demo-data', (r) => {
    if (r.request().method() === 'GET') { calls.get++; return json(r, w.demo ?? DEMO, w.demoStatus ?? 200); }
    const body = r.request().postDataJSON();
    calls.posts.push({ url: '/api/demo-data', body });
    // The shapes the server helper built (coordinator, 2026-12-02).
    if (body.dry) return json(r, { ...(w.demo as object ?? NONE), dry_run: true, confirm: MAKE_CODE, would_make: [
      { kind: 'ip_space', name: 'bloxsmith-demo-sholland' }, { kind: 'address_block', name: '10.250.0.0/16' }, { kind: 'view', name: 'bloxsmith-demo-sholland' },
      { kind: 'zone', name: 'sholland.bloxsmith-demo.test' }, { kind: 'subnet', name: '10.250.1.0/24' }] });
    w.demo = DEMO;
    return json(r, { ...DEMO, made: [{ kind: 'ip_space', id: DEMO_SPACE.id }] });
  });
  await page.route('**/api/demo-data/remove', (r) => {
    const body = r.request().postDataJSON();
    calls.posts.push({ url: '/api/demo-data/remove', body });
    if (body.dry) return json(r, { ok: true, dry_run: true, confirm: REMOVE_CODE, would_remove: [
      { id: DEMO_SPACE.id, kind: 'ip_space', label: 'bloxsmith-demo-sholland', exists: true },
      { id: 'dns/view/demo', kind: 'view', label: 'bloxsmith-demo-sholland', exists: true }] });
    if (body.confirm !== REMOVE_CODE) return json(r, { ok: false, error: 'The preview is out of date. Preview again.' }, 409);
    w.demo = NONE;
    return json(r, { ok: true, removed: [{ id: DEMO_SPACE.id, state: 'gone' }] });
  });
  return calls;
}

// A picker is a native select when its list is short, and a search box when it is long.
const picked = (box: import('@playwright/test').Locator) =>
  box.evaluate((el: any) => (el.tagName === 'SELECT' ? el.selectedOptions[0]?.text ?? '' : el.value));
async function choose(page: Page, box: import('@playwright/test').Locator, label: string) {
  if (await box.evaluate((el) => el.tagName === 'SELECT')) return box.selectOption({ label });
  await box.click();
  await page.getByRole('option', { name: label }).click();
}

// The choices are large cards; a person clicks the card, which picks its radio.
const pickPurpose = (scope: import('@playwright/test').Locator, name: string) =>
  scope.locator('label').filter({ hasText: name }).click();

const checklist = (page: Page) => page.getByRole('dialog', { name: 'Finish setting up' });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const examples = (page: Page) => shownJob(page).locator('[data-demo-examples]');

async function openChecklist(page: Page) {
  await page.goto('/#overview');
  await expect(page.locator('main h1')).toHaveText('Overview', { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
  await expect(checklist(page)).toBeVisible({ timeout: 20_000 });
}

async function openPurposeSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await settings(page).getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: "What it's for" }).click();
  return settings(page).locator('section[aria-label="What it\'s for"]');
}

test('check 1: Settings keeps the saved purpose, and the optional checklist no longer repeats it', async ({ page }) => {
  await world(page);
  await openChecklist(page);
  await expect(checklist(page).locator('[data-setup-item="purpose"]')).toHaveCount(0);
  await checklist(page).getByRole('button', { name: 'Finish' }).click();
  const q = await openPurposeSettings(page);
  await expect(q.getByRole('heading', { name: 'What is this Bloxsmith for?' })).toBeVisible();
  await expect(q.getByText('Adds a demo space named after you, and examples on every Automate job. Examples only change that demo space.')).toBeVisible();
  await expect(q.getByText('No examples and no demo space. Everything you run changes your real Infoblox network, after a preview.')).toBeVisible();
  await pickPurpose(q, 'Demos and practice');
  expect(await page.evaluate(() => localStorage.getItem('purpose'))).toBe('demo');
  await settings(page).getByRole('button', { name: 'Close' }).click();
  const pane = await openPurposeSettings(page);
  await expect(pane.getByRole('radio', { name: /Demos and practice/ })).toBeChecked();
  await pickPurpose(pane, 'My real network');
  expect(await page.evaluate(() => localStorage.getItem('purpose'))).toBe('network');
  await settings(page).getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect((await openPurposeSettings(page)).getByRole('radio', { name: /My real network/ })).toBeChecked();
});

test('check 2: an install that never answered is on My real network, and shows and makes no demo anything', async ({ page }) => {
  const calls = await world(page);
  await page.goto('/#overview');
  const purpose = await openPurposeSettings(page);
  await expect(purpose.getByRole('radio', { name: /My real network/ })).toBeChecked();
  await expect(purpose.locator('[data-demo-data]')).toHaveCount(0);
  await settings(page).getByRole('button', { name: 'Close' }).click();
  await page.goto('/#automate');
  for (const title of ['Get an IP address', 'Add a DNS name', 'Make a new network', 'Edit anything else']) {
    await openJob(page, title);
    await expect(shownJob(page).locator('form, input, button').first()).toBeVisible();
    await expect(examples(page)).toHaveCount(0);
  }
  await expect(page.getByText('Show 3 examples, in your demo data')).toHaveCount(0);
  expect(calls.get).toBe(0);
  expect(calls.posts).toEqual([]);

  // The answer outlives a reload.
  await page.evaluate(() => localStorage.setItem('purpose', 'demo'));
  await page.reload();
  await openJob(page, 'Get an IP address');
  await expect(examples(page)).toBeVisible();
});

test('check 3: Demos and practice offers Set up demo data, previewed first, and the name shows only once the person is known', async ({ page }) => {
  const calls = await world(page, { demo: NONE });
  // Hold the identity answer until the test lets it go.
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  await page.route('**/api/demo-data', async (r) => {
    if (r.request().method() === 'GET') await gate;
    return r.fallback();
  });
  await page.goto('/#overview');
  const q = await openPurposeSettings(page);
  await pickPurpose(q, 'Demos and practice');
  const row = q.locator('[data-demo-data]');
  await expect(row).toHaveAttribute('data-demo-state', 'checking');
  await expect(row).not.toContainText('bloxsmith-demo-');
  release();
  await expect(row).toHaveAttribute('data-demo-state', 'none');
  await expect(row).toContainText('No demo data yet');
  await expect(row).toContainText('bloxsmith-demo-sholland');

  await row.getByRole('button', { name: 'Set up demo data' }).click();
  await expect(row.getByText('DNS zone sholland.bloxsmith-demo.test')).toBeVisible();
  expect(calls.posts).toEqual([{ url: '/api/demo-data', body: { dry: true } }]);
  await row.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ }).click();
  await expect(row).toHaveAttribute('data-demo-state', 'ready');
  // The real Set up sends the code its preview gave, so the server can refuse
  // it if the account changed in between.
  expect(calls.posts.at(-1)).toEqual({ url: '/api/demo-data', body: { dry: false, confirm: MAKE_CODE } });
  await expect(row).toContainText('Your demo data');
});

const JOBS_WITH = [
  ['ip', 'Get an IP address'],
  ['dns', 'Add a DNS name'],
  ['network', 'Make a new network'],
  ['giveback', 'Give back an address'],
  ['records', 'Change a DNS record'],
  ['edit', 'Edit anything else'],
] as const;

test('check 4: in demo mode each job shows three examples above its form, folded shut at first', async ({ page }) => {
  await world(page, { purpose: 'demo' });
  await page.goto('/#automate');
  for (const [job, title] of JOBS_WITH) {
    await openJob(page, title);
    if (job === 'edit') await nextStep(wizard(page), 2, 'Find it by name');
    const box = examples(page);
    await expect(box, job).toBeVisible();
    await expect(box.locator('summary')).toHaveText('Show 3 examples, in your demo data');
    expect(await box.evaluate((d: HTMLDetailsElement) => d.open), job).toBe(false);
    // Above the form: it comes before every field of the job.
    // The form loads after the list; once a field is there, it is below the list.
    await expect.poll(() => shownJob(page).evaluate((s) => {
      const d = s.querySelector('[data-demo-examples]');
      const f = s.querySelector('input, select, [role="combobox"]');
      return !!d && !!f && !!(d.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), { message: job }).toBe(true);
    await box.locator('summary').click();
    await expect(box.locator('[data-demo-example]'), job).toHaveCount(3);
  }
  // Branch office and Get a demo ready make a DNS zone outside the demo data, so they have none.
  for (const title of ['Set up a branch office', 'Get a demo ready']) {
    await openJob(page, title);
    await expect(examples(page)).toHaveCount(0);
  }
});

test('check 5: an example fills the form the way a link does, and nothing is written until Preview then the job button', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo' });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  const job = shownJob(page);
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'IP space' }))).toBe(DEMO_SPACE.name);
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'Network' }))).toContain('10.250.1.0');
  await nextStep(job, 3, 'Details');
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  await expect(job.getByRole('checkbox', { name: 'Also give it a DNS name' })).toBeChecked();
  await expect(job.getByRole('combobox', { name: 'Zone', exact: true })).toHaveValue(DEMO.zone.id);
  expect(calls.writes).toEqual([]);
  await nextStep(job, 4, 'Check what will be made');
  await expect.poll(() => calls.writes.length).toBe(1);

  // The device example still asks for a valid MAC, as the form always does.
  await examples(page).getByRole('button', { name: /voip-desk-7/ }).click();
  await nextStep(job, 3, 'Details');
  await expect(job.getByLabel('Device MAC address')).toHaveValue('02:42:0a:00:00:07');
  await job.getByLabel('Device MAC address').fill('nope');
  await expect(job.getByText('Six pairs of letters or digits')).toBeVisible();

  await openJob(page, 'Add a DNS name');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /intranet/ }).click();
  const dns = shownJob(page);
  await expect.poll(() => picked(dns.getByRole('combobox', { name: 'Zone' }))).toContain('sholland.bloxsmith-demo.test');
  expect(calls.writes.length).toBe(1);

  // Make a new network fills the demo space and its address block.
  await openJob(page, 'Make a new network');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /guest-wifi/ }).click();
  const net = shownJob(page);
  await expect.poll(() => picked(net.getByRole('combobox', { name: 'IP space' }))).toBe(DEMO_SPACE.name);
  await expect.poll(() => picked(net.getByRole('combobox', { name: 'Address block' }))).toContain('10.250.0.0');
  expect(calls.writes.length).toBe(1);
});

test('check 6: an example after typing replaces what it fills, and the earlier preview can no longer be used', async ({ page }) => {
  await world(page, { purpose: 'demo' });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  const job = shownJob(page);
  await choose(page, job.getByRole('combobox', { name: 'IP space' }), REAL_SPACE.name);
  await nextStep(job, 3, 'Details');
  await job.getByLabel('Name (optional)').fill('typed-by-hand');
  await nextStep(job, 4, 'Check what will be made');
  await expect(job.getByRole('button', { name: 'Get the address', exact: true })).toBeVisible();
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'IP space' }))).toBe(DEMO_SPACE.name);
  await nextStep(job, 3, 'Details');
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  await expect(job.getByRole('button', { name: 'Get the address', exact: true })).toHaveCount(0);
});

test('check 8: missing or half-made demo data says so and offers Set up demo data instead of examples', async ({ page }) => {
  await world(page, { purpose: 'demo', demo: { ...DEMO, ready: false, partial: true, reason: 'The DNS zone is missing.', zone: null } });
  await page.goto('/#automate');
  await openJob(page, 'Add a DNS name');
  await examples(page).locator('summary').click();
  await expect(examples(page)).toContainText('The DNS zone is missing.');
  await expect(examples(page).getByRole('button', { name: 'Set up demo data' })).toBeVisible();
  await expect(examples(page).locator('[data-demo-example]')).toHaveCount(0);
});

test('check 8b: no demo data yet says so on the job too', async ({ page }) => {
  await world(page, { purpose: 'demo', demo: NONE });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await expect(examples(page)).toContainText('No demo data yet');
  await expect(examples(page).getByRole('button', { name: 'Set up demo data' })).toBeVisible();
  await expect(examples(page).locator('[data-demo-example]')).toHaveCount(0);
});

test('read-only without demo data uses real records and a click only fills the form', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo', demo: NONE, writable: false });
  const subnetSpaces: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/api/ipam/subnets') subnetSpaces.push(url.searchParams.get('space') ?? '');
  });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  const box = examples(page);
  await expect(box.locator('summary')).toHaveText('Show 3 examples, in your real data');
  await box.locator('summary').click();
  await expect(box).toContainText('This account is read-only, so these use your real records. Preview shows what would happen; nothing is changed.');
  await expect(box.locator('[data-demo-example]')).toHaveCount(3);
  expect(subnetSpaces).toContain(REAL_SPACE.id);
  expect(subnetSpaces).not.toContain('');
  await box.getByRole('button', { name: /printer-02/ }).click();
  const job = shownJob(page);
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'IP space' }))).toBe(REAL_SPACE.name);
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'Network' }))).toContain('10.0.42.0');
  await nextStep(job, 3, 'Details');
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'Zone', exact: true }))).toContain('corp.example');
  expect(calls.posts).toEqual([]);
  expect(calls.writes).toEqual([]);
  for (const title of ['Give back an address', 'Change a DNS record']) {
    await openJob(page, title);
    await expect(examples(page)).toHaveCount(0);
  }
});

test('read-only with ready demo data keeps its demo examples', async ({ page }) => {
  await world(page, { purpose: 'demo', writable: false });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await expect(examples(page).locator('summary')).toHaveText('Show 3 examples, in your demo data');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  await expect.poll(() => picked(shownJob(page).getByRole('combobox', { name: 'IP space' }))).toBe(DEMO_SPACE.name);
});

for (const unavailable of ['spaces', 'subnets', 'zones']) {
  for (const failed of [false, true]) {
    test(`read-only hides examples when ${unavailable} ${failed ? 'cannot load' : 'is empty'}`, async ({ page }) => {
      await world(page, { purpose: 'demo', demo: NONE, writable: false });
      const path = unavailable === 'spaces' ? 'desk/spaces' : unavailable === 'subnets' ? 'ipam/subnets' : 'dns/zones';
      await page.route(`**/api/${path}*`, (r) => json(r, failed ? { error: 'Cannot load this list.' } : { [unavailable]: [] }, failed ? 403 : 200));
      const listRead = page.waitForResponse((r) => r.url().includes(`/api/${path}`));
      await page.goto('/#automate');
      await openJob(page, 'Get an IP address');
      await listRead;
      await expectStep(wizard(page), 2, 'Where');
      await expect(examples(page)).toHaveCount(0);
    });
  }
}

test('check 8c: a demo name that belongs to someone else says so and offers no Set up and no examples', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo', demo: { ...NONE, conflict: true, reason: 'bloxsmith-demo-sholland already belongs to someone else on this account.' } });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await expect(examples(page)).toContainText('already belongs to someone else');
  await expect(examples(page).getByRole('button', { name: 'Set up demo data' })).toHaveCount(0);
  await expect(examples(page).locator('[data-demo-example]')).toHaveCount(0);
  expect(calls.posts).toEqual([]);
});

test('review 1: a DNS example never lands in a real zone that shares the demo zone\'s name', async ({ page }) => {
  // The demo zone is gone from the list, and another view has a zone with its name.
  const calls = await world(page, { purpose: 'demo', zones: [{ id: 'dns/auth_zone/real-same-name', fqdn: DEMO.zone.fqdn, name: DEMO.zone.fqdn }] });
  await page.goto('/#automate');
  await openJob(page, 'Add a DNS name');
  await examples(page).locator('summary').click();
  await expect(examples(page)).toContainText('Your demo zone, sholland.bloxsmith-demo.test, is not in the zone list.');
  await expect(examples(page).getByRole('button', { name: 'Set up demo data' })).toBeVisible();
  await expect(examples(page).locator('[data-demo-example]')).toHaveCount(0);
  expect(await picked(shownJob(page).getByRole('combobox', { name: 'Zone' }))).not.toContain('bloxsmith-demo');
  expect(calls.writes).toEqual([]);
});

async function switchAccount(page: Page, status: Record<string, unknown>) {
  status.active = 't2';
  // Refresh now reads the account again, as a switch in another tab is noticed.
  await page.getByRole('button', { name: 'Refresh now' }).click();
}

async function accountWorld(page: Page, w: World = {}) {
  const calls = await world(page, { purpose: 'demo', ...w });
  const status: Record<string, unknown> = { vaultMode: true, exists: true, unlocked: true, ready: true, active: 't1',
    tenants: [{ id: 't1', label: 'Lab' }, { id: 't2', label: 'Sales' }], llm: { base_url: '', hasKey: false, model: '' }, inContainer: false };
  await page.route('**/api/vault/status', (r) => json(r, status));
  return { calls, status };
}

test('review 2: an account switch without a reload clears a filled example and its preview', async ({ page }) => {
  const { status } = await accountWorld(page);
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  const job = shownJob(page);
  await nextStep(job, 3, 'Details');
  await nextStep(job, 4, 'Check what will be made');
  await expect(job.getByRole('button', { name: 'Get the address', exact: true })).toBeVisible();
  await switchAccount(page, status);
  await expectStep(wizard(page), 2, 'Where');
  await expect(shownJob(page).getByRole('button', { name: 'Get the address', exact: true })).toHaveCount(0);
  const fresh = await page.evaluate(() => localStorage.getItem(`bloxsmith:wizard:t2:job-ip`));
  expect(fresh || '').not.toContain('printer-02');
});

test('review 2b: an account switch while a preview is still on its way leaves nothing to run', async ({ page }) => {
  let release!: () => void;
  const holdPreview = new Promise<void>((res) => { release = res; });
  const { calls, status } = await accountWorld(page, { holdPreview });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  await nextStep(shownJob(page), 3, 'Details');
  await nextStep(shownJob(page), 4, 'Check what will be made');
  await expect.poll(() => calls.writes.length).toBe(1);
  await switchAccount(page, status);
  await expectStep(wizard(page), 2, 'Where');
  release();
  await page.waitForTimeout(500);
  await expect(shownJob(page).getByRole('button', { name: 'Get the address', exact: true })).toHaveCount(0);
  expect(calls.writes.length).toBe(1);
});

test('check 9: switching purpose takes the examples away and back, and never removes demo data', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo' });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await expect(examples(page)).toBeVisible();
  const pane = await openPurposeSettings(page);
  await expect(pane.locator('[data-demo-data]')).toHaveAttribute('data-demo-state', 'ready');
  await expect(pane.getByRole('button', { name: 'Remove demo data' })).toBeVisible();
  await pickPurpose(pane, 'My real network');
  await expect(pane.locator('[data-demo-data]')).toHaveCount(0);
  await settings(page).getByRole('button', { name: 'Close' }).click();
  await expect(examples(page)).toHaveCount(0);
  expect(calls.posts.filter((p) => p.url.endsWith('/remove'))).toEqual([]);
  await page.evaluate(() => localStorage.setItem('purpose', 'demo'));
  await page.reload();
  await openJob(page, 'Get an IP address');
  await expect(examples(page)).toBeVisible();
});

test('check 9b: switching account reloads, so a filled example and its preview are gone and the demo data is read again', async ({ page }) => {
  const { calls, status } = await accountWorld(page);
  await page.route('**/api/vault/active', (r) => { status.active = 't2'; return json(r, { ok: true }); });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await examples(page).getByRole('button', { name: /printer-02/ }).click();
  await nextStep(shownJob(page), 3, 'Details');
  await expect(shownJob(page).getByLabel('Name (optional)')).toHaveValue('printer-02');
  const before = calls.get;
  await page.evaluate(() => fetch('/api/vault/active', { method: 'POST', body: '{}' }));
  await page.reload();
  await openJob(page, 'Get an IP address');
  await shownJob(page).getByRole('combobox', { name: 'IP space' }).selectOption(REAL_SPACE.id);
  await nextStep(shownJob(page), 3, 'Details');
  await expect(shownJob(page).getByLabel('Name (optional)')).toHaveValue('');
  await expect.poll(() => calls.get).toBeGreaterThan(before);
});

test('check 9c: Remove demo data previews, then deletes with the confirm code it was given', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo' });
  await page.goto('/#overview');
  const pane = await openPurposeSettings(page);
  await pane.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(pane.getByText('Delete IP space bloxsmith-demo-sholland', { exact: true })).toBeVisible();
  expect(calls.posts).toEqual([{ url: '/api/demo-data/remove', body: { dry: true } }]);
  await pane.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ }).click();
  await expect(pane.locator('[data-demo-data]')).toHaveAttribute('data-demo-state', 'none');
  expect(calls.posts.at(-1)).toEqual({ url: '/api/demo-data/remove', body: { dry: false, confirm: REMOVE_CODE } });
});

// With every line kept there is nothing to do, so there is no button to press
// (safety review, 2026-12-02).
test('check 9d: Remove demo data with everything kept offers no button and says nothing changes', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo' });
  await page.route('**/api/demo-data/remove', (r) => {
    calls.posts.push({ url: '/api/demo-data/remove', body: r.request().postDataJSON() });
    return json(r, { ok: true, dry_run: true, confirm: REMOVE_CODE, would_remove: [
      { id: DEMO_SPACE.id, kind: 'ip_space', label: 'bloxsmith-demo-sholland', exists: true, blocked: 'the demo server still uses it' }] });
  });
  await page.goto('/#overview');
  const pane = await openPurposeSettings(page);
  await pane.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(pane.getByText('Kept: the demo server still uses it')).toBeVisible();
  await expect(pane.getByText('Nothing to change: everything here is kept.')).toBeVisible();
  await expect(pane.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ })).toHaveCount(0);
  await expect(pane.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(calls.posts.filter((c) => c.body.dry === false)).toEqual([]);
});

test('check 10: read-only, a refused write and an unknown person each show the real reason and change nothing', async ({ page }) => {
  // Read-only account: the buttons are off and say why.
  const calls = await world(page, { purpose: 'demo', demo: NONE, writable: false });
  await page.goto('/#overview');
  const pane = await openPurposeSettings(page);
  await expect(pane.getByRole('button', { name: 'Set up demo data' })).toBeDisabled();
  await expect(pane).toContainText('Lab is read-only');
  expect(calls.posts).toEqual([]);
});

test('check 10b: a write lock or wrong account refusal is shown as the server said it, and nothing is made', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo', demo: NONE });
  await page.route('**/api/demo-data', (r) => {
    if (r.request().method() === 'GET') return r.fallback();
    calls.posts.push({ url: '/api/demo-data', body: r.request().postDataJSON() });
    return json(r, { ok: false, error: 'Writes are locked on this Bloxsmith. Unlock them in Settings, under Write access.' }, 423);
  });
  await page.goto('/#overview');
  const pane = await openPurposeSettings(page);
  await pane.getByRole('button', { name: 'Set up demo data' }).click();
  await expect(pane.getByRole('alert')).toContainText('Writes are locked on this Bloxsmith.');
  await expect(pane.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ })).toHaveCount(0);
  expect(calls.posts).toEqual([{ url: '/api/demo-data', body: { dry: true } }]);
});

test('check 10c: when the signed-in person cannot be told, setup and examples say so and offer nothing to run', async ({ page }) => {
  const calls = await world(page, { purpose: 'demo', demo: { ok: false, error: 'Bloxsmith could not read who owns this API key.' } });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').click();
  await expect(examples(page)).toContainText('Bloxsmith could not read who owns this API key.');
  await expect(examples(page).getByRole('button', { name: 'Set up demo data' })).toHaveCount(0);
  await expect(examples(page).locator('[data-demo-example]')).toHaveCount(0);
  await expect(examples(page)).not.toContainText('bloxsmith-demo-');
  expect(calls.posts).toEqual([]);
});

test('check 10d: the folded examples and their rows work from the keyboard', async ({ page }) => {
  await world(page, { purpose: 'demo' });
  await page.goto('/#automate');
  await openJob(page, 'Get an IP address');
  await examples(page).locator('summary').focus();
  await page.keyboard.press('Enter');
  expect(await examples(page).evaluate((d: HTMLDetailsElement) => d.open)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(examples(page).getByRole('button', { name: /printer-02/ })).toBeFocused();
  await page.keyboard.press('Space');
  await nextStep(shownJob(page), 3, 'Details');
  await expect(shownJob(page).getByLabel('Name (optional)')).toHaveValue('printer-02');
  // The two choices are one radio group: arrow keys move between them.
  const purpose = await openPurposeSettings(page);
  const demo = purpose.getByRole('radio', { name: 'Demos and practice' });
  await demo.focus();
  await page.keyboard.press('ArrowDown');
  await expect(settings(page).getByRole('radio', { name: 'My real network' })).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('purpose'))).toBe('network');
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('check 10e: the folded examples open and fill with a tap, and the choice can be tapped', async ({ page }) => {
    await world(page, { purpose: 'demo' });
    await page.goto('/#automate');
    await openJob(page, 'Get an IP address');
    await examples(page).locator('summary').tap();
    await examples(page).getByRole('button', { name: /printer-02/ }).tap();
    await nextStep(shownJob(page), 3, 'Details');
    await expect(shownJob(page).getByLabel('Name (optional)')).toHaveValue('printer-02');
    // No sideways scroll at phone width with the examples open.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const purpose = await openPurposeSettings(page);
    await purpose.locator('label').filter({ hasText: 'My real network' }).tap();
    await expect(settings(page).getByRole('radio', { name: 'My real network' })).toBeChecked();
    await settings(page).getByRole('button', { name: 'Close' }).tap();
    await expect(examples(page)).toHaveCount(0);
  });
});
