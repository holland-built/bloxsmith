import type { Page, Route } from '@playwright/test';
import { test, expect, openSideMore, openPartsMenu, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { nextStep, startJob } from './wizard-helpers';
import { pickOption } from './pick-option';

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
const links = {
  dashboard: ['#overview', '#dns', '#network', '#infra', '#security', '#assets', '#ai', '#daily', '#incidents'],
  automation: ['#history', '#history?view=audit', '#made', '#made?show=deleted', '#made?other=1', '#lists', '#automate', '#automate?job=ip', '#automate?job=dns', '#automate?job=network&more=1', '#automate?job=branch', '#automate?job=giveback', '#automate?job=records', '#automate?job=edit', '#automate?job=describe'],
  reports: ['#best-practices', '#value', '#drift', '#visibility', '#protected-names', '#chart'],
  demos: ['#demos', '#demo-data', '#lab', '#protected-demo', '#demo', '#automate?job=demo', 'present.html', 'present.html#readiness'],
};
const menu = (page: Page) => page.getByRole('dialog', { name: 'Parts and settings' });
const tick = (page: Page, name: string) => menu(page).getByRole('checkbox', { name: new RegExp(`^${name}`) });

const FIRST: Record<string, string> = { dashboard: '', automation: '#made', reports: '#best-practices', demos: '#demos' };
for (let i = 1; i < 16; i++) {
  const on = NAMES.filter((_, n) => i & (1 << n));
  test(`with ${on.join(', ')} on, those tabs show and a plain address opens the first`, async ({ page }) => {
    await world(page, only(...on));
    await page.goto('/');
    const side = page.locator('.calm-side');
    await expect(side.locator('[aria-current="page"]')).toHaveAttribute('href', FIRST[on[0]] || '#overview');
    await openSideMore(page);
    await expect.poll(() => side.getByRole('link').evaluateAll(els => els.map(el => el.getAttribute('href')).sort()))
      .toEqual(on.flatMap(part => links[part]).sort());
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
  await page.goto('/#overview');
  await page.locator('.calm-side').getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.calm-side a[href="#drift"]').click();
  await openPartsMenu(page);
  await tick(page, 'Reports').click();
  await expect(tick(page, 'Reports')).not.toBeChecked();
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Reports');
  await expect(page.locator('.calm-side a[href="#drift"]')).toHaveCount(0);
  await tick(page, 'Reports').click();
  await expect(page.locator('.calm-side a[href="#drift"]')).toBeVisible();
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
  await openPartsMenu(page);
  await expect(menu(page)).toContainText('Keep one on');
  await tick(page, 'Reports').click({ force: true }); // aria-disabled, so it stays reachable and says why
  await expect(tick(page, 'Reports')).toBeChecked();
  expect(sent).toBe(0);
});

test('a choice that is not saved says so and keeps the tick', async ({ page }) => {
  await world(page, only(...NAMES));
  await page.route('**/api/groups', (route) => json(route, { ok: false, error: 'disk full' }, 500));
  await page.goto('/#network');
  await openPartsMenu(page);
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

test('a preview made before Automation was switched off cannot be sent once it is back on', async ({ page }) => {
  await world(page, only(...NAMES));
  const sent: { dry?: boolean }[] = [];
  await page.route('**/api/dns/zones*', (r) => json(r, { zones: [{ id: 'dns/auth_zone/z1', fqdn: 'example.com.', view: 'dns/view/v1' }] }));
  await page.route('**/api/dns/records', (r) => {
    if (r.request().method() !== 'POST') return json(r, { records: [] });
    sent.push(r.request().postDataJSON());
    return json(r, { ok: true, dry_run: true, record: { name_in_zone: 'host1', type: 'A' } });
  });
  const box = await startJob(page, 'dns');
  await pickOption(box.getByRole('combobox', { name: 'Zone' }), 'dns/auth_zone/z1');
  await nextStep(box, 3, 'Details');
  await box.getByPlaceholder('host or @').fill('host1');
  await box.getByRole('textbox', { name: 'Value', exact: true }).fill('10.0.0.5');
  await nextStep(box, 4, 'Check what will be made');
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  const checks = sent.length;
  await openPartsMenu(page);
  await tick(page, 'Automation').click();
  await expect(tick(page, 'Automation')).not.toBeChecked();
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await tick(page, 'Automation').click();
  await expect(tick(page, 'Automation')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await box.locator('.wizard-next').getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box.locator('[data-write-preview]')).toBeVisible();
  expect(sent).toHaveLength(checks + 1);
  expect(sent.every((b) => b.dry === true)).toBe(true);
});

test('with Demos off, a demo job says what to turn on instead of offering Undo', async ({ page }) => {
  await world(page, only('automation'));
  const items = ['1', '2'].map((n) => ({ id: `ipam/subnet/${n}`, kind: 'subnet', label: `Subnet 10.1.${n}.0/24`, state: 'created' }));
  const run = (id: string, job: string) => ({ id, job, title: `The ${job} job`, tenant: 'a', created: new Date().toISOString(), status: 'built', objects: items.map((o) => ({ ...o, id: o.id + id })) });
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: 'a', demo: {}, runs: [run('r1', 'demo'), run('r2', 'branch')],
    older_demos: [{ change: 'd1', tenant: 'a', ip: '10.9.9.9', status: 'ready', created: new Date().toISOString() }] }));
  await page.goto('/#made');
  await expect(page.locator('[data-run="r1"]')).toContainText('Turn on Demos in Parts and settings to undo this.');
  await expect(page.locator('[data-run="r1"]').getByRole('button', { name: /^Undo/ })).toHaveCount(0);
  await expect(page.locator('[data-run="r2"]').getByRole('button', { name: /^Undo/ })).toBeEnabled();
  await expect(page.locator('[data-older-demos]')).toContainText('Turn on Demos in Parts and settings to undo this.');
  await expect(page.locator('[data-older-demos]').getByRole('button', { name: 'Remove' })).toBeDisabled();
});

test('Yesterday reads neither of the last 24 hours feeds', async ({ page }) => {
  await world(page, only(...NAMES));
  const asked: string[] = [];
  page.on('request', (r) => { if (/\/api\/csp-audit\?/.test(r.url())) asked.push(r.url()); });
  await page.goto('/#changes?day=yesterday');
  await expect(page.getByRole('link', { name: 'History in Bloxsmith' })).toBeVisible();
  await page.waitForTimeout(1000);
  // Yesterday reads its own day, which has an end; the last 24 hours do not.
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((u) => !u.includes('until='))).toEqual([]);
});
