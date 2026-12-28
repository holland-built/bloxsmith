import { test, expect } from './fixtures';

// Fourth batch of "failure shown as absence" fixes, plus the three
// "unknown shown as zero" ones that ship with them.
//
// Same pattern as failure-not-absence.spec.ts / -2 / -3: stub the same
// endpoint twice — once as a hard failure, once as a genuine empty/ok read —
// and assert the two render different, non-overlapping text. The half that
// actually has teeth is the absence assertion: a build that says "unavailable"
// for everything passes the failure half and fails the genuine-empty half.
//
// The last three describe()s are the other direction of the same lie: a value
// the backend reported as null (util, ttl) or as the literal string "unknown"
// (host status) must not be rendered as a measured 0 / 3600 / "pending". Those
// bodies are crafted here rather than taken from the live tenant so the test
// states the input it is grading.

function fulfillJson(route: import('@playwright/test').Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** A hard backend failure: useApi() sets .error and leaves .data null. */
function dead(route: import('@playwright/test').Route) {
  return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
}

const OK_META = {
  subnets: 'ok', leases: 'ok', dnsViews: 'ok', zones: 'ok',
  hosts: 'ok', secPolicies: 'ok', feeds: 'ok', auditLogs: 'ok',
};

// The Servers list has a read of its own; /api/data only says each one's type.
const triage = (hosts: { id: string; name: string; ip?: string; status: string }[]) => ({
  status: 'ok', total: hosts.length, truncated: false, reason: '', thresholds: { cpu: 90, memory: 80 },
  rows: hosts.map((h) => ({ location: '', reasons: [], ip: '', ...h })),
});

function dataPayload(o: {
  subnets?: unknown[]; leases?: unknown[]; hosts?: unknown[]; zones?: unknown[];
  totals?: Record<string, unknown>; meta?: Record<string, string>;
} = {}) {
  return {
    subnets: o.subnets ?? [],
    leases: o.leases ?? [],
    hosts: o.hosts ?? [],
    zones: o.zones ?? [],
    dnsViews: [], secPolicies: [], feeds: [], auditLogs: [],
    _totals: o.totals ?? {},
    _meta: { ...OK_META, ...(o.meta ?? {}) },
  };
}

// None of these specs grade the vault gate, and a transient failure of
// /api/vault/status replaces the whole dashboard with "Vault status
// unavailable" — observed once here against the live dev server. Pinning it
// (same stub failure-not-absence-2.spec.ts uses for its ConnStatus cases)
// keeps that unrelated outage from being read as a panel regression.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/vault/status*', (route) => fulfillJson(route, { vaultMode: false, ready: true }));
});

// Every Card is a div.bg-card wrapping an h2 title — same ancestor hop the
// SelfService picker specs use.
const CARD = 'xpath=ancestor::div[contains(@class,"bg-card")]';
function card(page: import('@playwright/test').Page, title: string | RegExp) {
  return page.locator('h2', { hasText: title }).first().locator(CARD);
}
/** A headline tile: the label's parent is the tile, which holds the value and its note. */
// One of Daily's three count tiles (Subnets, Hosts, DNS zones), by its key.
function kpi(page: import('@playwright/test').Page, key: 'subnets' | 'hosts' | 'zones') {
  return page.locator(`[data-daily-tile="${key}"]`);
}

// ---------- 1. Overview ← /api/data (whole request dead) ----------

test.describe('Overview → service board (/api/data empty)', () => {
  test('a genuinely empty tenant shows real zeros on the board and no unavailable wording', async ({ page }) => {
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({
        totals: { subnets: 0, subnetsCrit: 0, subnetsWarn: 0, hosts: 0 },
        meta: { subnets: 'empty', hosts: 'empty', leases: 'empty' },
      })),
    );
    // A healthy health feed, so the only "unavailable" a tile could show is the
    // inventory's own: the tile's tip also carries the health check's note.
    await page.route('**/api/hub/health*', (route) =>
      fulfillJson(route, ['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', statusLabel: 'healthy', meta: '', availability: 'ok' }))),
    );
    await page.goto('/#overview');
    const row = (name: string) => page.locator(`[data-board] [data-board-row="${name}"]`);
    const key = (name: string) => row(name === 'hosts' ? 'Hosts' : 'IPAM');
    const leases = page.getByRole('region', { name: 'Also today' }).locator('.ov-fact', { hasText: 'DHCP leases' });
    await expect(leases).toContainText('0 active', { timeout: 20_000 });
    await expect(key('subnets')).toContainText(/0\s*of 0/);
    await expect(key('hosts')).toContainText(/0\s*of 0/);
    await expect(row('Hosts')).toContainText('No open issues');
    for (const cell of [leases, key('subnets'), key('hosts')]) {
      await expect(cell).not.toContainText(/unavailable|Not checked/);
    }
    await expect(page.locator('[data-coverage]')).not.toContainText("Inventory information is unavailable");
  });
});

