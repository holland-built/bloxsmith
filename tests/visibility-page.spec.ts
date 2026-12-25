import { test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installFixtures, FIXED_NOW, VISIBILITY } from './page-fixtures';
import { themeColour } from './theme-helpers';

// The Visibility page (owner's pick A1 + B2, mockups/visibility.html): the
// Glean "Visibility Assessment Tech Debt" findings, live, with no dollar
// values. Served from the fixture world (tests/page-fixtures.ts VISIBILITY),
// whose count 18 was not read and count 13 is a real 0.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function open(page: Page, width = 1440, after?: () => Promise<void>) {
  await page.setViewportSize({ width, height: 1000 });
  await page.clock.setFixedTime(FIXED_NOW);
  const session = await installFixtures(page, 'visibility');
  if (after) await after();
  await page.goto('/#visibility');
  await expect(page.getByRole('heading', { level: 1, name: 'Coverage gaps' })).toBeVisible();
  await expect(page.locator('[data-panel-id]')).toHaveCount(6);
  return session;
}

const tile = (page: Page, cat: string) => page.locator(`[data-tile="${cat}"]`);
const row = (page: Page, n: number) => page.locator(`[data-finding="${n}"]`);

test('managed and unmanaged counts sit beside the asset total', async ({ page }) => {
  await open(page, 1440, async () => {
    await page.route('**/api/visibility-counts?view=page', route => json(route, {
      ...VISIBILITY, asset_counts: { total: { status: 'ok', count: 2061 }, managed: { status: 'ok', count: 1860 }, unmanaged: { status: 'ok', count: 201 } },
    }));
  });
  await expect(page.locator('[data-visibility-assets]')).toContainText('All assets: 2,061');
  await expect(page.locator('[data-visibility-assets]')).toContainText('Managed: 1,860');
  await expect(page.locator('[data-visibility-assets]')).toContainText('Unmanaged: 201');
});

