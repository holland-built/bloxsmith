import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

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
