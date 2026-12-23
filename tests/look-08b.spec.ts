import { test, expect, openSettings } from './fixtures';
import type { Locator, Page, Route } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// The setup checklist, Compare a site and Build a chart in the step-by-step
// layout. Every account, answer and chart here is made up.

test.use({ timezoneId: 'America/New_York', locale: 'en-US' });
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const A = 'baseline-tenant/-', B = 'baseline-tenant/second';
const step = (page: Page, text: string) => expect(page.locator('[data-wizard]:visible .wizard-count strong')).toHaveText(text, { timeout: 20_000 });
const foot = (page: Page) => page.locator('[data-wizard]:visible .wizard-nav');
const back = (page: Page) => foot(page).getByRole('button', { name: 'Back', exact: true });
const noSideways = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
/** The header hears that another tab moved Bloxsmith to the second account. */
async function switchAccount(page: Page) {
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: B, label: 'Second account', writable: false }));
  const moved = page.evaluate(() => new Promise<void>((done) => addEventListener('bx:tenant-changed', () => setTimeout(done, 100), { once: true })));
  await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await moved;
}

// ---------- Compare a site ----------
const MIXED = { found: true, site: 'dal-1', drifted: true, subnet_count: 3, summary: { total: 9, errors: 7, warnings: 2 }, drifts: [
  ...Array.from({ length: 7 }, (_, i) => ({ category: 'subnets', severity: 'error', message: `Network 'n${i}' is missing` })),
  { category: 'subnets', severity: 'warning', message: "Network 'old' exists in API but is not in the template" },
  { category: 'tags', severity: 'warning', message: "Tag 'Env' on network 'voice': expected 'prod', live value is 'dev'" },
] };
async function compare(page: Page, reply: (r: Route) => unknown = (r) => json(r, MIXED)) {
  await installBaselineWorld(page);
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: A, label: 'First account', writable: false }));
  await page.route('**/api/templates*', (r) => json(r, [{ name: 'site-a', type: 'site' }, { name: 'site-b', type: 'site' }]));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: 's1', name: 'Default' }] }));
  await page.route('**/api/drift/check', (r) => { sent.push(r.request().postDataJSON()); return reply(r); });
  await page.goto('/#drift');
  await step(page, '1 of 2');
  return sent;
}
const template = (page: Page) => page.getByRole('combobox', { name: 'Template', exact: true });
const go = (page: Page) => foot(page).getByRole('button', { name: 'Compare', exact: true });
const answer = (page: Page) => page.locator('[data-drift-result]');

test('4, 9: Compare sends one read per press and lists every difference with its counts', async ({ page }) => {
  const sent = await compare(page);
  await expect(go(page)).toBeDisabled();
  await expect(page.locator('#drift-needs')).toHaveText('To compare, pick a template.');
  await pickOption(template(page), 'site-a');
  await go(page).click();
  await step(page, '2 of 2');
  expect(sent).toEqual([{ template: 'site-a' }]);
  await expect(answer(page)).toContainText("site-a, compared with the template's own IP space");
  await expect(answer(page)).toContainText('9 differences');
  await expect(answer(page).locator('[data-drift-count]')).toHaveText(['7 missing, 1 extra', '1 changed']);
  // Compare again stays in sight above a long list.
  await expect(answer(page).getByRole('button', { name: 'Compare again' })).toBeInViewport();
  await answer(page).getByRole('button', { name: '+2 more' }).click();
  for (const d of MIXED.drifts) await expect(answer(page).getByText(d.message, { exact: true })).toBeVisible();
  await back(page).click();
  await step(page, '1 of 2');
  await pickOption(page.getByRole('combobox', { name: 'IP space (optional)' }), 'Default');
  await go(page).click();
  await expect(answer(page)).toContainText('compared with the IP space Default');
  await answer(page).getByRole('button', { name: 'Compare again' }).click();
  await expect.poll(() => sent).toEqual([{ template: 'site-a' }, { template: 'site-a', ip_space: 'Default' }, { template: 'site-a', ip_space: 'Default' }]);
});

