import type { Page } from '@playwright/test';
import { test, expect, openSideMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, pickBlock, wizard } from './wizard-helpers';

// Every destination has one everyday name, under one of the four parts. Each row
// of this table of addresses, old ones included, opens cold, from an open page and
// by Back, and lands on its page, heading, browser title and place in the side menu.

// [address, address it settles on, heading, part]
type Row = [string, string, string, string];
const ROWS: Row[] = [
  ['', '', 'Overview', 'Dashboard'],
  ['#overview', '#overview', 'Overview', 'Dashboard'],
  ['#home', '#home', 'Overview', 'Dashboard'],
  ['#no-such-page', '#no-such-page', 'Moved', 'Dashboard'],
  ['#daily', '#daily', 'Overview', 'Dashboard'],
  ['#network', '#network', 'Addresses', 'Dashboard'],
  ['#network?minUtil=90&links=1', '#network?minUtil=90&links=1', 'Addresses', 'Dashboard'],
  ['#dns', '#dns', 'DNS', 'Dashboard'],
  ['#assets', '#assets', 'Devices', 'Dashboard'],
  ['#infra', '#infra', 'Servers', 'Dashboard'],
  ['#security', '#security', 'Security', 'Dashboard'],
  ['#incidents', '#incidents', 'Overview', 'Dashboard'],
  ['#ai', '#ai', 'Ask AI', 'Dashboard'],
  ['#changes', '#history', 'History', 'Automation'],
  ['#audit', '#history?view=audit', 'History', 'Automation'],
  ['#made', '#made', 'History', 'Automation'],
  ['#automate', '#automate', 'Make a change', 'Automation'],
  ['#automate?job=describe', '#automate?job=describe', 'Describe a job', 'Automation'],
  ['#automate?job=ip', '#automate?job=ip', 'Reserve an IP', 'Automation'],
  ['#automate?job=dns', '#automate?job=dns', 'Add a DNS record', 'Automation'],
  ['#automate?job=network', '#automate?job=network', 'Create a network', 'Automation'],
  ['#automate?job=giveback', '#automate?job=giveback', 'Return an IP', 'Automation'],
  ['#automate?job=records', '#automate?job=records', 'Edit DNS record', 'Automation'],
  ['#automate?job=edit', '#automate?job=edit', 'Create or edit an item', 'Automation'],
  ['#automate?job=edit&type=address_block', '#automate?job=edit&type=address_block', 'Create or edit an item', 'Automation'],
  ['#selfservice', '#automate?job=ip', 'Reserve an IP', 'Automation'],
  ['#selfservice?task=record', '#automate?job=dns', 'Add a DNS record', 'Automation'],
  ['#selfservice?task=records', '#automate?job=records', 'Edit DNS record', 'Automation'],
  ['#selfservice?task=addresses', '#automate?job=giveback', 'Return an IP', 'Automation'],
  ['#provision', '#automate?job=network&more=1', 'Create a network', 'Automation'],
  ['#editor', '#automate?job=edit', 'Create or edit an item', 'Automation'],
  ['#lists', '#lists', 'Block or allow websites', 'Automation'],
  ['#best-practices', '#best-practices', 'Setup check', 'Reports'],
  ['#health-report', '#health-report', 'Grid health', 'Reports'],
  ['#value', '#value', 'Results', 'Reports'],
  ['#drift', '#drift', 'Compare a site', 'Reports'],
  ['#chart', '#chart', 'Charts', 'Reports'],
  ['#visibility', '#visibility', 'Coverage gaps', 'Reports'],
  ['#protected-names', '#protected-names', 'Risky names', 'Reports'],
  ['#protected-demo', '#protected-demo', 'Practice with a risky name', 'Reports'],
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

// The two lists on Automation share its heading; the browser title names the list.
// Addresses keeps its older name, Networks, in the browser title and its Help.
const TITLE: Record<string, string> = { '#network': 'Networks', '#network?minUtil=90&links=1': 'Networks' };
const HISTORY_TAB: Record<string, string> = { '#history': 'History', '#history?view=audit': 'Audit log', '#made': 'Made in Bloxsmith' };
async function expectPlace(page: Page, [, to, name]: Row) {
  const own = TITLE[to] ?? name;
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(to);
  if (name === 'Moved') {
    await expect(page.locator('main')).toContainText('This page moved.');
    await expect(page.getByRole('link', { name: 'Open Overview' })).toHaveAttribute('href', '#overview');
    return;
  }
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(name);
  await expect(page).toHaveTitle(`${own} — Bloxsmith`);
  await expect(page.locator('main')).toHaveAccessibleName(`${own} page`);
  // History's tabs share its heading and title, so the selected tab is what tells them apart.
  if (HISTORY_TAB[to]) await expect(page.getByRole('tab', { name: HISTORY_TAB[to], exact: true })).toHaveAttribute('aria-selected', 'true');
  const current = page.locator('.calm-side a[aria-current="page"]');
  const id = to.split('?')[0];
  const parent = name === 'Overview' ? '#overview'
    : ['#history', '#made'].includes(id) ? '#history'
    : ['#best-practices', '#health-report', '#value', '#visibility', '#chart'].includes(id) ? '#reports'
    : id === '#protected-demo' ? '#protected-names' : id;
  if (['#automate', '#lists', '#drift'].includes(id)) await expect(current).toHaveCount(0);
  else await expect(current).toHaveAttribute('href', parent);
}

// One test opens up to eight addresses of one part, each in its own step.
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
      // From a page that is already open, then away and Back in one press. Both are
      // pages no row of the table lands on.
      await page.goto('/#dossier');
      await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Search result');
      await page.evaluate((hash) => { location.hash = hash || '#overview'; }, row[0]);
      const here: Row = row[0] ? row : ['', '#overview', row[2], row[3]];
      await expectPlace(page, here);
      await page.evaluate(() => { location.hash = '#dossier'; });
      await expect(page).toHaveTitle('Search result — Bloxsmith');
      await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Search result');
      await page.goBack();
      await expectPlace(page, here);
      expect(writes, 'opening a page changes nothing').toEqual([]);
      if (report) await page.unroute('**/api/vault/write-target');
    });
  });
}

