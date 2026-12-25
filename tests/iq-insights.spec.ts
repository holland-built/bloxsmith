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
  await page.clock.install();
  await page.goto('/#security');
  await page.getByRole('tab', { name: /^Threats/ }).click();
  const panel = page.locator('[data-panel-id="security-threat-insights"]');
  await panel.getByText('New finding', { exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Close details' })).toBeVisible();
  const before = reads;
  await page.clock.runFor(10 * 60_000);
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(panel.getByRole('row').last()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Close details' })).toBeVisible();
});