test('4: an empty answer, a list, no differences or a refusal is never read as a match or as no site', async ({ page }) => {
  let reply: [unknown, number] = [{}, 200];
  await compare(page, (r) => json(r, ...reply));
  await pickOption(template(page), 'site-a');
  for (const [what, status, body] of [['an empty answer', 200, {}], ['a refusal', 502, { error: 'the IP space could not be read' }], ['a list', 200, []], ['no list of differences', 200, { found: true, drifted: true }]] as const) await test.step(what, async () => {
    reply = [body, status];
    await go(page).click();
    await expect(answer(page).getByRole('alert')).toContainText(status === 200 ? 'The answer could not be read' : 'the IP space could not be read');
    await expect(answer(page)).not.toContainText(/Matches the template|No site in Infoblox|No differences/);
    await back(page).click();
    await step(page, '1 of 2');
  });
});

test('3: Back, and the browser\'s Back, drop a comparison still on its way', async ({ page }) => {
  const late: Route[] = [];
  await compare(page, (r) => void late.push(r));
  for (const way of ['button', 'browser']) {
    await pickOption(template(page), 'site-a');
    await go(page).click();
    await step(page, '2 of 2');
    await expect(answer(page)).toContainText('Comparing…');
    if (way === 'button') await back(page).click(); else await page.goBack();
    await step(page, '1 of 2');
    await json(late.pop()!, MIXED);
    await page.waitForTimeout(200);
    await step(page, '1 of 2');
    await expect(page.getByText('9 differences')).toHaveCount(0);
  }
});

test('3: another Infoblox account drops the answer and the IP space of the one before', async ({ page }) => {
  await compare(page);
  await pickOption(template(page), 'site-a');
  await pickOption(page.getByRole('combobox', { name: 'IP space (optional)' }), 'Default');
  await go(page).click();
  await expect(answer(page)).toContainText('9 differences');
  await switchAccount(page);
  await step(page, '1 of 2');
  await expect(page.getByText('9 differences')).toHaveCount(0);
  await expect(page.locator('[data-drift-form]')).not.toContainText('Default');
});

// ---------- Build a chart ----------
const ROWS = [{ 'DnsActivityV1.device_name': 'ws-014.lab', 'DnsActivityV1.device_ip': '10.20.0.24', 'DnsActivityV1.total_query_count': '48211' }];
const CHART = { status: 'ok', query: { measures: ['DnsActivityV1.total_query_count'] }, rows: ROWS };
type Views = Map<string, Record<string, unknown>>;
/** A made-up store of saved views. `refuse` answers instead of it when it returns true. */
async function charts(page: Page, views: Views = new Map(), refuse: (r: Route, name: string) => unknown = () => false) {
  await installBaselineWorld(page);
  const posts: Record<string, any>[] = [];
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: A, label: 'First account', writable: false }));
  await page.route('**/api/chart?*', (r) => json(r, CHART));
  await page.route(/\/api\/views(\/|$|\?)/, async (r) => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.split('/views')[1].slice(1));
    const body = r.request().method() === 'POST' ? r.request().postDataJSON() : null;
    if (body) posts.push(body);
    if (await refuse(r, body?.name ?? name)) return;
    if (body) { views.set(body.name, body); return json(r, { ok: true }); }
    if (!name) return json(r, { views: [...views.keys()].map((n) => ({ name: n })) });
    return views.has(name) ? json(r, views.get(name)) : json(r, { error: 'not found' }, 404);
  });
  return posts;
}
const next = (page: Page, name: string | RegExp) => foot(page).locator('.wizard-next').getByRole('button', { name, exact: typeof name === 'string' });
const chartHeading = (page: Page) => page.locator('[data-chart-result] h2');

test('6, 12: a chart goes through three steps, keeps its choices in the address, and is saved once', async ({ page }) => {
  const posts = await charts(page);
  await page.goto('/#chart');
  await step(page, '1 of 3');
  await pickOption(page.getByLabel('When'), { label: 'Last 30 days' });
  await next(page, 'Add to a page').click();
  await step(page, '2 of 3');
  await expect(page).toHaveURL(/#chart\?count=dns&split=device&window=30d&over=none&top=10&step=2$/);
  await expect(page.locator('[data-chart-review] h3')).toHaveText('Top 10 devices by DNS queries, last 30 days');
  // Back, the browser's Back and a reload all keep the choices.
  await page.goBack();
  await step(page, '1 of 3');
  await expect(chartHeading(page)).toHaveText('Top 10 devices by DNS queries, last 30 days');
  await page.goForward();
  await step(page, '2 of 3');
  await page.reload();
  await step(page, '2 of 3');
  await page.getByLabel('Name on the page').fill('');
  await expect(next(page, 'Add')).toBeDisabled();
  await expect(foot(page)).toContainText('To save it, give the chart a name.');
  await page.getByLabel('Name on the page').fill('Busy devices');
  await page.getByLabel('Name on the page').press('Enter');
  expect(posts).toEqual([]);
  await next(page, 'Add').click();
  await step(page, '3 of 3');
  await expect(page.getByRole('status').filter({ hasText: 'Added to Overview.' })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].chart).toEqual({ v: 1, title: 'Busy devices', tab: 'overview', picks: { count: 'dns', split: 'device', window: '30d', over: 'none', top: 10 } });
  // A reload after the save starts at the choices and saves nothing by itself.
  await page.reload();
  await step(page, '1 of 3');
  expect(posts).toHaveLength(1);
  await expect(chartHeading(page)).toHaveText('Top 10 devices by DNS queries, last 30 days');
});

