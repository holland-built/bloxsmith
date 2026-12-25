import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Header search result, threat lookup: while a lookup is running, neither Enter
// in the search box nor Look up again may send the same requests a second time.

test('Enter does not start a second lookup while one is running', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  let lookups = 0;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/threat-lookup*', async (route) => {
    lookups += 1;
    await held;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entities: [], availability: 'ok' }) });
  });
  await page.goto('/#dossier?q=slow.example.com');
  await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
  const box = page.getByRole('textbox', { name: 'Search everything' });
  await expect(page.getByRole('button', { name: 'Looking up…' })).toBeDisabled();
  await expect.poll(() => lookups).toBe(1);

  await box.press('Enter');
  await box.press('Enter');
  // Give a second request time to reach the route before taking one reading.
  await page.waitForTimeout(500);
  const whileBusy = lookups;
  release();
  await expect(page.getByRole('button', { name: 'Look up again' })).toBeEnabled();
  expect(whileBusy).toBe(1);

  // Once it has finished, Enter works again.
  await box.press('Enter');
  await expect.poll(() => lookups).toBe(2);
});
