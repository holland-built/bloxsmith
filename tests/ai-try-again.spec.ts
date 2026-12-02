import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// A failed reply arrives with failed: true. It shows in the chat's error box,
// and retry: true puts Try again in it with the question that failed.

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test('a provider failure offers Try again, which asks the original question', async ({ page }) => {
  const bodies: { question: string; context?: string }[] = [];
  await page.route('**/api/query', (r) => {
    bodies.push(r.request().postDataJSON());
    return r.fulfill({ json: bodies.length === 1
      ? { answer: 'AI error: the AI provider had a server error. Try again shortly.', failed: true, retry: true, suggestions: ['show offline hosts'] }
      : { answer: 'Two subnets are over 80%.' } });
  });
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('Which subnets are nearly full?');
  await box.press('Enter');
  const log = page.getByRole('log');
  // The error box, at body size, with the button inside it and nothing to ask next.
  const box2 = log.locator('div', { hasText: 'AI error' }).filter({ has: page.getByRole('button', { name: 'Try again' }) }).last();
  const st = await box2.evaluate((el) => { const c = getComputedStyle(el); return { size: parseFloat(c.fontSize), align: c.textAlign, border: parseFloat(c.borderTopWidth) }; });
  expect(st.size).toBeLessThan(18);
  expect(st.align).not.toBe('center');
  expect(st.border).toBeGreaterThan(0);
  await expect(log.getByText('Ask next')).toHaveCount(0);
  await log.getByRole('button', { name: 'Try again' }).click();
  await expect(log.getByText('Two subnets are over 80%.')).toBeVisible();
  expect(bodies.map((b) => b.question)).toEqual(['Which subnets are nearly full?', 'Which subnets are nearly full?']);
  // The failure was not an answer, so it is not sent along as one.
  expect(bodies[1].context).toBe('');
});

test('a timeout offers Try again, which asks the original question', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/query', (r) => {
    asked.push(r.request().postDataJSON().question);
    return r.fulfill({ json: asked.length === 1
      ? { answer: 'AI query timed out — the request took too long. Try a narrower question.', failed: true, retry: true, suggestions: [] }
      : { answer: 'Two hosts are offline.' } });
  });
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('Which hosts are offline?');
  await box.press('Enter');
  const log = page.getByRole('log');
  await expect(log.getByText(/AI query timed out/)).toBeVisible();
  await log.getByRole('button', { name: 'Try again' }).click();
  await expect(log.getByText('Two hosts are offline.')).toBeVisible();
  expect(asked).toEqual(['Which hosts are offline?', 'Which hosts are offline?']);
});

test('a used-up daily limit shows in the error box with no Try again', async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'AI error: the daily token limit is used up.', failed: true, suggestions: ['show offline hosts'] } }));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('q');
  await box.press('Enter');
  const err = page.getByRole('log').getByText('AI error: the daily token limit is used up.');
  await expect(err).toBeVisible();
  expect(await err.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(18);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByText('Ask next')).toHaveCount(0);
});

test('an ordinary answer has no Try again, whatever its words', async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'AI error: try again in a moment' } }));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('q');
  await box.press('Enter');
  await expect(page.getByRole('log').getByText('AI error: try again in a moment')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});