test('6: Build another chart starts again, and its save is a chart of its own', async ({ page }) => {
  const posts = await charts(page);
  await page.goto('/#chart');
  for (const n of [1, 2]) {
    await next(page, 'Add to a page').click();
    await next(page, 'Add').click();
    await step(page, '3 of 3');
    expect(posts).toHaveLength(n);
    if (n === 1) { await foot(page).getByRole('button', { name: 'Build another chart' }).click(); await step(page, '1 of 3'); }
  }
  expect(posts[0].name).not.toBe(posts[1].name);
});

test('2: a save with no answer is uncertain, and the next try, also after a reload, writes the same chart', async ({ page }) => {
  let lost = 2;
  const posts = await charts(page, new Map(), (r) => r.request().method() === 'POST' && lost-- > 0 && r.abort('connectionreset').then(() => true));
  await page.goto('/#chart');
  await next(page, 'Add to a page').click();
  await next(page, 'Add').click();
  await expect(page.getByRole('alert')).toContainText('this may or may not have happened');
  await step(page, '2 of 3');
  await next(page, 'Add').click();
  await expect.poll(() => posts.length).toBe(2);
  await page.reload();
  await step(page, '2 of 3');
  await next(page, 'Add').click();
  await step(page, '3 of 3');
  expect(new Set(posts.map((p) => p.name)).size).toBe(1);
});

const REPLACE = '/#chart?count=dns&split=device&window=7d&over=none&top=10&replace=dns-query-volume-7d';
const ARRANGED = { name: '__layout_dns', order: ['dns-zones'], layout: { version: 1, spans: { 'dns-zones': 3 }, hidden: ['dns-rpz'] } };
test('2: a page whose arrangement cannot be read is never written over', async ({ page }) => {
  let down = true;
  const views: Views = new Map([['__layout_dns', ARRANGED]]);
  const posts = await charts(page, views, (r, name) => down && r.request().method() === 'GET' && name === '__layout_dns' && json(r, { error: 'x' }, 500).then(() => true));
  await page.goto(REPLACE);
  await next(page, 'Check and replace').click();
  await next(page, 'Replace').click();
  await expect(page.getByRole('alert')).toContainText('The new chart is saved, but the original panel may still be there too.');
  expect(posts.map((p) => p.name.slice(0, 8))).toEqual(['__chart_']);
  expect(views.get('__layout_dns')).toEqual(ARRANGED);
  down = false;
  await next(page, 'Replace').click();
  await expect(page.getByRole('status').filter({ hasText: 'Replaced on DNS.' })).toBeVisible();
  expect(posts[1].name).toBe(posts[0].name);
  expect(views.get('__layout_dns')).toMatchObject({ order: ['dns-zones'], layout: { spans: { 'dns-zones': 3 }, hidden: ['dns-rpz', 'dns-query-volume-7d'] } });
});

const SAVED = { name: '__chart_k3x9q2m7ab12', chart: { v: 1, title: 'Top devices', tab: 'infra', picks: { count: 'dns', split: 'device', window: '7d', over: 'none', top: 10 } } };
test('6: a saved chart that cannot be read is not offered as a new one', async ({ page }) => {
  let down = true;
  const posts = await charts(page, new Map([[SAVED.name, SAVED]]), (r, name) => down && name === SAVED.name && json(r, { error: 'x' }, 500).then(() => true));
  await page.goto('/#chart?count=dns&split=device&window=7d&over=none&top=10&saved=k3x9q2m7ab12');
  await expect(page.getByRole('alert')).toContainText('The saved chart could not be read');
  await expect(next(page, /./)).toBeDisabled();
  await expect(page.getByText('no longer there')).toHaveCount(0);
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await next(page, 'Check and save').click();
  await next(page, 'Save changes to Top devices').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toEqual(SAVED);
});

