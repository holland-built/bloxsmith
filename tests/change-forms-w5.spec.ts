import { pickOption } from './pick-option';
import { goToWizardStep, newEditorItem, checkWizard, wizard } from './wizard-helpers';
import { test, expect, type Locator } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The change forms (Editor, Automate, Made, Reserve an IP), from the
// 2026-11-25 screen audit. Each test names its finding (D1-D19, E7, E11).

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// A disabled button must look disabled: not the bright accent fill, and the
// not-allowed pointer. Its words must stay readable (3:1 against its fill).
async function looksDisabled(btn: Locator) {
  // Not the stand-in shown until the button's file arrives: the swap replaces
  // the element, and a style read during it is empty.
  await expect(btn).not.toHaveClass(/ax-button-plain/);
  await expect(btn).toBeDisabled();
  const s = await btn.evaluate((el) => {
    const cs = getComputedStyle(el);
    const rgb = (c: string) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = (c: string) => {
      const [r, g, b] = rgb(c).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = lum(cs.color), b = lum(cs.backgroundColor);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim();
    const probe = document.createElement('span');
    probe.style.color = accent;
    document.body.appendChild(probe);
    const accentRgb = getComputedStyle(probe).color;
    probe.remove();
    return { cursor: cs.cursor, bg: cs.backgroundColor, accentRgb, opacity: cs.opacity, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
  expect(s.cursor).toBe('not-allowed');
  expect(s.bg).not.toBe(s.accentRgb);
  expect(s.opacity).toBe('1');
  expect(s.ratio).toBeGreaterThanOrEqual(3);
}

// ---------- Editor ----------

test('D1: the Editor asks for a DNS view, address block and IP space by name, never an internal ID', async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/edit/dns_zone', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, dry_run: true, would_create: {} } }); });
  await page.goto('/#editor');
  await newEditorItem(page);
  const form = page.locator('[data-editor-form]');
  await expect(form.getByRole('textbox', { name: /DNS view ID/ })).toHaveCount(0);
  await expect(form.getByText(/ID of an existing one/)).toHaveCount(0);
  await expect(form.getByPlaceholder(/object id/)).toHaveCount(0);
  await form.getByRole('textbox', { name: /Zone name/ }).fill('lab.example.');
  await pickOption(form.getByRole('combobox', { name: 'DNS view' }), { label: 'default' });
  await checkWizard(page);
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({ fqdn: 'lab.example.', view: 'dns/view/baseline-1' });

  await goToWizardStep(page, 1);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await newEditorItem(page);
  await expect(form.getByRole('textbox', { name: /Address block ID/ })).toHaveCount(0);
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  await expect(form.getByRole('combobox', { name: 'Address block' }).locator('option', { hasText: '10.10.0.0/16' })).toHaveCount(1);

  await goToWizardStep(page, 1);
  await page.getByRole('button', { name: 'Address block', exact: true }).click();
  await newEditorItem(page);
  await expect(form.getByRole('textbox', { name: /IP space/i })).toHaveCount(0);
  await expect(form.getByRole('combobox', { name: 'IP space' }).locator('option', { hasText: 'Baseline Space' })).toHaveCount(1);
  await expect(form.getByText('Each tag is a name and a value, like env=prod. Separate tags with commas.')).toBeVisible();
});

test('D1: the block-tags form sends the IP space by name, as the server looks it up', async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/retag/block', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, dry_run: true } }); });
  await page.goto('/#editor?type=tags');
  await goToWizardStep(page, 2);
  const form = wizard(page);
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  await pickOption(form.getByRole('combobox', { name: 'Address block' }), { index: 1 });
  await checkWizard(page);
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({ ip_space: 'Baseline Space' });
});

test('D15: Editor titles are in sentence case and optional fields say so', async ({ page }) => {
  await page.goto('/#editor');
  for (const name of ['DNS zone', 'Address block', 'DHCP range']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await newEditorItem(page);
  await expect(wizard(page).getByRole('heading', { name: 'Change it', exact: true })).toBeVisible();
  const form = page.locator('[data-editor-form]');
  await expect(form.getByText('*', { exact: false }).filter({ hasText: /\*$/ })).toHaveCount(0);
  await expect(form.getByRole('textbox', { name: 'Comment (optional)' })).toBeVisible();
});

// ---------- Automate ----------

// Find item left Automate on 2026-12-01 (the header box looks things up).
test('D5, D18: Plan it looks disabled while empty', async ({ page }) => {
  await page.goto('/#automate?job=describe');
  await looksDisabled(page.getByRole('button', { name: 'Plan it' }));
});

test('D19: a failed Plan it is announced', async ({ page }) => {
  await page.route('**/api/desk/plan', (r) => r.fulfill({ status: 500, json: { error: 'The AI did not answer.' } }));
  await page.goto('/#automate?job=describe');
  await page.getByRole('textbox', { name: 'Describe the job' }).fill('reserve an IP for a printer');
  await page.getByRole('button', { name: 'Plan it' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The AI did not answer.' })).toBeVisible();
});

test('the IP space question is one control, with no suggestion buttons over it', async ({ page }) => {
  await page.goto('/#automate?job=ip&more=1');
  const field = page.locator('[data-automate-job]:not([hidden])').getByRole('group', { name: 'IP space', exact: true });
  await expect(field.getByRole('combobox', { name: 'IP space' })).toBeVisible({ timeout: 20_000 });
  await expect(field.getByRole('button')).toHaveCount(0);
  await expect(field).not.toContainText(/Suggested|Press to use/);
});

// ---------- Made with Bloxsmith ----------

test('E7: Made\'s Find item looks disabled while the box is empty', async ({ page }) => {
  await page.goto('/#made?other=1');
  await looksDisabled(page.getByRole('button', { name: 'Find item' }));
});

test('E11: Made\'s find fields line up with the panel title', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#made?other=1');
  // The form is the page now, so the page's own title is the panel's title.
  const title = page.locator('main h1');
  const what = page.getByRole('combobox', { name: 'What' });
  await expect(what).toBeVisible();
  const t = (await title.boundingBox())!;
  const w = (await what.boundingBox())!;
  expect(Math.abs(w.x - t.x)).toBeLessThan(2);
});

// ---------- Reserve an IP ----------

test('D11: a bad MAC address in the retained full form gets a red FieldError linked to the box', async ({ page }) => {
  await page.goto('/#automate?job=ip&more=1');
  const sec = page.locator('[data-automate-job="ip"]');
  await sec.getByText('More options').click();
  await sec.getByRole('checkbox', { name: /Lock to one device/ }).check();
  const mac = sec.getByRole('textbox', { name: 'Device MAC address' });
  await mac.fill('zz');
  await expect(mac).toHaveAttribute('aria-invalid', 'true');
  await expect(mac).toHaveAccessibleDescription(/Six pairs of letters or digits/);
  const color = await sec.getByText(/Six pairs of letters or digits/).evaluate((el) => getComputedStyle(el).color);
  const crit = await page.evaluate(() => { const p = document.createElement('span'); p.className = 'text-crit'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  expect(color).toBe(crit);
});

test('D6: the retained address form says its button appears after Preview', async ({ page }) => {
  await page.goto('/#automate?job=ip&more=1');
  await expect(page.locator('[data-automate-job="ip"]').getByText(/Nothing is taken until you press the button that appears after Preview\./)).toBeVisible();
});

// ---------- Leftovers (second round) ----------

test('D16: the shared greyed Next is readable in the light theme', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await page.goto('/#automate?job=ip');
  await looksDisabled(page.locator('[data-automate-job]:not([hidden])').getByRole('button', { name: 'Next', exact: true }));
});

// ---------- Same-address blocks in two IP spaces (review, round 3) ----------

test('D1: a subnet\'s address block is picked within one IP space, so same-address blocks cannot be confused', async ({ page }) => {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill({ json: { spaces: [
    { id: 'ipam/ip_space/a', name: 'Space A' }, { id: 'ipam/ip_space/b', name: 'Space B' }] } }));
  const A = { id: 'ipam/address_block/in-a', address: '10.0.0.0', cidr: 16, name: 'lab' };
  const B = { id: 'ipam/address_block/in-b', address: '10.0.0.0', cidr: 16, name: 'lab' };
  await page.route('**/api/ipam/blocks*', (r) => {
    const space = new URL(r.request().url()).searchParams.get('space');
    return r.fulfill({ json: { blocks: space === 'ipam/ip_space/a' ? [A] : space === 'ipam/ip_space/b' ? [B] : [A, B] } });
  });
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/edit/subnet', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, dry_run: true, would_create: {} } }); });
  await page.goto('/#editor?type=subnet');
  await newEditorItem(page);
  const form = page.locator('[data-editor-form]');
  const blocks = form.getByRole('combobox', { name: 'Address block' });
  await expect(blocks).toBeDisabled();
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Space A' });
  await expect(blocks.locator('option')).toHaveCount(2);
  await pickOption(blocks, 'ipam/address_block/in-a');
  // Every option that can be picked reads differently from the others.
  const labels = (await blocks.locator('option').allTextContents()).slice(1);
  expect(new Set(labels).size).toBe(labels.length);

  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Space B' });
  await expect(blocks).toHaveValue('');
  await expect(blocks.locator('option[value="ipam/address_block/in-a"]')).toHaveCount(0);
  await expect(blocks.locator('option')).toHaveCount(2);
  await pickOption(blocks, 'ipam/address_block/in-b');
  await form.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  await checkWizard(page);
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({ block_id: 'ipam/address_block/in-b', cidr: 26 });
  // The space only narrows the list; the network create does not take it.
  expect(sent).not.toHaveProperty('space');
  expect(sent).not.toHaveProperty('block_space');
});