for (const [name, width] of [['desktop', 1440], ['narrowest', 1024]] as const) {
  test(`${name}: four tiles, every panel, a Not read row, both downloads, the via lines, and no dollar sign`, async ({ page }) => {
    const session = await open(page, width);
    await expect(page.locator('.vis-tile')).toHaveCount(4);
    for (const cat of ['Security risk', 'Exposure', 'Cost', 'Effort']) await expect(tile(page, cat)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Glean report file' })).toHaveAttribute('href', '/api/visibility-counts');
    await expect(page.getByRole('link', { name: 'Counts (CSV)' })).toHaveAttribute('href', '/api/visibility-counts?format=csv');
    await page.locator('.vis-cat').first().getByRole('button', { name: /^Security risk/ }).click();
    await expect(row(page, 18)).toContainText('Not read');
    await expect(page.locator('[data-panel-id="vis-dns-risk"] [data-finding="19"]')).toBeVisible();
    await expect(row(page, 19)).toContainText('Overlapping cloud DNS zones');
    await expect(row(page, 19).locator('.vis-ct')).toHaveText('2');
    await expect(row(page, 19).locator('.vis-ex')).toHaveText('One answer for each name');
    // Every panel says which way its reads went.
    for (const id of ['vis-dns-risk', 'vis-noncompliant', 'vis-zombie', 'vis-cmdb', 'vis-subnets', 'vis-dns-missing']) {
      await expect(page.locator(`[data-panel-id="${id}"] [data-via]`)).toHaveCount(1);
    }
    const text = await page.locator('main').innerText();
    expect(text).not.toContain('$');
    // The tips too: their words are in the page while closed. One Why and one
    // How tip are checked to be in what is searched, so the check covers them.
    const all = await page.locator('main').textContent();
    expect(all).toContain('still billing and holding the old data');
    expect(all).toContain('Snapshot anything worth keeping.');
    expect(all).not.toContain('$');
    // Nothing scrolls sideways at either size.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(session.unmatched(), 'requests no fixture answered').toEqual([]);
    expect(session.neverCalled()).toEqual([]);
  });
}

test('the header names the tenant and the report date', async ({ page }) => {
  await open(page);
  await expect(page.locator('.vis-who')).toHaveText('Baseline Tenant · Report Jan 1, 2026');
  // The top bar's Refresh now reloads this page too, so it has no button of its own.
  await expect(page.getByRole('button', { name: 'Refresh now' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0);
});

test('an unread count says Not read with where to look and a Portal link, never 0; a real 0 looks different', async ({ page }) => {
  await open(page);
  await page.locator('.vis-cat').first().getByRole('button', { name: /^Security risk/ }).click();
  const unread = row(page, 18);
  await expect(unread.locator('.vis-ct')).toHaveText('Not read');
  await expect(unread).toContainText('Read it on the Portal: UDDI DDI: DNS Record Classifications.');
  await expect(unread.getByRole('link', { name: 'Open the Portal' })).toHaveAttribute('href', 'https://csp.infoblox.com');
  await expect(unread).toHaveClass(/unk/);
  const zero = row(page, 13);
  await expect(zero.locator('.vis-ct')).toHaveText(/^0/);
  await expect(zero).toHaveClass(/zero/);
  await expect(zero).not.toHaveClass(/unk/);
  await expect(zero).not.toContainText('Not read');
});

test('each row shows its group outcome under the name (B2), an unread row too', async ({ page }) => {
  await open(page);
  // Not read: the outcome stays, with the explanation under it.
  await expect(row(page, 18).locator('.vis-ex')).toHaveText('Takeover path closed');
  await expect(row(page, 18).locator('.vis-where')).toContainText('Read it on the Portal');
  await expect(row(page, 14).locator('.vis-ex')).toHaveText('Takeover path closed');
  await expect(row(page, 1).locator('.vis-ex')).toHaveText('Spend back');
  await expect(row(page, 11).locator('.vis-ex')).toHaveText('Address space back');
});

test('tiles add up only the counts that were read, say items found, and say how many were not read', async ({ page }) => {
  await open(page);
  // Security risk is counts 14-19: 55 + 4 + 18 + 0 + 2, and 18 not read.
  await expect(tile(page, 'Security risk')).toContainText('79');
  await expect(tile(page, 'Security risk')).toContainText('items found · 6 checks · 1 not read');
  // Cost is counts 1-4: 41 + 9 + 3 + 12.
  await expect(tile(page, 'Cost')).toContainText('65');
  await expect(tile(page, 'Cost')).toContainText('items found · 4 checks');
  await expect(tile(page, 'Cost')).not.toContainText('not read');
});

test('a panel that mixed the MCP and the API says partly, and the subnet panel says the API and why', async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-panel-id="vis-dns-risk"] [data-via]'))
    .toHaveText("Partly from the Infoblox MCP. Used the Infoblox API for the rest: the MCP didn't answer");
  await expect(page.locator('[data-panel-id="vis-subnets"] [data-via]')).toHaveText("Used the Infoblox API: the MCP didn't answer");
  await expect(page.locator('[data-panel-id="vis-zombie"] [data-via]')).toHaveText('From the Infoblox MCP');
});

test('a rounded count from the file is marked approximate', async ({ page }) => {
  await open(page, 1440, () => page.route('**/api/visibility-counts*', (r) => json(r, {
    ...VISIBILITY,
    counts: VISIBILITY.counts.map((c) => (c.n === 7 ? { ...c, count: 6800, raw: '6.8K' } : c)),
  })));
  await expect(row(page, 7).locator('.vis-ct')).toContainText('≈6,800');
});

test('first load shows the wait, then the numbers', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, 'visibility');
  await page.route('**/api/visibility-counts*', async (r) => { await held; return json(r, VISIBILITY); });
  await page.goto('/#visibility');
  await expect(page.getByRole('status').filter({ hasText: 'This takes up to 25 seconds' })).toBeVisible();
  await expect(page.locator('[data-finding]')).toHaveCount(0);
  release();
  await expect(page.locator('[data-finding]')).toHaveCount(19);
});

test('refresh keeps the last result on screen while it reads, then shows the new one', async ({ page }) => {
  await open(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/visibility-counts*', async (r) => {
    await held;
    return json(r, { ...VISIBILITY, counts: VISIBILITY.counts.map((c) => (c.n === 1 ? { ...c, count: 99, raw: '99' } : c)) });
  });
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('41');
  release();
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('99');
});

test('a cache clear that never answers does not stop Refresh', async ({ page }) => {
  await open(page);
  await page.route('**/api/cache-bust', () => { /* never answers */ });
  await page.route('**/api/visibility-counts*', (r) => json(r, {
    ...VISIBILITY, counts: VISIBILITY.counts.map((c) => (c.n === 1 ? { ...c, count: 99, raw: '99' } : c)),
  }));
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('99', { timeout: 16000 });
});

