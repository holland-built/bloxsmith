import { openOverviewDetails } from './overview-details';
import { pickOption } from './pick-option';
import { fillRecord } from './wizard-helpers';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { installBaselineWorld, openTask } from './page-fixtures';

// Fixes from the "change anything" pass. Each test failed on the code before it.

const ZONE = { id: 'zone1', fqdn: 'example.com' };

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

async function zones(page: Page) {
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [ZONE] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill({ json: { spaces: [] } }));
}

test('an edit made while a check is running never leaves Create on for the old answer', async ({ page }) => {
  await zones(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const checked: string[] = [];
  let late = false;
  await page.route('**/api/dns/records', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const { value } = r.request().postDataJSON();
    checked.push(value);
    if (value !== '192.0.2.10') return; // the new answer's own check never comes back
    await held;
    await r.fulfill({ json: { ok: true, account: 'baseline-tenant/-', dry_run: true, record: { name_in_zone: 'www', dns_rdata: value } } });
    late = true;
  });
  const form = await fillRecord(page, ZONE.id, 'www', '192.0.2.10');
  await expect.poll(() => checked).toContain('192.0.2.10');
  await form.getByLabel('Value').fill('192.0.2.99');
  await expect.poll(() => checked).toContain('192.0.2.99');
  release();
  await expect.poll(() => late).toBe(true);
  await page.waitForTimeout(300);
  await expect(form).toContainText('Checking…');
  await expect(form.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
});

test('Delete does not arm when the record cannot be re-checked', async ({ page }) => {
  await zones(page);
  const rec = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' };
  let reads = 0;
  await page.route('**/api/dns/records?*', (r) => {
    reads++;
    return reads === 1 ? r.fulfill({ json: { records: [rec] } }) : r.fulfill({ status: 502, json: { error: 'upstream' } });
  });
  await page.goto('/#selfservice');
  const card = await openTask(page, 'records');
  await pickOption(card.locator('select'), ZONE.id);
  // A record's Delete is inside its Edit.
  await card.getByRole('button', { name: 'Edit or delete', exact: true }).click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card.getByText("Couldn't re-check that record, so it wasn't deleted. Try again.")).toBeVisible();
  await expect(card.getByRole('button', { name: 'Confirm delete' })).toHaveCount(0);
});

test('Allocate says which address it reserved', async ({ page }) => {
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: 'sp1', name: 'Lab' }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: 'sub1', address: '10.1.2.0', cidr: 24, utilization: { free: 200 } }] } }));
  await page.route('**/api/selfservice/allocate', (r) => {
    const dry = r.request().postDataJSON().dry;
    return r.fulfill({ json: dry ? { ok: true, dry_run: true, addresses: [{ address: '10.1.2.30' }] } : { ok: true, addresses: [{ id: 'a1', address: '10.1.2.37' }] } });
  });
  await page.goto('/#selfservice');
  const card = await openTask(page, 'address');
  await pickOption(card.getByRole('combobox', { name: 'IP space' }), { label: 'Lab' });
  await pickOption(card.getByRole('combobox', { name: 'Network' }), 'sub1');
  await card.getByRole('button', { name: 'Preview' }).click();
  await card.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ }).click();
  await expect(card.getByText('Done. 10.1.2.37 is yours.')).toBeVisible();
});

test('a seen problem stays seen after a reload', async ({ page }) => {
  const s = { category: 'dhcp-expired-lease', severity: 'crit', entity_id: 'lease/x', entity_type: 'lease', message: 'Lease 10.0.0.7 expired', detected_at: 1789908095, source: 'network' };
  await page.route('**/api/incidents', (r) => r.fulfill({ json: {
    _meta: { leases: 'ok', subnets: 'ok', zones: 'ok' },
    incidents: [{ category: 'dhcp-expired-lease', key: 'dhcp-expired-lease', count: 1, severity: 'crit', entity_type: 'lease', message: '1', sample_entities: [], first_detected_at: 1789908095 }],
    signals: [s], signals_total: 1, signals_truncated: false, signals_degraded: false, snoozes: {},
  } }));
  await page.goto('/#incidents');
  const row = page.locator('[data-problem="dhcp-expired-lease"]');
  await row.locator('th button').click();
  await row.getByRole('button', { name: 'Mark as seen' }).click();
  await expect(page.getByRole('button', { name: '1 seen' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '1 seen' }).click();
  await expect(page.getByRole('table', { name: 'Seen problems' }).locator('[data-problem="dhcp-expired-lease"]')).toBeVisible();
});

test('a follow-up question carries the earlier answer, and the chat survives a page change', async ({ page }) => {
  const bodies: { question: string; context?: string }[] = [];
  await page.route('**/api/query', (r) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: { answer: `answer ${bodies.length}` } }); });
  await page.goto('/#ai');
  const input = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await input.fill('which subnets are full?');
  await input.press('Enter');
  await expect(page.getByRole('log')).toContainText('answer 1');
  await page.goto('/#overview');
  await page.goto('/#ai');
  await expect(page.getByRole('log')).toContainText('answer 1');
  await input.fill('which of those is fullest?');
  await input.press('Enter');
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].context).toContain('Q: which subnets are full?');
  expect(bodies[1].context).toContain('A: answer 1');
});

test('a page that fails to load after an update offers a reload button', async ({ page }) => {
  // Stop the one automatic reload so the message can be seen.
  await page.addInitScript(() => sessionStorage.setItem('bx:chunk-reload', String(Date.now())));
  await page.goto('/#overview');
  await page.route(/\/assets\/SuggestedActions-[^/]*\.js$/, (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  await expect(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
});
