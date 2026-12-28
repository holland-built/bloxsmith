import { test, expect } from './fixtures';

// Second batch of "failure shown as absence" fixes. Same pattern as
// failure-not-absence.spec.ts: stub the same endpoint twice — once as a hard
// failure (non-2xx, an explicit error/status field, or a transport error),
// once as a genuine empty/ok read — and assert the two render different,
// non-overlapping text. Genuine-empty wording must stay exactly as it was.

function fulfillJson(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// ---------- 1. AI → Dossier (a 503 must never paint a false CLEAN verdict) ----------

test.describe('Search result → threat details (DossierPanel)', () => {
  const VAULT_LOCKED_503 = { error: 'vault locked', locked: true };
  // A genuine clean lookup has at least one EXAMINED source that found nothing.
  // This fixture used to be `sources: []`, which is a lookup that examined
  // nothing at all — asserting CLEAN for it pinned the defect that
  // normDossier's len(sources) == 0 check and DossierPanel's hasVerdictShape
  // now close together. See tests/dossier-empty-sources.spec.ts for that case.
  // CORRECTED AGAIN for #89. `detail: 'no records'` is a source that reported
  // no judgement — usable, and unassessed. Clean is now opt-in: the summary has
  // to say something graded the indicator, which is what assessed: true means
  // and what a threat_level of 0 on a real record looks like.
  const GENUINE_CLEAN = {
    summary: { malicious: false, max_threat_level: 0, assessed: true },
    sources: [{ source: 'atp', records: [{ class: 'Policy', threat_level: 0 }] }],
    query: 'benign.example.com',
    type: 'domain',
  };

  test('a 503 vault-locked body never shows a CLEAN pill', async ({ page }) => {
    await page.route('**/api/dossier*', (route) => fulfillJson(route, VAULT_LOCKED_503, 503));
    await page.route('**/api/threat-lookup*', (route) => fulfillJson(route, { entities: [], availability: 'ok' }));
    await page.goto('/#dossier?q=evil.example.com');
    await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
    const card = page.locator('[data-dossier-panel]');
    await expect(card.getByText("Couldn't load Dossier", { exact: true })).toBeVisible();
    await expect(card.getByText('CLEAN', { exact: true })).toHaveCount(0);
    await expect(card.getByText('MALICIOUS', { exact: true })).toHaveCount(0);
  });

  test('a genuine clean lookup still renders the CLEAN pill', async ({ page }) => {
    await page.route('**/api/dossier*', (route) => fulfillJson(route, GENUINE_CLEAN));
    await page.route('**/api/threat-lookup*', (route) => fulfillJson(route, { entities: [], availability: 'ok' }));
    await page.goto('/#dossier?q=benign.example.com');
    await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
    const card = page.locator('[data-dossier-panel]');
    await expect(card.getByText('CLEAN', { exact: true })).toBeVisible();
    await expect(card.getByText("Couldn't load Dossier", { exact: true })).toHaveCount(0);
  });
});

// ---------- 2. Security → SOC Insights (FetchInsights availability) ----------

test.describe('Security → IQ for Threat Defense panel (InsightsPanel)', () => {
  const DEAD = { data: [], unavailable: 'IQ for Threat Defense insights unavailable.', availability: 'error' };
  const EMPTY_OK = { data: [], availability: 'ok' };

  test('dead feed shows unavailable wording, not "no data"', async ({ page }) => {
    await page.route('**/api/insights*', (route) => fulfillJson(route, DEAD));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('[data-panel-id="security-soc-insights"]');
    await expect(card.getByText(/^Couldn't load earlier threat insights$/i)).toBeVisible();
    await expect(card.getByText(/^(No .* (found|yet)|Nothing to show|No rows to show)$/i)).toHaveCount(0);
  });

  test('a genuinely empty tenant still renders "no data"', async ({ page }) => {
    await page.route('**/api/insights*', (route) => fulfillJson(route, EMPTY_OK));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('[data-panel-id="security-soc-insights"]');
    await expect(card.getByText(/^No earlier threat insights found$/i)).toBeVisible();
    await expect(card.getByText(/^Couldn't load earlier threat insights$/i)).toHaveCount(0);
  });
});

// ---------- 3. Security → Threat List Activity (status:"error" folded into Empty) ----------

test.describe('Security → Threat List Activity panel', () => {
  test('status:"error" shows unavailable wording, not "no data"', async ({ page }) => {
    await page.route('**/api/csp/threats*', (route) => fulfillJson(route, { rows: [], status: 'error' }));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('text=Threat List Activity').locator('..').locator('..');
    await expect(card.getByText(/Couldn't load threat list activity/i)).toBeVisible();
    await expect(card.getByText(/^(No .* (found|yet)|Nothing to show|No rows to show)$/i)).toHaveCount(0);
  });

  test('a genuinely empty response still renders "no data"', async ({ page }) => {
    await page.route('**/api/csp/threats*', (route) => fulfillJson(route, { rows: [], status: 'ok' }));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('text=Threat List Activity').locator('..').locator('..');
    await expect(card.getByText(/^No threat list activity found$/i)).toBeVisible();
    await expect(card.getByText(/Couldn't load threat list activity/i)).toHaveCount(0);
  });
});

// ---------- 4. Security → Threat Events by Severity (transport failure, not just availability) ----------

test.describe('Security → Threat Events by Severity panel (hub.error transport path)', () => {
  const EMPTY_OK = {
    events: [], counts: { critical: 0, high: 0, medium: 0, low: 0 }, blocked: 0, logged: 0, total: 0,
    availability: 'ok',
  };

  test('a non-2xx transport failure shows unavailable wording and no zeroed count', async ({ page }) => {
    await page.route('**/api/hub/security*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('[data-panel-id="security-threat-events"]');
    await expect(card.locator('[data-not-read]')).toBeVisible();
    await expect(page.locator('[data-shared-read]')).toContainText(/Threat events by hour.* could not be read\./);
    await expect(card.getByText('0 events', { exact: true })).toHaveCount(0);
  });

  test('a genuinely empty read still renders the real "0 events" count', async ({ page }) => {
    await page.route('**/api/hub/security*', (route) => fulfillJson(route, EMPTY_OK));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const card = page.locator('text=Threat Events by hour').locator('..').locator('..');
    await expect(card.getByText('0 events', { exact: true })).toBeVisible();
    await expect(page.locator('[data-shared-read], [data-not-read]')).toHaveCount(0);
  });
});

// ---------- 5. Topbar → ConnStatus pill (degraded feed vs genuinely empty tenant) ----------

test.describe('Topbar connection pill (ConnStatus _meta / _totals.degraded)', () => {
  function dataPayload(meta: Record<string, string>, degraded: boolean) {
    return {
      subnets: [], leases: [], hosts: [], zones: [], dnsViews: [], secPolicies: [], feeds: [], auditLogs: [],
      _totals: { degraded },
      _meta: { subnets: 'ok', leases: 'ok', dnsViews: 'ok', zones: 'ok', hosts: 'ok', secPolicies: 'ok', feeds: 'ok', auditLogs: 'ok', ...meta },
    };
  }

  test('an all-error/degraded payload shows "feed error", not "no data"', async ({ page }) => {
    await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({ hosts: 'error', subnets: 'error', leases: 'error' }, true)));
    await page.goto('/#overview');
    const pill = page.locator('span[title*="last data fetch"]');
    await expect(pill).toContainText("Networks, hosts, and address leases didn't load");
    await expect(pill).not.toContainText('empty');
  });

  test('a genuinely empty tenant still shows "no data"', async ({ page }) => {
    await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({}, false)));
    await page.goto('/#overview');
    const pill = page.locator('span[title*="last data fetch"]');
    await expect(pill).toContainText('empty');
    await expect(pill).not.toContainText("didn't load");
  });
});

// ---------- 6. Overview → License Inventory (status:"error" + a header count that isn't real) ----------

test.describe('Overview → License Inventory panel', () => {
  test('status:"error" shows unavailable wording, not a "0 licenses" header count', async ({ page }) => {
    await page.route('**/api/csp/license-alerts*', (route) => fulfillJson(route, { licenses: [], status: 'error' }));
    await page.goto('/#overview');
    const card = page.locator('text=License inventory').locator('..').locator('..');
    await expect(card.getByText(/Couldn't load license information/i)).toBeVisible();
    await expect(card.getByText('0 licenses', { exact: true })).toHaveCount(0);
  });

  test('a genuinely empty tenant still renders "No licenses found" and a real 0 count', async ({ page }) => {
    await page.route('**/api/csp/license-alerts*', (route) => fulfillJson(route, { licenses: [], status: 'ok' }));
    await page.goto('/#overview');
    const card = page.locator('text=License inventory').locator('..').locator('..');
    await expect(card.getByText('No licenses found', { exact: true })).toBeVisible();
    await expect(card.getByText('0 licenses', { exact: true })).toBeVisible();
    await expect(card.getByText(/Couldn't load license information/i)).toHaveCount(0);
  });
});

// ---------- 7. VaultGate (a failed /api/vault/status read must not open the dashboard) ----------

test.describe('VaultGate (failed vault status read)', () => {
  // "The dashboard opened" is read off the part tabs in the bar AND the Overview
  // heading. A page that got past the gate but rendered nothing would fail both.
  test('a failed status read shows unavailable wording, not the full dashboard', async ({ page }) => {
    await page.route('**/api/vault/status*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    await expect(page.getByText(/Couldn't load vault status/i)).toBeVisible();
    await expect(page.locator('nav[aria-label="Parts"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Overview/ })).toHaveCount(0);
  });

  test('a genuine successful status read still opens the dashboard', async ({ page }) => {
    await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    await expect(page.locator('nav[aria-label="Parts"]')).toBeVisible();
    await expect(page.locator('h1').first()).toHaveText(/^Overview/);
    await expect(page.getByText(/Couldn't load vault status/i)).toHaveCount(0);
  });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Details', 'open');
  });
});
