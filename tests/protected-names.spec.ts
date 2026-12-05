import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const scopeRows = [
  { row: 2, name: 'wpad', risk: 'Critical', category: 'Auto-discovery & proxy', usedBy: 'WPAD proxy discovery', next_steps: 'Confirm ownership, then review protection.', scope: { id: 'grid-1', platform: 'nios', grid: 'Boston', view: 'Internal', zone: 'corp.example' }, records: { status: 'found', items: [{ name: 'wpad.corp.example', type: 'A' }] }, policy: { status: 'unchecked' }, rpz: { status: 'unchecked' } },
  { row: 2, name: 'wpad', risk: 'Critical', category: 'Auto-discovery & proxy', usedBy: 'WPAD proxy discovery', next_steps: 'Review the policy and client scope.', scope: { id: 'uddi-1', platform: 'uddi', view: 'Production', zone: 'corp.example' }, records: { status: 'none' }, policy: { status: 'found', items: [{ name: 'Protected names', action: 'block' }] }, rpz: { status: 'unchecked' } },
];

async function prepare(page) {
  await installBaselineWorld(page);
  const requests: { url: string; method: string }[] = [];
  await page.route('**/api/protected-names/comparison**', async route => {
    const request = route.request();
    requests.push({ url: request.url(), method: request.method() });
    await route.fulfill(json({ ok: true, checked_at: '2026-12-05T12:00:00Z', workbook_rows: 213, distinct_names: 208, errors: [], rows: scopeRows }));
  });
  return requests;
}

test('production search checks the selected name across NIOS and Universal DDI without writes', async ({ page }) => {
  const requests = await prepare(page);
  await page.goto('/#protected-names');
  const screen = page.getByRole('region', { name: 'Production DNS comparison' });
  await expect(page.locator('.pn-screen h1')).toHaveText('Protected names');
  await expect(screen.getByRole('table', { name: 'Protected names by Portal scope' })).toContainText('NIOS Grid: Boston');
  await expect(screen.getByRole('table', { name: 'Protected names by Portal scope' })).toContainText('Universal DDI');
  await screen.getByLabel('Name or service').fill('wpad');
  await screen.getByRole('button', { name: 'Check selected names' }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(new URL(requests[1].url).searchParams.get('name')).toBe('wpad');
  expect(requests.every(request => request.method === 'GET')).toBe(true);
  await expect(screen.getByRole('table', { name: 'Protected names by Portal scope' })).toContainText('Confirm ownership');
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
});

test('production search reports unreadable scopes instead of showing a clean result', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/protected-names/comparison**', route => route.fulfill(json({
    ok: true, checked_at: '', workbook_rows: 213, distinct_names: 208,
    errors: ['The selected Portal account has no readable DNS scopes.'], rows: [],
  })));
  await page.goto('/#protected-names');
  await expect(page.getByRole('alert')).toContainText('Could not check everything');
  await expect(page.getByRole('alert')).toContainText('This is not a clean result');
  await expect(page.getByRole('table', { name: 'Protected names by Portal scope' })).toHaveCount(0);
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
  await expect(page.locator('.pn-screen h1').first()).toHaveText('Demo sandbox');
  await expect(page.locator('.pn-note')).toContainText('Uses sample objects only');
  await expect(page.getByText('Showing sample data.')).toBeVisible();
  await page.getByRole('button', { name: 'Create sample conflict' }).click();
  await expect(page.locator('.pn-groups')).toContainText('Sample device, 192.0.2.66');
  await expect(page.getByRole('status')).toContainText('Sample device planted');
  await page.getByRole('combobox', { name: 'Policy' }).selectOption('7');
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
});

for (const width of [1280, 390]) {
  test(`production comparison fits ${width}px without sideways page scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await prepare(page);
    await page.goto('/#protected-names');
    await expect(page.getByRole('region', { name: 'Production DNS comparison' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
