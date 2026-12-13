import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function world(page: Page, groups: Record<string, boolean>) {
  await installBaselineWorld(page);
  await page.addInitScript(() => {
    localStorage.setItem('bloxsmith.nav.full', '1');
    localStorage.setItem('bloxsmith.nav.open', '["overview","investigate","make-a-change","history","demos","reports"]');
  });
  await page.route('**/api/vault/status*', (route) =>
    json(route, { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups }));
  await page.route('**/api/groups', (route) => {
    Object.assign(groups, route.request().postDataJSON());
    return json(route, { ok: true, groups });
  });
}

const link = (page: Page, id: string) => page.locator(`a[href="#${id}"]`);

test('a group that is off leaves the menu, search and its address', async ({ page }) => {
  await world(page, { product: true, health: true, demo: false });
  await page.goto('/#demo');
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Demo in Settings');
  await expect(link(page, 'drift').first()).toBeVisible();
  await expect(link(page, 'demo')).toHaveCount(0);
  await expect(link(page, 'protected-demo')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog');
  await search.getByLabel('Search tabs, IP or hostname').fill('demo');
  await expect(search).not.toContainText('Regional sites');
  await expect(search).not.toContainText('Build a demo');
});

test('with Product off a plain address lands on a page that is on', async ({ page }) => {
  await world(page, { product: false, health: true, demo: false });
  await page.goto('/');
  await expect(page).toHaveURL(/#daily$/);
  await expect(link(page, 'network')).toHaveCount(0);
});

const MENU: Record<string, string[]> = {
  Overview: ['ai'], Investigate: ['network', 'dns', 'assets', 'infra', 'security', 'incidents'],
  'Make a change': ['automate?job=ip', 'automate?job=network&more=1', 'automate?job=edit', 'lists'],
  History: ['audit', 'made'], Reports: ['value', 'chart'],
};
// The page each group's name opens. With Overview off, that is the first page left.
const HOME: Record<string, string> = { Overview: 'overview', Investigate: 'investigate', 'Make a change': 'automate', History: 'changes', Demos: 'demos', Reports: 'reports' };
const HEALTH: Record<string, string[]> = { Overview: ['daily'], Investigate: ['protected-names'], Reports: ['best-practices', 'drift', 'visibility'] };
// Make a change keeps its job list for Build a demo, which is a Demo job.
const DEMOS: Record<string, string[]> = { 'Make a change': [], Demos: ['automate?job=demo', 'demo', 'demo-data', 'lab', 'protected-demo'] };

for (const width of [390, 1440]) for (const [on, expected] of [['product', MENU], ['health', HEALTH], ['demo', DEMOS]] as const) {
  test(`${width}px: with only ${on} on, each group holds just its own pages and empty groups go`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page, { product: on === 'product', health: on === 'health', demo: on === 'demo' });
    const home = (name: string) => name === 'Overview' && on === 'health' ? 'daily' : HOME[name];
    await page.goto(`/#${home(Object.keys(expected)[0])}`);
    if (width === 390) await page.locator('header button[data-menu]').click();
    const groups = page.locator(width === 390 ? 'header [role="menu"] [role="group"]' : 'nav[aria-label="Pages"] [role="group"]');
    // On a phone the group's name is a link inside the group. In the side menu it
    // stands above the list, and a group with nothing else in it has no list.
    const links = Object.fromEntries(Object.entries(expected).filter(([, ids]) => width === 390 || ids.length).map(([name, ids]) => [name, width === 390 ? [home(name), ...ids] : ids]));
    await expect(groups).toHaveCount(Object.keys(links).length);
    if (width === 1440) {
      const names = page.locator('nav[aria-label="Pages"] .menu-group-link');
      await expect(names).toHaveText(Object.keys(expected));
      expect(await names.evaluateAll((els) => els.map((a) => a.getAttribute('href')!.slice(1)))).toEqual(Object.keys(expected).map(home));
    }
    const shown = await groups.evaluateAll((els) => Object.fromEntries(els.map((el) =>
      [el.getAttribute('aria-label'), [...el.querySelectorAll('a')].map((a) => a.getAttribute('href')!.slice(1))])));
    expect(shown).toEqual(links);
    if (on === 'demo') await expect(groups.locator('.menu-subheading')).toHaveText(['Prepare a demo account', 'Samples only']);
  });
}

test('Build a demo is not offered while Demo is off', async ({ page }) => {
  await world(page, { product: true, health: true, demo: false });
  await page.goto('/#automate?job=demo');
  await expect(page.locator('main [data-group-off]')).toContainText('This job is switched off');
  const jobs = page.getByRole('navigation', { name: 'Jobs' });
  await expect(jobs).toContainText('Build a site');
  await expect(jobs).not.toContainText('Build a demo');
});

test('the switches in Settings change the open page at once', async ({ page }) => {
  const groups = { product: true, health: true, demo: false };
  await world(page, groups);
  await page.goto('/#drift');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
  const box = (name: string) => sheet.getByRole('switch', { name, exact: true });
  await expect(box('Product')).toBeChecked();
  await expect(box('Health check')).toBeChecked();
  await expect(box('Demo')).not.toBeChecked();
  await expect(sheet).toContainText('Switched off, a group leaves the menu and the server refuses it.');
  await page.screenshot({ path: 'test-results/group-switches.png' });
  await box('Health check').click();
  await expect(box('Health check')).not.toBeChecked();
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Health check');
  await expect(link(page, 'drift')).toHaveCount(0);
  await box('Demo').click();
  await expect(page.getByRole('button', { name: 'Demos pages', includeHidden: true })).toBeAttached();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  const demoGroup = page.getByRole('button', { name: 'Demos pages' });
  if (await demoGroup.getAttribute('aria-expanded') === 'false') await demoGroup.click();
  await expect(link(page, 'demo').first()).toBeAttached();
});

test('with only Demo on, a built demo can still be removed from Automate', async ({ page }) => {
  await world(page, { product: false, health: false, demo: true });
  const item = { id: 'dns/record/d1', kind: 'dns_record', label: 'app.acme.test', state: 'created' };
  await page.route('**/api/desk/runs*', (route) => json(route, {
    tenant: 'a/-', demo: {}, older_demos: [],
    runs: [{ id: 'r-1', job: 'demo', title: 'Demo for Acme', tenant: 'a/-', created: '2026-12-01T00:00:00Z', status: 'built', objects: [item] },
      { id: 'r-2', job: 'demo', title: 'Demo in another account', tenant: 'b/-', created: '2026-12-01T00:00:00Z', status: 'built', objects: [item] }],
  }));
  await page.goto('/#automate');
  const made = page.locator('[data-recent-changes]');
  // The list loads once the form is there and it is scrolled into view.
  await expect(page.locator('[data-wizard]')).toBeVisible();
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 4000);
  await expect(made).toContainText('Demo for Acme');
  await expect(made).not.toContainText('Demo in another account');
  await expect(made.getByRole('button', { name: /Remove/ }).first()).toBeVisible();
});
