import { pickOption } from './pick-option';
import { goToWizardStep, newEditorItem, checkWizard, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld, openTask } from './page-fixtures';

// GUI audit round 2, change forms (round2-D.md) and tools (round2-E.md).
// Each test names the finding it pins. All reads are faked; nothing live.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// R2-E1: a failed settings read is not "nothing saved".

// R2-D1: each load error sits under the box it is about.
test('R2-D1: Reserve an IP puts "Could not load IP spaces" inside the IP space box', async ({ page }) => {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ error: 'x' }, 502)));
  await page.goto('/#selfservice');
  const card = await openTask(page, 'address');
  await expect(card.getByRole('group', { name: 'IP space', exact: true }).getByText(/Could not load IP spaces/)).toBeVisible();
});

// R2-D3: the Tags form picks one block from a list, sized in plain words. A
// site template or a site (every block of a site at once) is not offered:
// that left Bloxsmith on 2026-12-24.
test('R2-D3: Editor Tags picks one address block from a list, never a site', async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/retag/block', r => { sent = r.request().postDataJSON(); return r.fulfill(json({ ok: true, dry_run: true })); });
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [
    { id: 'b1', address: '10.20.0.0', cidr: 16, name: 'core', tags: { Site: 'dallas-01' } },
  ] })));
  await page.goto('/#editor?type=tags');
  await goToWizardStep(page, 2);
  const form = wizard(page);
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Baseline Space' });
  const blocks = form.getByRole('combobox', { name: 'Address block' });
  await expect(blocks.locator('option', { hasText: '10.20.0.0/16 (65,536 addresses)' })).toBeAttached();
  // One block must be picked before Next.
  await expect(form.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await pickOption(blocks, { label: '10.20.0.0/16 (65,536 addresses), core' });
  await goToWizardStep(page, 3);
  await expect(form.getByRole('combobox', { name: /Site/ })).toHaveCount(0);
  await expect(form.getByText(/number after the slash/)).toHaveCount(0);
  await checkWizard(page);
  await expect.poll(() => sent).toEqual({ ip_space: 'Baseline Space', address: '10.20.0.0', cidr: 16, dry: true });
});

// R2-D4 and D6: one name per thing.
test('R2-D4: Reserve an IP labels the box "IP space"', async ({ page }) => {
  await page.goto('/#selfservice');
  const card = await openTask(page, 'address');
  await expect(card.getByRole('combobox', { name: 'IP space', exact: true })).toBeVisible();
  // The address block is under More options since 2026-12-01.
  await card.getByText('More options').click();
  await expect(card.getByRole('combobox', { name: 'Address block', exact: true })).toBeVisible();
  await expect(card.getByText('Select space…')).toHaveCount(0);
  await expect(card.getByText(/DHCP reservation/)).toHaveCount(0);
});

// R2-D6: an account with no IP spaces says so in a sentence.
test('R2-D6: no IP spaces reads "No IP spaces yet."', async ({ page }) => {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [] })));
  await page.goto('/#automate?job=ip&more=1');
  await expect(page.getByText('No IP spaces yet.')).toBeVisible();
  await expect(page.getByText('no IP spaces', { exact: true })).toHaveCount(0);
});

// R2-D12: the Tags hint is a plain sentence.
test('R2-D12: the Tags hint explains tags in plain words', async ({ page }) => {
  await page.goto('/#editor?type=dns_zone');
  await newEditorItem(page);
  const form = wizard(page);
  await expect(form.getByText('Each tag is a name and a value, like env=prod. Separate tags with commas.')).toBeVisible();
  await expect(form.getByText('name=value, separated by commas')).toHaveCount(0);
});

// R2-E7: no keyboard tip on a phone.
test('R2-E7: AI hides "Shift+Enter" on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#ai');
  await expect(page.getByRole('textbox').first()).toBeVisible();
  await expect(page.getByText('Enter to send, Shift+Enter for a new line.')).toBeHidden();
});

// R2-E9: plain suggestions.
test('R2-E9: AI asks plain questions', async ({ page }) => {
  await page.goto('/#ai');
  await expect(page.getByText('Which subnets are over 80% full?')).toBeVisible();
  await expect(page.getByText(/threat feeds|misconfigured/)).toHaveCount(0);
});

// R2-E10: example hints start with "e.g.".
test('R2-E10: Made with Bloxsmith hints start with "e.g."', async ({ page }) => {
  await page.goto('/#made?other=1');
  const box = page.getByRole('search', { name: 'Find something to delete' }).getByRole('textbox');
  await expect(box).toHaveAttribute('placeholder', /^e\.g\. /);
});

// Codex on R2-D3: the Tags form's blocks come from the picked IP space only, as
// the Subnet form's do, so a same-address block in another space can't be sent.
test('R2-D3: Editor Tags lists only the picked IP space\'s blocks', async ({ page }) => {
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: [
    { id: 'ipam/ip_space/a', name: 'Space A' }, { id: 'ipam/ip_space/b', name: 'Space B' }] })));
  const A = { id: 'ipam/address_block/in-a', address: '10.20.0.0', cidr: 16, name: 'lab', tags: { Site: 'site-a' } };
  const B = { id: 'ipam/address_block/in-b', address: '10.20.0.0', cidr: 16, name: 'lab', tags: { Site: 'site-b' } };
  await page.route('**/api/ipam/blocks*', (r) => {
    const space = new URL(r.request().url()).searchParams.get('space');
    return r.fulfill(json({ blocks: space === 'ipam/ip_space/a' ? [A] : space === 'ipam/ip_space/b' ? [B] : [A, B] }));
  });
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/retag/block', (r) => { sent = r.request().postDataJSON(); return r.fulfill(json({ ok: true, dry_run: true })); });
  await page.goto('/#editor?type=tags');
  await goToWizardStep(page, 2);
  const form = wizard(page);
  const blocks = form.getByRole('combobox', { name: 'Address block' });
  // Nothing to pick until a space is chosen.
  await expect(blocks).toBeDisabled();

  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Space B' });
  await expect(blocks).toBeEnabled();
  await expect(blocks.locator('option')).toHaveCount(2); // placeholder + B
  await pickOption(blocks, { index: 1 });

  // A new space clears the block picked in the old one.
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), { label: 'Space A' });
  await expect(blocks).toHaveValue('');
  await pickOption(blocks, { index: 1 });
  await goToWizardStep(page, 3);
  await checkWizard(page);
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({ ip_space: 'Space A', address: '10.20.0.0', cidr: 16 });
});