test('6: a saved chart that is gone can be added anew', async ({ page }) => {
  await charts(page);
  await page.goto('/#chart?count=dns&split=device&window=7d&over=none&top=10&saved=k3x9q2m7ab12');
  await next(page, 'Add to a page').click();
  await expect(page.getByText('That saved chart is no longer there, so this adds a new one.')).toBeVisible();
  await expect(next(page, 'Add')).toBeEnabled();
});

test('3: a chart still being drawn, or that failed, cannot be saved', async ({ page }) => {
  await charts(page);
  const late: Route[] = [];
  let hold = false;
  await page.route('**/api/chart?*', (r) => (hold ? void late.push(r) : r.fallback()));
  await page.goto('/#chart');
  await expect(next(page, 'Add to a page')).toBeEnabled();
  hold = true;
  await pickOption(page.getByLabel('When'), { label: 'Last 30 days' });
  await expect(next(page, 'Add to a page')).toBeDisabled();
  await expect(foot(page)).toContainText('Drawing the chart…');
  await expect(page.getByRole('button', { name: /as CSV/ })).toHaveCount(0);
  await json(late[0], { status: 'error', reason: 'down', query: null, rows: [] });
  await expect(foot(page)).toContainText('This chart could not be drawn, so there is nothing to save.');
  await expect(next(page, 'Add to a page')).toBeDisabled();
});

// ---------- A saved chart's link and another chart's form ----------
const DOMAINS = { name: '__chart_k3x9q2m7ab12', chart: { v: 1, title: 'Top domains', tab: 'infra', picks: { count: 'dns', split: 'domain', window: '30d', over: 'none', top: 10 } } };
const DOMAINS_LINK = 'chart?count=dns&split=domain&window=30d&over=none&top=10&saved=k3x9q2m7ab12';
const follow = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test('back to a saved chart after Build a chart in the menu shows and saves that chart, not the default one', async ({ page }) => {
  const posts = await charts(page, new Map([[DOMAINS.name, DOMAINS]]));
  await page.goto(`/#${DOMAINS_LINK}`);
  await next(page, 'Check and save').click();
  await expect(next(page, 'Save changes to Top domains')).toBeEnabled();
  const menu = page.locator('a[href="#chart"]:visible').first();
  if (!(await menu.count())) await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await menu.click();
  await expect(next(page, 'Add to a page')).toBeEnabled();
  await expect(chartHeading(page)).toHaveText('Top 10 devices by DNS queries, last 7 days');
  await page.goBack();
  await step(page, '2 of 3');
  await expect(page.locator('[data-chart-review] h3')).toContainText(/domains.*last 30 days/);
  await next(page, 'Save changes to Top domains').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  expect(posts).toEqual([DOMAINS]);
});

for (const ends of ['refused', 'saved'] as const)
  test(`a saved chart's link followed during another save opens that chart once the save is ${ends}`, async ({ page }) => {
    let held: Route | undefined;
    const posts = await charts(page, new Map([[DOMAINS.name, DOMAINS]]), (r) => r.request().method() === 'POST' && !held && !!(held = r));
    await page.goto('/#chart');
    await next(page, 'Add to a page').click();
    await page.getByLabel('Name on the page').fill('Busy devices');
    await next(page, 'Add').click();
    await expect.poll(() => posts.length).toBe(1);
    await follow(page, DOMAINS_LINK);
    await page.waitForTimeout(300);
    await step(page, '2 of 3');
    await (ends === 'refused' ? json(held!, { error: 'the disk is full' }, 400) : json(held!, { ok: true }));
    // The chart that was linked to opens, and how the other save ended is said.
    await expect(next(page, 'Check and save')).toBeEnabled();
    await expect(page).toHaveURL(/saved=k3x9q2m7ab12/);
    await expect(chartHeading(page)).toContainText(/domains.*last 30 days/);
    if (ends === 'refused') await expect(page.getByRole('alert')).toContainText('Busy devices: the disk is full');
    else await expect(page.getByRole('status').filter({ hasText: 'Busy devices: Added to Overview.' })).toBeVisible();
    await next(page, 'Check and save').click();
    await next(page, 'Save changes to Top domains').click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved\./ })).toBeVisible();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(DOMAINS);
  });

