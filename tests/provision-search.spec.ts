import { newEditorItem, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld, openMode } from './page-fixtures';

// Provision's space and block lists are one box each. A tenant can have hundreds
// of IP spaces (801 on the live one), and the plain dropdown was a long scroll.
// Typing in the box narrows the list under it. The box itself is covered in
// tests/one-box.spec.ts; these tests are about the forms that use it.

const SPACES = {
  spaces: [
    { id: 'ipam/ip_space/a', name: 'Amsterdam Lab' },
    { id: 'ipam/ip_space/b', name: 'Berlin Office' },
    { id: 'ipam/ip_space/c', name: 'jbriante-IP-Space' },
    { id: 'ipam/ip_space/d', name: 'Brussels Office' },
    // Nine in all: a list of eight or fewer is a plain dropdown.
    ...['Cairo DC', 'Dublin DC', 'Lisbon DC', 'Madrid DC', 'Oslo DC'].map((name, i) => ({ id: `ipam/ip_space/x${i}`, name })),
  ],
};

function json(route: import('@playwright/test').Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  // These tests are about the plain space list, so the ranked list is turned off.
  await page.route('**/api/desk/spaces*', (route) => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/api/ipam/spaces*', (route) => json(route, SPACES));
});

type Page = import('@playwright/test').Page;
const box = (page: Page, label: string) => page.getByRole('combobox', { name: label, exact: true });
const rows = (page: Page, label: string) => page.getByRole('listbox', { name: label, exact: true }).getByRole('option');
const count = (page: Page) => page.locator('[data-filter-count]');
// Picks a row of the open box by typing its whole name and clicking it.
async function pick(page: Page, label: string, name: string) {
  // The empty list starts as a dropdown; wait for the loaded search control.
  await expect(box(page, label)).toHaveAttribute('aria-autocomplete', 'list');
  await box(page, label).fill(name);
  await rows(page, label).filter({ hasText: name }).first().click();
  await expect(box(page, label)).toHaveValue(name);
}

test('typing narrows the space list, ignoring case, and says how many match', async ({ page }) => {
  await page.goto('/#provision');
  await box(page, 'IP space').click();
  await expect(rows(page, 'IP space')).toHaveCount(9);

  await box(page, 'IP space').fill('OFFICE');
  await expect(rows(page, 'IP space')).toHaveText(['Berlin Office', 'Brussels Office']);
  await expect(count(page)).toHaveText('2 of 9 match');
  await expect(page.getByRole('status').filter({ hasText: '2 of 9 match' })).toBeAttached();

  // The block list is asked for by the space's id, so the id is what was picked.
  const asked = page.waitForRequest((req) => req.url().includes('/api/ipam/blocks'));
  await rows(page, 'IP space').filter({ hasText: 'Brussels Office' }).click();
  await expect(box(page, 'IP space')).toHaveValue('Brussels Office');
  expect(new URL((await asked).url()).searchParams.get('space')).toBe('ipam/ip_space/d');
  await expect(box(page, 'IP space')).toBeFocused();
});

test('a chosen space stays chosen when the search no longer matches it', async ({ page }) => {
  await page.goto('/#provision');
  await pick(page, 'IP space', 'jbriante-IP-Space');

  await box(page, 'IP space').fill('berlin');
  await expect(rows(page, 'IP space')).toHaveText(['Berlin Office']);
  await page.keyboard.press('Tab');
  await expect(box(page, 'IP space')).toHaveValue('jbriante-IP-Space');
  await box(page, 'IP space').click();
  await expect(rows(page, 'IP space').filter({ hasText: 'jbriante-IP-Space' })).toHaveAttribute('aria-selected', 'true');
});

test('a search with no match says so', async ({ page }) => {
  await page.goto('/#provision');
  await expect(box(page, 'IP space')).toHaveAttribute('aria-autocomplete', 'list');
  await box(page, 'IP space').fill('tokyo');
  await expect(count(page)).toHaveText('No IP space matches “tokyo”.');
  await expect(rows(page, 'IP space')).toHaveCount(0);
});

test('the Full site and Seed demo space lists search the same way', async ({ page }) => {
  await page.goto('/#provision');
  for (const mode of ['Full site', 'Demo data'] as const) {
    await openMode(page, mode);
    const b = box(page, 'IP space (optional)').first();
    await expect(b).toHaveAttribute('placeholder', "The template's own IP space");
    await b.fill('amster');
    await expect(rows(page, 'IP space (optional)')).toHaveText(['Amsterdam Lab']);
    await expect(count(page)).toHaveText('1 of 9 match');
    await page.keyboard.press('Escape');
  }
});

