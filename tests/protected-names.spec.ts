import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { themeColour } from './theme-helpers';
import { installBaselineWorld } from './page-fixtures';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const place = (id: string, over = {}) => ({ id, platform: 'nios', grid: 'Boston', view: 'Internal', zone: 'corp.example', type: 'A', value: '10.1.2.3', ...over });
const entry = (name: string, risk: string, status: string, places: unknown[] = []) => ({ name, rows: [{ wpad: 2, proxy: 4, autodiscover: 5 }[name] ?? 20], risk, usedBy: `${name} is looked up by devices`, mitigation: 'A + B + E', policy: { status: 'unchecked' }, records: { status, places } });
const dns = {
  ok: true, checked_at: '2026-12-05T12:00:00Z', workbook_rows: 213, distinct_names: 211, zones_checked: 1466, reverse_zones: 12, errors: [], grids: ['Boston'], wildcards: [],
  names: [
    entry('wpad', 'Critical', 'found', [place('r1'), place('r2', { platform: 'uddi', grid: '', view: 'default' })]),
    entry('proxy', 'High', 'found', Array.from({ length: 60 }, (_, i) => place(`p${i}`, { zone: `z${i}.example` }))),
    entry('autodiscover', 'Critical', 'found', [place('a1')]),
    entry('isatap', 'Critical', 'none'),
    entry('CAA records', 'High', 'not_checked'),
  ],
};
const dhcp = { ok: true, errors: [], names: { wpad: [{ where: 'DHCP subnet 10.1.5.0/24', code: 252, value: 'http://10.1.2.3/wpad.dat', platform: 'uddi', grid: '' }] } };

async function prepare(page, dhcpBody: unknown = dhcp) {
  await installBaselineWorld(page);
  await page.route('**/api/lists/never-add', r => r.fulfill(json({ ok: true, tenant: 'lab/-', sites: [] })));
  const requests: { path: string; method: string }[] = [];
  await page.route('**/api/protected-names/comparison**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname + new URL(request.url()).search;
    requests.push({ path, method: request.method() });
    await route.fulfill(json(path.includes('/dhcp') ? dhcpBody : dns));
  });
  return requests;
}

test('one row per name with its detail beside it, opened by keyboard, with search and no re-read', async ({ page }) => {
  const requests = await prepare(page);
  await page.goto('/#protected-names');
  const screen = page.getByRole('region', { name: 'Risky names on this account' });
  const lines = screen.locator('.ev-row');
  const detail = screen.locator('.ev-detail');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText('Option 252 on 1 network');
  await expect(lines.nth(1)).toContainText('autodiscover');
  // One table at a time: the picked name's.
  await expect(screen.locator('table')).toHaveCount(1);
  await lines.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(detail.getByRole('heading', { name: 'autodiscover' })).toBeFocused();
  await lines.nth(0).focus();
  await page.keyboard.press('Space');
  await expect(detail).toContainText('NIOS Grid Boston, view Internal');
  await expect(detail).toContainText('http://10.1.2.3/wpad.dat');
  await lines.nth(2).click();
  await expect(detail.locator('tbody tr')).toHaveCount(50);
  await screen.getByRole('button', { name: 'Show all 60' }).click();
  await expect(detail.locator('tbody tr')).toHaveCount(60);
  await screen.getByLabel('Search names').fill('isatap');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText('Not found');
  await screen.getByLabel('Search names').fill('');
  await pickOption(screen.getByLabel('DNS system'), 'uddi');
  await expect(lines).toHaveCount(1);
  await screen.getByLabel('Only names found').uncheck();
  await expect(lines).toHaveCount(5);
  await expect(lines.filter({ hasText: 'CAA records' })).toContainText('Not checked by this screen');
  expect(requests.map(r => r.path)).toEqual(['/api/protected-names/comparison', '/api/protected-names/comparison/dhcp']);
  await screen.getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => requests.length).toBe(4);
  expect(requests[3].path).toBe('/api/protected-names/comparison/dhcp?fresh=1');
  expect(requests.every(r => r.method === 'GET')).toBe(true);
});

