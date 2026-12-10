import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function world(page: Page, groups: Record<string, boolean>) {
  await installBaselineWorld(page);
  await page.addInitScript(() => {
    localStorage.setItem('bloxsmith.nav.full', '1');
    localStorage.setItem('bloxsmith.nav.open', '["dashboard","automate","demo"]');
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
  await expect(search).not.toContainText('Demo server');
  await expect(search).not.toContainText('Get a demo ready');
});

test('with Product off a plain address lands on a page that is on', async ({ page }) => {
  await world(page, { product: false, health: true, demo: false });
  await page.goto('/');
  await expect(page).toHaveURL(/#daily$/);
  await expect(link(page, 'network')).toHaveCount(0);
});

for (const width of [390, 1440]) for (const product of [true, false]) {
  test(`${width}px: headings stay with their pages when ${product ? 'Health check' : 'Product'} is off`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page, { product, health: !product, demo: false });
    await page.goto(product ? '/#value' : '/#daily');
    if (width === 390) await page.locator('header button[data-menu]').click();
    const dashboard = page.locator(width === 390
      ? 'header [role="menu"] [role="group"][aria-label="Dashboard"]'
      : 'nav[aria-label="Pages"] [role="group"][aria-label="Dashboard"]');
    await expect(dashboard.locator('.menu-subheading')).toHaveText(product ? ['Today', 'What we have', 'Are we safe', 'Reports'] : ['Today', 'Reports']);
    const grouped = await dashboard.evaluate(el => {
      let heading = '';
      const result: Record<string, string> = {};
      el.querySelectorAll('.menu-subheading, a').forEach(node => {
        if (node.matches('.menu-subheading')) heading = node.textContent || '';
        else result[node.getAttribute('href') || ''] = heading;
      });
      return result;
    });
    if (product) {
      for (const id of ['value', 'chart', 'ai']) expect(grouped[`#${id}`]).toBe('Reports');
      expect(grouped['#best-practices']).toBeUndefined();
    } else {
      expect(grouped['#daily']).toBe('Today');
      for (const id of ['best-practices', 'drift']) expect(grouped[`#${id}`]).toBe('Reports');
      expect(grouped['#overview']).toBeUndefined();
    }
  });
}

test('Get a demo ready is not offered while Demo is off', async ({ page }) => {
  await world(page, { product: true, health: true, demo: false });
  await page.goto('/#automate?job=demo');
  await expect(page.locator('main [data-group-off]')).toContainText('This job is switched off');
  const jobs = page.getByRole('navigation', { name: 'Automate jobs' });
  await expect(jobs).toContainText('Set up a branch office');
  await expect(jobs).not.toContainText('Get a demo ready');
});

test('the switches in Settings change the open page at once', async ({ page }) => {
  const groups = { product: true, health: true, demo: false };
  await world(page, groups);
  await page.goto('/#drift');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
  const box = (name: string) => sheet.getByRole('checkbox', { name, exact: true });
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
  await expect(page.getByRole('button', { name: 'Demo pages', includeHidden: true })).toBeAttached();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  const demoGroup = page.getByRole('button', { name: 'Demo pages' });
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
  await page.mouse.wheel(0, 4000);
  await expect(made).toContainText('Demo for Acme');
  await expect(made).not.toContainText('Demo in another account');
  await expect(made.getByRole('button', { name: /Remove/ }).first()).toBeVisible();
});