test('on a wide screen the caption sits beside its field; on a phone it sits above', async ({ page }) => {
  const geometry = async () => {
    const cap = await page.locator('[data-panel-id="provision-subnet-request"] [data-field]').first().locator(':scope > span').first().boundingBox();
    const ctl = await box(page, 'IP space').boundingBox();
    return { cap: cap!, ctl: ctl! };
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#provision');
  let g = await geometry();
  expect(g.ctl.x).toBeGreaterThan(g.cap.x + g.cap.width);
  expect(Math.abs(g.ctl.y - g.cap.y)).toBeLessThan(12);

  await page.setViewportSize({ width: 1024, height: 900 });
  g = await geometry();
  expect(g.ctl.y).toBeGreaterThan(g.cap.y + g.cap.height - 1);
});

// Create or edit an item on Automate (the Editor until 2026-12-01) sits in the
// job column beside the job list, one column: captions above their fields, as
// in the picked mockup, and the preview under the form.
test('Editor on a wide screen fills the page, with its steps beside its fields', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#editor');
  await newEditorItem(page);
  const row = page.locator('[data-editor-form] [data-field]').first();
  const cap = await row.locator(':scope > span').boundingBox();
  const ctl = await row.locator('input').boundingBox();
  expect(ctl!.y).toBeGreaterThan(cap!.y + cap!.height - 1);
  const form = await wizard(page).boundingBox();
  expect(form!.width).toBeGreaterThan(1080);
  const steps = await wizard(page).getByRole('list', { name: 'Steps' }).boundingBox();
  expect(steps!.x + steps!.width).toBeLessThan(ctl!.x);
  await expect(wizard(page).locator('.wizard-count strong')).toHaveText('3 of 5');
  await expect(page.locator('[data-editor-result]')).toHaveCount(0);
});

test('a block search belongs to its space: changing the space clears it, and no old block can be picked', async ({ page }) => {
  await page.route('**/api/ipam/blocks*', (route) => {
    const space = new URL(route.request().url()).searchParams.get('space');
    const city = space === 'ipam/ip_space/a' ? 'Amsterdam' : 'Berlin';
    // Nine each, so each list has its search box.
    const blocks = [{ id: `ipam/address_block/${city}1`, name: `${city} Block` },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `ipam/address_block/${city}-spare${i}`, name: `${city} spare ${i}` }))];
    return json(route, { blocks });
  });
  await page.goto('/#provision');
  const blocks = box(page, 'Address block');
  await pick(page, 'IP space', 'Amsterdam Lab');
  await blocks.fill('block');
  await expect(rows(page, 'Address block')).toHaveText(['Amsterdam Block']);
  // A label with no acronym reads in sentence case.
  await blocks.fill('zzz');
  await expect(count(page)).toHaveText('No address block matches “zzz”.');
  await blocks.fill('block');

  await pick(page, 'IP space', 'Berlin Office');
  await expect(blocks).toHaveValue('');
  await expect(rows(page, 'Address block')).toHaveCount(0);
  await blocks.click();
  await expect(rows(page, 'Address block').first()).toHaveText('Berlin Block');
  await expect(rows(page, 'Address block').filter({ hasText: 'Amsterdam' })).toHaveCount(0);

  // The first row takes the space back out.
  await box(page, 'IP space').click();
  await rows(page, 'IP space').filter({ hasText: 'Pick an IP space' }).click();
  await expect(box(page, 'IP space')).toHaveValue('');
  await expect(box(page, 'Address block')).toBeDisabled();
  await expect(rows(page, 'Address block')).toHaveCount(0);
});

test('a form panel resized narrower stacks its rows instead of spilling out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#provision');
  const form = page.locator('[data-panel-id="provision-subnet-request"] [data-form-cols]');
  await form.evaluate((el) => { (el as HTMLElement).style.width = '420px'; });
  const cap = await page.locator('[data-panel-id="provision-subnet-request"] [data-field]').first().locator(':scope > span').first().boundingBox();
  const ctl = await box(page, 'IP space').boundingBox();
  const edge = await form.boundingBox();
  expect(ctl!.y).toBeGreaterThan(cap!.y + cap!.height - 1);
  expect(ctl!.x + ctl!.width).toBeLessThanOrEqual(edge!.x + edge!.width + 1);
});