test('a save that ends after its page was left does not bring the page back', async ({ page }) => {
  let held: Route | undefined;
  await charts(page, new Map(), (r) => r.request().method() === 'POST' && !held && !!(held = r));
  await page.goto('/#chart');
  await next(page, 'Add to a page').click();
  await next(page, 'Add').click();
  await expect.poll(() => !!held).toBe(true);
  await follow(page, 'drift');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compare a site');
  await json(held!, { ok: true });
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#drift/);
});

test('after a lost reply, the same choices under another page or name are a chart of their own', async ({ page }) => {
  let lost = true;
  const views: Views = new Map();
  const posts = await charts(page, views, async (r) => {
    if (r.request().method() !== 'POST' || !lost) return false;
    lost = false;
    const body = r.request().postDataJSON();
    views.set(body.name, body);
    await r.abort('connectionreset');
    return true;
  });
  await page.goto('/#chart');
  await next(page, 'Add to a page').click();
  await next(page, 'Add').click();
  await expect(page.getByRole('alert')).toContainText('this may or may not have happened');
  await pickOption(page.locator('#chart-save-tab'), 'dns');
  await next(page, 'Add').click();
  await expect(page.getByRole('status').filter({ hasText: 'Added to DNS.' })).toBeVisible();
  expect(posts.map((p) => p.chart.tab)).toEqual(['overview', 'dns']);
  expect([...views.values()].map((v: any) => v.chart.tab)).toEqual(['overview', 'dns']);
});

// ---------- The setup checklist ----------
const STATUS = { vaultMode: true, exists: true, unlocked: true, ready: true, active: 'baseline-tenant', tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }], llm: { base_url: '', hasKey: false, model: '' }, inContainer: false };
async function checklist(page: Page) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status', (r) => json(r, STATUS));
  await page.route('**/api/demo/status', (r) => json(r, { settings: { hasJoinToken: false }, problems: ['Set the Proxmox login'], steps: [], runs: [] }));
  await page.route('**/api/brand', (r) => json(r, { domain: '', name: '' }));
  await page.route('**/api/templates', (r) => json(r, []));
}
async function open(page: Page) {
  await page.goto('/#overview');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview', { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
  return page.getByRole('dialog', { name: 'Finish setting up' });
}
const row = (box: Locator, id: string) => box.locator(`[data-setup-item="${id}"]`);

test('8: every item opens from the list or with Do this later, and Finish ends it at any one', async ({ page }) => {
  await checklist(page);
  const box = await open(page);
  for (const id of ['access', 'ai', 'demo', 'brand', 'templates']) {
    await expect(box.locator(`[data-setup-open="${id}"]`)).toBeVisible();
    await expect(row(box, id)).toHaveAttribute('aria-current', 'step');
    await expect(box.getByRole('button', { name: 'Finish', exact: true })).toBeVisible();
    if (id !== 'templates') await box.getByRole('button', { name: /^(Next|Do this later)$/ }).click();
  }
  await box.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(box.locator('[data-setup-open="brand"]')).toBeVisible();
  await expect(box.getByRole('heading', { level: 3 })).toBeFocused();
  await row(box, 'ai').getByRole('button').click();
  await expect(box.locator('[data-setup-open="ai"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
});

test('8: a setting that could not be read says so, with Try again, never Not set up yet', async ({ page }) => {
  await checklist(page);
  let down = true;
  await page.route('**/api/brand', (r) => (down ? json(r, { error: 'x' }, 400) : json(r, { domain: 'example.com', name: 'Example' })));
  const box = await open(page);
  await expect(row(box, 'brand').locator('[data-setup-state]')).toHaveText('Could not check');
  await row(box, 'brand').getByRole('button').click();
  down = false;
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(row(box, 'brand').locator('[data-setup-state]')).toHaveText('✓ Example');
});

test('1: allowing changes goes to the account named, and a refusal says why', async ({ page }) => {
  await checklist(page);
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: A, label: 'First account', writable: false }));
  const sent: unknown[] = [];
  await page.route('**/api/vault/tenant-writable', (r) => { sent.push(r.request().postDataJSON()); return json(r, { ok: false, error: 'Only an admin can allow changes.' }, 403); });
  const box = await open(page);
  await expect(box.locator('[data-setup-open="access"]')).toContainText('Account: First account');
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await box.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(sent).toEqual([]);
  await box.getByRole('switch', { name: 'Allow changes' }).click();
  await switchAccount(page);
  await box.getByRole('button', { name: 'Yes, allow changes' }).click();
  await expect(box.getByRole('alert')).toContainText('Only an admin can allow changes.');
  expect(sent).toEqual([{ writable: true, id: A }]);
});

