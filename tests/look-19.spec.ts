import { mkdirSync } from 'node:fs';
import { test, expect, showEveryPanel } from './fixtures';
import { ASSET_DETAIL, ASSETS_BY_ADDRESS, ASSETS_BY_ADDRESS_NONE, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';
import { resizeTo } from './layout-helpers';

// New look, step 19: the search result. The numbers and letters in the names are
// the checks in mockups/new-look/checks-19.md and checks-list-pages.md.
// Made-up data only. The clock stands at 2026-01-01 12:00 UTC.
const IP = '10.1.2.3';
test.use({ timezoneId: 'UTC', locale: 'en-US' });
// Infoblox fills in the end of every period with its last sighting, also for a holder seen minutes ago.
const period = (cqid: string, name: string, from: string, to: string | null, last = to) => ({ cqid, name, ip: IP, resource_type: 'Server', from_time: from, to_time: to, last_discovered: last });
const NOW = period('cq/new', 'print-srv-02', '2025-12-01T11:00:00Z', '2026-01-01T11:00:00Z');
const OLD = period('cq/old', 'scanner-12', '2025-10-01T09:00:00Z', '2025-11-20T09:00:00Z');
const device = (cqid: string, name: string, last_seen: string) => ({ cqid, name, last_seen, type: 'Server', provider: 'DHCP Logs', vendor: 'baseline-vendor' });
const DEVICES = { ...ASSETS_BY_ADDRESS, address: IP, rows: [device('cq/new', 'print-srv-02', '2026-01-01T11:00:00Z')] };
const PAST = [
  { ...NOW }, { ...NOW, ip: '10.1.2.77', from_time: '2025-09-01T09:00:00Z', to_time: '2025-11-30T09:00:00Z', last_discovered: '2025-11-30T09:00:00Z' },
];
const SPACE_A = 'ipam/ip_space/aaaaaaaa-1111-2222-3333-444444444444';
const SPACE_B = 'ipam/ip_space/bbbbbbbb-1111-2222-3333-444444444444';
const ok = (rows: object[], more = {}) => ({ availability: 'ok', rows, truncated: false, limit: 50, ...more });

type Reply = object | ((r: Route, url: URL) => unknown);
const PATHS: Record<string, string> = {
  devices: '**/api/csp/assets?*', dns: '**/api/search/dns?*', ipam: '**/api/search/ipam?*', subnet: '**/api/search/subnet?*', threat: '**/api/dossier?*',
  kentik: '**/api/kentik/traffic?*', history: '**/api/csp/ip-history?*', detail: '**/api/csp/asset-detail?*', space: '**/api/item/space?*', matches: '**/api/threat-lookup?*',
};
async function world(page: Page, over: Record<string, Reply> = {}) {
  const fx = await installBaselineWorld(page);
  const asked: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/^\/api\/(csp\/(assets|ip-history|asset-detail)|search|dossier|threat-lookup|kentik|item|csp-audit)/.test(u.pathname)) asked.push(u.pathname + u.search); });
  const replies: Record<string, Reply> = {
    devices: DEVICES,
    history: (_r: Route, u: URL) => ok(u.searchParams.has('ip') ? [NOW, OLD] : PAST),
    detail: (_r: Route, u: URL) => ({ ...ASSET_DETAIL, detail: { ...ASSET_DETAIL.detail, model: `Model of ${u.searchParams.get('cqid')}` } }),
    ...over,
  };
  for (const [key, reply] of Object.entries(replies)) {
    await page.route(PATHS[key], async (r) => {
      const json = typeof reply === 'function' ? await reply(r, new URL(r.request().url())) : reply;
      if (json) await r.fulfill({ json }).catch(() => {});
    });
  }
  return { asked, fx };
}
const open = (page: Page, q = IP) => page.goto(`/#dossier?q=${encodeURIComponent(q)}`);
const result = (page: Page) => page.locator('[data-address-result]');
const who = (page: Page, ip = IP) => page.getByRole('region', { name: `Who has had ${ip}`, exact: true });
const past = (page: Page) => page.getByRole('region', { name: 'Past addresses', exact: true });
const holder = (page: Page) => page.locator('[data-holder]');
const reading = (page: Page, key: string) => page.locator(`[data-dossier-ribbon="${key}"]`);
const source = (page: Page, key: string) => page.locator(`[data-dossier-source="${key}"]`);
const fold = (page: Page, name: string) => page.locator('.sr-fold').getByRole('button', { name: new RegExp(`^${name}`) });
const answer = (page: Page) => page.locator('[data-dossier-summary]');
// The way an account really changes under an open page: another browser tab
// switches it and this one's status read says so, up to 30 seconds later. The
// clock is moved on instead of waited for.
async function onAccount(page: Page) {
  let active = 'tenant-a';
  await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active, tenants: [] } }));
  await page.clock.install({ time: FIXED_NOW });
  return { change: () => { active = 'tenant-b'; return page.clock.runFor(31_000); } };
}
/** Waits until told, then answers. */
function gate() {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  return { held, release };
}

