import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, openMenuGroup } from './page-fixtures';
import { pickOption } from './pick-option';
import { expectStep, nextStep, pickBlock, wizard } from './wizard-helpers';

// New look, step 4a: every destination has one everyday name, in six groups.
// Each row of the plan's old-address table opens cold, from an open page and by
// Back, and lands on its page, heading, browser title and place in the menu.

// [address, address it settles on, name, menu group, the menu line that is marked]
type Row = [string, string, string, string, string];
const ROWS: Row[] = [
  ['', '', 'Overview', 'Overview', 'Overview'],
  ['#overview', '#overview', 'Overview', 'Overview', 'Overview'],
  ['#home', '#home', 'Overview', 'Overview', 'Overview'],
  ['#no-such-page', '#no-such-page', 'Overview', 'Overview', 'Overview'],
  ['#daily', '#daily', 'Morning review', 'Overview', 'Morning review'],
  ['#network', '#network', 'Networks and DHCP', 'Investigate', 'Networks and DHCP'],
  ['#network?minUtil=90&links=1', '#network?minUtil=90&links=1', 'Networks and DHCP', 'Investigate', 'Networks and DHCP'],
  ['#dns', '#dns', 'DNS', 'Investigate', 'DNS'],
  ['#assets', '#assets', 'Devices and IP history', 'Investigate', 'Devices and IP history'],
  ['#infra', '#infra', 'Servers and services', 'Investigate', 'Servers and services'],
  ['#security', '#security', 'Security events', 'Investigate', 'Security events'],
  ['#incidents', '#incidents', 'Incidents', 'Investigate', 'Incidents'],
  ['#changes', '#changes', 'Changes by item', 'History', 'History'],
  ['#audit', '#audit', 'Activity', 'History', 'Activity'],
  ['#made', '#made', 'Undo a job', 'History', 'Undo a job'],
  ['#best-practices', '#best-practices', 'Check setup', 'Reports', 'Check setup'],
  ['#health-report', '#health-report', 'Grid health report', 'Reports', 'Grid health report'],
  ['#value', '#value', 'Monthly results', 'Reports', 'Monthly results'],
  ['#drift', '#drift', 'Compare a site', 'Reports', 'Compare a site'],
  ['#chart', '#chart', 'Build a chart', 'Reports', 'Build a chart'],
  ['#visibility', '#visibility', 'Coverage gaps', 'Reports', 'Coverage gaps'],
  ['#ai', '#ai', 'Ask AI', 'Overview', 'Ask AI'],
  ['#automate', '#automate', 'Make a change', 'Make a change', 'Make a change'],
  ['#automate?job=describe', '#automate?job=describe', 'Describe a job', 'Make a change', 'Make a change'],
  ['#automate?job=ip', '#automate?job=ip', 'Reserve an IP', 'Make a change', 'Reserve an IP'],
  ['#automate?job=dns', '#automate?job=dns', 'Add a DNS record', 'Make a change', 'Make a change'],
  ['#automate?job=network', '#automate?job=network', 'Create a network', 'Make a change', 'Create a network'],
  ['#automate?job=branch', '#automate?job=branch', 'Build a site', 'Make a change', 'Make a change'],
  ['#automate?job=demo', '#automate?job=demo', 'Build a demo', 'Demos', 'Build a demo'],
  ['#automate?job=giveback', '#automate?job=giveback', 'Return an IP', 'Make a change', 'Make a change'],
  ['#automate?job=records', '#automate?job=records', 'Edit DNS record', 'Make a change', 'Make a change'],
  ['#automate?job=edit', '#automate?job=edit', 'Create or edit an item', 'Make a change', 'Create or edit an item'],
  ['#automate?job=edit&type=address_block', '#automate?job=edit&type=address_block', 'Create or edit an item', 'Make a change', 'Create or edit an item'],
  ['#selfservice', '#automate?job=ip', 'Reserve an IP', 'Make a change', 'Reserve an IP'],
  ['#selfservice?task=record', '#automate?job=dns', 'Add a DNS record', 'Make a change', 'Make a change'],
  ['#selfservice?task=records', '#automate?job=records', 'Edit DNS record', 'Make a change', 'Make a change'],
  ['#selfservice?task=addresses', '#automate?job=giveback', 'Return an IP', 'Make a change', 'Make a change'],
  ['#provision', '#automate?job=network&more=1', 'Create a network', 'Make a change', 'Create a network'],
  ['#editor', '#automate?job=edit', 'Create or edit an item', 'Make a change', 'Create or edit an item'],
  ['#demo-ready', '#automate?job=demo', 'Build a demo', 'Demos', 'Build a demo'],
  ['#lists', '#lists', 'Block or allow websites', 'Make a change', 'Block or allow websites'],
  ['#protected-names', '#protected-names', 'Check risky names', 'Investigate', 'Check risky names'],
  ['#protected-demo', '#protected-demo', 'Practise with a risky name', 'Demos', 'Practise with a risky name'],
  ['#demo', '#demo', 'Demo server', 'Demos', 'Demo server'],
  ['#demo-data', '#demo-data', 'Regional sites', 'Demos', 'Regional sites'],
  ['#lab', '#lab', 'Build a lab', 'Demos', 'Build a lab'],
];