test('a failed refresh keeps the last result and says it was not updated', async ({ page }) => {
  await open(page);
  await page.route('**/api/visibility-counts*', (r) => json(r, { error: 'infoblox unreachable' }, 502));
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByRole('alert')).toContainText("Couldn't refresh.");
  await expect(page.getByRole('alert')).toContainText('were not updated');
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('41');
});

test('a failed first load says so and offers to try again, with no numbers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, 'visibility');
  await page.route('**/api/visibility-counts*', (r) => json(r, { error: 'infoblox unreachable' }, 502));
  await page.goto('/#visibility');
  await expect(page.getByRole('alert')).toContainText('Could not read the assessment.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.locator('[data-finding]')).toHaveCount(0);
});

test('a tenant change clears the last customer\'s numbers before the new ones arrive', async ({ page }) => {
  await open(page);
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('41');
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/visibility-counts*', async (r) => {
    await held;
    return json(r, { ...VISIBILITY, counts: VISIBILITY.counts.map((c) => (c.n === 1 ? { ...c, count: 7, raw: '7' } : c)) });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(page.locator('[data-finding]')).toHaveCount(0);
  release();
  await expect(row(page, 1).locator('.vis-ct')).toHaveText('7');
});

test('opening, refreshing and downloading send nothing but GETs', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`); });
  await open(page);
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByRole('main')).not.toContainText('Loading');
  expect(sent).toEqual([]);
});

// The downloads go to the real server (no fixture), which answers even with
// no Infoblox to read: every count then null, never 0.
test('both downloads answer from the server as files, with no dollar sign', async ({ request }) => {
  const file = await request.get('/api/visibility-counts');
  expect(file.status()).toBe(200);
  expect(file.headers()['content-disposition']).toMatch(/^attachment; filename="visibility-\d{4}-\d{2}-\d{2}\.json"$/);
  const body = await file.json();
  expect(body.counts).toHaveLength(19);
  expect(JSON.stringify(body)).not.toContain('$');
  const csv = await request.get('/api/visibility-counts?format=csv');
  expect(csv.status()).toBe(200);
  expect(csv.headers()['content-type']).toBe('text/csv; charset=utf-8');
  const text = await csv.text();
  expect(text.split('\n')[0].trim()).toBe('Finding,Count,Where to look,Note');
  expect(text).toContain('Overlapping cloud DNS zones,');
  expect(text).not.toContain('$');
});

test('an unread cloud zone overlap count keeps its outcome and reason', async ({ page }) => {
  await open(page, 1440, () => page.route('**/api/visibility-counts*', (r) => json(r, {
    ...VISIBILITY,
    counts: VISIBILITY.counts.map((c) => c.n === 19 ? { ...c, count: null, raw: '', note: "Infoblox didn't send a total for the DNS zone list." } : c),
  })));
  await expect(row(page, 19).locator('.vis-ct')).toHaveText('Not read');
  await expect(row(page, 19).locator('.vis-ex')).toHaveText('One answer for each name');
  await expect(row(page, 19).locator('.vis-where')).toContainText("Infoblox didn't send a total");
  await expect(row(page, 19).locator('.vis-where')).toContainText('UDDI DDI: DNS Zones');
});

for (const theme of ['light', 'dark']) test(`house surfaces and tooltip text in ${theme}`, async ({ page }) => {
  await open(page);
  await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
  const first = page.locator('.vis-tile').first();
  // The picked tile carries the mark, and only it.
  await first.click();
  await expect(first).not.toHaveCSS('box-shadow', 'none');
  await expect(first).toHaveCSS('background-color', await themeColour(page, '--color-pick-bg'));
  await expect(page.locator('.vis-tile').nth(1)).toHaveCSS('box-shadow', 'none');
  const how = page.locator('.vis-links').first().locator('.ov-tipwrap').nth(1);
  await page.keyboard.press('Tab');
  await how.focus();
  const tip = page.getByRole('tooltip').filter({ hasText: 'Portal:' });
  await expect(tip).toBeVisible();
  await expect(tip.locator('.vis-muted')).toHaveCSS('color', await themeColour(page, '--color-muted'));
});