test.describe('in Novice', () => {
  test.use({ view: 'novice' });

  test('2, T5: an address typed in the search on Overview shows the device, its model and both timelines', async ({ page }) => {
    await world(page);
    await page.goto('/#overview');
    await page.getByRole('banner').getByRole('button', { name: 'Search', exact: true }).click();
    const box = page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox');
    await box.fill(IP);
    await box.press('Enter');
    await expect(page).toHaveURL(/#dossier\?q=10\.1\.2\.3$/);
    await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
    await expect(holder(page)).toContainText('Model of cq/new');
    await expect(who(page).getByRole('row', { name: /scanner-12/ })).toBeVisible();
    await expect(past(page).getByRole('row', { name: /10\.1\.2\.77/ })).toBeVisible();
  });

  test('3, G: each source is behind its name, a reading opens it, also the second time', async ({ page }) => {
    const { asked } = await world(page);
    await open(page);
    await expect(reading(page, 'dns')).toContainText('1 match');
    await expect(source(page, 'dns')).toBeHidden();
    const before = asked.length;
    for (let i = 0; i < 2; i++) {
      await reading(page, 'dns').getByRole('button').click();
      await expect(source(page, 'dns')).toBeInViewport();
      await expect(page.locator('#sr-dns')).toBeFocused();
      await fold(page, 'DNS records').click();
      await expect(source(page, 'dns')).toBeHidden();
    }
    expect(asked.length).toBe(before);
  });

  test('3: a source that failed says so on its closed name', async ({ page }) => {
    await world(page, { dns: { availability: 'error', reason: 'Test read failed', rows: [] } });
    await open(page);
    await expect(fold(page, 'DNS records')).toContainText("Couldn't read");
    await expect(reading(page, 'dns')).toContainText("Couldn't read");
    await expect(fold(page, 'DNS records')).toHaveAttribute('aria-expanded', 'false');
  });

  test('D: switching to Advanced and back keeps the device, what is open and what was typed, and asks nothing', async ({ page }) => {
    const { asked } = await world(page);
    await open(page);
    await who(page).getByRole('button', { name: 'scanner-12' }).click();
    await expect(holder(page)).toContainText('Model of cq/old');
    await fold(page, 'DNS records').click();
    await page.getByRole('textbox', { name: 'Search everything' }).fill('half typed');
    await expect(reading(page, 'threat')).not.toContainText('Loading');
    const before = asked.length;
    for (const view of ['Advanced', 'Novice']) {
      await showEveryPanel(page, view === 'Advanced');
      await expect(fold(page, 'DNS records')).toHaveAttribute('aria-expanded', 'true');
      await expect(holder(page).getByRole('heading', { name: 'scanner-12' })).toBeVisible();
      await expect(source(page, 'dns')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Search everything' })).toHaveValue('half typed');
    }
    expect(asked.length).toBe(before);
  });
});

test('1: every holder is dated, and an older one opens with its own dates, never as the holder now', async ({ page }) => {
  await world(page);
  await open(page);
  await expect(who(page).getByRole('row', { name: /print-srv-02/ })).toContainText('still seen');
  await expect(who(page).getByRole('row', { name: /scanner-12/ })).toContainText('Nov 20, 2025, 9:00 AM');
  await expect(holder(page)).toContainText('Last seen Jan 1, 2026');
  await expect(result(page).getByRole('heading', { name: 'Device with this address' })).toBeVisible();
  await expect(holder(page)).not.toContainText('Earlier holder');
  await who(page).getByRole('button', { name: 'scanner-12' }).click();
  await expect(holder(page).getByRole('heading', { name: 'scanner-12' })).toBeFocused();
  await expect(holder(page)).toContainText('Earlier holder');
  await expect(holder(page)).toContainText(`Last seen on Nov 20, 2025, 9:00 AM UTC. First seen with ${IP} on Oct 1, 2025, 9:00 AM UTC.`);
  await expect(holder(page)).toContainText('Model of cq/old');
  // The one seen now is a press away.
  await page.getByRole('group', { name: `Devices seen with ${IP}` }).getByRole('button', { name: /print-srv-02/ }).click();
  await expect(holder(page)).toContainText('Model of cq/new');
  await expect(page.locator('#sr-lookup')).toContainText('It does not say which device had it at the time');
});

test('1: two devices in the same period both show, and the page says they overlap', async ({ page }) => {
  await world(page, {
    devices: { ...DEVICES, total: 2, rows: [device('cq/b', 'badge-reader', '2025-12-31T10:00:00Z'), DEVICES.rows[0]] },
    history: (_r, u) => ok(u.searchParams.has('ip') ? [NOW, period('cq/b', 'badge-reader', '2025-12-20T09:00:00Z', '2025-12-31T10:00:00Z')] : PAST),
  });
  await open(page);
  await expect(who(page).locator('tbody tr')).toHaveCount(2);
  await expect(who(page)).toContainText('More than one device had this address at the same time');
  const group = page.getByRole('group', { name: `Devices seen with ${IP}` });
  await expect(group.getByRole('button')).toHaveText([/print-srv-02.*Last seen Jan 1, 2026/, /badge-reader.*Last seen Dec 31, 2025/]);
  await expect(group.getByRole('button', { name: /print-srv-02/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(result(page)).toContainText('2 managed devices seen with this address in the last 7 days');
});

test('2, 10: part of an address, a name and a website ask for no device or history, and typing asks nothing', async ({ page }) => {
  const { asked } = await world(page);
  for (const q of ['10.1.2', 'printer-02', 'watch.baseline.example', '999.1.2.3', 'aa:bb:cc:dd:ee:ff']) {
    await open(page, q);
    await expect(page.getByRole('heading', { level: 2, name: q, exact: true })).toBeVisible();
    await expect(reading(page, 'threat')).not.toContainText('Loading');
    await expect(result(page)).toHaveCount(0);
  }
  expect(asked.filter((a) => /ip-history|asset-detail/.test(a))).toEqual([]);
  const before = asked.length;
  await page.getByRole('textbox', { name: 'Search everything' }).pressSequentially('10.1.2.3');
  await page.waitForTimeout(400);
  expect(asked.length).toBe(before);
});

test('10, E: a full address asks each source once, and a device only when it is opened', async ({ page }) => {
  const { asked, fx } = await world(page);
  await open(page);
  await expect(past(page).getByRole('row', { name: /10\.1\.2\.77/ })).toBeVisible();
  await expect(reading(page, 'kentik')).not.toContainText('Loading');
  expect(asked.toSorted()).toEqual([
    '/api/csp/asset-detail?cqid=cq%2Fnew', `/api/csp/assets?q=${IP}&managed=all`, '/api/csp/ip-history?cqid=cq%2Fnew', `/api/csp/ip-history?ip=${IP}`,
    `/api/dossier?q=${IP}`, `/api/kentik/traffic?q=${IP}`, `/api/search/dns?q=${IP}`, `/api/search/ipam?q=${IP}`, `/api/search/subnet?q=${IP}`, `/api/threat-lookup?q=${IP}`,
  ]);
  await who(page).getByRole('button', { name: 'scanner-12' }).click();
  await expect(holder(page)).toContainText('Model of cq/old');
  expect(asked.slice(10).toSorted()).toEqual(['/api/csp/asset-detail?cqid=cq%2Fold', '/api/csp/ip-history?cqid=cq%2Fold']);
  expect(fx.unmatched()).toEqual([]);
});

test('3: read, empty, cut short, refused and failed show side by side, and one hides nothing else', async ({ page }) => {
  await world(page, {
    dns: ok(Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, type: 'A', absolute_name_spec: `host-${i}.example.` })), { truncated: true }),
    ipam: ok([]),
    threat: (r) => r.fulfill({ status: 403, json: { error: 'no' } }).then(() => null),
    kentik: { availability: 'error', reason: 'Kentik timed out', configured: true, rows: [] },
  });
  await open(page);
  await expect(reading(page, 'assets')).toContainText('1 match');
  await expect(reading(page, 'dns')).toContainText('More than 50 matches');
  await expect(reading(page, 'ipam')).toContainText('No matches');
  await expect(reading(page, 'threat')).toContainText('No permission');
  await expect(reading(page, 'changes')).toContainText('Does not apply');
  await expect(reading(page, 'kentik')).toContainText("Couldn't read");
  await expect(page.locator('[data-checked]')).toContainText('2 sources could not be read');
  await expect(page.locator('[data-dossier-section="dns"]')).toContainText('the search stopped at the first 50, so the number left over is unknown');
  await expect(holder(page)).toContainText('Model of cq/new');
});

test('H: a refused source points at Settings with no Try again, a failed one asks only itself again', async ({ page }) => {
  let good = false;
  const { asked } = await world(page, {
    dns: () => (good ? ok([{ id: 'r', type: 'A', absolute_name_spec: 'host.example.' }]) : { availability: 'error', reason: 'timed out', rows: [] }),
    ipam: { availability: 'error', status: 403, reason: 'the tenant API rejected these credentials', rows: [] },
  });
  await open(page);
  await fold(page, 'IP address management').click();
  const refusedWhy = page.locator('[data-dossier-why="ipam"]');
  await expect(refusedWhy).toContainText('Check the key in Settings');
  await expect(refusedWhy.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(past(page).getByRole('row', { name: /10\.1\.2\.77/ })).toBeVisible();
  await expect(reading(page, 'kentik')).not.toContainText('Loading');
  const before = asked.length;
  good = true;
  await fold(page, 'DNS records').click();
  await page.locator('[data-dossier-why="dns"]').getByRole('button', { name: 'Try again' }).click();
  await expect(source(page, 'dns')).toHaveAttribute('data-dossier-state', 'ok');
  expect(asked.slice(before)).toEqual([`/api/search/dns?q=${IP}`]);
});

test('4: a device list and a history that were cut short say so, though the answer was 200', async ({ page }) => {
  await world(page, {
    devices: { ...DEVICES, total: null, truncated: true, fetched: 1000 },
    history: ok([NOW, OLD], { truncated: true }),
  });
  await open(page);
  await expect(reading(page, 'assets')).toContainText('More than 1 match');
  await expect(result(page)).toContainText('There are more. Only the first 1,000 devices found can be shown.');
  await expect(who(page)).toContainText('Some history may be missing. Showing the newest 200 records.');
  await expect(past(page)).toContainText('Some history may be missing');
});

test('5: late answers for the address before never show under the next one', async ({ page }) => {
  const slow = gate();
  const late = async (u: URL, key: string, mine: object, other: object) => { if (u.searchParams.get(key) === IP) { await slow.held; return mine; } return other; };
  await world(page, {
    devices: (_r, u) => late(u, 'q', DEVICES, { ...DEVICES, address: '10.9.9.9', rows: [device('cq/next', 'next-device', '2026-01-01T10:00:00Z')] }),
    subnet: (_r, u) => late(u, 'q', ok([{ id: 's', address: '10.1.2.0', cidr: 24, name: 'late-net' }]), ok([{ id: 's', address: '10.9.9.0', cidr: 24, name: 'next-net' }])),
    history: (_r, u) => (u.searchParams.has('cqid') ? ok(PAST) : late(u, 'ip', ok([NOW, OLD]), ok([period('cq/next', 'next-device', '2025-12-01T11:00:00Z', '2026-01-01T11:00:00Z')]))),
  });
  await open(page);
  await expect(who(page)).toContainText('Loading');
  await open(page, '10.9.9.9');
  await expect(holder(page).getByRole('heading', { name: 'next-device' })).toBeVisible();
  slow.release();
  await page.waitForTimeout(500);
  await expect(who(page, '10.9.9.9').locator('tbody tr')).toHaveCount(1);
  await expect(who(page)).toHaveCount(0);
  await expect(holder(page).getByRole('heading', { name: 'next-device' })).toBeVisible();
  await expect(page.locator('.sr-main')).toContainText('next-net');
  await expect(page.locator('.sr')).not.toContainText('late-net');
  await expect(page.locator('.sr')).not.toContainText('print-srv-02');
});

test('5: an account switch takes every answer of the last account away', async ({ page }) => {
  const slow = gate();
  let moved = false;
  await world(page, {
    devices: async () => { if (moved) await slow.held; return moved ? { ...DEVICES, rows: [device('cq/other', 'other-account-device', '2026-01-01T10:00:00Z')] } : DEVICES; },
    history: async (_r, u) => { if (moved) await slow.held; return ok(u.searchParams.has('cqid') ? PAST : moved ? [] : [NOW, OLD]); },
    threat: async (r) => { if (moved) { await slow.held; return { unavailable: 'Test outage' }; } await r.fallback(); return null; },
  });
  const account = await onAccount(page);
  await open(page);
  await expect(holder(page)).toContainText('Model of cq/new');
  moved = true;
  await account.change();
  await expect(page.locator('.sr')).not.toContainText('print-srv-02');
  await expect(page.locator('.sr')).not.toContainText('scanner-12');
  slow.release();
  await expect(holder(page).getByRole('heading', { name: 'other-account-device' })).toBeVisible();
  await expect(reading(page, 'threat')).toContainText("Couldn't read");
  await expect(page.locator('[data-kept-result]')).toHaveCount(0);
  await expect(reading(page, 'changes')).toContainText('Does not apply');
});

test('6: an IPv6 address typed the long way is asked about in its short spelling', async ({ page }) => {
  const { asked } = await world(page, { history: ok([{ ...NOW, ip: '2001:db8::a1' }]) });
  await open(page, '2001:0DB8:0000:0000:0000:0000:0000:00A1');
  await expect(who(page, '2001:db8::a1')).toContainText('print-srv-02');
  await expect(page.locator('.sr-find')).toContainText('searched as 2001:db8::a1');
  expect(asked.filter((a) => /[?&](q|ip)=/.test(a)).every((a) => a.includes('=2001%3Adb8%3A%3Aa1'))).toBe(true);
});

test('7: one address in two IP spaces shows both, and their names come when asked for', async ({ page }) => {
  const { asked } = await world(page, {
    ipam: ok([{ id: 'a', address: IP, state: 'used', space: SPACE_A }, { id: 'b', address: IP, state: 'free', space: SPACE_B }]),
    subnet: ok([{ id: 's1', address: '10.1.2.0', cidr: 24, name: 'branch-lan', space: SPACE_A }, { id: 's2', address: '10.1.0.0', cidr: 16, name: 'lab-lan', space: SPACE_B }]),
    space: (_r, u) => ok([{ id: u.searchParams.get('id'), name: u.searchParams.get('id') === SPACE_A ? 'Branches' : 'Lab' }]),
  });
  await open(page);
  const spaces = page.locator('[data-address-spaces]');
  await expect(spaces).toContainText('This address is in 2 IP spaces.');
  const items = spaces.getByRole('listitem');
  await expect(items).toHaveText([/10\.1\.2\.0\/24 \(branch-lan\) · used.*aaaaaaaa…/, /10\.1\.0\.0\/16 \(lab-lan\) · free.*bbbbbbbb…/]);
  expect(asked.filter((a) => a.includes('/api/item/'))).toEqual([]);
  for (const i of [0, 1]) await items.nth(i).getByRole('button', { name: 'Show its name' }).click();
  await expect(items.nth(0).getByRole('link')).toHaveText('Branches');
  await expect(items.nth(1).getByRole('link')).toHaveText('Lab');
  await expect(items.nth(0).getByRole('link')).toHaveAttribute('href', /kind=space.*id=ipam%2Fip_space%2Faaaaaaaa/);
  await expect(source(page, 'ipam')).toContainText('used');
  await expect(page.locator('[data-dossier-extra="ipam"]')).toContainText('free');
});

test('8, A: nobody in the last 7 days is said as that, unmanaged devices are asked for, and history may be missing', async ({ page }) => {
  const { asked } = await world(page, { devices: { ...ASSETS_BY_ADDRESS_NONE, address: IP }, history: ok([OLD]) });
  await open(page);
  await expect(result(page)).toContainText('No managed device with this address was seen in the last 7 days.');
  await expect(source(page, 'assets')).toContainText('No managed device with that address was seen in the last 7 days');
  await expect(who(page)).toContainText('an old holder may be missing');
  expect(asked.find((a) => a.includes('/csp/assets'))).toContain('managed=all');
  // The old holder is listed and not opened by itself.
  await expect(holder(page)).toHaveCount(0);
});

test('A: an address with no record is not called free when a device was just seen on it, or before its history answered', async ({ page }) => {
  const slow = gate();
  await world(page, {
    devices: { ...ASSETS_BY_ADDRESS_NONE, address: IP }, dns: ok([]), ipam: ok([]), subnet: ok([{ id: 's', address: '10.1.2.0', cidr: 24, name: 'branch-lan' }]),
    history: async () => { await slow.held; return ok([NOW]); },
  });
  await open(page);
  await expect(reading(page, 'ipam')).toContainText('No matches');
  await expect(reading(page, 'dns')).toContainText('No matches');
  await expect(answer(page)).toHaveCount(0);
  slow.release();
  await expect(answer(page)).toContainText(`${IP} may still be in use: a device was last seen on it Jan 1, 2026, 11:00 AM UTC. It's inside network 10.1.2.0/24 (branch-lan).`);
  await expect(answer(page)).not.toContainText('looks free');
});

test('C, F: looking it up again keeps the device being read, and a failed one keeps its time', async ({ page }) => {
  let turn = 0;
  await world(page, { devices: () => (turn === 2 ? { availability: 'error', reason: 'timed out', rows: [] } : turn === 1 ? { ...DEVICES, rows: [device('cq/z', 'newer-device', '2026-01-01T11:59:00Z')] } : DEVICES) });
  await open(page);
  await expect(page.locator('[data-checked]')).toHaveText(/^Checked \d+:00/);
  await expect(holder(page)).toContainText('Model of cq/new');
  await fold(page, 'Threat matches and full report').click();
  const again = async () => { const done = page.waitForResponse('**/api/csp/assets?*'); await page.getByRole('button', { name: 'Look up again' }).click(); await done; };
  turn = 1;
  await again();
  await expect(holder(page)).toContainText('No longer in this list. Pick another device.');
  await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
  await expect(page.getByRole('group', { name: `Devices seen with ${IP}` })).toContainText('newer-device');
  turn = 2;
  await expect(page.getByRole('button', { name: 'Look up again' })).toBeEnabled();
  await again();
  await expect(result(page)).toContainText(/Couldn't refresh the devices\. These are from \d+:00/);
  await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
});

test('3: devices that could not be read say so with Try again, beside the history', async ({ page }) => {
  let good = false;
  await world(page, { devices: () => (good ? DEVICES : { availability: 'error', reason: 'timed out', rows: [] }) });
  await open(page);
  await expect(result(page)).toContainText('The devices with this address could not be read.');
  await expect(result(page)).not.toContainText('No managed device');
  await expect(who(page).locator('tbody tr')).toHaveCount(2);
  good = true;
  await result(page).getByRole('button', { name: 'Try again' }).click();
  await expect(holder(page)).toContainText('Model of cq/new');
});

const NOBODY = { devices: { ...ASSETS_BY_ADDRESS_NONE, address: IP }, dns: ok([]), ipam: ok([]), subnet: ok([{ id: 's', address: '10.1.2.0', cidr: 24, name: 'branch-lan' }]) };

for (const [why, history] of [
  ['failed', { availability: 'error', reason: 'timed out', rows: [] }],
  ['was refused', (r: Route) => r.fulfill({ status: 403, json: { error: 'no' } }).then(() => null)],
  ['was cut at 200', ok([OLD], { truncated: true })],
] as [string, Reply][]) {
  test(`finding 1: an address is not called free when its history ${why}`, async ({ page }) => {
    await world(page, { ...NOBODY, history });
    await open(page);
    await expect(answer(page)).toContainText('Nothing found so far, but who has had it could not be checked, so it may still be in use.');
    await expect(answer(page)).not.toContainText('looks free');
  });
}

test('recheck 1: a period with no readable last sighting is never free, and one over a day old is', async ({ page }) => {
  const rows = [{ ...OLD, to_time: null, last_discovered: null }];
  await world(page, { ...NOBODY, history: () => ok(rows) });
  await open(page);
  await expect(answer(page)).toContainText(`${IP} may still be in use: its history has a device on it with no record of when it was last seen.`);
  await expect(who(page).getByRole('row', { name: /scanner-12/ })).toContainText('Not recorded');
  rows[0] = OLD as never;
  await fold(page, 'Threat matches and full report').click();
  await page.getByRole('button', { name: 'Look up again' }).click();
  await expect(answer(page)).toContainText(`${IP} looks free.`);
});

test('recheck 2: a device that overlaps a later one is not an earlier holder', async ({ page }) => {
  await world(page, { ...NOBODY, history: (_r, u) => ok(u.searchParams.has('cqid') ? PAST : [NOW, period('cq/both', 'badge-reader', '2025-11-20T09:00:00Z', '2025-12-20T09:00:00Z')]) });
  await open(page);
  await who(page).getByRole('button', { name: 'badge-reader' }).click();
  await expect(holder(page)).toContainText('Last seen on Dec 20, 2025, 9:00 AM UTC.');
  await expect(holder(page)).not.toContainText('Earlier holder');
});

test('recheck 3: a list with a total above its limit is cut short, though the answer does not say so', async ({ page }) => {
  const some = { availability: 'ok', limit: 50, total: 73 };
  await world(page, {
    ipam: { ...some, rows: [{ id: 'a', address: IP, state: 'used', space: SPACE_A }, { id: 'b', address: IP, state: 'free', space: SPACE_B }] },
    subnet: { ...some, rows: [{ id: 's1', address: '10.1.2.0', cidr: 24, name: 'branch-lan', space: SPACE_A }] },
  });
  await open(page);
  const spaces = page.locator('[data-address-spaces]');
  await expect(spaces).toContainText('This address is in at least 2 IP spaces. Only the first 2 address records could be read. Only the first networks could be read.');
  await expect(spaces.getByRole('listitem')).toHaveText([/branch-lan/, /^Network could not be read/]);
});

test('finding 2: a holder only the history knows opens, not an earlier one from the device list', async ({ page }) => {
  await world(page, { devices: { ...DEVICES, rows: [device('cq/old', 'scanner-12', '2026-01-01T10:00:00Z')] } });
  await open(page);
  await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
  await expect(holder(page)).toContainText(`First seen with ${IP} on Dec 1, 2025, 11:00 AM UTC, and again in the last 24 hours.`);
  await expect(result(page).getByRole('heading', { name: 'Device from the address history' })).toBeVisible();
  await expect(result(page).getByRole('heading', { name: 'Device with this address' })).toHaveCount(0);
});

test('finding 2: with no managed device, the holder still seen opens and the list says which devices it covers', async ({ page }) => {
  await world(page, NOBODY);
  await open(page);
  await expect(result(page)).toContainText('No managed device with this address was seen in the last 7 days.');
  await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
});

test('finding 2: a later holder found on looking again is named above the device that stays open', async ({ page }) => {
  let more = false;
  await world(page, { history: (_r, u) => ok(u.searchParams.has('cqid') ? PAST : more ? [period('cq/late', 'late-laptop', '2026-01-01T11:30:00Z', '2026-01-01T11:50:00Z'), { ...NOW, to_time: '2026-01-01T11:20:00Z', last_discovered: '2026-01-01T11:20:00Z' }] : [NOW, OLD]) });
  await open(page);
  await expect(holder(page)).toContainText('Model of cq/new');
  more = true;
  await fold(page, 'Threat matches and full report').click();
  await page.getByRole('button', { name: 'Look up again' }).click();
  await expect(result(page)).toContainText(`The history shows late-laptop still seen on ${IP}.`);
  await expect(holder(page).getByRole('heading', { name: 'print-srv-02' })).toBeVisible();
  await result(page).getByRole('button', { name: 'Show it' }).click();
  await expect(holder(page)).toContainText('Model of cq/late');
});

test('finding 3: a holder nobody came after is not an earlier holder', async ({ page }) => {
  await world(page, { ...NOBODY, history: (_r, u) => ok(u.searchParams.has('cqid') ? PAST : [OLD]) });
  await open(page);
  await who(page).getByRole('button', { name: 'scanner-12' }).click();
  await expect(holder(page)).toContainText(`Last seen on Nov 20, 2025, 9:00 AM UTC. First seen with ${IP} on Oct 1, 2025, 9:00 AM UTC.`);
  await expect(holder(page)).not.toContainText('Earlier holder');
  await expect(result(page).getByRole('heading', { name: 'Device from the address history' })).toBeVisible();
  await expect(result(page).getByRole('heading', { name: 'Device with this address' })).toHaveCount(0);
});

const TWO = ok([{ id: 'a', address: IP, state: 'used', space: SPACE_A }, { id: 'b', address: IP, state: 'free', space: SPACE_B }]);
test('finding 4, 6: a subnet read that is under way or failed is never "No network on record", and the count is a floor', async ({ page }) => {
  const slow = gate();
  let good = false;
  const { asked } = await world(page, { ipam: TWO, subnet: async () => { await slow.held; return good ? ok([{ id: 's1', address: '10.1.2.0', cidr: 24, name: 'branch-lan', space: SPACE_A }]) : { availability: 'error', reason: 'timed out', rows: [] }; } });
  await open(page);
  const spaces = page.locator('[data-address-spaces]');
  await expect(spaces.getByRole('listitem')).toHaveText([/^Checking its network… · used/, /^Checking its network… · free/]);
  slow.release();
  await expect(spaces.getByRole('listitem')).toHaveText([/^Network could not be read · used/, /^Network could not be read · free/]);
  await expect(spaces).toContainText('This address is in at least 2 IP spaces. Networks could not be read.');
  const before = asked.length;
  good = true;
  await spaces.getByRole('button', { name: 'Try again' }).click();
  await expect(spaces.getByRole('listitem')).toHaveText([/branch-lan/, /^No network on record · free/]);
  await expect(spaces).toContainText('This address is in 2 IP spaces.');
  expect(asked.slice(before)).toEqual([`/api/search/subnet?q=${IP}`]);
});

test('finding 4: an IPv6 address says its subnet was not looked up', async ({ page }) => {
  await world(page, { ipam: TWO });
  await open(page, '2001:db8::a1');
  await expect(page.locator('[data-address-spaces]').getByRole('listitem')).toHaveText([/^Network not looked up for IPv6 · used/, /^Network not looked up for IPv6 · free/]);
  await expect(page.locator('[data-address-spaces]')).not.toContainText('No network on record');
});

test('finding 6: one IP space known and a failed read says the others could not be checked', async ({ page }) => {
  await world(page, { ipam: { availability: 'error', reason: 'timed out', rows: [] }, subnet: ok([{ id: 's1', address: '10.1.2.0', cidr: 24, name: 'branch-lan', space: SPACE_A }]) });
  await open(page);
  await expect(page.locator('[data-address-spaces]')).toContainText('This address is in at least 1 IP space. Others could not be checked. IP address management could not be read.');
});

test.describe('in New York', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('finding 5: every time on the page is on one clock, in one style, and the page says which', async ({ page }) => {
    await world(page);
    await open(page);
    await expect(holder(page)).toContainText('Last seen Jan 1, 2026, 6:00 AM');
    await expect(who(page).getByRole('row', { name: /print-srv-02/ })).toContainText('Dec 1, 2025, 6:00 AM EST');
    await expect(past(page)).toContainText('Sep 1, 2025, 5:00 AM EDT');
    await expect(page.locator('[data-checked]')).toContainText('Checked 7:00 AM');
    await expect(page.locator('[data-checked]')).toContainText('Times on this page are in Eastern Time.');
    await expect(page.locator('.sr')).not.toContainText('UTC');
  });
});

test('finding 7: an account switch asks each read once, the history and the device details too', async ({ page }) => {
  const { asked } = await world(page);
  const account = await onAccount(page);
  await open(page);
  await expect(past(page).getByRole('row', { name: /10\.1\.2\.77/ })).toBeVisible();
  await expect(reading(page, 'kentik')).not.toContainText('Loading');
  const first = asked.toSorted();
  asked.length = 0;
  await account.change();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  // The shared refresh spreads itself over half a second; a second ask would come by then.
  await page.waitForTimeout(2500);
  expect(asked.toSorted()).toEqual(first);
  await expect(holder(page)).toContainText('Model of cq/new');
  await expect(past(page).getByRole('row', { name: /10\.1\.2\.77/ })).toBeVisible();
});

test('11: Block this website, Copy and Reserve it are where they were', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(baseURL!).origin }).catch(() => {});
  await world(page, { ipam: ok([{ id: 'a', address: IP, state: 'used', space: SPACE_A }]) });
  await open(page, 'watch.baseline.example');
  await expect(page.locator('.sr-main').getByRole('button', { name: 'Block this website' })).toBeVisible();
  await expect(page.locator('[data-item-actions]').getByRole('button', { name: 'Copy' })).toBeVisible();
  await open(page);
  await expect(page.getByRole('button', { name: 'Block this website' })).toHaveCount(0);
  await fold(page, 'IP address management').click();
  await source(page, 'ipam').getByRole('link', { name: IP }).click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText(['Open', 'Reserve it', 'Copy']);
});

