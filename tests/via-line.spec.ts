import { pickOption } from './pick-option';
import { nextStep, startJob } from './wizard-helpers';
import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, HAS_FIXTURES, installBaselineWorld, installFixtures } from './page-fixtures';
import SOURCES from '../ui/src/lib/panelSources.json';

// MCP first, and the screen says which way each panel and write went: a small
// line under the panel or the write button (owner's pick B1, mockups/actions.html).
// The server adds `_via` = { mcp, api, why } to every reply that called
// Infoblox (go/internal/server/via.go); these fake it on the replies.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const json = (route: import('@playwright/test').Route, body: unknown) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

const MCP = { mcp: 4, api: 0 };
const DENIED = { mcp: 0, api: 3, why: "this account doesn't have MCP permission" };
const QUIET = { mcp: 0, api: 1, why: "the MCP didn't answer" };

async function dailyWith(page: import('@playwright/test').Page, via: unknown) {
  await page.clock.setFixedTime(FIXED_NOW);
  await installFixtures(page, 'daily');
  // Only /api/data carries `_via` here. A panel that reads a feed with no
  // `_via` of its own (Security Today reads /api/hub/security) shows what the
  // page's feeds said.
  await page.route('**/api/data*', (route) => json(route, { ...dataPayload(), _via: via }));
  await page.goto('/#daily');
}

// The Daily panels fed from /api/data. Security Today reads /api/hub/security.
const PANELS = ['daily-open-issues', 'daily-top-capacity-risks', 'daily-hosts-attention', 'daily-dns-zone-issues'];

test('every panel says its data came from the Infoblox MCP', async ({ page }) => {
  await dailyWith(page, MCP);
  for (const id of PANELS) {
    await expect(page.locator(`[data-panel-id="${id}"] [data-via]`)).toHaveText('From the Infoblox MCP');
  }
});

test('no MCP permission: every panel says it used the API, and why', async ({ page }) => {
  await dailyWith(page, DENIED);
  for (const id of PANELS) {
    await expect(page.locator(`[data-panel-id="${id}"] [data-via]`))
      .toHaveText("Used the Infoblox API: this account doesn't have MCP permission. Infoblox refused the call (HTTP 403).");
  }
});

test('the MCP did not answer: the panels say so', async ({ page }) => {
  await dailyWith(page, QUIET);
  await expect(page.locator('[data-panel-id="daily-hosts-attention"] [data-via]'))
    .toHaveText("Used the Infoblox API: the MCP didn't answer");
});

test('a reply with no Infoblox call adds no line', async ({ page }) => {
  await dailyWith(page, undefined);
  await expect(page.locator('[data-panel-id="daily-hosts-attention"]')).toBeVisible();
  await expect(page.locator('[data-via]')).toHaveCount(0);
});

// A single change (one network) goes to the Infoblox MCP first. The line says
// so before Build, from /api/mcp/write-status, and after, from the reply.
async function networkJob(page, status, replyVia) {
  await installBaselineWorld(page);
  await page.route('**/api/mcp/write-status', (route) => json(route, status));
  await page.route('**/api/desk/spaces', (route) => json(route, { spaces: [
    { id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '250 of 256 addresses free' },
  ] }));
  await page.route('**/api/ipam/blocks*', (route) => json(route, { blocks: [{ id: 'ipam/address_block/b1', address: '10.9.0.0', cidr: 16, name: 'lab-block' }] }));
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/desk/run', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.dry) return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } });
    return json(route, { ok: true, run: { id: 'r1', job: 'network', title: 'Network 10.9.4.0/26', status: 'built', objects: [] }, _via: replyVia });
  });
  const job = await startJob(page, 'network');
  await pickOption(job.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/a');
  await pickOption(job.getByRole('combobox', { name: 'Address block' }), 'ipam/address_block/b1');
  await nextStep(job, 3, 'Details');
  await job.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  await nextStep(job, 4, 'Check what will be made');
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toBeVisible();
  return job;
}

