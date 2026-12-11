import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// What the AI page's Threat lookup panel did, on the header search result:
// entity matches, Block and Unblock, with every guard it had.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: body === null ? '' : JSON.stringify(body) });
const Q = 'bad.example.com';
const DOSSIER = {
  query: Q,
  summary: { malicious: true, assessed: true, max_threat_level: 90 },
  sources: [{ source: 'atp', records: [{ class: 'Phishing', threat_level: 90 }] }],
};

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 't/-', label: 'T', writable: true })));
  await page.route('**/api/threat-lookup*', (r) => r.fulfill(json({ entities: [{ name: 'match.example', threat_level: 'high' }], availability: 'ok' })));
});

test('a domain searched from the header shows its match and Block and Unblock, with one dossier request', async ({ page }) => {
  let dossiers = 0;
  let lookups = 0;
  const writes: string[] = [];
  await page.route('**/api/dossier*', (r) => { dossiers += 1; return r.fulfill(json(DOSSIER)); });
  page.on('request', (r) => { if (r.url().includes('/api/threat-lookup')) lookups += 1; });
  await page.route('**/api/*block-domain', (r) => {
    writes.push(`${new URL(r.request().url()).pathname} ${r.request().postDataJSON().domain}`);
    return r.fulfill(json({ ok: true }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const box = page.locator('header [data-onebox]');
  await box.fill(Q);
  await box.press('Enter');
  await expect(page).toHaveURL(/#dossier\?q=bad\.example\.com/);
  const lookup = page.locator('[data-threat-lookup]');
  await expect(lookup.getByText('match.example')).toBeVisible();
  await expect(page.locator('[data-dossier-panel]').getByText('MALICIOUS', { exact: true })).toBeVisible();
  await lookup.getByRole('button', { name: 'Block domain' }).click();
  const preview = lookup.getByRole('group', { name: 'Check domain change' });
  await expect(preview).toContainText(Q);
  await expect(preview).toContainText('DNS requests covered by that list will be blocked.');
  await expect(preview).toContainText('Nothing changes until you press Apply.');
  expect(writes).toEqual([]);
  await preview.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(lookup.getByText('blocked ✓')).toBeVisible();
  await lookup.getByRole('button', { name: 'Unblock' }).click();
  await expect(preview).toContainText(`Unblock ${Q}.`);
  expect(writes).toEqual([`/api/block-domain ${Q}`]);
  await preview.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(lookup.getByRole('button', { name: 'Block domain' })).toBeVisible();
  expect(writes).toEqual([`/api/block-domain ${Q}`, `/api/unblock-domain ${Q}`]);
  expect(dossiers).toBe(1);
  expect(lookups).toBe(1);
});

test('a domain searched while on the AI page opens its result and is never sent to the AI', async ({ page }) => {
  let sent = 0;
  await page.route('**/api/query', (r) => { sent += 1; return r.fulfill(json({ answer: 'x' })); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#ai');
  await expect(page.getByRole('textbox', { name: 'Ask a question or describe a job' })).toBeVisible();
  const box = page.locator('header [data-onebox]');
  await box.fill(Q);
  await box.press('Enter');
  await expect(page.locator('[data-threat-lookup]').getByText('match.example')).toBeVisible();
  await expect(page).toHaveURL(/#dossier\?q=bad\.example\.com/);
  expect(sent).toBe(0);
});

test('Look up again asks for both parts again', async ({ page }) => {
  let dossiers = 0;
  let lookups = 0;
  await page.route('**/api/dossier*', (r) => { dossiers += 1; return r.fulfill(json(DOSSIER)); });
  page.on('request', (r) => { if (r.url().includes('/api/threat-lookup')) lookups += 1; });
  await page.goto(`/#dossier?q=${Q}`);
  await expect(page.locator('[data-threat-lookup]').getByText('match.example')).toBeVisible();
  await page.getByRole('button', { name: 'Look up again' }).click();
  await expect.poll(() => [dossiers, lookups]).toEqual([2, 2]);
});

test('on a read-only account Block is off and says why, and nothing is sent', async ({ page }) => {
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 't/-', label: 'T', writable: false })));
  let writes = 0;
  await page.route('**/api/block-domain', (r) => { writes += 1; return r.fulfill(json({ ok: true })); });
  await page.goto(`/#dossier?q=${Q}`);
  const lookup = page.locator('[data-threat-lookup]');
  // Exact: the Astryx button's tooltip holds the same words, capitalised, hidden.
  await expect(lookup.getByText('off: this account is read-only', { exact: true })).toBeVisible();
  await expect(lookup.getByRole('button', { name: 'Block domain' })).toBeDisabled();
  await lookup.getByRole('button', { name: 'Block domain' }).click({ force: true });
  expect(writes).toBe(0);
});

test('Block without the dashboard token says to set it', async ({ page }) => {
  await page.route('**/api/block-domain', (r) => r.fulfill(json({ ok: false, error: 'unauthorized' }, 401)));
  await page.goto(`/#dossier?q=${Q}`);
  const lookup = page.locator('[data-threat-lookup]');
  await lookup.getByRole('button', { name: 'Block domain' }).click();
  await lookup.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(lookup.getByText('A dashboard token is required. Open Settings at the top right, then Security, and enter the dashboard token.')).toBeVisible();
});

test('a name with no dot has matches but no Block', async ({ page }) => {
  await page.goto('/#dossier?q=printer02');
  const lookup = page.locator('[data-threat-lookup]');
  await expect(lookup.getByText('match.example')).toBeVisible();
  await expect(lookup.getByRole('button', { name: 'Block domain' })).toHaveCount(0);
});

test('blocked for one domain does not carry to the next search', async ({ page }) => {
  await page.route('**/api/block-domain', (r) => r.fulfill(json({ ok: true })));
  await page.goto(`/#dossier?q=${Q}`);
  const lookup = page.locator('[data-threat-lookup]');
  await lookup.getByRole('button', { name: 'Block domain' }).click();
  await lookup.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(lookup.getByRole('button', { name: 'Unblock' })).toBeVisible();
  await page.goto('/#dossier?q=other.example.com');
  await expect(lookup.getByRole('button', { name: 'Block domain' })).toBeVisible();
  await expect(lookup.getByRole('button', { name: 'Unblock' })).toHaveCount(0);
});

test('cancelling a domain preview or searching another domain sends nothing', async ({ page }) => {
  const writes: unknown[] = [];
  await page.route('**/api/*block-domain', (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill(json({ ok: true }));
  });
  await page.goto(`/#dossier?q=${Q}`);
  const lookup = page.locator('[data-threat-lookup]');
  await lookup.getByRole('button', { name: 'Block domain' }).click();
  await lookup.getByRole('group', { name: 'Check domain change' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(lookup.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
  await lookup.getByRole('button', { name: 'Block domain' }).click();
  await page.goto('/#dossier?q=other.example.com');
  await expect(lookup.getByRole('button', { name: 'Block domain' })).toBeVisible();
  await expect(lookup.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a network page leads to the same lookup for that network', async ({ page }) => {
  await page.goto('/#dossier?q=10.0.0.0/24');
  await page.getByRole('link', { name: 'Look for 10.0.0.0/24 in threat records' }).click();
  await expect(page.locator('[data-threat-lookup]').getByText('match.example')).toBeVisible();
});

test('a failed threat source no longer points at the AI page', async ({ page }) => {
  await page.route('**/api/dossier*', (r) => r.fulfill(json({ error: 'vault locked', locked: true }, 503)));
  await page.goto(`/#dossier?q=${Q}`);
  await expect(page.locator('[data-dossier-why="threat"]')).toBeVisible();
  await expect(page.locator('[data-dossier-why="threat"] a')).toHaveCount(0);
  await expect(page.locator('[data-dossier-panel]').getByText("Couldn't load Dossier")).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`a wide match table scrolls to its last column at ${width}px`, async ({ page }) => {
    const long = 'Infoblox_High_Risk,Infoblox_Base,Suspicious_Lookalike';
    const row = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i === 11 ? 'last_column' : `column_${i}`, long]));
    await page.route('**/api/threat-lookup*', (r) => r.fulfill(json({ entities: [row], availability: 'ok' })));
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/#dossier?q=${Q}`);
    const region = page.locator('[data-threat-lookup] table').locator('..');
    await expect(region).toBeVisible();
    expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await region.scrollIntoViewIfNeeded();
    const r = (await region.boundingBox())!;
    await page.mouse.move(r.x + r.width / 2, r.y + 20);
    await page.mouse.wheel(4000, 0);
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const c = (await region.getByRole('columnheader', { name: 'last_column' }).boundingBox())!;
    expect(c.x + c.width).toBeLessThanOrEqual(r.x + r.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}