async function world(page: Page) {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
}

// A browser that has nothing saved and no page open, without a new test for each address.
async function firstVisit(page: Page) {
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('about:blank');
}

async function expectPlace(page: Page, [, to, name, group, line]: Row) {
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(to);
  await expect(page.locator('main h1:visible').first()).toHaveText(name);
  await expect(page).toHaveTitle(`${name} — Bloxsmith`);
  await expect(page.locator('main')).toHaveAccessibleName(`${name} page`);
  const current = page.locator('nav[data-job-rail] [aria-current="page"]');
  await expect(current).toHaveText([line]);
  await expect(page.locator('nav[data-job-rail] .menu-group').filter({ has: page.locator('[aria-current="page"]') }).locator('.menu-group-link')).toHaveText(group);
}

// One test opens up to eight addresses of one menu group, each in its own step.
const PARTS = [...new Set(ROWS.map((row) => row[3]))].flatMap((group) => {
  const rows = ROWS.filter((row) => row[3] === group);
  return Array.from({ length: Math.ceil(rows.length / 8) }, (_, i) => ({ name: i ? `${group}, part ${i + 1}` : group, rows: rows.slice(i * 8, i * 8 + 8) }));
});
for (const { name: part, rows } of PARTS) {
  test(`every address under ${part} opens its page, cold, from an open page and by Back`, async ({ page }) => {
    test.setTimeout(90_000);
    await world(page);
    const writes: string[] = [];
    page.on('request', (r) => { if (!['GET', 'HEAD'].includes(r.method()) && !/\/api\/(assets|chart|cube)/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    for (const [i, row] of rows.entries()) await test.step(`"${row[0]}" is ${row[2]}`, async () => {
      if (i) await firstVisit(page);
      // The report has a switch of its own on each account.
      const report = row[0] === '#health-report';
      if (report) await page.route('**/api/vault/write-target', (r) => r.fulfill({ json: { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: true } }));
      await page.goto(`/${row[0]}`);
      await expectPlace(page, row);
      // From a page that is already open, then away and Back in one press.
      await page.goto('/#incidents');
      await expect(page.locator('main h1').first()).toHaveText('Incidents');
      await page.evaluate((hash) => { location.hash = hash || '#overview'; }, row[0]);
      const here: Row = row[0] ? row : ['', '#overview', row[2], row[3], row[4]];
      await expectPlace(page, here);
      const [away, awayName] = row[0] === '#audit' ? ['#changes', 'Changes by item'] : ['#audit', 'Activity'];
      await page.evaluate((hash) => { location.hash = hash; }, away);
      await expect(page.locator('main h1').first()).toHaveText(awayName);
      await page.goBack();
      await expectPlace(page, here);
      expect(writes, 'opening a page changes nothing').toEqual([]);
      if (report) await page.unroute('**/api/vault/write-target');
    });
  });
}

test('#made?other=1 keeps its own view under Undo a job', async ({ page }) => {
  await world(page);
  await page.goto('/#made?other=1');
  await expect(page.locator('main h1')).toHaveText('Delete another item');
  await expect(page.locator('nav[data-job-rail] [aria-current="page"]')).toHaveText('Undo a job');
  await page.getByRole('link', { name: 'Back to Undo a job' }).click();
  await expect(page.locator('main h1')).toHaveText('Undo a job');
});

test('a search result stays off the menu and keeps its address', async ({ page }) => {
  await world(page);
  for (const hash of ['#dossier?q=printer-02', '#dossier?q=10.0.42.0%2F24', '#dossier?q=corp.example&kind=zone&id=dns%2Fauth_zone%2F1&view=v1']) {
    await page.goto(`/${hash}`);
    await expect(page).toHaveTitle('Search result — Bloxsmith');
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    await expect(page.locator('nav[data-job-rail] [aria-current="page"]')).toHaveCount(0);
  }
});

test('an old address keeps every answer it carried', async ({ page }) => {
  await world(page);
  for (const [from, to] of [
    ['#selfservice?space=s1&subnet=n1&network=10.0.42.0%2F24&reserve=1', '#automate?job=ip&space=s1&subnet=n1&network=10.0.42.0%2F24&reserve=1'],
    ['#provision?space=s1&block=b1', '#automate?job=network&space=s1&block=b1&more=1'],
    ['#selfservice?task=record&zone=corp.example&zone_id=z1&view=v1', '#automate?job=dns&zone=corp.example&zone_id=z1&view=v1'],
    ['#editor?type=subnet&id=n1&q=10.0.42.0', '#automate?job=edit&type=subnet&id=n1&q=10.0.42.0'],
  ]) {
    await page.goto('about:blank');
    await page.goto(`/${from}`);
    expect(await page.evaluate(() => location.hash)).toBe(to);
  }
});

test('Create a network and Build a site have different titles, Help and forms', async ({ page }) => {
  await world(page);
  for (const [job, name, text] of [['network', 'Create a network', 'Make one new network from free space.'], ['branch', 'Build a site', 'Set up an office from a saved site template.']]) {
    await page.goto(`/#automate?job=${job}&step=2`);
    await expect(page.locator('main h1')).toHaveText(name);
    await expect(page.locator('main [data-about-page]')).toHaveAttribute('data-about-page', name);
    await expect(page.locator('main [data-about-page]')).toContainText(text);
    await expect(page.locator(`[data-automate-job="${job}"]`)).toBeVisible();
    await page.getByRole('button', { name: 'Help for this page' }).click();
    const help = page.getByRole('dialog', { name: `Help: ${name}`, exact: true });
    await expect(help).toContainText(text);
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
  }
});

const TYPED = [
  ['daily report', 'Morning review', /#daily$/], ['get an address', 'Reserve an IP', /#automate\?job=ip$/],
  ['get an ip address', 'Reserve an IP', /#automate\?job=ip$/], ['what changed', 'Changes by item', /#changes$/],
  ['editor', 'Create or edit an item', /#automate\?job=edit$/], ['demo server', 'Demo server', /#demo$/],
  ['branch office', 'Build a site', /#automate\?job=branch$/], ['protected names', 'Check risky names', /#protected-names$/],
  ['health check report', 'Grid health report', null], ['compare a site', 'Compare a site', /#drift$/],
] as const;
test('search finds a page by its everyday and its old words, and "provision" offers both jobs', async ({ page }) => {
  test.setTimeout(60_000);
  await world(page);
  await page.goto('/#overview');
  const search = page.getByRole('dialog');
  const type = async (typed: string) => {
    await expect(page.locator('main h1').first()).toHaveText('Overview');
    await page.keyboard.press('ControlOrMeta+k');
    await search.getByRole('combobox').fill(typed);
  };
  for (const [typed, name, to] of TYPED) await test.step(`"${typed}" finds ${name}`, async () => {
    await type(typed);
    const hit = search.getByRole('option', { name, exact: true });
    if (!to) { // Its own switch is off for this account, so search must not offer it.
      await expect(search.getByRole('option').first()).toBeVisible();
      await expect(hit).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(search).toHaveCount(0);
      return;
    }
    await expect(hit).toHaveCount(1);
    await hit.click();
    await expect(page).toHaveURL(to);
    await expect(page.locator('main h1').first()).toHaveText(name);
    await page.evaluate(() => { location.hash = '#overview'; });
  });
  await test.step('"provision" offers the long form, Create a network and Build a site', async () => {
    await type('provision');
    await expect(search.getByRole('option', { name: 'Create a network', exact: true })).toHaveCount(1);
    await expect(search.getByRole('option', { name: 'Build a site', exact: true })).toHaveCount(1);
  });
});

test('Create a network in search opens the guided form, and its Preview posts the network job', async ({ page }) => {
  await world(page);
  const runs: unknown[] = [];
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: 'look-account/-', tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: 'look-account/-', runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: 's1', name: 'Example space' }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: 'b1', address: '10.30.0.0', cidr: 16, space: 's1' }] } }));
  await page.route('**/api/desk/run', (r) => { runs.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, dry_run: true, would_create: { address: '10.30.1.0', cidr: 26 } } }); });
  const streams: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/provision/stream')) streams.push(r.url()); });
  await page.goto('/#overview');
  await expect(page.locator('main h1').first()).toHaveText('Overview');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog');
  await search.getByRole('combobox').fill('make a new network');
  await search.getByRole('option', { name: 'Create a network', exact: true }).click();
  await expect(page).toHaveURL(/#automate\?job=network$/);
  const box = wizard(page);
  await expectStep(box, 1, 'Choose an address block');
  await pickBlock(box, 's1', 'b1');
  await nextStep(box, 3, 'Name the network');
  await nextStep(box, 4, 'Check what will be made');
  await expect.poll(() => runs.length).toBe(1);
  expect(runs[0]).toMatchObject({ job: 'network', dry: true, input: { space: 's1', block_id: 'b1' } });
  expect(streams).toEqual([]);
});

