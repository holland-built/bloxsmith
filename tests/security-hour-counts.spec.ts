import type { Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Security counts cover the whole hour (2026-11-21). The list stays short, so
// each page must say what the numbers cover and what the list shows.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const events = Array.from({ length: 50 }, (_, i) => ({
  event_time: new Date(Date.now() - i * 1000).toISOString(),
  qname: `host${i}.example`,
  severity: i === 0 ? 'critical' : 'low',
  policy_action: 'block',
}));
const base = { availability: 'ok', events, returned: 50, blocked: 300, logged: 54, counts: { critical: 4, high: 17, medium: 30, low: 303 } };
const WHOLE_HOUR = { ...base, counted: 354, complete: true, truncated: false, total: 354 };
const CAPPED = { ...base, counted: 5000, complete: false, truncated: true };
const useHub = (page: Page, body: unknown) => page.route('**/api/hub/security*', (route) => json(route, body));
const row = (page: Page) => page.locator('[data-board] [data-board-row="Security"]');
const issue = (page: Page) => page.locator('[data-problem="security"]');
const card = (page: Page, title: string) => page.locator('[data-panel-id], section, article').filter({ has: page.getByText(title, { exact: true }) }).last();

test('Security: events with no time are not counted in the chart title', async ({ page }) => {
  await installBaselineWorld(page);
  const timeless = events.map((e, i) => (i < 10 ? { ...e, event_time: '' } : e));
  await useHub(page, { ...WHOLE_HOUR, events: timeless });
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const hero = page.locator('[data-panel-id="security-threat-events"]');
  await expect(hero.getByRole('heading', { name: 'Latest 40 events by hour' })).toBeVisible({ timeout: 20_000 });
  // The note under the bars counts the same 40.
  await expect(hero).toContainText('Showing the newest 40 of 354 events.');
});

test('Overview: a complete hour reads as the last hour', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, WHOLE_HOUR);
  await page.goto('/#overview');
  await issue(page).locator('th button').click();
  await expect(issue(page)).toContainText('21 critical or high security events');
  await expect(issue(page)).toContainText(/last hour/);
  await expect(issue(page)).not.toContainText(/latest/);
  await expect(issue(page).locator('a[href="#security?severity=high"]').first()).toHaveAttribute('href', '#security?severity=high');
});

test('Overview: a capped read names the number counted', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, { ...CAPPED, events: events.map(e => ({ ...e, severity: 'low' })), counts: { critical: 0, high: 0, medium: 0, low: 5000 } });
  await page.goto('/#overview');
  await page.locator('.ov-fold summary', { hasText: /^Details/ }).click();
  await expect(page.locator('[data-failed-source="security"]')).toContainText('events outside the sample');
  await expect(row(page)).toContainText('none in the latest 5,000 events', { timeout: 20_000 });
});

test('Daily: a complete hour shows its true count', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, WHOLE_HOUR);
  await page.goto('/#daily');
  await expect(card(page, 'Security, last hour')).toContainText('354 events', { timeout: 20_000 });
  await expect(card(page, 'Security, last hour')).not.toContainText('total unknown');
});

test('Daily: a capped read says it covers only the newest events', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, CAPPED);
  await page.goto('/#daily');
  await expect(card(page, 'Security, last hour')).toContainText('newest 5,000 events', { timeout: 20_000 });
});

test('Security: a complete hour counts the hour and says what the list shows', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, WHOLE_HOUR);
  await page.goto('/#security');
  await expect(page.locator('[data-sec-list]')).toContainText('Showing the newest 50 of 354 events.');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  // The bars draw 50 of the 354, so the chart is named for what it draws.
  await expect(card(page, 'Latest 50 events by hour')).toContainText('354 events');
  await expect(card(page, 'Latest 50 events by hour')).toContainText('Showing the newest 50 of 354 events.');
});

test('Security: a capped read keeps its caveat with the real number', async ({ page }) => {
  await installBaselineWorld(page);
  await useHub(page, CAPPED);
  await page.goto('/#security');
  await expect(page.locator('[data-sec-list]')).toContainText('Showing the newest 50 of the 5,000 events counted.');
  await expect(page.locator('[data-sec-summary]')).toContainText('Newest 5,000 events:');
});
