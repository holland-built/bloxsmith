import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const docs = readFileSync('docs/TABS.md', 'utf8');
const PAGES: [string, string][] = [
  ['overview', 'Overview'], ['daily', 'Morning review'], ['network', 'Networks and DHCP'], ['dns', 'DNS'],
  ['assets', 'Devices and IP history'], ['infra', 'Servers and services'], ['security', 'Security events'], ['incidents', 'Incidents'],
  ['changes', 'Changes by item'], ['audit', 'Activity'], ['best-practices', 'Check setup'],
  ['value', 'Monthly results'], ['drift', 'Compare a site'], ['chart', 'Build a chart'], ['ai', 'Ask AI'],
  ['automate', 'Make a change'], ['automate?job=ip', 'Reserve an IP'],
  ['automate?job=network&more=1', 'Create a network'], ['automate?job=edit', 'Create or edit an item'],
  ['automate?job=branch', 'Build a site'], ['automate?job=dns', 'Add a DNS record'], ['automate?job=describe', 'Describe a job'],
  ['automate?job=giveback', 'Return an IP'], ['automate?job=records', 'Edit DNS record'], ['automate?job=network', 'Create a network'],
  ['lists', 'Block or allow websites'], ['made', 'Undo a job'],
  ['demo', 'Demo server'], ['demo-data', 'Regional sites'], ['automate?job=demo', 'Build a demo'],
  ['visibility', 'Coverage gaps'], ['protected-names', 'Check risky names'],
  ['protected-demo', 'Practise with a risky name'], ['lab', 'Build a lab'],
];

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

for (const [route, name] of PAGES) {
  test(`#${route} ${name}: title, about block and Help use the same words`, async ({ page }) => {
    const section = docs.split(`\n## ${name}\n`)[1]?.split('\n## ')[0];
    expect(section, 'the menu name must match a page heading in TABS.md').toBeTruthy();
    const lead = section!.trimStart().split('\n').slice(0, 3).map((line) => line.slice(line.indexOf(': ') + 2));
    await page.goto(`/#${route}`);
    await expect(page.locator('main h1').first()).toHaveText(name);
    await expect(page).toHaveTitle(`${name} — Bloxsmith`);
    const about = page.locator('main [data-about-page]');
    await expect(about).toHaveCount(1);
    await expect(about).toHaveAttribute('data-about-page', name);
    const changes = lead[2].startsWith('Changes your Infoblox.');
    // What it is for and whether it can change anything are always in view.
    await expect(about.locator('.about-what')).toHaveText(lead[0]);
    await expect(about.locator('.about-mark')).toHaveText(changes ? 'Changes your Infoblox' : 'Look only');
    for (const part of ['.about-what', '.about-mark']) await expect(about.locator(part)).toBeVisible();
    await expect(about.locator('svg')).toHaveCount(1);
    await expect(about.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    // The rest is one press away, with the same words as Help.
    await expect(about.locator('dl')).toBeHidden();
    await about.getByText('About this page', { exact: true }).click();
    await expect(about.locator('dt')).toHaveText(['When to use it', 'What it can change']);
    await expect(about.locator('dd')).toHaveText([lead[1], lead[2]]);
    await expect(about.locator('dl')).toBeVisible();
    await about.getByText('About this page', { exact: true }).click();
    await expect(about.locator('dl')).toBeHidden();
    // The block is introductory content, before any arrangeable panels. On
    // Overview what needs action leads, then the details and the charts (new
    // look, step 15a), so there it closes the page, after the last panel.
    expect(await about.evaluate((el, last) => {
      const title = document.querySelector('main h1')!;
      const grid = document.querySelector('main [data-card-grid]');
      if (last && !grid) return false;
      return !!(title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        && (!grid || !!(el.compareDocumentPosition(grid) & (last ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING)));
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

for (const [id, name] of [['security', 'Security events'], ['incidents', 'Incidents']]) {
  test(`${name} is in Investigate and names its write risk in words`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#${id}`);
    const investigate = page.locator('[data-job-rail]').getByRole('group', { name: 'Investigate', exact: true });
    await expect(investigate.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator(`[data-about-page="${name}"] .about-mark`)).toHaveText('Changes your Infoblox');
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
  await expect(page.locator('main h1')).toHaveText('Build a demo');
  await expect(page.locator('[data-about-page]')).toHaveAttribute('data-about-page', 'Build a demo');
  await expect(page.locator('[data-wizard="job-demo"]').getByRole('heading', { name: 'Where', exact: true })).toBeVisible();
  await page.goto('/#overview');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('Build a demo');
  await palette.getByRole('option', { name: /Build a demo/ }).first().click();
  await expect(page).toHaveURL(/#automate\?job=demo$/);
  await expect(page.locator('[data-automate-job="demo"]')).toBeVisible();
});

test('About this page fetches its words on the first press, and says so when they cannot load', async ({ page }) => {
  let asked = 0;
  await page.route(/TABS-.*\.js|about-more/, (r) => { asked += 1; return r.abort(); });
  await page.goto('/#dns');
  const about = page.locator('main [data-about-page="DNS"]');
  await expect(about.locator('.about-what')).toBeVisible();
  expect(asked, 'nothing is fetched before the press').toBe(0);
  await about.getByText('About this page', { exact: true }).click();
  await expect(about).toContainText('Reload the page and try again.');
  expect(asked).toBeGreaterThan(0);
  await expect(about.locator('.about-mark')).toHaveText('Changes your Infoblox');
});
