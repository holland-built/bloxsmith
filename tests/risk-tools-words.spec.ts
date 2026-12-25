import { test, expect, openMore, type Page } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// GUI audit round 1, job w4: plain words on Security, Audit, Changes, Made,
// AI, and Site lists (findings C8, C13-C16, C20, C21, E8, E10).
// Every page is served from the fixed baseline world, so nothing here reaches
// a tenant.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// Words after the first may start with a capital only when they are names.
const NAMES = new Set(['Axur', 'DNS', 'IP', 'Infoblox', 'Portal', 'Bloxsmith', 'AI', 'DHCP', 'NIOS-X']);
async function titleCaseHeadings(page: Page) {
  const texts = await page.locator('main h2').allInnerTexts();
  return texts.filter((t) => t.trim().split(/\s+/).slice(1).some((w) => /^[A-Z]/.test(w) && !NAMES.has(w)));
}

async function visibleText(page: Page) {
  return page.locator('main').innerText();
}

test('C8 C15: Security says its labels in plain words and sentence case', async ({ page }) => {
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Setup/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Security inventory' })).toBeVisible();
  await expect(page.getByText('Response summary')).toHaveCount(0);
  const text = await visibleText(page);
  for (const word of ['Unacked', 'CTEM', 'Anycast', 'Roaming']) expect(text, word).not.toContain(word);
  expect(await titleCaseHeadings(page)).toEqual([]);
});

test('C8 C15 C16 C21: Audit says what happened in plain words', async ({ page }) => {
  await page.goto('/#audit');
  await expect(page.getByText('Tried to create a DNS record; changes are turned off')).toBeVisible();
  const text = await visibleText(page);
  for (const word of ['POST /api/edit', 'tenant-read-only', 'bloxsmith audit verify', 'UPDATE', 'DELETE', 'addressservice', 'dnsrecord', 'auth_zone', 'subnetservice']) {
    expect(text, word).not.toContain(word);
  }
  // The portal table names the action and the object in words.
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  const portal = page.locator('[data-panel-id="audit-csp-portal"]');
  await expect(portal.getByRole('cell', { name: 'DNS record', exact: true })).toBeVisible();
  await expect(portal.getByRole('cell', { name: 'Deleted', exact: true })).toBeVisible();
  // The command moved into a tip under a plain-words line.
  const how = page.getByText('How to check it yourself');
  await how.hover();
  await expect(page.getByText('bloxsmith audit verify')).toBeVisible();
  // Intact and Not saved say what they mean.
  await expect(page.getByText('none changed or removed', { exact: false })).toBeVisible();
  await expect(page.getByText("Couldn't be saved", { exact: true })).toBeVisible();
  expect(await titleCaseHeadings(page)).toEqual([]);
});

test('C21: Audit "Last entry" shows the whole event on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#audit');
  const strip = page.locator('section[aria-label="Can you trust this log"]');
  const ev = strip.getByText("Couldn't delete a DNS record", { exact: true });
  await expect(ev).toBeVisible();
  const cut = await ev.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(cut).toBe(false);
});

test('C8 C13 C14 C15 C20: Changes says its rows, limits and actions in plain words', async ({ page }) => {
  await page.goto('/#changes');
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  const feed = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(feed).toBeVisible();
  const text = await feed.innerText();
  for (const word of ['UPDATE', 'DELETE', 'addressservice', 'dnsrecord', 'auth_zone', 'subnetservice']) expect(text, word).not.toContain(word);
  await expect(feed.getByRole('heading', { level: 2, name: 'DNS record' })).toBeVisible();
  // C20: a failed or out-of-hours change says so in words, not by colour.
  await expect(feed.locator('[data-flag="failed"]').first()).toHaveText('Failed');
  await expect(feed.locator('[data-flag="ooh"]').first()).toHaveText('Out of hours');
  // C13: "1+" is said in words beside it, and no "rows" jargon in the tiles, tips included.
  await expect(page.locator('[data-changes-cell="deletions"]')).toContainText('at least 1');
  expect(await page.locator('[data-changes-band]').textContent()).not.toMatch(/older rows|row limit/);
  // C14: the alarm tiles say what to do.
  await expect(page.locator('[data-changes-cell="deletions"] [data-changes-do]')).toHaveText('Check it was meant');
  await expect(page.locator('[data-changes-cell="failures"] [data-changes-do]')).toHaveText('See why it failed');
  expect(await titleCaseHeadings(page)).toEqual([]);
});

test('E8: Made, AI and Site lists say who and what in plain words', async ({ page }) => {
  await page.goto('/#made');
  await expect(page.getByRole('heading', { level: 1, name: 'Automation' })).toBeVisible();
  expect(await visibleText(page)).not.toContain('made_by=bloxsmith');
  await openMore(page);
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog')).toContainText('Delete and Remove permanently delete the items you confirm.');
  await page.keyboard.press('Escape');

  await page.goto('/#ai');
  await expect(page.getByText(/Groq/).first()).toBeVisible();
  expect(await visibleText(page)).not.toMatch(/tenant/i);

  await page.goto('/#lists');
  await expect(page.getByText('kept for this account', { exact: false })).toBeVisible();
  // The job names the account, and the made-up one is called Baseline Tenant.
  expect((await visibleText(page)).replaceAll('Baseline Tenant', '')).not.toMatch(/tenant/i);
});
