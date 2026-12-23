import { test, expect, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// A question that is still being sent must not pull the cursor back into the
// chat box once the person has moved on: text typed into another box used to
// land in the chat box, because the chat put the cursor back one frame after
// sending whatever had focus by then.

for (const where of ['search', 'menu'] as const) {
  test(`moving to the header's ${where} while a question is sent stays there`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/api/query', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ answer: 'Two hosts are offline.', trace: [] }) }),
    );
    await page.goto('/#ai');
    const chat = page.getByPlaceholder('Ask a question or describe a job');
    await expect(chat).toBeEnabled();

    // Hold the check that runs before every question, so the person can move
    // to the header before the question is actually sent.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    await page.route('**/api/vault/status', async (route) => { await gate; await route.fallback(); });

    await chat.fill('Which hosts are offline?');
    await chat.press('Enter');
    if (where === 'menu') await openMore(page);
    await page.getByRole('button', { name: where === 'search' ? 'Search' : 'Parts and settings', exact: true }).click();
    const target = where === 'search' ? page.getByRole('combobox', { name: 'Search tabs, IP or hostname' }) : page.getByRole('checkbox', { name: 'Dashboard' });
    await expect(target).toBeFocused();
    release();
    await expect(page.locator('[role="log"]').getByText('Two hosts are offline.')).toBeVisible();
    // Let any queued focus move run before looking.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(target).toBeFocused();
    if (where === 'search') {
      await page.keyboard.type('bad.example.com');
      await expect(target).toHaveValue('bad.example.com');
    }
    await expect(chat).toHaveValue('');
  });
}
