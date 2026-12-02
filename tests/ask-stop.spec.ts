import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// While an answer is on its way, Ask is Stop. Stop ends the request (the server
// then ends its call to the AI provider: go/internal/server/ai_stop_test.go),
// puts the question back in the box, and drops a reply that still turns up.

type Page = import('@playwright/test').Page;

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

const box = (page: Page) => page.getByRole('textbox', { name: 'Ask a question or describe a job' });
const askBtn = (page: Page) => page.getByRole('button', { name: 'Ask', exact: true });
const stopBtn = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });
const ask = async (page: Page, q: string) => { await box(page).fill(q); await box(page).press('Enter'); };

// Every question is held open until the test answers it.
async function hold(page: Page) {
  const asked: string[] = [];
  await page.route('**/api/query', (r) => { asked.push(r.request().postDataJSON().question); });
  return asked;
}

test('Ask becomes Stop, and Stop ends the request and returns the question', async ({ page }) => {
  const asked = await hold(page);
  const ended: string[] = [];
  page.on('requestfailed', (r) => { if (r.url().includes('/api/query')) ended.push(r.failure()?.errorText ?? ''); });
  await page.goto('/#ai');
  await ask(page, 'Which hosts are offline?');
  await expect.poll(() => asked.length).toBe(1);
  await expect(stopBtn(page)).toBeEnabled();
  await expect(askBtn(page)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Looking this up in your Infoblox account' })).toBeVisible();
  // As the mockup shows: the question stays in the box beside Stop.
  await expect(box(page)).toHaveValue('Which hosts are offline?');
  await stopBtn(page).click();
  await expect.poll(() => ended).toEqual(['net::ERR_ABORTED']);
  await expect(box(page)).toHaveValue('Which hosts are offline?');
  await expect(box(page)).toBeFocused();
  await expect(askBtn(page)).toBeEnabled();
  // Out of the chat, on screen and in what the tab keeps.
  await expect(page.getByRole('log')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain('Which hosts are offline?');
  await expect(page.getByText(/unreachable/)).toHaveCount(0);
  // Heard by a screen reader, from a region that was there before.
  await expect(page.getByRole('status').filter({ hasText: 'Stopped.' })).toBeVisible();
});

test('Stop works from the keyboard', async ({ page }) => {
  const asked = await hold(page);
  await page.goto('/#ai');
  await ask(page, 'Which hosts are offline?');
  await expect.poll(() => asked.length).toBe(1);
  await page.keyboard.press('Tab');
  await expect(stopBtn(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('Which hosts are offline?');
  await expect(box(page)).toBeFocused();
  await page.waitForTimeout(300);
  expect(asked).toEqual(['Which hosts are offline?']);
});

test('a late reply to a stopped question is dropped, and the next question keeps waiting', async ({ page }) => {
  // A fetch that never notices the stop, so its reply really does come late.
  await page.addInitScript(() => {
    const real = window.fetch;
    const w = window as unknown as { reply: Record<string, (answer: string) => void> };
    w.reply = {};
    window.fetch = (url, opts) => {
      if (!String(url).includes('/api/query')) return real(url, opts);
      const { question } = JSON.parse(String(opts!.body));
      return new Promise((resolve) => {
        w.reply[question] = (answer) => resolve(new Response(JSON.stringify({ answer }), { status: 200 }));
      });
    };
  });
  const reply = (q: string, answer: string) =>
    page.evaluate(([k, a]) => (window as unknown as { reply: Record<string, (x: string) => void> }).reply[k](a), [q, answer]);
  const waits = (q: string) =>
    page.waitForFunction((k) => k in (window as unknown as { reply: object }).reply, q);
  await page.goto('/#ai');
  await ask(page, 'question A');
  await waits('question A');
  await stopBtn(page).click();
  await ask(page, 'question B');
  await waits('question B');
  await reply('question A', 'answer A');
  await page.waitForTimeout(500);
  await expect(stopBtn(page)).toBeVisible();
  await expect(page.getByText(/Looking this up/)).toBeVisible();
  await expect(page.getByText('answer A')).toHaveCount(0);
  await reply('question B', 'answer B');
  const log = page.getByRole('log');
  await expect(log.getByText('answer B')).toBeVisible();
  await expect(askBtn(page)).toBeVisible();
  await expect(log.getByText('question B')).toBeVisible();
  await expect(log).not.toContainText('question A');
  await expect(log).not.toContainText('answer A');
});

test('a stopped question is not sent along with the next one', async ({ page }) => {
  const bodies: { question: string; context?: string }[] = [];
  await page.route('**/api/query', (r) => {
    bodies.push(r.request().postDataJSON());
    if (bodies.length > 1) return r.fulfill({ json: { answer: 'answer B' } });
  });
  await page.goto('/#ai');
  await ask(page, 'question A');
  await expect.poll(() => bodies.length).toBe(1);
  await stopBtn(page).click();
  await ask(page, 'question B');
  await expect(page.getByRole('log').getByText('answer B')).toBeVisible();
  expect(bodies[1].context).toBe('');
});

test('Stop during the checks before sending sends nothing', async ({ page }) => {
  const asked = await hold(page);
  await page.goto('/#ai');
  await expect(box(page)).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/api/vault/status', async (route) => { await gate; await route.fallback(); });
  await ask(page, 'Which hosts are offline?');
  await stopBtn(page).click();
  release();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await expect(box(page)).toHaveValue('Which hosts are offline?');
  await expect(askBtn(page)).toBeEnabled();
});

test('what was typed while waiting keeps the box, and the stopped question can be asked again', async ({ page }) => {
  const asked = await hold(page);
  await page.goto('/#ai');
  await ask(page, 'question A');
  await expect.poll(() => asked.length).toBe(1);
  await box(page).fill('half typed next question');
  await stopBtn(page).click();
  await expect(box(page)).toHaveValue('half typed next question');
  const log = page.getByRole('log');
  await expect(log.getByText('question A')).toBeVisible();
  await log.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => asked).toEqual(['question A', 'question A']);
});

test('Stop pressed the moment the question is sent still returns it to the box', async ({ page }) => {
  await page.goto('/#ai');
  // Presses Stop inside the send itself, before the page can redraw.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = (url, opts) => {
      if (String(url).includes('/api/query')) {
        const stop = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Stop')!;
        queueMicrotask(() => stop.click());
      }
      return real(url, opts);
    };
  });
  await ask(page, 'Which hosts are offline?');
  await expect(askBtn(page)).toBeEnabled();
  await expect(box(page)).toHaveValue('Which hosts are offline?');
  await expect(page.getByRole('log')).toHaveCount(0);
});

