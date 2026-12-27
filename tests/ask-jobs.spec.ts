import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';
import { nextStep, pickNetwork, startJob, wizard, toDevice } from './wizard-helpers';

// Ask AI does jobs (mockup actions.html, C 1, "Two groups, the form opens in
// the chat"). The examples come in two groups, Do a job and Ask about your
// network. A job ask puts the job's real Automate form, filled in, in the
// chat. The person presses Preview and then the job's own button, through the
// same code as on Automate, so the AI can never make a change itself.

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const SPACE = { id: 'ipam/ip_space/demo', name: 'Office' };
const SITE = {
  zone: { id: 'dns/auth_zone/demo', fqdn: 'office.example.test.' },
  subnet: { id: 'ipam/subnet/demo', cidr: '10.250.1.0/24' },
};
const PRINTER = 'Get an IP address for printer-02';

type World = { writable?: boolean; noKey?: boolean };

async function world(page: Page, w: World = {}) {
  const calls = { queries: [] as any[], allocate: [] as any[], records: [] as any[] };
  await installBaselineWorld(page);
  await page.route('**/api/vault/status', (r) => json(r, {
    active: 't1', exists: true, ready: true, unlocked: true, vaultMode: false, hasGroq: !w.noKey,
    llm: { base_url: '', hasKey: !w.noKey, model: '' }, llmSendsTo: 'api.groq.com', llmHasKey: !w.noKey,
    tenants: [{ id: 't1', label: 'Lab' }], writeAllowed: [],
    groups: { dashboard: true, automation: true, reports: true },
  }));
  await page.route('**/api/vault/write-target', (r) => json(r, { known: true, tenant: 't1', label: 'Lab', writable: w.writable ?? true }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/real', name: 'acme-systems' }, SPACE] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/real', name: 'acme-systems' }, SPACE] }));
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [] }));
  await page.route('**/api/ipam/subnets*', (r) => json(r, { subnets: r.request().url().includes(encodeURIComponent(SPACE.id))
    ? [{ id: SITE.subnet.id, address: '10.250.1.0', cidr: 24, name: 'demo', utilization: { free: 250 } }]
    : [{ id: 'ipam/subnet/real', address: '10.0.42.0', cidr: 24, name: 'site-42', utilization: { free: 200 } }] }));
  await page.route('**/api/ipam/addresses*', (r) => json(r, { addresses: [] }));
  await page.route('**/api/dns/zones*', (r) => json(r, { views: [], zones: [
    { id: 'dns/auth_zone/real', fqdn: 'corp.example.', name: 'corp.example.' },
    { id: SITE.zone.id, fqdn: SITE.zone.fqdn, name: SITE.zone.fqdn },
  ] }));
  await page.route('**/api/dns/records*', (r) => {
    if (r.request().method() === 'GET') return json(r, { records: [] });
    const body = r.request().postDataJSON();
    calls.records.push(body);
    return json(r, { ok: true, dry_run: body.dry !== false, would_create: { name_in_zone: body.name_in_zone } });
  });
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: 't1', runs: [] }));
  await page.route('**/api/selfservice/allocate', (r) => {
    const body = r.request().postDataJSON();
    calls.allocate.push(body);
    return json(r, { ok: true, dry_run: body.dry !== false, would_allocate: [{ address: '10.250.1.5' }], addresses: [{ address: '10.250.1.5' }] });
  });
  await page.route('**/api/query', (r) => { calls.queries.push(r.request().postDataJSON()); return json(r, { answer: '**No.**', suggestions: [] }); });
  return calls;
}

const picked = (box: import('@playwright/test').Locator) =>
  box.evaluate((el: any) => (el.tagName === 'SELECT' ? el.selectedOptions[0]?.text ?? '' : el.value));
// The button a write preview shows (components/WritePreview.jsx): it counts the ticked changes.
const runButton = (scope: import('@playwright/test').Locator) =>
  scope.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ }).first();
const chatJob = (page: Page) => page.getByRole('log').locator('[data-chat-job]');

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }); });

