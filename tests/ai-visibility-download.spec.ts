import { test, expect } from './fixtures';

// The Visibility Assessment tool builds a file. Links in an answer are stripped
// (the text can come from the customer's own data), so the page shows its own
// Download link, at a fixed address, when the server's trace says the tool ran.

const FACT = 'Read 15 of 19 Visibility Assessment counts.';

async function answer(page: import('@playwright/test').Page, body: unknown) {
  await page.route('**/api/query', (r) => r.fulfill({ json: body }));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('make my visibility assessment');
  await box.press('Enter');
}

test('the tool ran: a Download link at the fixed address, which saves the file', async ({ page }) => {
  await answer(page, {
    answer: '**Your assessment file is ready.** [Download](https://evil.example/x)',
    trace: [{ tool: 'visibility_counts', args: {}, fact: FACT }],
  });
  const log = page.getByRole('log');
  const link = log.getByRole('link');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('Download the assessment file');
  await expect(link).toHaveAttribute('href', '/api/visibility-counts');
  // The real route on this test's own server: a plain click, no token, saves it.
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 40_000 }), link.click()]);
  expect(await dl.failure()).toBeNull();
  expect(dl.suggestedFilename()).toMatch(/^visibility-\d{4}-\d\d-\d\d\.json$/);
});

// Every link the answer may hold: only the page's own link to what it counted.
for (const [name, trace, links] of [
  ['the tool failed', [{ tool: 'visibility_counts', args: {}, fact: '' }], []],
  ['another tool ran', [{ tool: 'get_subnets', args: {}, fact: '3 subnets exist in total.' }], ['#network']],
  ['no tool ran', undefined, []],
] as const) {
  test(`no Download link when ${name}, even if the answer writes the address`, async ({ page }) => {
    await answer(page, { answer: '**Ready.** [Download](/api/visibility-counts)', trace });
    await expect(page.getByRole('log').getByText('Ready.')).toBeVisible();
    const hrefs = () => page.getByRole('log').getByRole('link').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
    await expect.poll(hrefs).toEqual(links);
  });
}
