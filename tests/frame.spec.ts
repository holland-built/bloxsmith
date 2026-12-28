import { test, expect, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

const MAIN = ['#overview', '#dns', '#network', '#infra', '#security', '#history'];
const EXTRA = ['#assets', '#reports', '#ai', '#protected-names'];

const PAGES: [string, string, string][] = [
  ['overview', 'Overview', 'Dashboard'], ['daily', 'Overview', 'Dashboard'], ['incidents', 'Overview', 'Dashboard'],
  ['network', 'Addresses', 'Dashboard'], ['dns', 'DNS', 'Dashboard'], ['assets', 'Devices', 'Dashboard'],
  ['infra', 'Servers', 'Dashboard'], ['security', 'Security', 'Dashboard'], ['ai', 'Ask AI', 'Dashboard'],
  ['made', 'History', 'Automation'], ['changes', 'History', 'Automation'], ['made?show=deleted', 'History', 'Automation'],
  ['audit', 'History', 'Automation'], ['automate?job=ip', 'Reserve an IP', 'Automation'], ['automate?job=edit', 'Create or edit an item', 'Automation'],
  ['selfservice', 'Reserve an IP', 'Automation'],
  ['value', 'Monthly report', 'Reports'], ['best-practices', 'Setup check', 'Reports'],
  ['visibility', 'Coverage gaps', 'Reports'], ['protected-names', 'Risky names', 'Reports'], ['chart', 'Charts', 'Reports'],
  ['protected-demo', 'Practice with a risky name', 'Reports'],
];

for (const [hash, title, part] of PAGES) {
  test(`#${hash} is ${title}, under ${part}`, async ({ page }) => {
    await page.goto(`/#${hash}`);
    const h1 = page.locator('h1:visible');
    await expect(h1).toHaveText(title);
    await expect(h1).toHaveCount(1);
    await expect(page.locator('.calm-side')).toBeVisible();
    await expect(page.locator('.frame-sub, .calm-top nav a')).toHaveCount(0);
    const selected = ({
      made: 'Made in Bloxsmith', 'made?show=deleted': 'Deleted', changes: 'History', audit: 'Audit log',
      'best-practices': 'Setup check', value: 'Monthly report', visibility: 'Coverage gaps', chart: 'Charts',
      'protected-names': 'Risky names', 'protected-demo': 'Practice',
    } as Record<string, string>)[hash];
    if (selected) await expect(page.getByRole('tab', { selected: true, name: selected, exact: true })).toBeVisible();
    // An old address opens the same job on Make a change.
    const stays = { selfservice: 'automate', audit: 'history', changes: 'history' }[hash] ?? hash.split('?')[0];
    expect(new URL(page.url()).hash.split('?')[0]).toBe(`#${stays}`);
    const twice = await page.evaluate(() => [...document.querySelectorAll('[id]')].map((e) => e.id).filter((id, i, all) => all.indexOf(id) !== i));
    expect(twice).toEqual([]);
  });
}

test('the side menu has exactly six links and four more in order', async ({ page }) => {
  await page.route('**/api/vault/write-target', (r) => r.fulfill({ json: { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: true } }));
  await page.goto('/#overview');
  const side = page.locator('.calm-side');
  const more = side.getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  const hrefs = () => side.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')));
  await expect.poll(hrefs).toEqual(MAIN);
  await more.click();
  await expect.poll(hrefs).toEqual([...MAIN, ...EXTRA]);
  await expect(side.locator('.menu .side-label, .calm-more a')).toHaveText([
    'Overview', 'DNS', 'Addresses', 'Servers', 'Security', 'History', 'More', 'Devices', 'Reports', 'Ask AI', 'Risky names',
  ]);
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

for (const [from, to] of [['investigate', '#network'], ['reports', '#value']]) {
  test(`the old #${from} list opens ${to}`, async ({ page }) => {
    await page.goto(`/#${from}`);
    await expect.poll(() => new URL(page.url()).hash).toBe(to);
  });
}

for (const width of [1920, 1440, 1024]) for (const theme of ['light', 'dark'] as const) {
  test(`${width}px ${theme}: one header row, no sideways scroll, a bottom line in view`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.setViewportSize({ width, height: 900 });
    for (const id of ['overview', 'network', 'made', 'value']) {
      await page.goto(`/#${id}`);
      await expect(page.locator('h1:visible')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect((await page.locator('.calm-top').boundingBox())!.height).toBeLessThanOrEqual(64);
      await expect(page.locator('.calm-side [data-write]')).toHaveText('Changes allowed');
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
  await expect(page.locator('.calm-side').getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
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

for (const hash of ['daily', 'daily?action=baseline-action-1', 'incidents', 'incidents?severity=critical']) {
  test('#' + hash + ' returns to the top of Overview with Details closed', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('overview.Details', 'open'));
    await page.goto('/#overview');
    const details = page.locator('.ov-fold').filter({ has: page.locator('summary', { hasText: /^Details/ }) });
    await expect(details).toHaveAttribute('open');
    await details.scrollIntoViewIfNeeded();
    await page.goto('/#' + hash);
    await expect(page.locator('.calm-side [aria-current]')).toHaveAccessibleName('Overview');
    await expect(page.getByRole('heading', { name: 'New since yesterday' })).toBeVisible();
    await expect(details).not.toHaveAttribute('open');
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('dialog', { name: 'Action detail' })).toHaveCount(0);
    await details.locator('summary').first().click();
    await expect(details.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
    await expect(details.getByText(/Morning review|All findings/)).toHaveCount(0);
  });
}

test('Reports and Practice open from More and keep the selected tab on Back', async ({ page }) => {
  await page.goto('/#overview');
  const menu = page.locator('.calm-side');
  await menu.getByRole('button', { name: 'More', exact: true }).click();
  await menu.getByRole('link', { name: 'Reports' }).click();
  const reports = page.getByRole('tablist', { name: 'Reports' });
  // UX round 1, item 15: Reports opens on the Monthly report, the one a manager comes for.
  await expect(page).toHaveURL(/#value$/);
  await expect(reports.getByRole('tab')).toHaveText(['Monthly report', 'Setup check', 'Coverage gaps', 'Charts']);
  await expect(reports.getByRole('tab', { name: 'Monthly report', selected: true })).toBeVisible();
  await expect(page.locator('h1:visible')).toHaveText('Monthly report');
  await reports.getByRole('tab', { name: 'Monthly report' }).press('ArrowRight');
  await expect(reports.getByRole('tab', { name: 'Setup check', selected: true })).toBeFocused();
  await expect(page).toHaveURL(/#best-practices$/);
  await menu.getByRole('link', { name: 'Risky names' }).click();
  await page.getByRole('tab', { name: 'Practice', exact: true }).click();
  await expect(page).toHaveURL(/#protected-demo$/);
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Risky names', selected: true })).toBeVisible();
});
