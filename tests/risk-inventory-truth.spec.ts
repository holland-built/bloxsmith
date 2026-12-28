import { test, expect } from './fixtures';
import { installSecurityHours, dataPayload, HOST_TRIAGE, installBaselineWorld } from './page-fixtures';

// GUI audit round 1, job w3b (2026-11-25): Risk and Inventory pages must not
// show a failed read as zero, as "none found", or under another panel's name,
// and their panel headers must fit on a phone.

type Page = import('@playwright/test').Page;
type Box = { x: number; y: number; width: number; height: number };

// A request that failed outright, the way the audit's fail state did it.
const fail = (page: Page, glob: string) =>
  page.route(glob, (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream timeout"}' }));

const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

test.describe('Security', () => {
  test('review 3: a failed exposed-surface request gives its reason, not just "unavailable"', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/csp/exposed-hostnames*');
    await fail(page, '**/api/csp/exposed-ips*');
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Exposure/ }).click();
    const card = panel(page, 'security-exposed-surface');
    await expect(card.getByText("Couldn't load Exposed surface information")).toBeVisible();
    await expect(card.getByText('upstream timeout')).toBeVisible();
  });

  test('C1: exposed surface says it could not load, never "none found", when both requests fail', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/csp/exposed-hostnames*');
    await fail(page, '**/api/csp/exposed-ips*');
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Exposure/ }).click();
    const card = panel(page, 'security-exposed-surface');
    await expect(card.getByText("Couldn't load Exposed surface information")).toBeVisible();
    await expect(card.getByText('No hostnames found')).toHaveCount(0);
    await expect(card.getByText('No IP addresses found')).toHaveCount(0);
    await expect(card.getByText(/\b0 hostnames\b|\b0 IPs\b|of 0\b/)).toHaveCount(0);
  });

  test('C6: the list has one named filter box and no row of severity buttons', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await installBaselineWorld(page);
    await page.goto('/#security');
    const card = page.locator('[data-sec-list]');
    await expect(card.getByRole('group', { name: 'Show by severity' })).toHaveCount(0);
    const box = card.getByRole('textbox', { name: 'Filter requests' });
    await expect(box).toBeVisible();
    expect((await box.boundingBox())!.height, 'the filter box is at least 24px tall').toBeGreaterThanOrEqual(24);
    await box.fill('watch');
    await expect(card.locator('tr[data-list-row]')).toHaveCount(1);
  });

  test('C11: threat events by hour gives one total in the header, legend and note', async ({ page }) => {
    await installBaselineWorld(page);
    await installSecurityHours(page);
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = panel(page, 'security-threat-events');
    await expect(card.locator('.recharts-surface, svg').first()).toBeVisible();
    const legend = await card.locator('div.gap-x-4 b').allTextContents();
    const legendTotal = legend.reduce((n, t) => n + Number(t.replace(/,/g, '')), 0);
    const head = (await card.getByText(/^[\d,]+ (of [\d,]+ )?events?$/).first().textContent())!.trim();
    const headTotal = Number(head.replace(/^([\d,]+ of )?([\d,]+).*$/, '$2').replace(/,/g, ''));
    expect(headTotal, `header "${head}" vs legend ${legendTotal}`).toBe(legendTotal);
    const note = await card.getByText(/^Showing the newest/).textContent();
    expect(note).toContain(` of ${legendTotal.toLocaleString()} `);
  });
});