test('when the new space\'s blocks fail to load, the old space\'s blocks cannot be picked', async ({ page }) => {
  await page.route('**/api/ipam/blocks*', (route) => {
    const space = new URL(route.request().url()).searchParams.get('space');
    return space === 'ipam/ip_space/a'
      ? json(route, { blocks: [{ id: 'ipam/address_block/a1', name: 'Amsterdam Block' }] })
      : route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream"}' });
  });
  await page.goto('/#provision');
  await pick(page, 'IP space', 'Amsterdam Lab');
  await expect(page.getByRole('combobox', { name: 'Address block', exact: true })).toBeEnabled();

  await pick(page, 'IP space', 'Berlin Office');
  await expect(page.getByText('Could not load address blocks. upstream.')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Address block', exact: true })).toBeDisabled();
  await expect(box(page, 'Address block').locator('option', { hasText: 'Amsterdam Block' })).toHaveCount(0);
});

test('a late answer for the previous space never fills the new space\'s block picker', async ({ page }) => {
  // Space A's blocks answer after the switch to B, and before B's own answer.
  // useApi used to apply that late answer as B's data, with loading false, so
  // the picker was enabled and offered A's blocks under space B.
  await page.route('**/api/ipam/blocks*', async (route) => {
    const space = new URL(route.request().url()).searchParams.get('space');
    const isA = space === 'ipam/ip_space/a';
    await new Promise((r) => setTimeout(r, isA ? 1200 : 3500));
    return json(route, { blocks: [{ id: isA ? 'ipam/address_block/a1' : 'ipam/address_block/b1', name: isA ? 'Amsterdam Block' : 'Berlin Block' }] });
  });
  await page.goto('/#provision');
  const block = page.getByRole('combobox', { name: 'Address block', exact: true });
  await pick(page, 'IP space', 'Amsterdam Lab');
  await pick(page, 'IP space', 'Berlin Office');

  // Past A's answer, before B's.
  await page.waitForTimeout(2200);
  await expect(block).toBeDisabled();
  await expect(block.locator('option', { hasText: 'Amsterdam Block' })).toHaveCount(0);

  await expect(block).toBeEnabled({ timeout: 5000 });
  await expect(block.locator('option', { hasText: 'Berlin Block' })).toHaveCount(1);
  await expect(block.locator('option', { hasText: 'Amsterdam Block' })).toHaveCount(0);
});

test('switching A, B, then back to A: the first A request answering late does not replace the newer A answer', async ({ page }) => {
  // Comparing urls alone would let the first A request count as current again
  // once A is chosen a second time; each url change starts a new run instead.
  let aCalls = 0;
  await page.route('**/api/ipam/blocks*', async (route) => {
    const space = new URL(route.request().url()).searchParams.get('space');
    if (space !== 'ipam/ip_space/a') {
      await new Promise((r) => setTimeout(r, 5000));
      return json(route, { blocks: [{ id: 'ipam/address_block/b1', name: 'Berlin Block' }] });
    }
    aCalls += 1;
    const first = aCalls === 1;
    await new Promise((r) => setTimeout(r, first ? 2500 : 300));
    return json(route, { blocks: [{ id: first ? 'ipam/address_block/old' : 'ipam/address_block/a1', name: first ? 'Old Amsterdam Block' : 'Amsterdam Block' }] });
  });
  await page.goto('/#provision');
  const block = page.getByRole('combobox', { name: 'Address block', exact: true });
  await pick(page, 'IP space', 'Amsterdam Lab');
  await pick(page, 'IP space', 'Berlin Office');
  await pick(page, 'IP space', 'Amsterdam Lab');

  await expect(block.locator('option', { hasText: /^Amsterdam Block$/ })).toHaveCount(1, { timeout: 2000 });
  // Past the first A request's late answer.
  await page.waitForTimeout(2600);
  await expect(block.locator('option', { hasText: /^Amsterdam Block$/ })).toHaveCount(1);
  await expect(block.locator('option', { hasText: 'Old Amsterdam Block' })).toHaveCount(0);
});

test('before a space is picked, the Block list asks for one instead of claiming it is loading', async ({ page }) => {
  // With no space chosen nothing is being fetched, yet the list read
  // "Loading blocks…" for as long as you looked at it.
  await page.goto('/#provision');
  const block = page.getByRole('combobox', { name: 'Address block', exact: true });
  await expect(block).toBeDisabled();
  await expect(block.locator('option').first()).toHaveText('Pick an IP space first');
  await expect(page.getByText('Loading address blocks…')).toHaveCount(0);

  await pick(page, 'IP space', 'Amsterdam Lab');
  await expect(block.locator('option').first()).not.toHaveText('Pick an IP space first');
});
