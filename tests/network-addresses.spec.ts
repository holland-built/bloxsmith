import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const network = '/#dossier?kind=network&q=10.30.0.0%2F24&id=ipam%2Fsubnet%2Fbaseline-3';

test('a network groups addresses across pages and keeps the first page on failure', async ({ page }) => {
  await installBaselineWorld(page);
  const requests: URLSearchParams[] = [];
  let fail = true;
  await page.route('**/api/ipam/addresses*', async route => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(query);
    if (query.has('_offset')) {
      if (fail) return route.fulfill({ status: 400, json: { error: 'Read failed' } });
      return route.fulfill({ json: { addresses: [{ address: '10.30.0.26', state: 'reserved', name: 'printer', comment: 'Front desk' }], total: 26 } });
    }
    const addresses = Array.from({ length: 25 }, (_, i) => ({ address: `10.30.0.${i + 1}`, state: 'used' }));
    await route.fulfill({ json: { addresses, total: 26, _via: { mcp: 1 } } });
  });
  await page.goto(network);
  const list = page.getByRole('region', { name: 'Addresses in use' });
  await expect(list.getByRole('link')).toHaveCount(25);
  expect(requests[0].get('subnet')).toBe('ipam/subnet/baseline-3');
  expect(requests[0].get('_limit')).toBe('25');
  await expect(list.locator('[data-via]')).toContainText('MCP');
  await list.getByRole('button', { name: 'Show more' }).click();
  await expect(list).toContainText("Couldn't load more addresses");
  expect(requests.at(-1)?.get('_offset')).toBe('25');
  await expect(list).toContainText('Used (25)');
  fail = false;
  await list.getByRole('button', { name: /try again/i }).click();
  await expect(list).toContainText('Reserved (1)');
  await expect(list).toContainText('printer');
  await expect(list).toContainText('Front desk');
  await expect(list.getByRole('link')).toHaveCount(26);
  await expect(list.getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('zero IPv6 counts and unavailable addresses do not imply an empty network', async ({ page }) => {
  await installBaselineWorld(page);
  const row = { id: 'ipam/subnet/v6', address: '2001:db8::', cidr: 64, utilization: { total: 0, used: 0, utilization: 0 } };
  await page.route('**/api/item/network*', route => route.fulfill({ json: { availability: 'ok', rows: [row] } }));
  await page.route('**/api/ipam/addresses*', route => route.fulfill({ status: 403, json: { error: 'Forbidden' } }));
  await page.goto('/#dossier?kind=network&q=2001%3Adb8%3A%3A%2F64&id=ipam%2Fsubnet%2Fv6');
  const item = page.locator('[data-item-page="network"]');
  await expect(item).toContainText('Infoblox does not report use');
  await expect(item.getByRole('region', { name: 'Addresses in use' })).toContainText('No permission');
  await expect(item).not.toContainText('0% full');
  await expect(item).not.toContainText('listed no addresses');
});

test('only network and broadcast counted appears as unused', async ({ page }) => {
  await installBaselineWorld(page);
  const row = { id: 'ipam/subnet/baseline-3', address: '10.30.0.0', cidr: 24, utilization: { total: 256, used: 2, utilization: 1 } };
  await page.route('**/api/item/network*', route => route.fulfill({ json: { availability: 'ok', rows: [row] } }));
  await page.route('**/api/ipam/addresses*', route => route.fulfill({ json: { addresses: [], total: 0 } }));
  await page.goto(network);
  await expect(page.locator('[data-item-page="network"] .item-head')).toContainText('Unused');
  await expect(page.getByRole('region', { name: 'Addresses in use' })).toContainText('Infoblox listed no addresses in use.');
});