// ---------- 2. Network ← /api/data ----------

test.describe('Network → Utilization Distribution + exhaustion table (/api/data down)', () => {
  test('a dead /api/data shows "Couldn\'t load Utilization Distribution" and no loaded count, not "0 loaded"', async ({ page }) => {
    await page.route('**/api/data*', dead);
    await page.goto('/#network');

    const list = page.locator('[data-panel-id="network-exhaustion"]');
    await expect(list.getByText("Couldn't load Networks")).toBeVisible();
    await expect(list.locator('tbody tr')).toHaveCount(0);

    await page.getByRole('tab', { name: /^IP spaces/ }).click();
    const bands = card(page, 'Utilization Distribution');
    await expect(bands.getByText("Couldn't load Utilization Distribution")).toBeVisible();
    // No count at all beside the error (GUI audit round 2, B15).
    await expect(bands.getByText(/loaded/)).toHaveCount(0);
    await expect(bands.getByText(/\b0 loaded\b/)).toHaveCount(0);
  });

  test('a genuinely empty tenant still shows "0 loaded of 0 total"', async ({ page }) => {
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({ totals: { subnets: 0 }, meta: { subnets: 'empty' } })),
    );
    await page.goto('/#network');
    await page.getByRole('tab', { name: /^IP spaces/ }).click();

    const bands = card(page, 'Utilization Distribution');
    await expect(bands.getByText('0 loaded of 0 total', { exact: true })).toBeVisible();
    await expect(bands.getByText("Couldn't load Utilization Distribution")).toHaveCount(0);
    await expect(bands.getByText('— loaded (count unavailable)', { exact: true })).toHaveCount(0);
  });
});

// ---------- 3. Infra ← /api/data ----------

test.describe('Infra → Host Status + the Servers list (their reads down)', () => {
  test('dead reads show "Couldn\'t load Host Status" and "Couldn\'t read servers", not "0 servers"', async ({ page }) => {
    await page.route('**/api/data*', dead);
    await page.route('**/api/csp/host-triage*', dead);
    await page.goto('/#infra');

    await page.getByRole('tab', { name: /^Health/ }).click();
    await expect(card(page, 'Host Status').getByText("Couldn't load Host Status")).toBeVisible();

    await page.getByRole('tab', { name: /^Servers/ }).click();
    const list = page.locator('[data-panel-id="infra-host-inventory"]');
    await expect(list.getByRole('alert')).toContainText("Couldn't read servers.");
    await expect(list.locator('[data-server-count]')).toHaveText("Couldn't read servers");
    await expect(list.getByText(/\b0 servers\b/)).toHaveCount(0);
    await expect(list.locator('tbody tr')).toHaveCount(0);
  });

  test('a genuinely empty tenant still shows "0 servers"', async ({ page }) => {
    await page.route('**/api/csp/host-triage*', (route) => fulfillJson(route, triage([])));
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({ meta: { hosts: 'empty' } })),
    );
    await page.goto('/#infra');

    const list = page.locator('[data-panel-id="infra-host-inventory"]');
    await expect(list.locator('[data-server-count]')).toHaveText('0 servers');
    await expect(list).toContainText('Infoblox listed no servers.');
    await expect(list.getByRole('alert')).toHaveCount(0);
  });
});

// ---------- 4. Daily ← /api/data ----------

