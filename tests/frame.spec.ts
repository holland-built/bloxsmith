import { test, expect, openMore, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The app frame: four part tabs, the pages of a part beside its title, one line
// at the bottom. What the ticks do is in group-switches.spec.ts.
test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

const PARTS: Record<string, [string, string][]> = {
  Dashboard: [['Overview', '#overview'], ['Networks', '#network'], ['DNS', '#dns'], ['Devices', '#assets'], ['Servers', '#infra'], ['Security', '#security']],
  Automation: [['Made in Bloxsmith', '#made'], ['History', '#history'], ['Deleted', '#made?show=deleted']],
  Reports: [['Setup check', '#best-practices'], ['Results', '#value'], ['Compare a site', '#drift'], ['Coverage gaps', '#visibility'], ['Risky names', '#protected-names'], ['Charts', '#chart']],
  Demos: [],
};
// address, title, part, the lit page beside the title
const PAGES: [string, string, string, string][] = [
  ['overview', 'Overview', 'Dashboard', 'Overview'], ['daily', 'Morning review', 'Dashboard', 'Overview'], ['incidents', 'Incidents', 'Dashboard', 'Overview'],
  ['network', 'Networks', 'Dashboard', 'Networks'], ['dns', 'DNS', 'Dashboard', 'DNS'], ['assets', 'Devices', 'Dashboard', 'Devices'],
  ['infra', 'Servers', 'Dashboard', 'Servers'], ['security', 'Security', 'Dashboard', 'Security'], ['ai', 'Ask AI', 'Dashboard', ''],
  ['made', 'Automation', 'Automation', 'Made in Bloxsmith'], ['changes', 'History', 'Automation', 'History'], ['made?show=deleted', 'Automation', 'Automation', 'Deleted'],
  ['audit', 'History', 'Automation', 'History'], ['automate?job=ip', 'Reserve an IP', 'Automation', ''], ['automate?job=edit', 'Create or edit an item', 'Automation', ''],
  ['lists', 'Block or allow websites', 'Automation', ''], ['selfservice', 'Reserve an IP', 'Automation', ''], ['provision', 'Create a network', 'Automation', ''],
  ['best-practices', 'Setup check', 'Reports', 'Setup check'], ['value', 'Results', 'Reports', 'Results'], ['drift', 'Compare a site', 'Reports', 'Compare a site'],
  ['visibility', 'Coverage gaps', 'Reports', 'Coverage gaps'], ['protected-names', 'Risky names', 'Reports', 'Risky names'], ['chart', 'Charts', 'Reports', 'Charts'],
  ['demos', 'Demos', 'Demos', ''], ['demo-data', 'Demo network', 'Demos', ''], ['demo', 'DNS server', 'Demos', ''], ['lab', 'Lab', 'Demos', ''],
  ['protected-demo', 'Practice with a risky name', 'Demos', ''], ['automate?job=demo', 'Build a demo', 'Demos', ''],
];

for (const [hash, title, part, lit] of PAGES) {
  test(`#${hash} is ${title}, under ${part}`, async ({ page }) => {
    await page.goto(`/#${hash}`);
    const h1 = page.locator('h1:visible');
    await expect(h1).toHaveText(title);
    await expect(h1).toHaveCount(1);
    await expect(page.locator('.calm-side')).toBeVisible();
    const current = page.locator('.frame-parts [aria-current="true"]');
    if (part === 'Dashboard' && hash !== 'assets') await expect(current).toHaveCount(0);
    else await expect(current).toHaveText(part === 'Dashboard' ? 'Devices' : part);
    const sub = page.locator('.frame-sub [aria-current="page"]');
    if (['overview', 'dns'].includes(hash)) await expect(page.locator('.calm-side [aria-current=page]')).toHaveAccessibleName(lit);
    else if (lit) await expect(sub).toHaveText(lit);
    else await expect(sub).toHaveCount(0);
    // Two old addresses open the same job on Make a change.
    const stays = { selfservice: 'automate', provision: 'automate', audit: 'history', changes: 'history' }[hash] ?? hash.split('?')[0];
    expect(new URL(page.url()).hash.split('?')[0]).toBe(`#${stays}`);
    const twice = await page.evaluate(() => [...document.querySelectorAll('[id]')].map((e) => e.id).filter((id, i, all) => all.indexOf(id) !== i));
    expect(twice).toEqual([]);
  });
}

test('each tab opens its first page, and lists its pages once, in order', async ({ page }) => {
  await page.goto('/#network');
  for (const [part, links] of Object.entries(PARTS)) {
    await openMore(page);
    await page.locator('.frame-parts').getByRole('link', { name: part === 'Dashboard' ? 'Devices' : part, exact: true }).click();
    await expect(page.locator('.calm-side')).toBeVisible();
    await expect(page.locator('.frame-parts [aria-current="true"]')).toHaveText(part === 'Dashboard' ? 'Devices' : part);
    const sub = page.locator('.frame-sub a');
    await expect(sub).toHaveText(links.map(([label]) => label));
    expect(await sub.evaluateAll((els) => els.map((a) => a.getAttribute('href')))).toEqual(links.map(([, href]) => href));
  }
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
  await expect(page.locator('.frame-parts a')).toHaveCount(4);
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