test('a job opened by its address has focus on its title, with no box round it until a key is pressed', async ({ page }) => {
  await world(page);
  // The page reports the ring itself: to the browser, a look from a test counts as a key press.
  await page.addInitScript(() => document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'H2') requestAnimationFrame(() => console.log('ring', getComputedStyle(el).outlineStyle));
  }));
  const said = page.waitForEvent('console', (m) => m.text().startsWith('ring'));
  await page.goto('/#automate?job=network');
  expect((await said).text()).toBe('ring none');
  const title = page.locator('main h2[tabindex="-1"]').first();
  await expect(title).toBeFocused();
  // The next thing the keyboard reaches shows where it is, as everywhere.
  await page.keyboard.press('Tab');
  await expect(title).not.toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none');
});

test('opening Describe a job with the keyboard puts a visible focus ring on the page title', async ({ page }) => {
  await world(page);
  await page.goto('/#automate');
  await page.getByRole('link', { name: 'Describe a job', exact: true }).focus();
  await page.keyboard.press('Enter');
  const title = page.locator('main h1');
  await expect(title).toHaveText('Describe a job');
  await expect(title).toBeFocused();
  expect(await title.evaluate((el) => { const css = getComputedStyle(el); return css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 1; })).toBe(true);
});

test('a first visit opens the group you are in, and the others open with a press', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  for (const name of ['Overview', 'Investigate', 'Make a change', 'History', 'Demos', 'Reports']) {
    await expect(page.getByRole('button', { name: `${name} pages` })).toHaveAttribute('aria-expanded', String(name === 'Overview'));
    await openMenuGroup(page, name);
  }
});

