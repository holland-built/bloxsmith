import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// A failed provider call arrives as an answer with retry: true. The page offers
// Try again with the question that failed, as it does for other failures.

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test('a provider failure offers Try again, which asks the original question', async ({ page }) => {
  const bodies: { question: string; context?: string }[] = [];
  await page.route('**/api/query', (r) => {
    bodies.push(r.request().postDataJSON());
    return r.fulfill({ json: bodies.length === 1
      ? { answer: 'AI error: the AI provider had a server error. Try again shortly.', retry: true, suggestions: ['show offline hosts'] }
      : { answer: 'Two subnets are over 80%.' } });
  });
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question…');
  await box.fill('Which subnets are nearly full?');
  await box.press('Enter');
  const log = page.getByRole('log');
  await log.getByRole('button', { name: 'Try again' }).click();
  await expect(log.getByText('Two subnets are over 80%.')).toBeVisible();
  expect(bodies.map((b) => b.question)).toEqual(['Which subnets are nearly full?', 'Which subnets are nearly full?']);
  // The failure was not an answer, so it is not sent along as one.
  expect(bodies[1].context).toBe('');
});

test('an ordinary answer has no Try again, whatever its words', async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'AI error: try again in a moment' } }));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question…');
  await box.fill('q');
  await box.press('Enter');
  await expect(page.getByRole('log').getByText('AI error: try again in a moment')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});
