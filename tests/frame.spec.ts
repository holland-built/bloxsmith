import { test, expect, openMore, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// origin/master destinations, independent of the app's menu. The old changes
// and audit pages now live in History. Self-service, provision, editor and
// demo-ready now open jobs. A search result needs a query and has no menu page.
const MAIN = ['#overview', '#dns', '#network', '#infra', '#security', '#history'];
const EXTRA = [
  '#daily', '#incidents', '#assets', '#ai',
  '#made', '#made?show=deleted', '#made?other=1', '#history?view=audit', '#lists', '#automate',
  '#automate?job=ip', '#automate?job=dns', '#automate?job=network&more=1', '#automate?job=branch',
  '#automate?job=giveback', '#automate?job=records', '#automate?job=edit', '#automate?job=describe',
  '#best-practices', '#health-report', '#value', '#visibility', '#drift', '#protected-names', '#chart',
  '#demos', '#automate?job=demo', '#demo-data', '#protected-demo', '#demo', '#lab',
  'present.html', 'present.html#readiness',
];

const PAGES: [string, string, string][] = [
  ['overview', 'Overview', 'Dashboard'], ['daily', 'Morning review', 'Dashboard'], ['incidents', 'Incidents', 'Dashboard'],
  ['network', 'Addresses', 'Dashboard'], ['dns', 'DNS', 'Dashboard'], ['assets', 'Devices', 'Dashboard'],
  ['infra', 'Servers', 'Dashboard'], ['security', 'Security', 'Dashboard'], ['ai', 'Ask AI', 'Dashboard'],
  ['made', 'Automation', 'Automation'], ['changes', 'History', 'Automation'], ['made?show=deleted', 'Automation', 'Automation'],
  ['audit', 'History', 'Automation'], ['automate?job=ip', 'Reserve an IP', 'Automation'], ['automate?job=edit', 'Create or edit an item', 'Automation'],
  ['lists', 'Block or allow websites', 'Automation'], ['selfservice', 'Reserve an IP', 'Automation'], ['provision', 'Create a network', 'Automation'],
  ['best-practices', 'Setup check', 'Reports'], ['value', 'Results', 'Reports'], ['drift', 'Compare a site', 'Reports'],
  ['visibility', 'Coverage gaps', 'Reports'], ['protected-names', 'Risky names', 'Reports'], ['chart', 'Charts', 'Reports'],
  ['demos', 'Demos', 'Demos'], ['demo-data', 'Demo network', 'Demos'], ['demo', 'DNS server', 'Demos'], ['lab', 'Lab', 'Demos'],
  ['protected-demo', 'Practice with a risky name', 'Demos'], ['automate?job=demo', 'Build a demo', 'Demos'],
];

for (const [hash, title, part] of PAGES) {
  test(`#${hash} is ${title}, under ${part}`, async ({ page }) => {
    await page.goto(`/#${hash}`);
    const h1 = page.locator('h1:visible');
    await expect(h1).toHaveText(title);
    await expect(h1).toHaveCount(1);
    await expect(page.locator('.calm-side')).toBeVisible();
    await expect(page.locator('.frame-sub, .calm-top nav a')).toHaveCount(0);
    const address = { selfservice: 'automate?job=ip', provision: 'automate?job=network&more=1', audit: 'history?view=audit', changes: 'history' }[hash] ?? hash;
    await expect(page.locator('.calm-side [aria-current="page"]')).toHaveAttribute('href', '#' + address);
    // Two old addresses open the same job on Make a change.
    const stays = { selfservice: 'automate', provision: 'automate', audit: 'history', changes: 'history' }[hash] ?? hash.split('?')[0];
    expect(new URL(page.url()).hash.split('?')[0]).toBe(`#${stays}`);
    const twice = await page.evaluate(() => [...document.querySelectorAll('[id]')].map((e) => e.id).filter((id, i, all) => all.indexOf(id) !== i));
    expect(twice).toEqual([]);
  });
}

test('every page on origin/master is one or two clicks from the side menu', async ({ page }) => {
  await page.route('**/api/vault/write-target', (r) => r.fulfill({ json: { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: true } }));
  await page.goto('/#overview');
  const side = page.locator('.calm-side');
  const more = side.getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  const hrefs = () => side.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')));
  await expect.poll(hrefs).toEqual(MAIN);
  await more.click();
  await expect.poll(hrefs).toEqual(expect.arrayContaining([...MAIN, ...EXTRA]));
  const links = await hrefs();
  expect(new Set(links).size).toBe(links.length);
  for (const href of [...MAIN, ...EXTRA]) {
    const link = side.locator(`a[href="${href}"]`);
    await expect(link).toHaveAccessibleName(/\S/);
    await link.click({ trial: true });
  }
});

test('More remembers a choice but only opens temporarily for a deep link', async ({ page }) => {
  await page.goto('/#assets');
  const side = page.locator('.calm-side');
  const more = side.getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await side.locator('a[href="#overview"]').click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});

for (const [from, to] of [['investigate', '#network'], ['reports', '#best-practices']]) {
  test(`the old #${from} list opens ${to}`, async ({ page }) => {
    await page.goto(`/#${from}`);
    await expect.poll(() => new URL(page.url()).hash).toBe(to);
  });
}

for (const width of [1920, 1440, 1024]) for (const theme of ['light', 'dark'] as const) {
  test(`${width}px ${theme}: one header row, no sideways scroll, a bottom line in view`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.setViewportSize({ width, height: 900 });
    for (const id of ['demos', 'overview', 'network', 'made', 'value']) {
      await page.goto(`/#${id}`);
      await expect(page.locator('h1:visible')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect((await page.locator('.calm-top').boundingBox())!.height).toBeLessThanOrEqual(64);
      await expect(page.locator('.frame-foot')).toContainText('Changes allowed');
    }
  });
}

test('opening a page moves focus into it and says its name', async ({ page }) => {
  await page.goto('/#overview');
  await page.locator('.calm-side').getByRole('link', { name: 'DNS' }).click();
  await expect(page.locator('main')).toBeFocused();
  await expect(page.locator('[data-tab-live]')).toHaveText('DNS page');
  await expect(page).toHaveTitle('DNS — Bloxsmith');
});

test('Settings is a real dialog: focus goes in, stays in, and comes back', async ({ page }) => {
  await page.goto('/#network');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  const inside = () => page.evaluate(() => document.querySelector('[role="dialog"][aria-modal]')?.contains(document.activeElement) ?? false);
  await expect.poll(inside).toBe(true);
  await page.keyboard.press('Shift+Tab');
  expect(await inside()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Parts and settings' })).toBeFocused();
});

test('Show every panel is kept, and an old Novice or Advanced choice hides nothing', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('bloxsmith.view', 'novice'); localStorage.setItem('purpose', 'demo'); localStorage.removeItem('bloxsmith.panels'); });
  await page.goto('/#network');
  await expect(page.locator('.calm-side .menu > a')).toHaveCount(6);
  await openMore(page);
  await page.getByRole('button', { name: 'Parts and settings' }).click();
  const every = page.getByRole('checkbox', { name: 'Show every panel' });
  const was = await every.isChecked();
  await every.click();
  await expect(every).toBeChecked({ checked: !was });
  expect(await page.evaluate(() => localStorage.getItem('bloxsmith.panels'))).toBe(was ? 'novice' : 'advanced');
});

test('the same side menu follows every main destination and Settings', async ({ page }) => {
  await page.goto('/#overview');
  const side = page.locator('.calm-side');
  for (const name of ['Addresses', 'Servers', 'Security', 'History', 'DNS', 'Overview']) {
    const link = side.getByRole('link', { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.frame-top')).toHaveCount(0);
  }
  const settings = side.getByRole('button', { name: 'Settings' });
  await settings.click();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
});

test('on a phone More leaves the selected page readable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/#overview');
  const side = page.locator('.calm-side');
  const more = side.getByRole('button', { name: 'More', exact: true });
  await more.click();
  await side.getByRole('link', { name: 'Devices', exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Devices');
  await expect(side.locator('.calm-more')).toHaveCount(0);
  await more.click();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});