test.describe('Incidents', () => {
  test('review 1: a failed incidents read shows no count beside the triage error', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/incidents*');
    await page.goto('/#incidents');
    const card = panel(page, 'incidents-triage');
    await expect(card.getByText("Couldn't load Incidents information")).toBeVisible();
    await expect(card.locator('[data-triage-count]')).toHaveCount(0);
  });

  test('C2: a failed incidents read draws no dash tiles under the error', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/incidents*');
    await page.goto('/#incidents');
    const card = panel(page, 'incidents-severity');
    await expect(card.getByText("Couldn't load Severity counts")).toBeVisible();
    await expect(card.locator('.ov-kpi')).toHaveCount(0);
  });

  test('C10: a failed action read is named "Action volume", not another panel', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/actions*');
    await page.goto('/#incidents');
    const card = panel(page, 'incidents-action-volume');
    await expect(card.getByText("Couldn't load Action volume")).toBeVisible();
    await expect(card.getByText(/Couldn't load suggested actions/i)).toHaveCount(0);
  });

  test('C5: the triage header fits on a phone without squashing its buttons', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await installBaselineWorld(page);
    await page.goto('/#incidents');
    const card = panel(page, 'incidents-triage');
    const clear = card.getByRole('button', { name: 'Clear seen marks' });
    await expect(clear).toBeVisible();
    // The temporary button is replaced when its component finishes loading.
    // Measure the final header with its count in place.
    await expect(clear).not.toHaveClass(/ax-button-plain/);
    await expect(card.locator('[data-triage-count]')).toBeVisible();
    const c = (await clear.boundingBox())!;
    expect(c.height, '"Clear seen marks" stays on one line').toBeLessThan(40);
    const cardBox = (await card.boundingBox())!;
    for (const other of [card.getByRole('button', { name: /^About/ }), card.getByLabel('Filter incidents')]) {
      const o = (await other.boundingBox())!;
      expect(overlaps(c, o), 'the button does not run into its neighbours').toBe(false);
    }
    const count = card.locator('[data-triage-count]');
    const n = (await count.boundingBox())!;
    expect(n.width, 'the count is not squashed').toBeGreaterThan(4);
    expect(n.x + n.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    expect(c.x + c.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  });
});

test.describe('Panel header', () => {
  test('C5: a short-title panel keeps its controls clear of the ⓘ button', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await installBaselineWorld(page);
    await page.goto('/#incidents');
    const card = panel(page, 'incidents-triage');
    const title = card.getByRole('heading', { name: 'Open incidents' });
    await expect(title).toBeVisible();
    const about = (await card.getByRole('button', { name: /^About/ }).boundingBox())!;
    for (const control of [card.getByLabel('Filter incidents'), card.getByRole('button', { name: 'Clear seen marks' })]) {
      const c = (await control.boundingBox())!;
      expect(overlaps(c, about), 'the control is clear of the ⓘ button').toBe(false);
    }
  });
});

test.describe('Audit', () => {
  test('C9: no "0 recorded events" beside a failed audit log read', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/audit/log*');
    await page.goto('/#audit');
    await page.getByRole('tab', { name: /^Summary/ }).click();
    const card = panel(page, 'audit-activity-summary');
    await expect(card.getByText("Couldn't load Audit log")).toBeVisible();
    await expect(card.getByText(/recorded events?/)).toHaveCount(0);
  });
});

test.describe('Changes', () => {
  test('C13: the row limit and the tile lines use plain words', async ({ page }) => {
    await installBaselineWorld(page);
    await page.goto('/#changes');
    const cap = page.locator('[data-changes-cap]');
    await expect(cap).toContainText("Showing only the 500 most recent changes in the last 24 hours, newest first. Older changes from these 24 hours, if there are any, weren't read.");
    await expect(page.getByText('older rows not read')).toHaveCount(0);
    await expect(page.getByText(/Only the 500 most recent/)).toHaveCount(0);
  });

  test('C13: a failed read names no time window the header does not show', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/csp-audit*');
    await page.goto('/#changes');
    await expect(page.locator('[data-feed-unavailable]').first()).toBeVisible();
    await expect(page.locator('[data-changes-window]').filter({ hasText: /24 hours/ })).toHaveCount(0);
  });
});

