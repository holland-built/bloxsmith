import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, installBaselineWorld, installFixtures, shownJob } from './page-fixtures';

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

const PANELS = ['daily-open-issues', 'daily-security-today', 'daily-top-capacity-risks', 'daily-hosts-attention', 'daily-dns-zone-issues'];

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
      .toHaveText("Used the Infoblox API: this account doesn't have MCP permission");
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

test('a write says before and after that it went through the Infoblox API, and why', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/desk/spaces', (route) => json(route, { spaces: [
    { id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '250 of 256 addresses free' },
  ] }));
  await page.route('**/api/ipam/blocks*', (route) => json(route, { blocks: [{ id: 'ipam/address_block/b1', address: '10.9.0.0', cidr: 16, name: 'lab-block' }] }));
  await page.route('**/api/desk/runs', (route) => json(route, { runs: [] }));
  await page.route('**/api/desk/run', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.dry) return json(route, { ok: true, dry_run: true, would_create: { address: '10.9.4.0', cidr: 26 } });
    return json(route, { ok: true, run: { id: 'r1', job: 'network', title: 'Network 10.9.4.0/26', status: 'built', objects: [] } });
  });
  await page.goto('/#automate?job=network');
  const job = shownJob(page);
  await job.getByRole('combobox', { name: 'IP space' }).selectOption('ipam/ip_space/a');
  await job.getByRole('combobox', { name: 'Address block' }).selectOption('ipam/address_block/b1');
  await job.getByRole('spinbutton', { name: 'How many devices need an address?' }).fill('50');
  await job.getByRole('button', { name: 'Preview' }).click();
  await expect(job.getByRole('button', { name: 'Build it' })).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText("Through the Infoblox API: the MCP's approval step isn't confirmed yet");

  await job.getByRole('button', { name: 'Build it' }).click();
  await expect(job.getByText(/Done\./)).toBeVisible();
  await expect(job.locator('[data-via]')).toHaveText("Used the Infoblox API: the MCP's approval step isn't confirmed yet");
});

test('Test MCP in Settings asks the MCP again and says how it went', async ({ page }) => {
  await installBaselineWorld(page);
  let asked = 0;
  await page.route('**/api/mcp/test', (route) => {
    asked += 1;
    return json(route, { ok: true, message: 'The Infoblox MCP answered. Bloxsmith reads through it first.' });
  });
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Test MCP' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'The Infoblox MCP answered.' })).toBeVisible();
  expect(asked).toBe(1);
});
