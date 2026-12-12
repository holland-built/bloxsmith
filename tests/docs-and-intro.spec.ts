import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const docs = readFileSync('docs/TABS.md', 'utf8');
const PAGES: [string, string][] = [
  ['overview', 'Overview'], ['daily', 'Daily report'], ['network', 'Network'], ['dns', 'DNS'],
  ['assets', 'Devices'], ['infra', 'Servers'], ['security', 'Security'], ['incidents', 'Incidents'],
  ['changes', 'What changed'], ['audit', 'Activity log'], ['best-practices', 'Health check'],
  ['value', 'Results'], ['drift', 'Compare to template'], ['chart', 'Charts'], ['ai', 'Ask AI'],
  ['automate', 'Quick jobs'], ['automate?job=ip', 'Get an address'],
  ['automate?job=network&more=1', 'Build a network or site'], ['automate?job=edit', 'Edit one item'],
  ['lists', 'Block or allow sites'], ['made', 'Undo and history'],
  ['demo', 'Demo server'], ['demo-data', 'Demo data'], ['automate?job=demo', 'Get a demo ready'],
  ['visibility', 'Visibility'], ['protected-names', 'Protected names'],
  ['protected-demo', 'Demo sandbox'], ['lab', 'Build a lab'],
];

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

for (const [route, name] of PAGES) {
  test(`${name}: title, about block and Help use the same words`, async ({ page }) => {
    const section = docs.split(`\n## ${name}\n`)[1]?.split('\n## ')[0];
    expect(section, 'the menu name must match a page heading in TABS.md').toBeTruthy();
    const lead = section!.trimStart().split('\n').slice(0, 3).map((line) => line.slice(line.indexOf(': ') + 2));
    await page.goto(`/#${route}`);
    await expect(page.locator('main h1').first()).toHaveText(name);
    const about = page.locator('main [data-about-page]');
    await expect(about).toHaveCount(1);
    await expect(about).toHaveAttribute('data-about-page', name);
    await expect(about.locator('dt')).toHaveText(['What it is for', 'When to use it', 'What it can change']);
    await expect(about.locator('dd').nth(0)).toHaveText(lead[0]);
    await expect(about.locator('dd').nth(1)).toHaveText(lead[1]);
    const changes = lead[2].startsWith('Changes your Infoblox.');
    const marker = changes ? 'Changes your Infoblox' : 'Read only';
    await expect(about.locator('dd').nth(2)).toContainText(marker);
    await expect(about.locator('dd svg')).toHaveCount(1);
    await expect(about.locator('dd svg')).toHaveAttribute('aria-hidden', 'true');
    // The block is introductory content, before any arrangeable panels. On
    // Overview the big charts come straight after the briefing (the look picked
    // on 2026-12-12), so there it opens the details below them.
    expect(await about.evaluate((el, chartsFirst) => {
      const title = document.querySelector('main h1')!;
      const firstPanel = document.querySelector(chartsFirst ? 'main [aria-label="Services at a glance"]' : 'main [data-card-grid]');
      return !!(title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        && (!firstPanel || !!(el.compareDocumentPosition(firstPanel) & Node.DOCUMENT_POSITION_FOLLOWING));
    }, route === 'overview')).toBe(true);

    await page.getByRole('button', { name: 'Help for this page' }).click();
    const help = page.getByRole('dialog');
    await expect(help).toHaveAccessibleName(`Help: ${name}`);
    for (const line of lead) await expect(help).toContainText(line);
    await expect(help.getByRole('heading', { name: /^How do I/ })).toHaveCount(1);
    await expect(help.getByText('This page has no section of its own yet', { exact: false })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Help for this page' })).toBeFocused();
  });
}

for (const name of ['Security', 'Incidents']) {
  test(`${name} stays in Dashboard and names its write risk in words`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#${name.toLowerCase()}`);
    const dashboard = page.locator('[data-job-rail]').getByRole('group', { name: 'Dashboard', exact: true });
    await expect(dashboard.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator(`[data-about-page="${name}"] dd`).nth(2)).toContainText('Changes your Infoblox');
  });
}

test('the page guide opens in the app and stops at the next page', async ({ page }) => {
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Help for this page' }).click();
  const dialog = page.getByRole('dialog', { name: 'Help: Overview', exact: true });
  await expect(dialog).toContainText('See what needs attention across your network.');
  await expect(dialog).toContainText('License inventory');
  await expect(dialog).not.toContainText('Use it for your morning check.');
  await expect(page.locator('main h1')).toHaveText('Overview');
  await expect(page).toHaveURL(/#overview$/);
});

test('controls Help opens both guides in the Help panel and restores focus', async ({ page }) => {
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click();
  await settings.getByRole('button', { name: /^What these controls do/ }).click();
  const controls = page.getByRole('dialog', { name: 'What these controls do', exact: true });
  for (const name of ['Your first 10 minutes', 'Words used in Bloxsmith']) {
    await controls.getByRole('button', { name, exact: true }).click();
    const guide = page.getByRole('dialog', { name: `Help: ${name}`, exact: true });
    await expect(guide).toBeVisible();
    await expect(guide).toContainText(name === 'Your first 10 minutes' ? 'Try one Preview' : 'IP space: a separate set of addresses');
    await expect(page).toHaveURL(/#overview$/);
    await page.keyboard.press('Escape');
    await expect(controls).toBeVisible();
    await expect(controls).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
});

test('Demo server Help opens its setup guide without leaving the app', async ({ page }) => {
  await page.goto('/#demo');
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Demo server setup', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Help: Demo server', exact: true })).toContainText('What you need first');
  await expect(page).toHaveURL(/#demo$/);
});

test('typed and palette demo shortcuts open the demo job with its own introduction', async ({ page }) => {
  await page.goto('/#demo-ready');
  await expect(page).toHaveURL(/#automate\?job=demo$/);
  await expect(page.locator('main h1')).toHaveText('Get a demo ready');
  await expect(page.locator('[data-about-page]')).toHaveAttribute('data-about-page', 'Get a demo ready');
  await expect(page.getByRole('radio', { name: 'Get a demo ready', exact: true })).toBeChecked();
  await page.goto('/#overview');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('Get a demo ready');
  await palette.getByRole('option', { name: /Get a demo ready/ }).first().click();
  await expect(page).toHaveURL(/#automate\?job=demo$/);
  await expect(page.locator('[data-automate-job="demo"]')).toBeVisible();
});
