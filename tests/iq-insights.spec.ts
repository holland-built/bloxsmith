import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test('separate threat lists and independent details', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/insights', r => r.fulfill({ json: { data: [{ name: 'Earlier finding', totalEvents: 8 }] } }));
  await page.route('**/api/insights-v2*', r => {
    const part = new URL(r.request().url()).searchParams.get('part');
    const json = part === 'assets' ? { unavailable: 'Infoblox denied access.' }
      : part === 'indicators' ? { data: [{ threat_indicator: 'test.example', total_events: 0 }] }
      : { data: [{ insight_id: 'abc', name: 'New finding', severity: 'High', status: 'Needs Review', description: 'Check this domain', total_events: 3 }] };
    return r.fulfill({ json });
  });
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  await expect(page.locator('[data-panel-id="security-soc-insights"]')).toContainText('Earlier finding');
  await expect(panel).not.toContainText('Earlier finding');
  await expect(panel.getByRole('row').last()).toContainText('Unknown');
  await panel.getByText('New finding', { exact: true }).click();
  for (const text of ['Check this domain', 'Infoblox denied access.', 'test.example']) await expect(panel).toContainText(text);
  await panel.getByRole('button', { name: 'Close details' }).click();
  await expect(panel).not.toContainText('test.example');
});

test('a denied list leaves the earlier list readable', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/insights-v2', r => r.fulfill({ json: { unavailable: 'Infoblox denied access.' } }));
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  await expect(page.locator('[data-panel-id="security-threat-insights"]')).toContainText("Couldn't load Threat insights");
  await expect(page.locator('[data-panel-id="security-soc-insights"] tbody tr')).toHaveCount(1);
});

test('a refused description and empty indicators leave affected devices visible', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/insights', r => r.fulfill({ json: { availability: 'error', data: [] } }));
  await page.route('**/api/insights-v2*', r => {
    const part = new URL(r.request().url()).searchParams.get('part');
    const json = part === 'assets' ? { data: [{ device_name: 'sample-device', total_events: 0 }] }
      : part === 'description' ? { unavailable: 'Infoblox denied access.' }
      : part === 'indicators' ? { data: [] }
      : { data: [{ insight_id: 'abc', name: 'Device finding', total_assets: 1 }] };
    return r.fulfill({ json });
  });
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  await panel.getByText('Device finding', { exact: true }).click();
  for (const text of ['sample-device', 'Infoblox denied access.', 'No indicators listed.']) await expect(panel).toContainText(text);
});

test('open details stay open when the list is read again', async ({ page }) => {
  await installBaselineWorld(page);
  let reads = 0;
  await page.route('**/api/insights-v2*', r => {
    const part = new URL(r.request().url()).searchParams.get('part');
    if (part) return r.fulfill({ json: { data: [] } });
    reads++;
    return r.fulfill({ json: { data: [{ insight_id: 'abc', name: 'New finding', severity: 'High', total_events: reads }] } });
  });
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  await panel.getByText('New finding', { exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Close details' })).toBeVisible();
  const before = reads;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(panel.getByRole('row').last()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Close details' })).toBeVisible();
});

test('a long list keeps whole names on one line and can be filtered', async ({ page }) => {
  await installBaselineWorld(page);
  const data = Array.from({ length: 214 }, (_, i) => ({ insight_id: `i${i}`, name: `Example malware command and control attempts from device-${i}`,
    severity: i % 2 ? 'High' : 'Medium', status: 'Needs Review', total_assets: 1, total_events: 20, date_created: '2026-12-25T00:00:00Z' }));
  await page.route('**/api/insights-v2*', r => r.fulfill({ json: { data } }));
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/#security');
    await page.getByRole('tab', { name: /^Threats/ }).click();
    const panel = page.locator('[data-panel-id="security-threat-insights"]');
    const row = panel.locator('tbody tr').first();
    await expect(row).toContainText('Needs Review');
    await expect.poll(async () => (await row.boundingBox())!.height, { message: `row height at ${width}` }).toBeLessThan(50);
    const [card, tab] = [(await panel.boundingBox())!, (await page.getByRole('tabpanel').boundingBox())!];
    expect(card.width, `whole width at ${width}`).toBeGreaterThan(tab.width - 4);
  }
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  // 25 at a time, the list leading the tab (UX round 5, B 1).
  await expect(panel).toContainText('Showing 25 of at least 214 threat insights');
  await panel.getByLabel('Filter threat insights').fill('device-213');
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await panel.getByLabel('Filter threat insights').fill('nothing like this');
  await expect(panel).toContainText('No threat insights match');
});

// UX round 2: what needs a look leads the Threats tab.
test('Threats opens on pending insights, Critical before High, above the charts', async ({ page }) => {
  await installBaselineWorld(page);
  const data = [
    { insight_id: 'h', name: 'High one', severity: 'High', status: 'Needs Review', total_events: 1, date_created: '2026-12-26T00:00:00Z' },
    { insight_id: 'd', name: 'Done one', severity: 'Critical', status: 'Resolved', total_events: 1, date_created: '2026-12-26T00:00:00Z' },
    { insight_id: 'c', name: 'Critical one', severity: 'Critical', status: 'Needs Review', total_events: 1, date_created: '2026-12-25T00:00:00Z' },
  ];
  await page.route('**/api/insights-v2*', r => r.fulfill({ json: { data } }));
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  await expect(panel.locator('tbody tr')).toHaveCount(3);
  await expect(panel.locator('tbody tr').nth(0)).toContainText('Critical one');
  await expect(panel.locator('tbody tr').nth(1)).toContainText('High one');
  await expect(panel.locator('tbody tr').nth(2)).toContainText('Done one');
  const ids = await page.getByRole('tabpanel').locator('[data-panel-id]').evaluateAll(all => all.map(el => el.getAttribute('data-panel-id')));
  expect(ids[0]).toBe('security-threat-insights');
});