test('1: a permission still being read, or that could not be, is never called look only', async ({ page }) => {
  await checklist(page);
  let held: Route | undefined;
  let stage = 'app';
  await page.route('**/api/vault/write-target*', (r) => (stage === 'held' ? void (held = r) : json(r, { known: true, tenant: A, label: 'First account', writable: false })));
  await page.goto('/#overview');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview', { timeout: 20_000 });
  await page.waitForTimeout(500);
  stage = 'held';
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
  const access = page.locator('[data-setup-open="access"] .wizard-access');
  await expect(access).toContainText('Checking…');
  await expect(access).not.toContainText('Look only');
  await expect.poll(() => !!held).toBe(true);
  stage = 'ok';
  await json(held!, { known: false });
  await expect(access.getByRole('alert')).toContainText('Could not check this account’s permission.');
  await expect(access).not.toContainText(/Look only|Checking/);
  await expect(access.getByRole('switch')).toBeDisabled();
  await access.getByRole('button', { name: 'Retry' }).click();
  await expect(access).toContainText('Look only.');
  await expect(access).not.toContainText('Preview');
});

for (const way of ['Escape', 'Finish'])
  test(`13: ${way} gives focus back to the button the checklist was opened from`, async ({ page }) => {
    await checklist(page);
    await page.goto('/#overview');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview', { timeout: 20_000 });
    const opener = page.getByRole('button', { name: 'Parts and settings' });
    const box = page.getByRole('dialog', { name: 'Finish setting up' });
    // The second time, the checklist is already loaded and opens at once.
    for (let i = 0; i < 2; i++) {
      await openSettings(page);
      await page.getByRole('button', { name: 'Setup checklist' }).click();
      await expect(box).toBeFocused();
      if (way === 'Escape') await page.keyboard.press('Escape');
      else await box.getByRole('button', { name: 'Finish', exact: true }).click();
      await expect(box).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
  });

test('8: a setting read again after a save, without success, says Could not check', async ({ page }) => {
  await checklist(page);
  let down = false;
  await page.route('**/api/brand', (r) => (down ? json(r, { error: 'x' }, 400) : json(r, { domain: '', name: '' })));
  const box = await open(page);
  const state = row(box, 'brand').locator('[data-setup-state]');
  await expect(state).toHaveText('Not set up yet');
  await row(box, 'brand').getByRole('button').click();
  await box.getByRole('button', { name: 'Open logo and company name' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(2);
  down = true;
  await page.keyboard.press('Escape');
  await expect(state).toHaveText('Could not check');
});

// ---------- Size, themes and keyboard ----------
for (const [on, sizes] of [['on a computer', [[1440, 900], [1024, 900]]], ['zoomed in', [[720, 450]]]] as [string, [number, number][]][])
  test(`14: the three screens fit ${on} with no sideways scrolling`, async ({ page }) => {
    const each = async (look: (width: number, height: number) => Promise<void>) => { for (const [width, height] of sizes) { await page.setViewportSize({ width, height }); await look(width, height); } };
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
    await charts(page);
    await page.goto('/#chart');
    await expect(chartHeading(page)).toBeVisible({ timeout: 20_000 });
    await each(() => noSideways(page));
    await next(page, 'Add to a page').click();
    await step(page, '2 of 3');
    await each(() => noSideways(page));
    await compare(page);
    await pickOption(template(page), 'site-a');
    await go(page).click();
    await expect(answer(page)).toContainText('9 differences');
    await each(() => noSideways(page));
    await checklist(page);
    const box = await open(page);
    await each(async (width, height) => {
      await noSideways(page);
      for (const name of ['Close', 'Finish']) {
        const b = box.getByRole('button', { name, exact: true });
        await b.scrollIntoViewIfNeeded();
        const at = (await b.boundingBox())!;
        expect(at.x >= 0 && at.x + at.width <= width && at.y + at.height <= height, `${name} at ${width}px`).toBe(true);
        expect(at.height).toBeGreaterThanOrEqual(40);
      }
    });
  });

test('13: Compare works by keyboard alone, and focus follows the steps', async ({ page }) => {
  await compare(page);
  await pickOption(template(page), 'site-a');
  await go(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'What is different' })).toBeFocused();
  await back(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'What to compare' })).toBeFocused();
});