test.describe('Daily → Hosts Needing Attention / capacity / zones (/api/data down)', () => {
  test('a dead /api/data never says "all hosts online" and prints no 0 counts', async ({ page }) => {
    await page.route('**/api/data*', dead);
    await page.goto('/#daily');

    await expect(page.getByText('all hosts online')).toHaveCount(0);
    await expect(page.getByText('no DNS zone issues')).toHaveCount(0);

    const hosts = card(page, 'Hosts needing attention');
    await expect(hosts.getByText("Couldn't load Host information")).toBeVisible();
    // An unknown count is left out, not shown as a dash or a 0 (screen audit A11).
    await expect(hosts.getByText(/listed$/)).toHaveCount(0);

    const zones = card(page, 'DNS zone issues');
    await expect(zones.getByText("Couldn't load DNS zone information")).toBeVisible();

    await expect(card(page, 'Networks with the fewest free addresses').getByText("Couldn't load Network information")).toBeVisible();

    // All three counts dead: one message with Try again in place of three
    // red words, and still no 0 and no Healthy (screen audit A11).
    const issues = card(page, 'Open issues');
    await expect(issues.getByText("Couldn't load Inventory information")).toBeVisible();
    for (const key of ['subnets', 'hosts', 'zones'] as const) await expect(kpi(page, key)).toHaveCount(0);
    await expect(issues.getByText('0', { exact: true })).toHaveCount(0);
    await expect(issues.getByText('Healthy', { exact: true })).toHaveCount(0);
  });

  test('a genuinely empty tenant says there are none, never that they are all fine, and 0 counts', async ({ page }) => {
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({ totals: { subnets: 0, subnetsCrit: 0, subnetsWarn: 0, hosts: 0, degraded: false }, meta: { subnets: 'empty', hosts: 'empty', zones: 'empty' } })),
    );
    await page.goto('/#daily');

    const hosts = card(page, 'Hosts needing attention');
    await expect(hosts.getByText('No hosts found', { exact: true })).toBeVisible();
    await expect(hosts.getByText('0 listed', { exact: true })).toBeVisible();
    await expect(hosts.getByText("Couldn't load Host information")).toHaveCount(0);

    const zones = card(page, 'DNS zone issues');
    await expect(zones.getByText('No DNS zones found', { exact: true })).toBeVisible();

    for (const key of ['subnets', 'hosts', 'zones'] as const) {
      const row = kpi(page, key);
      await expect(row.getByText('0', { exact: true })).toBeVisible();
      await expect(row.getByText('unavailable', { exact: true })).toHaveCount(0);
    }
  });
});

test.describe('Daily → loading, stale rows, and the Hosts drill-down', () => {
  test('a first read still in flight shows no count and "Not read yet", never a 0 or "Healthy"', async ({ page }) => {
    // Never answered: both feeds stay on their first read for the whole test.
    await page.route('**/api/data*', () => {});
    await page.route('**/api/hub/security*', () => {});
    await page.goto('/#daily');

    await expect(card(page, 'Security, last hour').getByText(/events/)).toHaveCount(0);
    await expect(card(page, 'Hosts needing attention').getByText(/listed$/)).toHaveCount(0);
    await expect(page.locator('[data-last-read]')).toHaveText('Not read yet');
    await expect(page.getByText('0 events', { exact: true })).toHaveCount(0);
    await expect(page.getByText('0 listed', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-daily-tile]')).toHaveCount(0);
    await expect(page.getByText('Healthy', { exact: true })).toHaveCount(0);
  });

  test('a refresh that fails after a good read marks the kept rows as old', async ({ page }) => {
    await page.clock.install();
    let fail = false;
    await page.route('**/api/data*', (route) => (fail ? dead(route) : fulfillJson(route, dataPayload({
      hosts: [{ id: 'h1', name: 'host-down', ip: '10.0.0.1', status: 'offline', type: 'Host' }],
      zones: [{ id: 'z1', fqdn: 'bad.example.', issues: ['High Neg-TTL'] }],
      subnets: [{ id: 's1', addr: '10.1.0.0', cidr: 24, total: 256, used: 250, util: 98, site: 'x' }],
    }))));
    await page.goto('/#daily');
    // The review opens inside Overview, whose own problem list names the host
    // too, and sooner: wait for the review's row, so the good read is the review's.
    const down = card(page, 'Hosts needing attention').getByText('host-down');
    await expect(down).toBeVisible();
    await expect(page.getByText('The last refresh failed.', { exact: false })).toHaveCount(0);

    fail = true;
    await page.clock.runFor(31_000); // past the 30s poll
    for (const title of ['Networks with the fewest free addresses', 'Hosts needing attention', 'DNS zone issues']) {
      await expect(card(page, title).getByText(/The last refresh failed\. These rows are from the previous read\./)).toBeVisible();
    }
    await expect(down).toBeVisible();
  });

  test('current rows from a slice read only in part are not called old', async ({ page }) => {
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({
      subnets: [{ id: 's1', addr: '10.1.0.0', cidr: 24, total: 256, used: 250, util: 98, site: 'x' }],
      meta: { subnets: 'error' },
    })));
    await page.goto('/#daily');
    await expect(card(page, 'Networks with the fewest free addresses').getByText('10.1.0.0')).toBeVisible();
    await expect(page.getByText('The last refresh failed.', { exact: false })).toHaveCount(0);
  });

  // Since 2026-11-10 it counts offline or error hosts only, the rule Overview
  // and Best practices use, so degraded and pending hosts are not in it.
  test('the Hosts tile opens Infra filtered to the same hosts it counted', async ({ page }) => {
    const hosts = [
      { id: 'a', name: 'up-1', status: 'online', type: 'Host' },
      { id: 'b', name: 'off-1', status: 'offline', type: 'Host' },
      { id: 'c', name: 'deg-1', status: 'degraded', type: 'Host' },
      { id: 'd', name: 'pend-1', status: 'pending', type: 'Host' },
    ];
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({ hosts })));
    await page.route('**/api/csp/host-triage*', (route) => fulfillJson(route, triage(hosts)));
    await page.goto('/#daily');
    await expect(kpi(page, 'hosts').getByText('1', { exact: true })).toBeVisible();

    await kpi(page, 'hosts').getByRole('link', { name: 'Hosts', exact: true }).click();
    await expect(page).toHaveURL(/#infra\?status=offline/);
    const inventory = page.locator('[data-panel-id="infra-host-inventory"]');
    await expect(inventory.locator('[data-landing-filter]')).toContainText('1 server offline.');
    await expect(inventory.locator('tbody tr')).toHaveCount(1);
    await expect(inventory.getByText('off-1')).toBeVisible();
    await expect(inventory.getByText('up-1')).toHaveCount(0);
  });
});

