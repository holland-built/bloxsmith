import { type Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The flow redesign of 2026-10-29, corrected on 2026-10-30, and Overview made a
// service board on 2026-11-09: the app opens on the board, every open issue on
// its service's row with the charts below, the everyday jobs sit in a rail (a bottom bar on a phone), and one box
// takes both lookups and questions. Measured before: 2 clicks and 1,814 rows to
// see what was wrong; the main button opened the admin subnet builder.

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function feeds(page: Page, { incidents, hosts, sec, signals, crit = 3 }: { incidents?: unknown[] | null; hosts?: unknown[]; sec?: unknown; signals?: unknown[]; crit?: number }) {
  await page.route('**/api/incidents', (r) =>
    incidents === null ? r.fulfill({ status: 500, body: 'boom' }) : r.fulfill(json({ incidents: incidents ?? [], signals: signals ?? [] })),
  );
  await page.route('**/api/hub/security*', (r) => r.fulfill(json(sec ?? { availability: 'ok', counts: { critical: 0, high: 0 } })));
  await page.route('**/api/data', (r) =>
    r.fulfill(json({ _meta: { hosts: 'ok' }, _totals: { hosts: (hosts ?? []).length, subnets: 10, subnetsCrit: crit, subnetsWarn: 5 }, hosts: hosts ?? [] })),
  );
}

test('with no page named, the app opens on Overview: the service board, with the charts below it', async ({ page }) => {
  await feeds(page, {
    incidents: [
      { key: 'dns-ttl-anomaly', category: 'dns-ttl-anomaly', count: 64, severity: 'warn' },
      { key: 'subnet-utilization', category: 'subnet-utilization', count: 1746, severity: 'crit' },
    ],
    hosts: [{ name: 'a', status: 'error' }, { name: 'b', status: 'online' }],
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Overview/);
  const board = page.locator('[data-board]');
  await expect(board).toBeVisible();
  // The graphs are on the first screen, not behind a click.
  await expect(page.locator('[data-panel-id]').first()).toBeVisible();
  // Each issue sits open on its own service's row; nothing is folded.
  await expect(page.locator('[data-inbox-row]')).toHaveCount(3);
  const hosts = board.locator('[data-board-row="Hosts"] [data-inbox-row="hosts-offline"]');
  const ipam = board.locator('[data-board-row="IPAM"] [data-inbox-row="subnet-utilization"]');
  const dns = board.locator('[data-board-row="DNS"] [data-inbox-row="dns-ttl-anomaly"]');
  await expect(hosts).toContainText('Critical');
  await expect(hosts).toContainText('1 of 2 hosts is not online');
  await expect(hosts.getByRole('link', { name: 'Ask the AI: Which hosts are not online?' })).toHaveAttribute('href', '#ai?q=Which%20hosts%20are%20not%20online%3F');
  await expect(ipam).toContainText('Critical');
  await expect(ipam).toContainText('1,746 networks are 70% full or more');
  await expect(ipam).toContainText('3 are 90% full or more');
  await expect(dns).toContainText('Warning');
  await expect(dns).toContainText('64 zones have DNS timing problems');
  await expect(board).not.toContainText('×');
  // The sentence is the link; there is no column of buttons.
  await expect(ipam.getByRole('link', { name: '1,746 networks are 70% full or more' })).toHaveAttribute('href', '#network?minUtil=70&links=1');
  await expect(board.locator('a.bg-accent')).toHaveCount(0);
});

test('an incident made of one finding says the finding itself, not "1 ×"', async ({ page }) => {
  await feeds(page, {
    incidents: [
      { key: 'dnssec-unsigned', category: 'dnssec-unsigned', count: 1, severity: 'warn', message: '1 dnssec unsigned' },
      { key: 'subnet-utilization', category: 'subnet-utilization', count: 1, severity: 'warn', message: '1 subnet utilization' },
    ],
    signals: [
      { category: 'dnssec-unsigned', message: '602 of 602 DNS zones unsigned (DNSSEC)', severity: 'warn' },
      { category: 'subnet-utilization', message: 'Windows Wireless at 80% utilization', severity: 'warn' },
    ],
    hosts: [{ name: 'b', status: 'online' }],
  });
  await page.route('**/api/data', (r) =>
    r.fulfill(json({ _meta: { hosts: 'ok' }, _totals: { hosts: 1, subnets: 10, subnetsCrit: 0, subnetsWarn: 1 }, hosts: [{ name: 'b', status: 'online' }] })),
  );
  await page.goto('/');
  const board = page.locator('[data-board]');
  await expect(board.locator('[data-board-row="DNS"]')).toContainText('602 of 602 DNS zones not signed (DNSSEC)', { timeout: 20_000 });
  const full = board.locator('[data-board-row="IPAM"] [data-inbox-row="subnet-utilization"]');
  await expect(full).toContainText('Windows Wireless is 80% full');
  await expect(full).toContainText('none at 90% yet');
  await expect(full).not.toContainText('0 are 90% full');
});

test('unsigned public zones are a grey Note below warnings, "Ask AI" shows on hover, and the board folds to one line', async ({ page }) => {
  await feeds(page, {
    incidents: [
      { key: 'dnssec-unsigned', category: 'dnssec-unsigned', count: 1, severity: 'info', message: '1 dnssec unsigned' },
      { key: 'dns-ttl-anomaly', category: 'dns-ttl-anomaly', count: 64, severity: 'warn' },
    ],
    signals: [{ category: 'dnssec-unsigned', message: '3 of 4 DNS zones with public names not signed (DNSSEC)', severity: 'info' }],
    hosts: [{ name: 'b', status: 'online' }],
  });
  await page.goto('/');
  const dns = page.locator('[data-board] [data-board-row="DNS"] [data-inbox-row]');
  await expect(dns).toHaveCount(2, { timeout: 20_000 });
  // Owner, 2026-11-09: only public zones need signing, and even that is minor.
  await expect(dns.nth(0)).toContainText('Warning');
  await expect(dns.nth(1)).toContainText('Note: 3 of 4 DNS zones with public names not signed (DNSSEC)');

  // The list above the board grows as its readings answer, so let the last one land first.
  await expect(page.locator('[data-failed-source="lookups"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');

  // "Ask AI" is not printed on every line: hidden until the line is hovered.
  const ask = dns.nth(1).getByRole('link', { name: /^Ask the AI:/ });
  await expect(ask).toHaveCSS('opacity', '0');
  await dns.nth(1).hover();
  await expect(ask).toHaveCSS('opacity', '1');
  // Keyboard: focusing the issue's own link shows its "Ask AI" too.
  await page.mouse.move(0, 0);
  await dns.nth(0).getByRole('link').first().focus();
  await expect(dns.nth(0).getByRole('link', { name: /^Ask the AI:/ })).toHaveCSS('opacity', '1');

  // The board folds to a one-line count, and stays folded after a reload.
  const toggle = page.getByRole('button', { name: 'Service details', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(page.locator('[data-board]')).toBeHidden();
  // IPAM needs action for the 3 subnets 90% full in the fake inventory.
  await expect(page.locator('[data-board-summary]')).toHaveText('DNS 1 warning, 1 note · IPAM 1 critical · some items not checked');
  await page.reload();
  await expect(page.locator('[data-board-summary]')).toHaveText('DNS 1 warning, 1 note · IPAM 1 critical · some items not checked', { timeout: 20_000 });
  await toggle.click();
  await expect(page.locator('[data-board]')).toBeVisible();
});

test('a quiet day says "None open" on every service row', async ({ page }) => {
  // No subnet 90% full either: those are an open IPAM item even with no incident.
  await feeds(page, { incidents: [], hosts: [{ name: 'b', status: 'online' }], crit: 0 });
  await page.goto('/');
  for (const name of ['DNS', 'DHCP', 'IPAM', 'Hosts', 'Security']) {
    await expect(page.locator(`[data-board] [data-board-row="${name}"]`)).toContainText('No open issues', { timeout: 20_000 });
  }
  await expect(page.locator('[data-inbox-row]')).toHaveCount(0);
  await expect(page.locator('[data-board] [data-board-row="Other"]')).toHaveCount(0);
});

test('the box looks up an address, and a question waits in the chat until it is sent', async ({ page }) => {
  await feeds(page, {});
  let asked = 0;
  await page.route('**/api/query', (r) => { asked++; return r.fulfill(json({ answer: 'x' })); });
  await page.goto('/');
  const box = page.locator('[data-onebox]');
  await box.fill('10.80.0.5');
  await expect(page.getByText('Enter: Look it up')).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/#dossier\?q=10\.80\.0\.5$/);

  await page.goto('/#overview');
  await page.locator('[data-onebox]').fill('Which hosts are offline?');
  await page.locator('[data-onebox]').press('Enter');
  // The question is in the box and nothing is sent until Enter. The q leaves
  // the address, so a reload doesn't put it back or ask it again.
  const chat = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await expect(chat).toHaveValue('Which hosts are offline?');
  await expect(chat).toBeFocused();
  await page.waitForTimeout(500);
  expect(asked).toBe(0);
  await chat.press('Enter');
  await expect(page.getByRole('log')).toContainText('Which hosts are offline?');
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveURL(/#ai$/);
  await page.reload();
  await page.waitForTimeout(500);
  expect(asked).toBe(1);
});

test('the side menu lists jobs once and marks a bookmarked address job', async ({ page }) => {
  await feeds(page, {});
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#selfservice');
  const rail = page.locator('[data-job-rail]');
  await expect(rail.getByRole('button', { name: 'Make a change pages' })).toHaveAttribute('aria-expanded', 'true');
  await expect(rail.getByRole('group', { name: 'Make a change', exact: true }).getByRole('link')).toHaveText([
    'Reserve an IP', 'Create a network', 'Create or edit an item', 'Block or allow websites',
  ]);
  await expect(rail.getByRole('link', { name: 'Make a change', exact: true })).toHaveAttribute('href', '#automate');
  await expect(rail.getByRole('link', { name: 'Reserve an IP', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(rail.locator(':scope > a')).toHaveCount(0);
  await expect(page.locator('main h1')).toHaveText('Reserve an IP');
});

test('on a phone All pages holds the six groups without a duplicate bottom bar', async ({ page }) => {
  await installBaselineWorld(page);
  await feeds(page, {});
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/');
  await expect(page.locator('[data-job-bar]')).toHaveCount(0);
  await expect(page.locator('[data-job-rail]')).toBeHidden();
  await page.getByRole('button', { name: 'All pages', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'All pages' });
  await expect(menu.getByRole('group')).toHaveCount(6);
  await expect(menu.getByRole('menuitem')).toHaveCount(31);
  await expect(menu.getByRole('menuitem', { name: 'Regional sites', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Check risky names', exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('See full subnets lands on the network table, not the charts above it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('/#network?minUtil=90&focus=subnets');
  await expect(page.locator('[data-panel-id="network-exhaustion"]')).toBeInViewport();
});

test('while security events are still loading, the Security row does not say "None open"', async ({ page }) => {
  await feeds(page, { incidents: [], hosts: [{ name: 'b', status: 'online' }] });
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.unroute('**/api/hub/security*');
  await page.route('**/api/hub/security*', async (r) => {
    await held;
    await r.fulfill(json({ availability: 'ok', counts: { critical: 0, high: 0 } }));
  });
  await page.goto('/');
  const sec = page.locator('[data-board] [data-board-row="Security"]');
  await expect(sec).toContainText('Checking…');
  await page.waitForTimeout(500);
  await expect(sec).not.toContainText('No open issues');
  release();
  await expect(sec).toContainText('No open issues');
});

test('a second question from the header box while on the AI page waits in the box too', async ({ page }) => {
  await feeds(page, {});
  const asked: string[] = [];
  await page.route('**/api/query', (r) => { asked.push(r.request().postDataJSON().question); return r.fulfill(json({ answer: 'x' })); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#ai?q=' + encodeURIComponent('Which hosts are offline?'));
  const chat = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await expect(chat).toHaveValue('Which hosts are offline?');
  await chat.press('Enter');
  await expect.poll(() => asked).toEqual(['Which hosts are offline?']);
  const box = page.locator('header [data-onebox]');
  await box.fill('why are my subnets full?');
  await box.press('Enter');
  await expect(chat).toHaveValue('why are my subnets full?');
  await page.waitForTimeout(300);
  expect(asked).toEqual(['Which hosts are offline?']);
  await chat.press('Enter');
  await expect.poll(() => asked).toEqual(['Which hosts are offline?', 'why are my subnets full?']);
});
