import type { Page, Route } from '@playwright/test';
import { test, expect, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The four ticks under Parts and settings: a part that is off is gone everywhere.
const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
type Parts = { dashboard: boolean; automation: boolean; reports: boolean; demos: boolean };
const NAMES = ['dashboard', 'automation', 'reports', 'demos'] as const;
const only = (...on: string[]) => Object.fromEntries(NAMES.map((n) => [n, on.includes(n)])) as Parts;

async function world(page: Page, groups: Parts) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (route) =>
    json(route, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups }));
  await page.route('**/api/groups', (route) => {
    Object.assign(groups, route.request().postDataJSON());
    return json(route, { ok: true, groups });
  });
}
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Parts' }).getByRole('link');
const menu = (page: Page) => page.getByRole('dialog', { name: 'Parts and settings' });
const tick = (page: Page, name: string) => menu(page).getByRole('checkbox', { name: new RegExp(`^${name}`) });

const FIRST: Record<string, string> = { dashboard: '', automation: '#made', reports: '#best-practices', demos: '#demos' };
for (let i = 1; i < 16; i++) {
  const on = NAMES.filter((_, n) => i & (1 << n));
  test(`with ${on.join(', ')} on, those tabs show and a plain address opens the first`, async ({ page }) => {
    await world(page, only(...on));
    await page.goto('/');
    await expect(tabs(page)).toHaveText(on.map((n) => n[0].toUpperCase() + n.slice(1)));
    await expect(tabs(page).first()).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => new URL(page.url()).hash).toBe(FIRST[on[0]]);
    await expect(page.locator('main [data-group-off]')).toHaveCount(0);
  });
}

test('a part that is off leaves the tabs, the search and its addresses', async ({ page }) => {
  await world(page, only('dashboard', 'automation', 'reports'));
  await page.goto('/#lab');
  await expect(page.locator('main [data-group-off]')).toContainText('This page is switched off. Turn on Demos in Parts and settings.');
  await page.goto('/#automate?job=demo');
  await expect(page.locator('main [data-group-off]')).toContainText('switched off');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog');
  await search.getByLabel('Search tabs, IP or hostname').fill('demo');
  await expect(search).not.toContainText('Demos');
  await expect(search).not.toContainText('Build a demo');
});

test('a tick changes the open page at once, and comes back', async ({ page }) => {
  await world(page, only(...NAMES));
  await page.goto('/#drift');
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  await tick(page, 'Reports').click();
  await expect(tick(page, 'Reports')).not.toBeChecked();
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Reports');
  await expect(tabs(page)).toHaveText(['Dashboard', 'Automation', 'Demos']);
  await tick(page, 'Reports').click();
  await expect(tabs(page)).toHaveText(['Dashboard', 'Automation', 'Reports', 'Demos']);
  await expect(page.locator('main [data-group-off]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Parts and settings' })).toBeFocused();
});

test('the last part on stays on and says why', async ({ page }) => {
  await world(page, only('reports'));
  let sent = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/groups') && r.method() === 'POST') sent++; });
  await page.goto('/');
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  await expect(menu(page)).toContainText('Keep one on');
  await tick(page, 'Reports').click();
  await expect(tick(page, 'Reports')).toBeChecked();
  expect(sent).toBe(0);
});

test('a choice that is not saved says so and keeps the tick', async ({ page }) => {
  await world(page, only(...NAMES));
  await page.route('**/api/groups', (route) => json(route, { ok: false, error: 'disk full' }, 500));
  await page.goto('/#network');
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  await tick(page, 'Demos').click();
  await expect(menu(page).getByRole('alert')).toBeVisible();
  await expect(tick(page, 'Demos')).toBeChecked();
});

test('Settings holds the same four ticks', async ({ page }) => {
  await world(page, only(...NAMES));
  await page.goto('/#network');
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Parts', exact: true }).click();
  await expect(sheet.locator('[data-group-switches]').getByRole('checkbox')).toHaveCount(4);
});