// ---------- 5. Incidents ← /api/incidents ----------

test.describe('Incidents → severity tiles + categories (/api/incidents down)', () => {
  const CLEAN = {
    incidents: [], snoozes: {}, signals: [], signals_total: 0, signals_truncated: false,
    _meta: { subnets: 'ok', zones: 'ok', leases: 'ok' }, signals_degraded: false,
  };

  // The failure box alone says the counts are unknown. Tiles of em-dashes used
  // to sit under it and were pushed half out of the panel (GUI audit C2), so
  // no tile is drawn at all, and certainly no zero.
  test('a dead /api/incidents shows the failure, never "Critical 0 High 0 Medium 0 Low 0"', async ({ page }) => {
    await page.route('**/api/incidents*', dead);
    await page.goto('/#incidents');

    const sev = page.getByText("Couldn't load Severity counts").locator(CARD);
    await expect(sev).toBeVisible();
    for (const label of ['Critical', 'High', 'Medium', 'Low']) {
      await expect(sev.getByText(label, { exact: true })).toHaveCount(0);
    }
    await expect(sev.getByText('0', { exact: true })).toHaveCount(0);

    const cats = card(page, 'Categories');
    await expect(cats.getByText("Couldn't load Categories")).toBeVisible();
    await expect(cats.getByText('No open incidents')).toHaveCount(0);
  });

  test('a genuinely clean read still shows real zeros and "No open incidents"', async ({ page }) => {
    await page.route('**/api/incidents*', (route) => fulfillJson(route, CLEAN));
    await page.goto('/#incidents');

    for (const label of ['Critical', 'High', 'Medium', 'Low']) {
      const cell = page.getByText(label, { exact: true }).first().locator('..');
      await expect(cell.getByText('0', { exact: true })).toBeVisible();
    }
    await expect(page.getByText("Couldn't load Severity counts")).toHaveCount(0);

    const cats = card(page, 'Categories');
    await expect(cats.getByText('No open incidents')).toBeVisible();
    await expect(cats.getByText("Couldn't load Categories")).toHaveCount(0);
  });
});

// ---------- 6. Daily → Security Today ← /api/hub/security ----------