test('a single change says it goes through the Infoblox MCP, before and after', async ({ page }) => {
  const job = await networkJob(page, { mcp: true, why: '' }, { mcp: 1, api: 0 });
  // With what has to be read first; only the button is in the footer (step 8a).
  await expect(job.locator('[data-via]')).toHaveCount(1);
  await expect(job.locator('[data-via]')).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await job.getByRole('button', { name: 'Build it', exact: true }).click();
  await expect(job.getByText(/Done\./)).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText('Made through the Infoblox MCP');
});

test('once Infoblox refused the approval, a change says it goes by the API, and why', async ({ page }) => {
  const WHY = "Infoblox refused MCP writes for this key";
  const job = await networkJob(page, { mcp: false, why: WHY }, { mcp: 0, api: 1, why: WHY });
  await expect(job.locator('[data-via]')).toHaveCount(1);
  await expect(job.locator('[data-via]')).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText(`Through the Infoblox API: ${WHY}`);
  await job.getByRole('button', { name: 'Build it', exact: true }).click();
  await expect(job.getByText(/Done\./)).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText(`Used the Infoblox API: ${WHY}. MCP writes may not be switched on yet, or the key lacks MCP Server Write.`);
});

// Each panel says what ITS lists did, not what the page's other lists did.
// /api/data reads a dozen lists in one reply; `by` says which way each went.
test('each Daily panel says only what its own lists did', async ({ page }) => {
  const BY = {
    mcp: 2, api: 2, why: "the MCP didn't answer",
    by: [
      { path: '/api/ddi/v1/ipam/subnet', what: 'subnets', mcp: 2, api: 0 },
      { path: '/api/infra/v1/detail_hosts', what: 'hosts', mcp: 0, api: 1, why: "the MCP's answer here hasn't been checked against the API yet" },
      { path: '/api/ddi/v1/dns/auth_zone', what: 'zones', mcp: 0, api: 1, why: "the MCP didn't answer" },
    ],
  };
  await dailyWith(page, BY);
  const line = (id: string) => page.locator(`[data-panel-id="${id}"] [data-via]`);
  await expect(line('daily-top-capacity-risks')).toHaveText('From the Infoblox MCP');
  await expect(line('daily-hosts-attention')).toHaveText("Used the Infoblox API: the MCP's answer here hasn't been checked against the API yet");
  await expect(line('daily-dns-zone-issues')).toHaveText("Used the Infoblox API: the MCP didn't answer");
  await expect(line('daily-open-issues')).toHaveText(
    "From the Infoblox MCP, and the Infoblox API for zones: the MCP didn't answer; for hosts: the MCP's answer here hasn't been checked against the API yet");
  // Security Today reads /api/hub/security, whose reply said nothing here.
  await expect(line('daily-security-today')).toHaveCount(0);
});

// Every panel showing Infoblox data has its line, on every page, so a panel fed
// from a page-wide read cannot be left without one.
const INFOBLOX = (SOURCES as { id: string; kind: string }[]).filter((p) => p.kind === 'rest' || p.kind === 'cube').map((p) => p.id);
for (const id of HAS_FIXTURES) {
  test(`every Infoblox panel on "${id}" says which way its data came`, async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await installFixtures(page, id, { via: MCP });
    await page.goto(id === 'dossier' ? '/#dossier?q=baseline.example' : `/#${id}`);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => page.$$eval('[data-panel-id]', (els, ids) => els
      .filter((e) => ids.includes(e.getAttribute('data-panel-id') || '') && !e.querySelector('[data-via]'))
      .map((e) => e.getAttribute('data-panel-id')), INFOBLOX), { timeout: 4000 }).toEqual([]);
  });
}

test('Test MCP in Settings asks the MCP again and says how it went', async ({ page }) => {
  await installBaselineWorld(page);
  let asked = 0;
  await page.route('**/api/mcp/test', (route) => {
    asked += 1;
    return json(route, { ok: true, message: 'The Infoblox MCP answered. Bloxsmith reads through it first.',
      access: 'Read and write (MCP Server Admin group)' });
  });
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Test MCP' }).click();
  const result = page.getByRole('status').filter({ hasText: 'The Infoblox MCP answered.' });
  await expect(result).toBeVisible();
  // It also says whether this key can only read through the MCP, or read and write.
  await expect(result).toContainText('Read and write (MCP Server Admin group)');
  expect(asked).toBe(1);
});
