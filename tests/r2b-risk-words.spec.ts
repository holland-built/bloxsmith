import { openOverviewDetails } from './overview-details';
import { test, expect, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { openEvent } from './block-helpers';

// GUI audit round 2, job r2b: the Risk pages (Security, Incidents, Audit,
// Changes). Each test names the finding it pins. Every page is served from the
// fixed baseline world, so nothing here reaches a tenant.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// A read that fails with no body, the audit's "fail" state.
async function fail(page: Page, glob: string) {
  await page.route(glob, (r) => r.fulfill({ status: 503, body: '' }));
}

const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);

test('R2-C1: Block is offered on a row that was only logged, not on one already blocked', async ({ page }) => {
  await page.goto('/#security');
  // The blocked event says so, with nothing to press.
  const blocked = await openEvent(page, 'bad.baseline.example');
  await expect(blocked.getByRole('button', { name: /^Block/ })).toHaveCount(0);
  await expect(page.locator('[data-sec-list]').locator('tr[data-list-row]', { hasText: 'bad.baseline.example' })).toContainText('Blocked');
  // The logged one still offers Block.
  const logged = await openEvent(page, 'watch.baseline.example');
  await expect(logged.getByRole('button', { name: 'Block' })).toHaveCSS('opacity', '1');
});

test('R2-C2: each Blocked number says the time it covers', async ({ page }) => {
  await page.goto('/#security');
  await expect(page.locator('[data-sec-summary]')).toContainText('Last hour: 20 requests');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  await expect(panel(page, 'security-threat-feed-activity')).toContainText(/Last 7 days.*120 blocked/);
});

test('R2-C4 C15: Security says its labels in plain words', async ({ page }) => {
  await page.goto('/#security');
  const triage = page.locator('[data-sec-list]');
  await expect(triage).toBeVisible();
  await openEvent(page, 'bad.baseline.example');
  await expect(triage.getByRole('button', { name: 'Mark as seen', exact: true })).toBeVisible();
  await triage.getByLabel('Filter requests').fill('baseline');
  await expect(triage.locator('tr[data-list-row]', { hasText: 'watch.baseline.example' })).toContainText('Logged');
  // The text itself, not as drawn: column headers are capitals by design.
  const text = (await page.locator('main').textContent()) ?? '';
  for (const word of ['ACK', 'BLOCK', 'LOG', 'HIGH', 'MEDIUM', 'Total Events', 'Total Findings', 'Last Seen']) {
    expect(text, word).not.toContain(word);
  }
});

test('R2-C4 C15: Incidents says Severity and Action volume', async ({ page }) => {
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  await expect(page.getByRole('heading', { level: 2, name: 'Action volume', exact: true })).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text).not.toMatch(/\bSEV\b/i);
  expect(text).not.toContain('Action Volume');
});

test('C7 C12: Incidents failure starts in plain words and the pill matches other pages', async ({ page }) => {
  await fail(page, '**/api/incidents');
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  await expect(page.locator('[data-beside]')).toContainText('Problem list not checked');
  await expect(page.locator('[data-failed-source="incidents"]')).toContainText('Problem list could not be read');
  const text = await page.locator('main').innerText();
  expect(text).not.toContain('could not load incidents');
  expect(text).not.toMatch(/no incidents|0 incidents/i);
});

test('R2-C4 C11: Audit Portal rows say Worked or Failed, newest first, in plain words', async ({ page }) => {
  await page.goto('/#audit');
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  const portal = panel(page, 'audit-csp-portal');
  await expect(portal.getByRole('cell', { name: 'Deleted', exact: true })).toBeVisible();
  const text = await portal.innerText();
  for (const word of ['success', 'failed: denied', '(service)', 'external', 'total unknown']) expect(text, word).not.toContain(word);
  await expect(portal.getByRole('cell', { name: 'Failed', exact: true })).toBeVisible();
  await expect(portal).toContainText('From the Infoblox Portal');
  // Newest first, like the Audit log above it.
  const times = await portal.getByRole('row').evaluateAll((rows) =>
    rows.slice(1).map((r) => (r.querySelector('[role="cell"], td') as HTMLElement | null)?.innerText ?? ''),
  );
  const parsed = times.map((t) => Date.parse(t)).filter((n) => !Number.isNaN(n));
  expect(parsed.length).toBeGreaterThan(1);
  expect(parsed).toEqual([...parsed].sort((a, b) => b - a));
});

test('R2-C7: Audit "Not verified" reason starts with a capital', async ({ page }) => {
  await fail(page, '**/api/audit/log**');
  await page.goto('/#audit');
  await expect(page.getByText('The check could not be loaded')).toBeVisible();
});

test('R2-C5: Changes advice under Needs action is plain grey text, not link-like', async ({ page }) => {
  await page.goto('/#changes');
  const tile = page.locator('[data-changes-cell="deletions"]');
  const advice = tile.locator('[data-changes-do]');
  await expect(advice).toBeVisible();
  const [adviceColour, mutedColour] = await Promise.all([
    advice.evaluate((el) => getComputedStyle(el).color),
    tile.locator('.chg-line').first().evaluate((el) => getComputedStyle(el).color),
  ]);
  expect(adviceColour).toBe(mutedColour);
  expect(await advice.evaluate((el) => el.closest('a,button'))).toBeNull();
});

test('R2-C4 C13: Changes says its window, results and groups in plain words', async ({ page }) => {
  await page.goto('/#changes');
  const feed = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(feed).toBeVisible();
  const text = await feed.innerText();
  for (const word of ['success', 'failed: denied', 'rows', 'not successful']) expect(text, word).not.toContain(word);
  expect(text).not.toMatch(/\bservice\b/);
  await expect(page.locator('[data-changes-window]')).not.toContainText(/\d h\b/);
});

test('R2-C6 C12: Changes failure names the list and matches the other pages', async ({ page }) => {
  await fail(page, '**/api/csp-audit**');
  await page.goto('/#changes');
  await expect(page.getByText("Couldn't load The list of changes").first()).toBeVisible();
  await expect(page.locator('[data-updated]')).toContainText("Information is unavailable");
  const text = await page.locator('main').innerText();
  expect(text).not.toContain('Portal audit information');
  expect(text).not.toMatch(/(^|\n)the list of changes/);
});

test('R2-C9: a failed Security panel shows no dash where its count would be', async ({ page }) => {
  await fail(page, '**/api/lookalikes*');
  await fail(page, '**/api/axur*');
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const lookalikes = panel(page, 'security-lookalike-domains');
  const axur = panel(page, 'security-axur-incidents');
  await expect(lookalikes.getByText("Couldn't load Lookalike domain information")).toBeVisible();
  await expect(axur.getByText("Couldn't load Axur information")).toBeVisible();
  await expect(lookalikes.getByText(/detected/)).toHaveCount(0);
  await expect(axur.getByText('—', { exact: true })).toHaveCount(0);
});