test.describe('Daily → Security Today (/api/hub/security down)', () => {
  const EMPTY_OK = {
    events: [], counts: { critical: 0, high: 0, medium: 0, low: 0 },
    blocked: 0, logged: 0, total: 0, availability: 'ok',
    // The real server always sends these (go/internal/dashboard/hub.go). Daily
    // shows a count only when `counted` says what its totals cover.
    counted: 0, returned: 0, truncated: false,
  };

  test('a 500 shows the unavailable state and no event count, not "0 events"', async ({ page }) => {
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload()));
    await page.route('**/api/hub/security*', dead);
    await page.goto('/#daily');

    const sec = card(page, 'Security, last hour');
    await expect(sec.getByText("Couldn't load Threat information")).toBeVisible();
    await expect(sec.getByText(/events/)).toHaveCount(0);
    await expect(sec.getByText('critical', { exact: true })).toHaveCount(0);
  });

  test('a genuinely quiet day still shows the zeroed chip grid and "0 events"', async ({ page }) => {
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload()));
    await page.route('**/api/hub/security*', (route) => fulfillJson(route, EMPTY_OK));
    await page.goto('/#daily');

    const sec = card(page, 'Security, last hour');
    await expect(sec.getByText('0 events', { exact: true })).toBeVisible();
    await expect(sec.getByText('critical', { exact: true })).toBeVisible();
    await expect(sec.getByText("Couldn't load Threat information")).toHaveCount(0);
  });
});

// ---------- 7. Security → Exposures + Lookalike Domains ----------

test.describe('Security → Exposures + Lookalike Domains (failed fetch)', () => {
  test('failed fetches never say "No exposures found" or "0 detected"', async ({ page }) => {
    await page.route('**/api/csp/exposures*', dead);
    await page.route('**/api/lookalikes*', dead);
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Exposure/ }).click();

    const exposures = card(page, 'Exposures');
    await expect(exposures.getByText("Couldn't load Exposure information")).toBeVisible();
    await expect(exposures.getByText('No exposures found')).toHaveCount(0);

    await page.getByRole('tab', { name: /^Threats/ }).click();
    const lookalikes = card(page, 'Lookalike Domains');
    await expect(lookalikes.getByText("Couldn't load Lookalike domain information")).toBeVisible();
    // No count at all when nothing was read (GUI audit R2-C9).
    await expect(lookalikes.getByText(/detected/)).toHaveCount(0);
    await expect(lookalikes.getByText('0 detected', { exact: true })).toHaveCount(0);
  });

  test('genuinely empty reads still say "No exposures found" and "0 detected"', async ({ page }) => {
    await page.route('**/api/csp/exposures*', (route) =>
      fulfillJson(route, { availability: 'ok', data: { rows: [], count: 0, total_available: 0 } }),
    );
    await page.route('**/api/lookalikes*', (route) => fulfillJson(route, { domains: [], targets: [] }));
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Exposure/ }).click();

    const exposures = card(page, 'Exposures');
    await expect(exposures.getByText('No exposures found')).toBeVisible();
    await expect(exposures.getByText("Couldn't load Exposure information")).toHaveCount(0);

    await page.getByRole('tab', { name: /^Threats/ }).click();
    const lookalikes = card(page, 'Lookalike Domains');
    await expect(lookalikes.getByText('0 detected', { exact: true })).toBeVisible();
    await expect(lookalikes.getByText('— detected', { exact: true })).toHaveCount(0);
    await expect(lookalikes.getByText("Couldn't load Lookalike domain information")).toHaveCount(0);
  });
});

// ---------- 8. A subnet with util:null is not a healthy 0% subnet ----------

test.describe('Network → exhaustion table (subnet with util:null)', () => {
  const SUBNETS = [
    { id: 'a', name: 'unmeasured', addr: '10.9.0.0', cidr: 24, total: null, used: null, util: null, site: 'lab' },
    { id: 'b', name: 'measured', addr: '10.9.1.0', cidr: 24, total: 256, used: 128, util: 50, site: 'lab' },
  ];

  test('an unreported utilisation says Not known, never 0% or Room available', async ({ page }) => {
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({ subnets: SUBNETS, totals: { subnets: 2 } })),
    );
    await page.goto('/#network');

    const list = page.locator('[data-panel-id="network-exhaustion"]');
    await list.getByLabel('Filter networks').fill('10.9.');
    const unmeasured = list.locator('tr[data-list-row]', { hasText: '10.9.0.0' });
    await expect(unmeasured).toContainText('Not known');
    await unmeasured.click();
    const details = list.locator('.group-details');
    await expect(details).toContainText(/Not known.*Not known/s);
    await expect(details).not.toContainText(/0%|0 free/);
    await expect(unmeasured.locator('.net-use-bar')).toHaveCount(0);
    await expect(unmeasured).not.toContainText(/0%|0 free/);

    // The measured row proves the words are not simply painted on every row: a
    // subnet that WAS measured still gets its real number and grade.
    const measured = list.locator('tr[data-list-row]', { hasText: '10.9.1.0' }).first();
    await expect(measured).toContainText('50%');
    await measured.click();
    await expect(details).toContainText('128 addresses');
    await expect(measured.locator('[data-state]')).toHaveAttribute('data-state', 'ok');
  });
});

