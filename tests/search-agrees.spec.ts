import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The header's Search button and Cmd+K open one search, which sends each input
// to one place (lib/oneBox.js) and puts page names first.

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

const palette = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'Command palette' });
async function openPalette(page: import('@playwright/test').Page) {
  await page.getByRole('navigation', { name: 'Parts' }).waitFor();
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(palette(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return palette(page);
}
async function openByButton(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(palette(page)).toBeVisible();
  return palette(page);
}

const SAME: [string, string, RegExp][] = [
  ['Which hosts are offline?', 'Ask the AI', /#ai/],
  // Addresses, where each network's row reserves one: search never opens the form.
  ['give me an address in Dublin', 'Open Addresses', /#network$/],
  ['10.80.0.0/24', 'Look it up', /#dossier\?q=10\.80\.0\.0%2F24$/],
];

for (const [typed, says, url] of SAME) {
  test(`the Search button and Cmd+K agree on "${typed}"`, async ({ page }) => {
    await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'x' } }));
    await page.goto('/#overview');
    const first = await openByButton(page);
    await first.locator('input').fill(typed);
    await expect(first.getByRole('option')).toHaveCount(1);
    await expect(first.getByRole('option')).toContainText(says);
    await page.keyboard.press('Escape');
    await expect(first).toHaveCount(0);
    const dialog = await openPalette(page);
    const input = dialog.locator('input');
    await input.fill(typed);
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await expect(dialog.getByRole('option')).toContainText(typed);
    await expect(dialog.getByRole('option')).toContainText(says);
    await input.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(url);
  });
}

test('the palette lists page names first, then the question', async ({ page }) => {
  await page.goto('/#overview');
  const dialog = await openPalette(page);
  await dialog.locator('input').fill('dns');
  await expect(dialog.getByRole('option').first()).toHaveText('DNS');
  await expect(dialog.getByRole('option').last()).toContainText('Ask the AI');
});

for (const [how, open] of [['the button', openByButton], ['Cmd+K', openPalette]] as const) {
  test(`by ${how}, a network that is not valid says so and goes nowhere, and a question asks the AI`, async ({ page }) => {
    await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'x' } }));
    await page.goto('/#overview');
    const dialog = await open(page);
    const input = dialog.locator('input');
    await input.fill('10.0.0.0/33');
    await expect(dialog.getByText('Not a valid network')).toBeVisible();
    await expect(dialog.getByRole('option')).toHaveCount(0);
    await input.press('Enter');
    await expect(page).toHaveURL(/#overview$/);
    await input.fill('Which hosts are offline?');
    await dialog.getByRole('option', { name: /Ask the AI/i }).click();
    await expect(page).toHaveURL(/#ai/);
  });
}

test('Cmd+K opens the matching server with Enter', async ({ page }) => {
  await page.route('**/api/data', r => r.fulfill({ json: {
    hosts: [{ name: 'lab-edge', ip: '192.0.2.1', id: 'infra/host/h' }],
  } }));
  await page.route('**/api/item/server?*', r => r.fulfill({ json: {
    availability: 'ok', rows: [{ id: 'infra/host/h', display_name: 'lab-edge', ip_address: '192.0.2.1' }],
  } }));
  await page.goto('/#overview');
  const dialog = await openPalette(page);
  await dialog.locator('input').fill('lab-edge');
  await expect(dialog.getByRole('option').first()).toContainText('Server');
  await dialog.locator('input').press('Enter');
  await expect(page.locator('[data-item-page="server"]')).toContainText('192.0.2.1');
});

test('Cmd+K opens an open IQ action by title and IP without offering a job or changing state', async ({ page }) => {
  const action = { id: 'check-1', title: 'Inspect resolver traffic', affected: '192.0.2.44', status_category: 'open' };
  const writes: string[] = [];
  await page.route('**/api/actions**', route => {
    const request = route.request();
    if (request.method() !== 'GET') writes.push(request.method());
    return route.fulfill({ json: request.url().endsWith('/check-1') ? { action } : { actions: [
      { ...action, id: 'closed', status: 'active', status_category: 'closed' }, action,
    ] } });
  });
  await page.goto('/#dns');
  for (const query of [action.title, action.affected]) {
    const dialog = await openPalette(page);
    const input = dialog.getByRole('combobox');
    await input.fill(query);
    const hit = dialog.getByRole('option', { name: /IQ action/ });
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText(action.title);
    await expect(hit).toContainText(action.affected);
    if (query === action.title) await input.press('Enter');
    else await hit.click();
    const drawer = page.getByRole('dialog', { name: 'Action detail' });
    await expect(drawer).toContainText(action.id);
    await expect(drawer).toContainText(action.affected);
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();
  }
  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('Reserve an IP');
  await expect(dialog.getByRole('option').first()).toHaveText('Networks');
  await expect(dialog.getByRole('option', { name: /Reserve an IP/, exact: true }).filter({ hasNotText: 'Ask the AI' })).toHaveCount(0);
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(/#network$/);
  expect(writes).toEqual([]);
});

test('an IQ pick survives a failed list read and a retry', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/actions', route => {
    if (++reads === 2) return route.fulfill({ json: { availability: 'error', actions: [] } });
    return route.fallback();
  });
  await page.goto('/#dns');
  const dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('baseline.example');
  await dialog.getByRole('option', { name: /IQ action/ }).click();
  const queue = page.locator('[data-panel-id="incidents-soc-queue"]');
  await queue.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('dialog', { name: 'Action detail' })).toContainText('baseline-action-1');
});

test('a closed IQ action from a stale search does not open', async ({ page }) => {
  await page.goto('/#incidents?action=baseline-action-2');
  await expect(page.getByText('This IQ action is no longer in the open list.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Action detail' })).toHaveCount(0);
});

test('the palette waits for text and keeps one IQ list through clearing and retyping', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/actions', r => { reads++; return r.fallback(); });
  await page.goto('/#dns');
  const dialog = await openPalette(page);
  const input = dialog.getByRole('combobox');
  await input.fill('  ');
  await expect(dialog.getByRole('option', { name: 'DNS', exact: true })).toBeVisible();
  expect(reads).toBe(0);
  for (const query of ['baseline.example', '', 'baseline.example']) {
    await input.fill(query);
    await expect(dialog.getByRole('option', { name: /IQ action/ })).toHaveCount(query ? 1 : 0);
  }
  expect(reads).toBe(1);
});