test('the two example groups render under the box: Do a job, then Ask about your network', async ({ page }) => {
  await world(page);
  await page.goto('/#ai');
  await expect(page.getByText('What do you want to know or do?')).toBeVisible();
  const box = page.getByPlaceholder('Ask a question or describe a job');
  const jobs = page.getByRole('group', { name: 'Do a job' });
  const questions = page.getByRole('group', { name: 'Ask about your network' });
  await expect(jobs.getByRole('button')).toHaveText([PRINTER]);
  await expect(questions.getByRole('button')).toHaveText([
    'Which subnets are over 80% full?', 'Which sites are on known-bad lists?',
    'Any lookalike domains of my brand?', 'Are any of my DNS zones set up wrong?',
    'Which hosts are offline?', 'What changed in the last 24 hours?',
  ]);
  const y = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!.y;
  expect(await y(jobs)).toBeGreaterThan(await y(box));
  expect(await y(questions)).toBeGreaterThan(await y(jobs));
});

test('clicking a job example shows its filled form in the chat, with Preview, and asks no AI', async ({ page }) => {
  const calls = await world(page);
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const log = page.getByRole('log');
  await expect(log.locator('[data-role="user"]')).toHaveText(PRINTER);
  await expect(log.getByText('That is a job, so here is its form, filled in.')).toBeVisible();
  const job = chatJob(page);
  await expect(job.getByRole('heading', { name: 'Reserve an IP' })).toBeVisible();
  await expect(job.getByText('Filled from your ask. Check it, then press Preview. Nothing changes until you press the button the preview shows.')).toBeVisible();
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  await expect(job.getByRole('button', { name: 'Preview' }).first()).toBeVisible();
  expect(calls.queries).toEqual([]);
  expect(calls.allocate).toEqual([]);
});

test('after a chat starts, both example groups stay under the box and the conversation follows below them; New chat still clears it', async ({ page }) => {
  await world(page);
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const log = page.getByRole('log');
  await expect(chatJob(page)).toBeVisible();
  const jobs = page.getByRole('group', { name: 'Do a job' });
  const questions = page.getByRole('group', { name: 'Ask about your network' });
  await expect(jobs).toBeVisible();
  await expect(questions.getByRole('button')).toHaveCount(6);
  const y = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!.y;
  expect(await y(questions)).toBeGreaterThan(await y(jobs));
  expect(await y(log)).toBeGreaterThan(await y(questions));
  // The conversation scrolls inside itself; the page does not grow past the window.
  expect(await log.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
  await page.getByRole('button', { name: PRINTER }).click();
  await expect(log.locator('[data-chat-job]')).toHaveCount(2);
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(log).toHaveCount(0);
  await expect(jobs).toBeVisible();
});

test('Preview in the chat sends the same request and shows the same preview as on Automate', async ({ page }) => {
  const calls = await world(page);
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const job = chatJob(page);
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), SPACE.id);
  await pickOption(job.getByRole('combobox', { name: 'Network' }), SITE.subnet.id);
  await job.getByRole('button', { name: 'Preview' }).first().click();
  const inChat = job.locator('[data-result-of="allocate"]');
  await expect(inChat).toContainText('10.250.1.5');
  await expect(runButton(inChat)).toBeVisible();
  // Compare the planned changes; the wizard has its own Back and job button.
  const chatLines = await inChat.locator('[data-write-line]').allTextContents();
  expect(calls.allocate).toHaveLength(1);

  // Enter the same printer details through Where and Details in Do a job.
  const onAutomate = await startJob(page, 'ip');
  await pickNetwork(onAutomate, SPACE.id, SITE.subnet.id);
  await onAutomate.getByLabel('Name (optional)', { exact: true }).fill('printer-02');
  await nextStep(wizard(page), 3, 'Check what will be made');
  const preview = onAutomate.locator('[data-write-preview]');
  await expect(preview).toContainText('10.250.1.5');
  await expect(onAutomate.getByRole('button', { name: 'Reserve an IP', exact: true })).toBeVisible();
  expect(calls.allocate).toHaveLength(2);
  expect(calls.allocate[0]).toEqual(calls.allocate[1]);
  expect(await preview.locator('[data-write-line]').allTextContents()).toEqual(chatLines);
});