test('J: the keyboard searches, opens a source and an older holder, and comes to the device', async ({ page }) => {
  await world(page);
  await page.goto('/#dossier');
  const box = page.getByRole('textbox', { name: 'Search everything' });
  await box.focus();
  await page.keyboard.type(IP);
  await page.keyboard.press('Enter');
  await reading(page, 'threat').getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#sr-threat')).toBeFocused();
  await who(page).getByRole('button', { name: 'scanner-12' }).focus();
  await page.keyboard.press('Enter');
  await expect(holder(page).getByRole('heading', { name: 'scanner-12' })).toBeFocused();
});

// Pictures for the reviewer: LOOK_19_PICTURES=<folder>.
const PICTURES = process.env.LOOK_19_PICTURES;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const view of ['novice', 'advanced'] as const) for (const theme of ['light', 'dark'] as const) {
  test.describe(`${view} ${theme}`, () => {
    test.use({ view });
    test(`J: ${view}, ${theme}: readable text, nothing sideways at every width`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
      await world(page, {
        ipam: ok([{ id: 'a', address: IP, state: 'used', space: SPACE_A }, { id: 'b', address: IP, state: 'free', space: SPACE_B }]),
        kentik: { availability: 'error', reason: 'timed out', configured: true, rows: [] },
      });
      for (const [name, q] of [['address', IP], ['website', 'watch.baseline.example']]) {
        await open(page, q);
        await expect(reading(page, 'threat')).toContainText('Not flagged');
        if (q === IP) await expect(past(page)).toContainText('10.1.2.77');
        await fold(page, 'DNS records').click();
        for (const [width, height] of [[1440, 900], [1000, 900]] as const) await test.step(`${name}, ${width} wide`, async () => {
          await resizeTo(page, width, height);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
          expect(await page.locator('.sr').evaluate((root) => {
            const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
            const px = (c: string, under = [255, 255, 255]) => { ctx.fillStyle = `rgb(${under.join(' ')})`; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
            const behind = (el: Element | null): number[] => (el ? px(getComputedStyle(el).backgroundColor, behind(el.parentElement)) : [255, 255, 255]);
            return [...root.querySelectorAll('h1, h2, h3, h4, p, dt, dd, a, b, strong, span, td, th, button:not(:disabled)')].filter((el) => el.checkVisibility() && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((el) => {
              const bg = behind(el), [a, b] = [lum(px(getComputedStyle(el).color, bg)), lum(bg)];
              return { text: el.textContent!.slice(0, 40), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
            }).filter((x) => x.ratio < 4.5);
          })).toEqual([]);
          if (PICTURES && width > 320) { await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); }); await page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-${view}.png`, fullPage: true }); }
        });
        await fold(page, 'DNS records').click(); // closed again for the next search
      }
    });
  });
}