test('#made?other=1 keeps its own view under Automation', async ({ page }) => {
  await world(page);
  await page.goto('/#made?other=1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete any item');
  await expect(page.getByRole('tab', { name: 'Delete any item' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Made in Bloxsmith' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('History');
  await expect(page.getByRole('tab', { name: 'Made in Bloxsmith' })).toHaveAttribute('aria-selected', 'true');
});

test('a search result is under no part and keeps its address', async ({ page }) => {
  await world(page);
  for (const hash of ['#dossier?q=printer-02', '#dossier?q=10.0.42.0%2F24', '#dossier?q=corp.example&kind=zone&id=dns%2Fauth_zone%2F1&view=v1']) {
    await page.goto(`/${hash}`);
    await expect(page).toHaveTitle('Search result — Bloxsmith');
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    await expect(page.locator('.calm-side .menu > a')).toHaveCount(6);
    await expect(page.locator('.calm-top [aria-current], .calm-side [aria-current]')).toHaveCount(0);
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

// A job's own words find the page that holds the row it starts from: Addresses,
// which keeps its older name, Networks, in search and in the browser title.
const TYPED = [
  ['daily report', 'Morning review', /#daily$/], ['get an address', 'Networks', /#network$/],
  ['get an ip address', 'Networks', /#network$/], ['Reserve an IP', 'Networks', /#network$/], ['what changed', 'History', /#history$/],
  ['provision', 'Networks', /#network$/], ['Create a network', 'Networks', /#network$/],
  ['protected names', 'Risky names', /#protected-names$/],
  ['health check report', 'Grid health', null], ['compare a site', 'Compare a site', /#drift$/],
] as const;
const FORMS = ['Reserve an IP', 'Create a network', 'Create or edit an item'];
test('search finds a page by its everyday and its old words, and never offers a job form', async ({ page }) => {
  test.setTimeout(60_000);
  await world(page);
  await page.goto('/#overview');
  const search = page.getByRole('dialog');
  const type = async (typed: string) => {
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Overview');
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
    for (const form of FORMS) await expect(search.getByRole('option', { name: form, exact: true })).toHaveCount(0);
    await hit.click();
    await expect(page).toHaveURL(to);
    await expect(page).toHaveTitle(`${name === "Morning review" ? "Overview" : name} — Bloxsmith`);
    await page.evaluate(() => { location.hash = '#overview'; });
  });
  // An item is edited from its own page, so the item form's words find no page: the one row asks the AI.
  for (const typed of ['editor', 'Create or edit an item']) await test.step(`"${typed}" offers no form`, async () => {
    await type(typed);
    await expect(search.getByRole('option')).toHaveCount(1);
    await expect(search.getByRole('option')).toContainText('Ask the AI');
    await page.keyboard.press('Enter');
    // Ask AI takes the question out of the address once it is waiting in the box.
    await expect(page).toHaveURL(/#ai(\?q=.*)?$/);
    await expect(page.getByRole('textbox', { name: 'Ask a question or describe a job' })).toHaveValue(typed);
    await page.evaluate(() => { location.hash = '#overview'; });
  });
});

test('"make a new network" in search opens Addresses, where Add network opens the guided form, and its Preview posts the network job', async ({ page }) => {
  await world(page);
  const runs: unknown[] = [];
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: 'look-account/-', tenants: [] } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: 'look-account/-', runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: 's1', name: 'Example space' }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: 'b1', address: '10.30.0.0', cidr: 16, space: 's1' }] } }));
  await page.route('**/api/desk/run', (r) => { runs.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, dry_run: true, would_create: { address: '10.30.1.0', cidr: 26 } } }); });
  const streams: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/provision/stream')) streams.push(r.url()); });
  // Search opens pages, not job forms: the old words open Addresses, and the form is reached from its list.
  await page.goto('/#overview');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Overview');
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog');
  await search.getByRole('combobox').fill('make a new network');
  await expect(search.getByRole('option', { name: 'Create a network', exact: true })).toHaveCount(0);
  await expect(search.getByRole('option').first()).toHaveText('Networks');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#network$/);
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Addresses');
  await page.getByRole('link', { name: 'Add network', exact: true }).click();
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
  await page.goto('/#automate?job=records');
  await page.locator('[data-automate-job="records"]:visible').waitFor();
  await page.keyboard.press('Tab');
  await page.evaluate(() => { location.hash = '#automate?job=describe'; });
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Describe a job');
  await expect(title).toBeFocused();
  expect(await title.evaluate((el) => { const css = getComputedStyle(el); return css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 1; })).toBe(true);
});