test('a double-click on Ask does not stop the question it sent', async ({ page }) => {
  const asked = await hold(page);
  await page.goto('/#ai');
  await box(page).fill('Which hosts are offline?');
  await askBtn(page).dblclick();
  await expect.poll(() => asked.length).toBe(1);
  await page.waitForTimeout(200);
  await expect(stopBtn(page)).toBeVisible();
});

test('typing while an answer is on its way replaces the waiting question, and the answer leaves it', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/api/query', async (r) => { await gate; return r.fulfill({ json: { answer: 'ok' } }); });
  await page.goto('/#ai');
  await ask(page, 'first question');
  await expect(stopBtn(page)).toBeVisible();
  await expect(box(page)).toHaveValue('first question');
  await page.keyboard.type('next question');
  await expect(box(page)).toHaveValue('next question');
  release();
  await expect(page.getByRole('log')).toContainText('ok');
  await expect(box(page)).toHaveValue('next question');
});

test('a question typed while the one before is still being checked is never replaced', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/api/query', (r) => r.fulfill({ json: { answer: 'answer A' } }));
  await page.goto('/#ai');
  await expect(box(page)).toBeEnabled();
  // Holds the checks that run before question A is sent.
  await page.route('**/api/vault/status', async (route) => { await gate; await route.fallback(); });
  await ask(page, 'question A');
  await page.keyboard.type('question B');
  await expect(box(page)).toHaveValue('question B');
  release();
  await expect(page.getByRole('log')).toContainText('answer A');
  await page.waitForTimeout(300);
  await expect(box(page)).toHaveValue('question B');
});

test('after an answer the cursor goes from Stop back to the box', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/api/query', async (r) => { await gate; return r.fulfill({ json: { answer: 'ok' } }); });
  await page.goto('/#ai');
  await box(page).fill('q');
  await askBtn(page).click();
  await expect(stopBtn(page)).toBeVisible();
  release();
  await expect(page.getByRole('log')).toContainText('ok');
  await expect(box(page)).toBeFocused();
});