test('when the account changes, a form in the chat drops its preview and filled values, as on Automate, and says so', async ({ page }) => {
  const calls = await world(page);
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const job = chatJob(page);
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), SPACE.id);
  await pickOption(job.getByRole('combobox', { name: 'Network' }), SITE.subnet.id);
  await job.getByRole('button', { name: 'Preview' }).first().click();
  await expect(runButton(job)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(job.getByText('The Infoblox account changed, so this form was cleared. Fill it in again, or ask again.')).toBeVisible();
  await expect(runButton(job)).toHaveCount(0);
  await expect(job.getByLabel('Name (optional)')).toHaveValue('');
  expect(await picked(job.getByRole('combobox', { name: 'IP space' }))).not.toBe(SPACE.name);
  expect(calls.allocate.every((b) => b.dry !== false)).toBe(true);
});

test('nothing is written until the person presses the job button', async ({ page }) => {
  const calls = await world(page);
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const job = chatJob(page);
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), SPACE.id);
  await pickOption(job.getByRole('combobox', { name: 'Network' }), SITE.subnet.id);
  await job.getByRole('button', { name: 'Preview' }).first().click();
  await expect(runButton(job)).toBeVisible();
  expect(calls.allocate.every((b) => b.dry !== false)).toBe(true);
  await runButton(job).click();
  await expect.poll(() => calls.allocate.some((b) => b.dry === false)).toBe(true);
});

test('on a read-only account the chat says so and its job button is as on Automate', async ({ page }) => {
  await world(page, { writable: false });
  await page.goto('/#ai');
  await page.getByRole('button', { name: PRINTER }).click();
  const job = chatJob(page);
  await expect(job.locator('[data-read-only-note]')).toBeVisible();
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), SPACE.id);
  await pickOption(job.getByRole('combobox', { name: 'Network' }), SITE.subnet.id);
  await job.getByRole('button', { name: 'Preview' }).first().click();
  await expect(runButton(job)).toBeVisible();
  await expect(runButton(job)).toBeDisabled();
  const inChat = await runButton(job).isEnabled();

  await page.goto(`/#automate?job=ip&space=${encodeURIComponent(SPACE.id)}&subnet=${encodeURIComponent(SITE.subnet.id)}&name=printer-02`);
  const onAutomate = page.locator('[data-automate-job="ip"]');
  await expect(onAutomate.getByRole('group', { name: 'Network', exact: true }).locator('[aria-pressed="true"]')).toContainText('10.250.1.0');
  await toDevice(wizard(page));
  await nextStep(wizard(page), 3, 'Check what will be made');
  await expect(onAutomate.getByRole('switch', { name: 'Allow changes' })).toHaveAttribute('aria-checked', 'false');
  // The step-by-step job says why in the button itself.
  const apply = onAutomate.getByRole('button', { name: 'Preview only, changes are off', exact: true });
  await expect(apply).toBeVisible();
  expect(await apply.isEnabled()).toBe(inChat);
  await expect(onAutomate.getByRole('button', { name: 'Reserve an IP', exact: true })).toHaveCount(0);
});

test('a typed job the AI filled opens its form; nothing is written by the answer itself', async ({ page }) => {
  const calls = await world(page);
  await page.route('**/api/query', (r) => { calls.queries.push(r.request().postDataJSON()); return json(r, {
    answer: '**Done, www is live.**', suggestions: [],
    job: { job: 'dns', answers: { name_in_zone: 'www', zone_name: 'office.example.test', type: 'A', value: '10.250.1.20' }, says: 'x' },
    trace: [{ tool: 'fill_job', args: { job: 'dns' }, fact: '' }],
  }); });
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill('Add www pointing to 10.250.1.20');
  await box.press('Enter');
  const job = chatJob(page);
  await expect(job.getByRole('heading', { name: 'Add a DNS record' })).toBeVisible();
  await expect(job.getByLabel('Value')).toHaveValue('10.250.1.20');
  await expect.poll(() => picked(job.getByRole('combobox', { name: 'Zone' }))).toContain('office.example.test');
  // The filled answers are checked, a dry run; only a person's press on Create sends them.
  await expect.poll(() => calls.records.length).toBeGreaterThan(0);
  // The model's own words never sit over the form, so it cannot say it is done.
  await expect(page.getByText('Done, www is live.')).toHaveCount(0);
  expect(calls.records.every((b) => b.dry === true)).toBe(true);
});

