import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Names in tables are links to that item's own page (#dossier?kind=…), which
// shows its details and what you can do next. Every /api/ answer is faked from
// tests/page-fixtures.ts, including /api/item/*.
//
// Each test clicks a name in a real tab and checks two things: the link
// carried what identifies the item (kind, value and, where the row knows it,
// the real id), and the page that opened shows that item's own details.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// The /api/item request the item page made, so a test can check it asked for
// the right thing rather than only that the fake answer was drawn.
function itemRequests(page: import('@playwright/test').Page) {
  const seen: URL[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/item/')) seen.push(u);
  });
  return seen;
}

test('a network name opens the network page, read by its id', async ({ page }) => {
  const seen = itemRequests(page);
  await page.goto('/#network');
  await page.locator('.quick-nets tr[data-list-row]', { hasText: '10.30.0.0/24' }).click();
  await page.locator('.group-details a[data-item-link=network]').click();

  await expect(page).toHaveURL(/#dossier\?kind=network&q=10\.30\.0\.0%2F24(?:&space=Baseline\+Space)?&id=ipam%2Fsubnet%2Fbaseline-3/);
  const item = page.locator('[data-item-page="network"]');
  await expect(item.locator('[data-item-details]')).toContainText('baseline-net-c');
  await expect(item.locator('[data-item-details]')).toContainText('Baseline Space');
  await expect(item.locator('[data-item-details]')).toContainText('98% full');
  await expect(item.getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', '#automate?job=edit&type=subnet&id=ipam%2Fsubnet%2Fbaseline-3&q=10.30.0.0');
  await expect(item.getByRole('button', { name: 'Copy' })).toBeVisible();
  // Delete is inside the ••• menu, naming the network and its IP space (UX round 5, A 1).
  await expect(item.getByRole('link', { name: 'Delete', exact: true })).toHaveCount(0);
  await item.getByRole('button', { name: 'Actions for 10.30.0.0/24' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Delete 10.30.0.0/24 in IP space Baseline Space…']);
  await page.keyboard.press('Escape');
  expect(seen.some((u) => u.pathname === '/api/item/network' && u.searchParams.get('id') === 'ipam/subnet/baseline-3')).toBe(true);
});

test('a zone name opens the zone page with its DNS view', async ({ page }) => {
  const seen = itemRequests(page);
  await page.goto('/#dns');
  await page.getByRole('button', { name: '2 single zones' }).click();
  await page.getByRole('button', { name: /baseline\.example baseline-view/ }).click();
  const link = page.getByRole('link', { name: 'See its records' });
  await expect(link).toBeVisible();
  await link.click();

  await expect(page).toHaveURL(/#dossier\?kind=zone&q=baseline\.example\./);
  await expect(page.locator('[data-zone-line]')).toContainText('baseline-view');
  const details = page.locator('[data-item-page="zone"] [data-item-details]');
  await page.getByText('Zone settings', { exact: true }).click();
  await expect(details).toBeVisible();
  await expect(details).toContainText('baseline zone');
  await expect(page.locator('[data-item-page="zone"]').getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', /type=dns_zone&id=dns%2Fauth_zone%2Fbaseline-1/);
  expect(seen.some((u) => u.pathname === '/api/item/zone' && u.searchParams.get('id') === 'dns/auth_zone/baseline-1')).toBe(true);
});

test('an IP space name opens the space page', async ({ page }) => {
  const seen = itemRequests(page);
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^IP spaces/ }).click();
  const link = page.locator('a[data-item-link="space"]', { hasText: 'Baseline Space' }).first();
  await expect(link).toBeVisible();
  await link.click();

  await expect(page).toHaveURL(/#dossier\?kind=space&q=Baseline\+Space&id=ipam%2Fip_space%2Fbaseline-1/);
  const details = page.locator('[data-item-page="space"] [data-item-details]');
  await expect(details).toContainText('the main space');
  await expect(details).toContainText('42% used');
  // A space has no Editor form, so it offers no Edit.
  await expect(page.locator('[data-item-page="space"]').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  expect(seen.some((u) => u.pathname === '/api/item/space')).toBe(true);
});

test('an address opens its search page with what IPAM holds for it', async ({ page }) => {
  await page.goto('/#network');
  await page.getByRole('tab', { name: /^Leases/ }).click();
  const link = page.locator('a[data-item-link="address"]', { hasText: '10.10.0.5' }).first();
  await expect(link).toBeVisible();
  await link.click();

  await expect(page).toHaveURL(/#dossier\?kind=address&q=10\.10\.0\.5/);
  await expect(page.getByRole('textbox', { name: 'Search everything' })).toHaveValue('10.10.0.5');
  const ipam = page.locator('[data-dossier-source="ipam"]');
  await expect(ipam).toHaveAttribute('data-dossier-state', 'ok');
  await expect(ipam).toContainText('10.10.0.5');
  await expect(ipam).toContainText('used');
  await expect(page.locator('[data-item-actions]').getByRole('button', { name: 'Copy' })).toBeVisible();
});

test('a site name opens the site page listing its networks, each with its link', async ({ page }) => {
  const seen = itemRequests(page);
  await page.goto('/#network');
  await page.getByLabel('Filter networks').fill('10.10');
  await page.locator('.quick-nets tr[data-list-row]').click();
  const link = page.locator('.quick-nets .group-details').getByRole('link', { name: 'baseline-site', exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '#dossier?kind=site&q=baseline-site');
  await link.click();

  await expect(page).toHaveURL(/#dossier\?kind=site&q=baseline-site/);
  await expect.poll(() => seen.filter(u => u.pathname === '/api/item/site').map(u => u.searchParams.get('q'))).toEqual(['baseline-site']);
  const nets = page.locator('[data-item-page="site"] [data-item-networks]');
  await expect(nets.getByRole('region', { name: 'Networks at this site' })).toBeVisible();
  await expect(nets.locator('[data-ev-row] .ev-name')).toHaveText(['10.10.0.0/24', '10.20.0.0/24']);
  // Each one opens beside the list, with the link to its own page.
  for (const [cidr, id] of [['10.20.0.0/24', 'baseline-2'], ['10.10.0.0/24', 'baseline-1']]) {
    await nets.getByRole('button', { name: cidr }).click();
    await expect(nets.getByRole('link', { name: 'Open network' })).toHaveAttribute('href', new RegExp(`kind=network&q=${cidr.replace('/', '%2F')}.*id=ipam%2Fsubnet%2F${id}$`));
  }
});

test('an old #dossier?q= link with a network opens the network page', async ({ page }) => {
  await page.goto('/#dossier?q=10.30.0.0/24');
  await expect(page.locator('[data-item-page="network"] [data-item-details]')).toContainText('baseline-net-c');
});

// /api/item answers one page at a time (50 rows on a real tenant). These fake
// a two-row page of a three-row list, so the cut is visible with three rows.
const net = (n: number) => ({ id: `ipam/subnet/page-${n}`, address: `10.9.${n}.0`, cidr: 24, name: `page-net-${n}`, space: 'ipam/ip_space/baseline-1', space_name: 'Baseline Space' });
async function pagedItem(page: import('@playwright/test').Page, kind: string) {
  const offsets: string[] = [];
  await page.route(`**/api/item/${kind}?**`, (route) => {
    const off = new URL(route.request().url()).searchParams.get('offset');
    offsets.push(off ?? '');
    const body = off === '2'
      ? { availability: 'ok', rows: [net(3)], total: 3, limit: 2, offset: 2 }
      : { availability: 'ok', rows: [net(1), net(2)], total: 3, limit: 2, offset: 0 };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return offsets;
}

test('a site with more networks than one page says so and loads the rest', async ({ page }) => {
  const offsets = await pagedItem(page, 'site');
  await page.goto('/#dossier?kind=site&q=big-site');
  const item = page.locator('[data-item-page="site"]');
  await expect(item.locator('[data-ev-count]')).toHaveText('2 loaded, 3 in all');
  await expect(item.locator('[data-item-networks] [data-ev-row]')).toHaveCount(2);
  await item.getByRole('button', { name: 'Load more' }).click();
  await expect(item.locator('[data-item-networks] [data-ev-row] .ev-name')).toHaveText(['10.9.1.0/24', '10.9.2.0/24', '10.9.3.0/24']);
  await expect(item.locator('[data-ev-count]')).toHaveText('3');
  await expect(item.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  expect(offsets).toEqual(['', '2']);
});

test('the chooser says it is cut off and loads the rest', async ({ page }) => {
  await pagedItem(page, 'network');
  await page.goto('/#dossier?kind=network&q=10.9.0.0/16');
  const chooser = page.locator('[data-item-chooser]');
  await expect(chooser.locator('[data-ev-count]')).toHaveText('2 loaded, 3 in all');
  await expect(chooser.getByRole('link')).toHaveCount(2);
  await chooser.getByRole('button', { name: 'Load more' }).click();
  await expect(chooser.getByRole('link')).toHaveCount(3);
  await expect(chooser.getByRole('button', { name: 'Load more' })).toHaveCount(0);
});

// A zone's own page shows its records, and explains its cache-time warning.
test('a zone page says why its cache time is a problem and lists that zone\'s records', async ({ page }) => {
  await page.route('**/api/item/zone?*', (r) => r.fulfill({ json: { availability: 'ok', offset: 0, rows: [{
    id: 'dns/auth_zone/z9', fqdn: 'aws.private.', view: 'dns/view/v1', view_name: 'Internal DNS', primary_type: 'cloud', disabled: false,
    ttl: 28800, neg_ttl: 86400, issues: ['High Neg-TTL'], anomaly: true,
  }] } }));
  const read: string[] = [];
  await page.route('**/api/dns/records?*', (r) => { read.push(new URL(r.request().url()).searchParams.get('zone')!); return r.fulfill({ json: { records: [{ id: 'dns/record/w', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' }], total: 1, limit: 200 } }); });
  await page.goto('/#dossier?kind=zone&q=aws.private.&id=dns%2Fauth_zone%2Fz9');
  const zone = page.locator('[data-item-page="zone"]');
  await expect(zone.locator('[data-zone-line]')).toContainText('remembers "not found" too long');
  await expect(zone.locator('[data-zone-why]')).toBeHidden();
  await zone.getByText('Zone settings', { exact: true }).click();
  const details = zone.locator('[data-item-details]');
  await expect(details).toContainText('Negative TTL1 day');
  await expect(details).toContainText('Default TTL8 hours');
  await expect(zone.locator('[data-zone-why]')).toContainText('Over 1 hour counts as too long.');
  await expect(zone.locator('[data-record-row]')).toContainText('192.0.2.10');
  expect(new Set(read)).toEqual(new Set(['dns/auth_zone/z9']));
  await expect(zone.getByRole('link', { name: 'View records' })).toHaveCount(0);
});