test.describe('DNS', () => {
  test('review 2: when only some failed-lookup reads fail, the panel still says why, with Try again', async ({ page }) => {
    await installBaselineWorld(page);
    await page.route('**/api/csp/dns-failures*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      status: 'partial', window: 'today', source: 'failure_records', total: 1290,
      codes: { nxdomain: 1200, servfail: 40, refused: 45, other: 5 }, codes_status: 'ok',
      names: null, names_status: 'error',
    }) }));
    await page.goto('/#dns?failed=1');
    const card = panel(page, 'dns-failed-lookups');
    await expect(card.locator('[data-failed-total] dd')).toHaveText('1,290');
    await expect(card.locator('[data-failed-names]')).toHaveText('not checked');
    const line = card.locator('[data-panel-failed]');
    await expect(line).toContainText("Couldn't read some of these numbers from Infoblox.");
    await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('B2: a failed failed-lookups request says why once, with Try again, and shows no numbers under it', async ({ page }) => {
    await installBaselineWorld(page);
    let down = true;
    await page.route('**/api/csp/dns-failures*', (r) => (down ? r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream timeout"}' }) : r.fallback()));
    await page.goto('/#dns?failed=1');
    const card = panel(page, 'dns-failed-lookups');
    // The whole read failed, so no numbers are drawn under the line (GUI audit round 2, B2).
    await expect(card.locator('[data-panel-failed]')).toBeVisible();
    await expect(card.locator('[data-failed-total]')).toHaveCount(0);
    const line = card.locator('[data-panel-failed]');
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Couldn't read these numbers from Infoblox.");
    down = false;
    await line.getByRole('button', { name: 'Try again' }).click();
    await expect(card.locator('[data-failed-total] dd')).not.toHaveText('not checked');
    await expect(card.locator('[data-panel-failed]')).toHaveCount(0);
  });

  test('B2: a failed zone list shows a dash, not "0 zones"', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/data*');
    await page.goto('/#dns');
    const card = panel(page, 'dns-zones');
    await expect(card.locator('[data-feed-unavailable]')).toBeVisible();
    await expect(card.getByText(/\b0 zones/)).toHaveCount(0);
    await expect(card.locator('.zone-bar')).toContainText('Could not refresh zones');
  });

  test('B11: the zone problems panel has a title, also when its read fails', async ({ page }) => {
    await installBaselineWorld(page);
    await page.goto('/#dns');
    await page.getByRole('tab', { name: /^Other lists/ }).click();
    await expect(panel(page, 'dns-zone-kpis').getByRole('heading', { name: 'Zone problems' })).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await installBaselineWorld(page);
    await fail(page, '**/api/data*');
    await page.reload();
    await page.getByRole('tab', { name: /^Other lists/ }).click();
    const card = panel(page, 'dns-zone-kpis');
    await expect(card.locator('[data-feed-unavailable]')).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Zone problems' })).toBeVisible();
  });
});

