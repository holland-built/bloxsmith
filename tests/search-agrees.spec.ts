import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The header box, the phone's Search button and Cmd+K answer the same input
// the same way (lib/oneBox.js). The palette still puts page names first.

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

async function openPalette(page: import('@playwright/test').Page) {
  await page.locator('nav[aria-label="Pages"]').waitFor();
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return dialog;
}

const SAME: [string, string, RegExp][] = [
  ['Which hosts are offline?', 'Ask the AI', /#ai/],
  ['give me an address in Dublin', 'Get an IP address', /#automate\?job=ip$/],
  ['10.80.0.0/24', 'Look it up', /#dossier\?q=10\.80\.0\.0%2F24$/],
];

for (const [typed, says, url] of SAME) {
  test(`the header box and Cmd+K agree on "${typed}"`, async ({ page }) => {
    await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'x' } }));
    await page.goto('/#overview');
    await page.locator('[data-onebox]').fill(typed);
    await expect(page.getByText(`Enter: ${says}`)).toBeVisible();
    const dialog = await openPalette(page);
    const input = dialog.locator('input');
    await input.fill(typed);
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await expect(dialog.getByRole('option')).toContainText(typed);
    await expect(dialog.getByRole('option')).toContainText(says);
    await input.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(url);
  });
}

test('the palette lists page names first, then the question', async ({ page }) => {
  await page.goto('/#overview');
  const dialog = await openPalette(page);
  await dialog.locator('input').fill('dns');
  await expect(dialog.getByRole('option').first()).toHaveText('DNS');
  await expect(dialog.getByRole('option').last()).toContainText('Ask the AI');
});

test('a network that is not valid says so in both, and goes nowhere', async ({ page }) => {
  await page.goto('/#overview');
  const box = page.locator('[data-onebox]');
  await box.fill('10.0.0.0/33');
  await expect(page.getByText('Not a valid network')).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/#overview$/);
  const dialog = await openPalette(page);
  await dialog.locator('input').fill('10.0.0.0/33');
  await expect(dialog.getByText('Not a valid network')).toBeVisible();
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await dialog.locator('input').press('Enter');
  await expect(page).toHaveURL(/#overview$/);
});

test("the phone's search asks the AI and refuses a network that is not valid", async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'x' } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await page.getByRole('button', { name: /^Search/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await dialog.locator('input').fill('10.0.0.0/33');
  await expect(dialog.getByText('Not a valid network')).toBeVisible();
  await dialog.locator('input').fill('Which hosts are offline?');
  await dialog.getByRole('option', { name: /Ask the AI/i }).click();
  await expect(page).toHaveURL(/#ai/);
});