// ---------- 9. A zone with ttl:null is not a checked, clean zone ----------

test.describe('DNS → zone table (zone with ttl:null)', () => {
  const ZONES = [
    { fqdn: 'no-authority.example.com', view: 'default', records: 4, ttl: null, neg_ttl: null, issues: null, anomaly: null },
    { fqdn: 'checked.example.com', view: 'default', records: 7, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false },
    // A third, genuinely-flagged zone: DataTable auto-hides a column whose
    // non-empty cells are all identical, so a two-row fixture would drop the
    // Issues column entirely and the assertions below would grade nothing.
    { fqdn: 'lowttl.example.com', view: 'default', records: 2, ttl: 30, neg_ttl: 900, issues: ['TTL Too Low'], anomaly: false },
  ];

  test('an unpublished TTL renders "—" and is not counted as a checked zone', async ({ page }) => {
    await page.route('**/api/data*', (route) => fulfillJson(route, dataPayload({ zones: ZONES })));
    await page.goto('/#dns');

    // One list since UX round 5: the cache time is a column.
    const table = page.locator('[data-panel-id="dns-zones"]');
    const cacheTime = (row: typeof table) => row.locator('td').nth(3);
    const unknown = table.locator('tbody tr', { hasText: 'no-authority.example.com' });
    await expect(unknown).toContainText(/not checked/i);
    // 3600 (shown as "1 hour" since GUI audit R3-B4) was the invented default this fix removed.
    await expect(unknown).not.toContainText('1 hour');
    await expect(cacheTime(unknown)).toHaveText('Not set');

    const checked = table.locator('tbody tr', { hasText: /^checked\.example\.com/ });
    await expect(checked).toContainText('1 hour');
    await expect(checked).not.toContainText(/not checked/i);
    await expect(cacheTime(checked)).toHaveText('1 hour');

    // The verdict must name the population it actually covers: 3 zones, only
    // 2 of them examined. The headline says so, and Zone Counts counts the
    // unexamined one as not checked.
    await expect(page.locator('[data-dns-summary]')).toContainText('of 2 checked');
    await page.getByRole('tab', { name: /^Other lists/ }).click();
    await expect(page.locator('[data-panel-id="dns-zone-kpis"]')).toContainText('Not checked1');
  });
});

// ---------- 10. A host reported as "unknown" is not "pending" ----------

test.describe('Infra → host inventory (host with status "unknown")', () => {
  const HOSTS = [
    { id: 'h1', name: 'nostatus-host', ip: '10.8.0.1', status: 'unknown', type: 'bloxone' },
    { id: 'h2', name: 'pending-host', ip: '10.8.0.2', status: 'pending', type: 'bloxone' },
  ];

  test('an unknown status gets its own badge and is never labelled "pending"', async ({ page }) => {
    await page.route('**/api/data*', (route) =>
      fulfillJson(route, dataPayload({ hosts: HOSTS, totals: { hosts: 2 } })),
    );
    await page.route('**/api/csp/host-triage*', (route) => fulfillJson(route, triage(HOSTS)));
    await page.goto('/#infra');

    const inventory = page.locator('[data-panel-id="infra-host-inventory"]');
    const unknownRow = inventory.locator('tbody tr', { hasText: 'nostatus-host' });
    // Its OWN word, which separates "we were not told" from any lifecycle state.
    await expect(unknownRow.locator('td').nth(1)).toHaveText('Unknown');
    await expect(unknownRow.getByText(/pending|waiting/i)).toHaveCount(0);

    const pendingRow = inventory.locator('tbody tr', { hasText: 'pending-host' });
    await expect(pendingRow.getByText('Waiting to be set up', { exact: true })).toBeVisible();
    await expect(pendingRow.getByText(/unknown/i)).toHaveCount(0);

    // The bar breaks Unknown out into its own part rather than burying the
    // unreported host in with the pending one, which has its own part too.
    await page.getByRole('tab', { name: /^Health/ }).click();
    const status = card(page, 'Host Status');
    await expect(status.locator('.chart-split-item', { hasText: 'Unknown' })).toHaveText('1Unknown50%');
    await expect(status.locator('.chart-split-item', { hasText: 'Waiting to be set up' })).toHaveText('1Waiting to be set up50%');
  });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Details', 'open');
  });
});