test('Add to a page names the pages as the menu does', async ({ page }) => {
  await world(page);
  await page.goto('/#chart');
  await page.getByRole('button', { name: 'Add to a page', exact: true }).click();
  await expect(page.locator('#chart-save-tab option')).toHaveText(['Overview', 'DNS', 'Security', 'Networks', 'Servers']);
});

// Pictures for the reviewer: LOOK_04A_PICTURES=<folder>.
const PICTURES = process.env.LOOK_04A_PICTURES;
for (const theme of ['light', 'dark']) for (const [width, height] of [[1440, 900], [1024, 900]]) {
  test(`names fit at ${width}px in ${theme}`, async ({ page }) => {
    await world(page);
    await page.setViewportSize({ width, height });
    await page.addInitScript((mode) => localStorage.setItem('theme', mode), theme);
    const shot = async (name: string) => { if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}.png` }); };
    for (const [hash, name] of [['overview', 'Overview'], ['network', 'Addresses'], ['made', 'History'], ['value', 'Results']]) {
      await page.goto(`/#${hash}`);
      await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(name);
      await page.waitForTimeout(PICTURES ? 1200 : 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await openSideMore(page);
      for (const line of await page.locator('.calm-side a').all()) {
        expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getClientRects().length === 1), await line.innerText()).toBe(true);
      }
      await shot(hash.replace(/\W+/g, '-'));
    }
  });
}