test('two record forms in one chat keep their own type', async ({ page }) => {
  await world(page);
  const asked = [['www', 'A', '10.250.1.20'], ['app', 'AAAA', '2001:db8::20']];
  await page.route('**/api/query', (r) => { const [name_in_zone, type, value] = asked[r.request().postDataJSON().question.includes('app') ? 1 : 0]; return json(r, {
    answer: '', suggestions: [], job: { job: 'dns', answers: { name_in_zone, zone_name: 'office.example.test', type, value }, says: 'x' }, trace: [],
  }); });
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  for (const [i, [name]] of asked.entries()) {
    await box.fill(`Add ${name}`);
    await box.press('Enter');
    await expect(chatJob(page)).toHaveCount(i + 1);
    await expect(chatJob(page).nth(i).getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(name);
  }
  const type = (i: number, name: string) => chatJob(page).nth(i).getByRole('radio', { name, exact: true });
  await expect(type(0, 'A')).toBeChecked();
  await expect(type(1, 'AAAA')).toBeChecked();
  await type(1, 'CNAME').click();
  await expect(type(0, 'A')).toBeChecked();
  await expect(type(1, 'CNAME')).toBeChecked();
});

test('a job value the server refused is said plainly, and no form opens', async ({ page }) => {
  const calls = await world(page);
  const refused = 'Add a DNS name cannot take "MX" as its Type, so the form was not filled in.';
  await page.route('**/api/query', (r) => { calls.queries.push(1); return json(r, { answer: '**Done.**', suggestions: [], job_refused: refused }); });
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill('Add an MX record for mail');
  await box.press('Enter');
  await expect(page.getByRole('log').getByText(refused)).toBeVisible();
  await expect(chatJob(page)).toHaveCount(0);
  await expect(page.getByText('Done.', { exact: true })).toHaveCount(0);
});

test('with no AI key the page says typed asks need one, and the job examples still open the filled form', async ({ page }) => {
  const calls = await world(page, { noKey: true });
  await page.goto('/#ai');
  await expect(page.getByText('Typing your own ask, and the questions under Ask about your network, need an AI key. Add one in Settings, Integrations, AI provider. The Do a job examples work without one.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Ask about your network' }).getByRole('button')).toHaveCount(6);
  await page.getByRole('button', { name: PRINTER }).click();
  const job = chatJob(page);
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  expect(calls.queries).toEqual([]);
});

test('the keyboard reaches every example, opens a job, and reaches its form and Preview', async ({ page }) => {
  await world(page);
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.focus();
  const names: string[] = [];
  for (let i = 0; i < 14 && names.length < 7; i++) {
    await page.keyboard.press('Tab');
    const t = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return a && a.closest('[role="group"]') ? a.textContent || '' : '';
    });
    if (t) names.push(t);
  }
  expect(names).toEqual([PRINTER, 'Which subnets are over 80% full?', 'Which sites are on known-bad lists?',
    'Any lookalike domains of my brand?', 'Are any of my DNS zones set up wrong?',
    'Which hosts are offline?', 'What changed in the last 24 hours?']);
  await page.getByRole('button', { name: PRINTER }).focus();
  await page.keyboard.press('Enter');
  const job = chatJob(page);
  await expect(job.getByLabel('Name (optional)')).toHaveValue('printer-02');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), SPACE.id);
  await pickOption(job.getByRole('combobox', { name: 'Network' }), SITE.subnet.id);
  await job.getByLabel('Name (optional)').focus();
  let reached = false;
  for (let i = 0; i < 25 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => (document.activeElement?.textContent || '').trim() === 'Preview');
  }
  expect(reached).toBe(true);
});