test('Add to a page names the pages as the menu does', async ({ page }) => {
  await world(page);
  await page.goto('/#chart');
  await page.getByRole('button', { name: 'Add to a page', exact: true }).click();
  await expect(page.locator('#chart-save-tab option')).toHaveText(['Overview', 'DNS', 'Security events', 'Networks and DHCP', 'Servers and services']);
});

test('a group switched off and back on keeps its saved choice', async ({ page }) => {
  await world(page);
  let demo = false;
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups: { product: true, health: true, demo } } }));
  await page.addInitScript(() => { if (!localStorage.getItem('bloxsmith.nav.open')) localStorage.setItem('bloxsmith.nav.open', '["demo"]'); });
  await page.goto('/#overview');
  await expect(page.getByRole('button', { name: 'Investigate pages' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Demos pages' })).toHaveCount(0);
  demo = true;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Demos pages' })).toHaveAttribute('aria-expanded', 'true');
});

test('the menu warns where a change can happen', async ({ page }) => {
  await world(page);
  await page.goto('/#made');
  await expect(page.locator('#nav-history')).toContainText('Undo changes your Infoblox');
  await page.goto('/#automate');
  await expect(page.locator('#nav-make-a-change')).toContainText('Changes your Infoblox');
});

// Pictures for the reviewer: LOOK_04A_PICTURES=<folder>.
const PICTURES = process.env.LOOK_04A_PICTURES;
// Colours play no part in whether a name fits, so dark is drawn only for the pictures.
for (const theme of PICTURES ? ['light', 'dark'] : ['light']) for (const [width, height] of [[1440, 900], [1000, 900], [390, 844]]) {
  test(`names fit at ${width}px in ${theme}`, async ({ page }) => {
    await world(page);
    await page.setViewportSize({ width, height });
    await page.addInitScript((mode) => {
      localStorage.setItem('theme', mode);
      localStorage.setItem('bloxsmith.nav.open', '["overview","investigate","make-a-change","history","demos","reports"]');
    }, theme);
    const shot = async (name: string) => { if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}.png` }); };
    for (const [hash, name] of [['overview', 'Overview'], ['network', 'Networks and DHCP'], ['automate?job=branch', 'Build a site'], ['made', 'Undo a job'], ['demo-data', 'Regional sites']]) {
      await page.goto(`/#${hash}`);
      await expect(page.locator('main h1').first()).toHaveText(name);
      await page.waitForTimeout(PICTURES ? 1200 : 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await shot(hash.replace(/\W+/g, '-'));
    }
    if (width === 390) await page.locator('header button[data-menu]').click();
    const menu = page.locator(width === 390 ? 'header [role="menu"]' : 'nav[data-job-rail]');
    for (const line of await menu.locator('a').all()) {
      expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth), await line.innerText()).toBe(true);
    }
    await shot('menu');
    if (PICTURES) {
      await menu.locator('a').last().scrollIntoViewIfNeeded();
      await shot('menu-end');
    }
  });
}