test('a failed DHCP read says could not check and never counts as clear', async ({ page }) => {
  await prepare(page, { ok: false, errors: ['Could not read the DHCP subnet list'], names: {} });
  await page.goto('/#protected-names');
  await expect(page.getByRole('alert')).toContainText('Could not check everything');
  const screen = page.getByRole('region', { name: 'Risky names on this account' });
  await expect(screen).toContainText('0 clear');
  await expect(screen.locator('.ev-row').filter({ hasText: 'isatap' })).toContainText('Could not check');
});

test('the separate demo sandbox only sends sample actions to its demo endpoint', async ({ page }) => {
  await installBaselineWorld(page);
  const calls: { url: string; method: string; body?: unknown }[] = [];
  let planted = false;
  let applied = false;
  const demoReport = () => ({ ok: true, checked_at: '2026-12-05T12:00:00Z', own_domains: ['sample.test'], errors: [],
    tiles: { in_use: planted && !applied ? 1 : 0, open: planted ? 0 : 1, blocked: applied ? 1 : 0, unchecked: 0 }, listed_not_tested: 0,
    groups: [{ key: 'sample', title: 'Sample names', default: true, rows: [{ name: 'wpad.sample.test', label: 'wpad', zone: 'sample.test', view: 'Sample', holder: planted ? 'Sample device, 192.0.2.66' : '', state: applied ? 'blocked' : planted ? 'in_use' : 'open', suggested: 'Review proxy discovery', can_block: true, preticked: true }] }],
    policies: [{ id: 7, name: 'Sample policy', is_default: false }], applied: applied ? { at: '2026-12-05T12:01:00Z', policy: 'Sample policy', list: 'Bloxsmith protected names', names: ['wpad.sample.test'] } : null });
  await page.route('**/api/protected-names**', async route => {
    const request = route.request();
    calls.push({ url: request.url(), method: request.method(), body: request.method() === 'GET' ? undefined : request.postDataJSON() });
    if (request.method() === 'GET') return route.fulfill(json(demoReport()));
    const url = new URL(request.url());
    const body = request.postDataJSON();
    if (url.pathname.endsWith('/demo')) planted = body.action === 'plant';
    if (url.pathname.endsWith('/preview')) return route.fulfill(json({ ok: true, fingerprint: 'sample-preview', names: body.names, dropped: [], list: { name: 'Bloxsmith protected names', new: true }, policy: { id: 7, name: 'Sample policy', before: [{ type: 'custom_list', data: 'Sample allow', action: 'action_allow' }], after: [{ type: 'custom_list', data: 'Bloxsmith protected names', action: 'action_block' }, { type: 'custom_list', data: 'Sample allow', action: 'action_allow' }] }, warnings: ['Review the sample rule order.'] }));
    if (url.pathname.endsWith('/apply')) { applied = true; return route.fulfill(json({ ok: true, outcome: 'verified', test_lookup: 'blocked' })); }
    if (url.pathname.endsWith('/undo')) {
      if (body.dry) return route.fulfill(json({ ok: true, fingerprint: 'sample-undo', changes: ['Remove the sample rule.', 'Remove the sample list.'] }));
      applied = false;
      return route.fulfill(json({ ok: true, outcome: 'undone', changes: ['Sample rule removed.', 'Sample list removed.'] }));
    }
    return route.fulfill(json({ ok: true }));
  });
  await page.goto('/#protected-demo');
  await expect(page.locator('.pn-screen h1').first()).toHaveText('Practice with a risky name');
  await expect(page.locator('.pn-note')).toContainText('Uses sample objects only');
  await expect(page.getByText('Showing sample data.')).toBeVisible();
  await page.getByRole('button', { name: 'Create sample conflict' }).click();
  await expect(page.locator('.pn-groups')).toContainText('Sample device, 192.0.2.66');
  await expect(page.getByRole('status')).toContainText('Sample device planted');
  const picked = page.locator('.pn-groups tr').filter({ has: page.locator('input:checked') }).first();
  await expect(picked).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
    await expect(picked.locator('td').first()).toHaveCSS('background-color', await themeColour(page, '--color-pick-bg'));
  }
  await pickOption(page.getByRole('combobox', { name: 'Policy' }), '7');
  await page.getByRole('button', { name: 'Preview demo policy' }).click();
  await expect(page.getByRole('region', { name: 'Preview changes' })).toContainText('Review the sample rule order.');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sample lookup: blocked.' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Preview undo' })).toContainText('Remove the sample rule.');
  await page.getByRole('button', { name: 'Undo these changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  const writes = calls.filter(call => call.method !== 'GET');
  expect(writes.map(call => new URL(call.url).pathname)).toEqual([
    '/api/protected-names/demo', '/api/protected-names/preview', '/api/protected-names/apply',
    '/api/protected-names/undo', '/api/protected-names/undo',
  ]);
  expect(writes.every(call => (call.body as { demo?: boolean }).demo === true)).toBe(true);
  expect(writes[0].body).toEqual({ action: 'plant', demo: true });
  expect(writes[3].body).toMatchObject({ demo: true, dry: true });
  expect(writes[4].body).toMatchObject({ demo: true, dry: false, fingerprint: 'sample-undo' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.pn-print')).toBeVisible();
    await expect(page.locator('.pn-print')).toHaveCSS('color', 'rgb(23, 23, 23)');
    await expect(page.locator('.pn-print p').first()).toHaveCSS('color', 'rgb(77, 77, 77)');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  }
});

for (const width of [1440]) {
  test(`production comparison fits ${width}px without sideways page scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 400 ? 900 : 844 });
    await prepare(page);
    await page.goto('/#protected-names');
    await page.locator('.pn-compare .ev-row').filter({ hasText: 'wpad' }).click();
    await expect(page.getByRole('region', { name: 'wpad details' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

for (const theme of ['light', 'dark']) test(`DNS system field has the house field edge in ${theme}`, async ({ page }) => {
  await prepare(page);
  await page.goto('/#protected-names');
  await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
  await expect(page.getByLabel('DNS system')).toHaveCSS('border-color', theme === 'light' ? 'rgb(125, 125, 125)' : 'rgb(143, 143, 143)');
});

test('Risky names adds and removes a name on this account and remembers each change', async ({ page }) => {
  await prepare(page);
  // Only suite.sh runs a disposable server with an isolated list. Other runs
  // use a local fixture so this test never edits a user's safety list.
  const isolated = process.env.VAULT_DIR === '/tmp/state' && process.env.INFOBLOX_API_KEY === 'e2e-no-upstream'
    && process.env.NOC_BASE === 'http://localhost:8091';
  let sites: string[] = [];
  const edits: { tenant: string; action: string; site: string }[] = [];
  await page.route('**/api/lists/never-add', async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      edits.push(body);
      sites = body.action === 'add' ? [...sites, body.site] : sites.filter(s => s !== body.site);
    }
    if (isolated) return route.continue();
    await route.fulfill(json({ ok: true, tenant: 'lab/-', sites }));
  });
  await page.goto('/#protected-names');
  const list = page.getByRole('region', { name: 'Never-add list' });
  await list.getByLabel('Domain name').fill('keep.example.com');
  await list.getByRole('button', { name: 'Add name' }).click();
  const remove = list.getByRole('button', { name: 'Remove keep.example.com' });
  await expect(remove).toBeVisible();
  await page.reload();
  await remove.click();
  await expect(list).toContainText('No names on this list.');
  await page.reload();
  await expect(list).toContainText('No names on this list.');
  expect(edits[0].tenant).toBeTruthy();
  expect(edits).toEqual(['add', 'remove'].map(action => ({ action, site: 'keep.example.com', tenant: edits[0].tenant })));
});

// UX round 3, item 8: a bare Critical on a real autodiscover record read as an incident.
test('a risk level says it is the cost if the name is misdirected, in the list and the details', async ({ page }) => {
  await prepare(page);
  await page.goto('/#protected-names');
  const screen = page.getByRole('region', { name: 'Risky names on this account' });
  const line = screen.locator('.ev-row').filter({ hasText: 'autodiscover' });
  await expect(line).toContainText('Critical if misdirected');
  await line.click();
  await expect(screen.locator('.ev-detail')).toContainText('Critical if misdirected');
  await expect(screen.locator('.ev-row').filter({ hasText: 'proxy' })).toContainText('High if misdirected');
});