test.describe('Network', () => {
  test('review 2: when only some DHCP request reads fail, the panel still says why, with Try again', async ({ page }) => {
    // The baseline world has one of the four totals failed.
    await installBaselineWorld(page);
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^Leases/ }).click();
    const card = panel(page, 'network-dhcp-requests');
    await expect(card.locator('[data-dhcp-request][data-state="error"] dd')).toHaveText('not checked');
    const line = card.locator('[data-panel-failed]');
    await expect(line).toContainText("Couldn't read some of these numbers from Infoblox.");
    await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('B2: a failed DHCP requests read says why once, with Try again, and shows no numbers under it', async ({ page }) => {
    await installBaselineWorld(page);
    let down = true;
    await page.route('**/api/csp/dhcp-requests*', (r) => (down ? r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream timeout"}' }) : r.fallback()));
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^Leases/ }).click();
    const card = panel(page, 'network-dhcp-requests');
    // The whole read failed, so no numbers are drawn under the line (GUI audit round 2, B2).
    await expect(card.locator('[data-panel-failed]')).toBeVisible();
    await expect(card.locator('[data-dhcp-request]')).toHaveCount(0);
    const line = card.locator('[data-panel-failed]');
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Couldn't read these numbers from Infoblox.");
    down = false;
    await line.getByRole('button', { name: 'Try again' }).click();
    // The answer now arrives; the baseline world still has one of the four
    // totals failed, so the line stays, naming only some of the numbers.
    await expect(card.locator('[data-dhcp-request] dd').first()).toHaveText('4,200');
    await expect(line).toContainText("Couldn't read some of these numbers from Infoblox.");
  });

  test('B2: a failed lease list shows a dash, not "0 of 0"', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/csp/dhcp-leases*');
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^Leases/ }).click();
    const card = panel(page, 'network-dhcp-leases');
    await expect(card.locator('[data-feed-unavailable]')).toBeVisible();
    await expect(card.getByText(/^0 of 0$/)).toHaveCount(0);
    await expect(card.getByText(/^—$/)).toBeVisible();
  });

  test('B6: a failed overlaps request shows the request error, not "couldn\'t read every subnet"', async ({ page }) => {
    await installBaselineWorld(page);
    await fail(page, '**/api/ipam/overlaps*');
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^IP spaces/ }).click();
    const card = panel(page, 'network-overlaps');
    await expect(card.locator('[data-feed-unavailable]')).toBeVisible();
    await expect(card.getByText(/Couldn't read every network/)).toHaveCount(0);
    // The request's own reason, as the shared unavailable message shows it.
    // Case-blind: a server's reason is now shown as a sentence (GUI audit R2-C6).
    await expect(card.getByText(/upstream timeout/i)).toBeVisible();
  });

  test('B6 guard: a partial read still says the list could be wrong', async ({ page }) => {
    await installBaselineWorld(page);
    await page.route('**/api/ipam/overlaps*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'partial', groups: [] }) }));
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^IP spaces/ }).click();
    await expect(panel(page, 'network-overlaps').getByText(/Couldn't read every network/)).toBeVisible();
  });
});

test.describe('Infra', () => {
  test('B8: host status chips use the same words as the legend and headline', async ({ page }) => {
    await installBaselineWorld(page);
    await page.goto('/#infra');
    const table = panel(page, 'infra-host-inventory');
    await expect(table.getByText('baseline-nios-x-east')).toBeVisible();
    const chips = (await table.locator('tbody td:nth-child(2)').allTextContents()).map((t) => t.trim());
    expect([...new Set(chips)].sort()).toEqual(['Active', 'Offline', 'Unknown']);
    // The chart's Not online also holds servers in error, so it is not called Offline.
    await page.getByRole('tab', { name: /^Health/ }).click();
    const legend = panel(page, 'infra-host-status');
    for (const w of ['Active', 'Review', 'Not online']) await expect(legend.locator('.chart-split-item', { hasText: w })).toHaveText(`1${w}33%`);
  });

  test('B8 follow-up: a status that only contains a healthy word is never counted Active', async ({ page }) => {
    const payload = structuredClone(dataPayload()) as { hosts: Array<Record<string, string>> };
    payload.hosts = [
      { id: 'h1', ip: '10.0.0.1', name: 'host-setup', status: 'Setup failed', type: 'onprem' },
      { id: 'h2', ip: '10.0.0.2', name: 'host-inactive', status: 'Inactive', type: 'onprem' },
      { id: 'h3', ip: '10.0.0.3', name: 'host-online', status: 'online', type: 'onprem' },
    ];
    await installBaselineWorld(page);
    await page.route('**/api/data', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) }));
    await page.route('**/api/csp/host-triage*', (r) => r.fulfill({ json: { ...HOST_TRIAGE, total: 3, rows: payload.hosts.map((h) => ({ ...h, location: '', reasons: [] })) } }));
    await page.goto('/#infra');
    await page.getByRole('tab', { name: /^Health/ }).click();
    const hosts = panel(page, 'infra-host-status');
    // One healthy host of three: Active is a third, the other two are not online.
    await expect(hosts.locator('.chart-split-item')).toHaveText(['2Not online67%', '1Active33%']);
    await page.getByRole('tab', { name: /^Servers/ }).click();
    await expect(page.getByRole('tabpanel')).toContainText('2 not online');
  });
});
