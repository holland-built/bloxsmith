import { pickOption } from './pick-option';
import { nextStep, startJob } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Automate: beside "Copy as Ansible playbook", a previewed job can be copied as
// Terraform for Infoblox's bloxone provider (ui/src/lib/terraform.js). That
// file is loaded only once a preview is shown, never with the page.

function json(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/desk/spaces', (route) => json(route, { spaces: [
    { id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '250 of 256 addresses free' },
  ] }));
  await page.route('**/api/ipam/subnets*', (route) => json(route, { subnets: [
    { id: 'ipam/subnet/s2', address: '10.2.1.0', cidr: 24, name: 'office-b' },
  ] }));
  // Get an IP address is Get an address's form since 2026-12-01.
  await page.route('**/api/ipam/spaces*', (route) => json(route, { spaces: [{ id: 'ipam/ip_space/a', name: 'Amsterdam Lab' }] }));
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
});

test('after Preview, the IP job can be copied as Terraform, loaded only then', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const scripts: string[] = [];
  page.on('request', (r) => { if (r.resourceType() === 'script') scripts.push(r.url()); });
  await page.route('**/api/selfservice/allocate', (route) => json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.7' }] }));
  const job = await startJob(page, 'ip');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/a');
  await pickOption(job.getByRole('combobox', { name: 'Network' }), 'ipam/subnet/s2');
  await nextStep(job, 3, 'Details');
  await job.getByPlaceholder('host-01').fill('printer-02');
  await expect(job.locator('[data-terraform]')).toHaveCount(0);
  expect(scripts.filter((u) => /terraform/i.test(u))).toEqual([]);

  await nextStep(job, 4, 'Check what will be made');
  await job.getByText('Run this from Terraform instead').click();
  await job.getByRole('button', { name: 'Copy as Terraform' }).click();
  await expect(job.locator('[data-terraform]').getByRole('status')).toHaveText('Copied. Paste it into a main.tf file.');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain('source  = "infobloxopen/bloxone"');
  expect(clip).toContain('resource "bloxone_ipam_address" "this" {');
  expect(clip).toContain('next_available_id = "ipam/subnet/s2"');
  expect(clip).toContain('comment           = "printer-02"');
  // The Ansible copy is still there beside it.
  await expect(job.locator('[data-ansible]')).toHaveCount(1);
});

// "Download ready to run" (ui/src/lib/runScript.js): one shell script per tool
// that writes the code into a new folder and runs it, with this server's portal
// filled in and no API key in it.
test('after Preview, both copies can be downloaded as a ready-to-run script', async ({ page }) => {
  await page.route('**/api/chart/options', (route) => json(route, { portal: 'https://csp.eu.infoblox.com' }));
  await page.route('**/api/selfservice/allocate', (route) => json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.7' }] }));
  const job = await startJob(page, 'ip');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/a');
  await pickOption(job.getByRole('combobox', { name: 'Network' }), 'ipam/subnet/s2');
  await nextStep(job, 3, 'Details');
  await job.getByPlaceholder('host-01').fill('printer-02');
  await nextStep(job, 4, 'Check what will be made');

  for (const [kind, tool, file, name, code] of [
    ['terraform', 'Terraform', 'run-terraform.sh', 'main.tf', 'resource "bloxone_ipam_address" "this" {'],
    ['ansible', 'Ansible', 'run-ansible.sh', 'playbook.yml', 'infoblox.universal_ddi.ipam_address:'],
  ]) {
    const box = job.locator(`[data-${kind}]`);
    await job.getByText(`Run this from ${tool} instead`).click();
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      box.getByRole('button', { name: 'Download ready to run' }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe(file);
    const text = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(text.split('\n').slice(0, 2)).toEqual(['#!/bin/sh', `# Made by Bloxsmith. Runs ${kind === 'terraform' ? 'Terraform' : 'the playbook'} for you.`]);
    expect(text).toContain(`cat > ${name} <<'BLOXSMITH_CODE'`);
    expect(text).toContain(code);
    expect(text).toContain("INFOBLOX_PORTAL_URL='https://csp.eu.infoblox.com'");
    expect(text).not.toContain('auto-approve');
    await expect(box.getByRole('status')).toHaveText(`Downloaded ${file}. In Terminal, go to its folder and type: sh ${file}`);
  }
});

async function previewIp(page: import('@playwright/test').Page) {
  await page.route('**/api/selfservice/allocate', (route) => json(route, { ok: true, dry_run: true, addresses: [{ address: '10.2.1.7' }] }));
  const job = await startJob(page, 'ip');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/a');
  await pickOption(job.getByRole('combobox', { name: 'Network' }), 'ipam/subnet/s2');
  await nextStep(job, 3, 'Details');
  await job.getByPlaceholder('host-01').fill('printer-02');
  await nextStep(job, 4, 'Check what will be made');
  await job.getByText('Run this from Terraform instead').click();
  return job.locator('[data-terraform]');
}

async function downloadText(page: import('@playwright/test').Page, button: import('@playwright/test').Locator) {
  const [dl] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return Buffer.concat(await (await dl.createReadStream()).toArray()).toString('utf8');
}

// The portal read must settle before a script is made, or an EU tenant could
// get a script pointed at the US portal.
test('Download waits for the portal address, then uses it', async ({ page }) => {
  let answer: () => void = () => {};
  const held = new Promise<void>((r) => { answer = r; });
  await page.route('**/api/chart/options', async (route) => { await held; await json(route, { portal: 'https://csp.eu.infoblox.com' }); });
  const box = await previewIp(page);
  const button = box.getByRole('button', { name: 'Download ready to run' });
  await expect(button).toBeDisabled();
  await page.waitForTimeout(300);
  await expect(button).toBeDisabled();
  answer();
  await expect(button).toBeEnabled();
  const text = await downloadText(page, button);
  expect(text).toContain("INFOBLOX_PORTAL_URL='https://csp.eu.infoblox.com'");
  await expect(box.getByRole('status')).toHaveText('Downloaded run-terraform.sh. In Terminal, go to its folder and type: sh run-terraform.sh');
});

test('When the portal address cannot be read, Download uses csp.infoblox.com and says so', async ({ page }) => {
  await page.route('**/api/chart/options', (route) => json(route, { error: 'down' }, 500));
  const box = await previewIp(page);
  const button = box.getByRole('button', { name: 'Download ready to run' });
  await expect(button).toBeEnabled({ timeout: 15000 });
  const text = await downloadText(page, button);
  expect(text).toContain("INFOBLOX_PORTAL_URL='https://csp.infoblox.com'");
  await expect(box.getByRole('status')).toHaveText(
    "Downloaded run-terraform.sh. In Terminal, go to its folder and type: sh run-terraform.sh " +
    "Couldn't read your portal address, so the script uses https://csp.infoblox.com. Set INFOBLOX_PORTAL_URL first if yours is different.");
});
