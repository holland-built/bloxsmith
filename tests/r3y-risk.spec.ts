import { test, expect, type Page } from './fixtures';
import { installSecurityHours, installBaselineWorld } from './page-fixtures';
import { openEvent } from './block-helpers';

// GUI audit round 3, job r3y: the Risk pages (Security, Incidents, Audit,
// Changes). Each test names the finding it pins.
// Every page is served from the fixed baseline world, so nothing here reaches
// a tenant.

test.use({ timezoneId: 'UTC', locale: 'en-US' });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);

test('R3-C1: the Changes list flows with the page, so the deleted record is reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#changes');
  const feed = page.getByRole('table', { name: 'All changes, by kind of item' });
  await feed.getByRole('button', { name: 'Changes by people', exact: true }).click();
  const deleted = feed.locator('[data-flag="deleted"]');
  await expect(deleted).toHaveCount(1);
  // No box of its own that scrolls up and down and hides rows below its edge.
  expect(await feed.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  // Scrolled to, the deleted row is on screen and not clipped by the list.
  await deleted.scrollIntoViewIfNeeded();
  await expect(deleted).toBeInViewport();
  const f = (await feed.boundingBox())!;
  const d = (await deleted.boundingBox())!;
  expect(d.y + d.height).toBeLessThanOrEqual(f.y + f.height + 1);
});

test('R2-C1: Block shows on the logged row without hovering, on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#security');
  const logged = await openEvent(page, 'watch.baseline.example');
  await page.mouse.move(0, 0);
  await expect(logged.getByRole('button', { name: 'Block' })).toHaveCSS('opacity', '1');
});

test('R3-C2: Requests and Threats agree on the hour and the listed rows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installSecurityHours(page);
  await page.goto('/#security');
  await expect(page.locator('[data-sec-list]')).toContainText('Showing the newest 3 of 20 events.');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const hero = panel(page, 'security-threat-events');
  await expect(hero).toContainText('20 events');
  await expect(hero).toContainText('Showing the newest 3 of 20 events.');
});

test('R3-C5: Changes and Audit call a failed change by one word', async ({ page }) => {
  await page.goto('/#changes');
  const feed = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(feed.locator('[data-flag="failed"]')).toHaveCount(1);
  expect(await page.locator('main').innerText()).not.toMatch(/refused/i);
  await page.goto('/#audit');
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  const portal = panel(page, 'audit-csp-portal');
  await expect(portal.getByRole('cell', { name: 'Failed', exact: true })).toBeVisible();
  expect(await portal.innerText()).not.toMatch(/Refused/);
});

test('R3-C7: Portal audit failure has a Try again button and no "Try again in a moment"', async ({ page }) => {
  await page.route('**/api/csp-audit**', (r) => r.fulfill({ status: 503, body: '' }));
  await page.goto('/#audit');
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  const portal = panel(page, 'audit-csp-portal');
  await expect(portal.getByRole('button', { name: /Try again/ })).toBeVisible();
  expect(await portal.innerText()).not.toContain('in a moment');
});

test('C8: Audit Detail says what happened without internal ids or version tags', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#audit');
  const log = panel(page, 'audit-log');
  await log.getByRole('button', { name: /^Jan 1,/ }).click();
  await expect(log.locator('thead tr, tbody tr:has(> td)')).toHaveCount(6);
  const text = await log.locator('tbody').innerText();
  for (const raw of ['dns/record/', 'ipam/address_block', 'Prefix length', 'v0.0.0', 'From version']) expect(text, raw).not.toContain(raw);
  await expect(log).toContainText('Network: 10.10.0.0/24');
  await expect(log).toContainText('Item: DNS record baseline-1');
});

test('Codex review of r3y round 2: clicking Time after another column starts newest first', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#audit');
  const log = panel(page, 'audit-log');
  const time = log.getByRole('columnheader', { name: 'Time' });
  await log.locator('thead').getByRole('button', { name: 'Actor' }).click();
  await expect(log.getByRole('columnheader', { name: 'Actor' })).toHaveAttribute('aria-sort', 'ascending');
  await log.locator('thead').getByRole('button', { name: /^Time/ }).click();
  await expect(time).toHaveAttribute('aria-sort', 'descending');
  // The newest entry (the failed DNS record delete, 1 hour ago) leads.
  await expect(log.locator('tbody tr:has(> td)').first()).toContainText("Couldn't delete a DNS record");
});

test('Final check: the hour chart legend says what its extra entry counts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installSecurityHours(page);
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const hero = panel(page, 'security-threat-events');
  await expect(hero).toContainText('events');
  // "Other" alone read like a fifth severity; the entry names what it holds.
  await expect(hero.getByText('Info or no severity', { exact: true })).toBeVisible();
  await expect(hero.getByText('Other', { exact: true })).toHaveCount(0);
});
