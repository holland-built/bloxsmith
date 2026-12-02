import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The chat belongs to the Infoblox account it was asked in. Before, one chat
// was kept for every account, and the last answers from one account were sent
// along with a question asked in another.

type Page = import('@playwright/test').Page;

// The account the server says is active; null is "can't tell".
function account(page: Page, first: string | null) {
  const state = { id: first };
  return page.route('**/api/vault/write-target*', (r) =>
    state.id === null
      ? r.fulfill({ status: 500, json: { error: 'boom' } })
      : r.fulfill({ json: { known: true, tenant: state.id, label: 'Same name', writable: false } }),
  ).then(() => state);
}

function answers(page: Page) {
  const bodies: { question: string; context?: string }[] = [];
  return page.route('**/api/query', (r) => {
    bodies.push(r.request().postDataJSON());
    return r.fulfill({ json: { answer: `answer ${bodies.length}`, suggestions: ['Which of those is in Dublin?'] } });
  }).then(() => bodies);
}

const ask = async (page: Page, q: string) => {
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill(q);
  await box.press('Enter');
};
// Only an empty chat offers the first ideas.
const empty = (page: Page) => page.getByRole('button', { name: 'Which sites are on known-bad lists?' });

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// Same display name on purpose: only the id tells the two apart.
for (const [a, b, what] of [['t1/-', 't2/-', 'another connection'], ['t1/-', 't1/acct-2', 'another account on the same connection']]) {
  test(`a chat is not shown or sent in ${what}`, async ({ page }) => {
    const acct = await account(page, a);
    const bodies = await answers(page);
    await page.goto('/#ai');
    await ask(page, 'secret question in A');
    await expect(page.getByRole('log')).toContainText('answer 1');

    acct.id = b;
    await page.reload();
    await expect(empty(page)).toBeVisible();
    await ask(page, 'question in B');
    await expect(page.getByRole('log')).toContainText('answer 2');
    expect(JSON.stringify(bodies[1])).not.toContain('secret question in A');
    expect(JSON.stringify(bodies[1])).not.toContain('answer 1');

    // Back in A, its own chat is there and B's is not.
    acct.id = a;
    await page.reload();
    await expect(page.getByRole('log')).toContainText('answer 1');
    await expect(page.getByRole('log')).not.toContainText('answer 2');
  });
}

test('the account changes in another tab: what was on screen is not sent', async ({ page }) => {
  const acct = await account(page, 't1/-');
  const bodies = await answers(page);
  await page.goto('/#ai');
  await ask(page, 'secret question in A');
  await expect(page.getByRole('log')).toContainText('answer 1');
  acct.id = 't2/-';
  // A suggestion written from A's answer, pressed after the switch.
  await page.getByRole('button', { name: 'Which of those is in Dublin?' }).click();
  await expect(page.getByText('The account changed, so that question was not asked. Ask it again here.')).toBeVisible();
  await expect(page.getByText('answer 1')).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  await ask(page, 'question in B');
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].context).toBe('');
});

test('the account changes while the provider check is still running: not sent', async ({ page }) => {
  const acct = await account(page, 't1/-');
  const bodies = await answers(page);
  await page.goto('/#ai');
  await ask(page, 'secret question in A');
  await expect(page.getByRole('log')).toContainText('answer 1');
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/api/vault/status', async (route) => { await gate; await route.fallback(); });
  const checked = page.waitForRequest('**/api/vault/status');
  await ask(page, 'follow-up about A');
  await checked;
  await page.waitForTimeout(300);
  acct.id = 't2/-';
  release();
  await expect(page.getByText('The account changed, so that question was not asked. Ask it again here.')).toBeVisible();
  expect(bodies).toHaveLength(1);
});

test('the server refuses a question for another account: the page empties', async ({ page }) => {
  const acct = await account(page, 't1/-');
  const sent: { account?: string; context?: string }[] = [];
  await page.route('**/api/query', (r) => {
    sent.push(r.request().postDataJSON());
    if (sent.length === 1) return r.fulfill({ json: { answer: 'secret answer in A' } });
    acct.id = 't2/-'; // switched after the page's own check, before the request arrives
    return r.fulfill({ status: 409, json: { account_changed: true, error: 'The account changed.' } });
  });
  await page.goto('/#ai');
  await ask(page, 'secret question in A');
  await expect(page.getByRole('log')).toContainText('secret answer in A');
  await ask(page, 'follow-up in A');
  await expect(page.getByText('The account changed, so that question was not asked. Ask it again here.')).toBeVisible();
  for (const t of ['secret question in A', 'secret answer in A', 'follow-up in A']) await expect(page.getByText(t)).toHaveCount(0);
  expect(sent.map((b) => b.account)).toEqual(['t1/-', 't1/-']);
  expect(sent[1].context).toContain('secret answer in A');
});

test('coming back to the window after a switch empties the chat and the box', async ({ page }) => {
  const acct = await account(page, 't1/-');
  await answers(page);
  await page.goto('/#ai');
  await ask(page, 'secret question in A');
  await expect(page.getByRole('log')).toContainText('answer 1');
  await page.getByRole('textbox', { name: 'Ask a question or describe a job' }).fill('half typed about A');
  acct.id = 't2/-';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(empty(page)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask a question or describe a job' })).toHaveValue('');
});

test('an answer that lands after the account changed is not kept', async ({ page }) => {
  const acct = await account(page, 't1/-');
  await page.route('**/api/query', (r) => { acct.id = 't2/-'; return r.fulfill({ json: { answer: 'from who knows where' } }); });
  await page.goto('/#ai');
  await ask(page, 'asked in A');
  await expect(empty(page)).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('from who knows where');
});

test('while the account is unknown the chat is empty and nothing is sent', async ({ page }) => {
  const acct = await account(page, 't1/-');
  const bodies = await answers(page);
  await page.goto('/#ai');
  await ask(page, 'secret question in A');
  await expect(page.getByRole('log')).toContainText('answer 1');
  acct.id = null;
  await page.reload();
  await expect(empty(page)).toBeVisible();
  await ask(page, 'asked blind');
  await expect(page.getByText("Couldn't tell which Infoblox account is in use, so this was not asked.")).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask a question or describe a job' })).toHaveValue('asked blind');
  expect(bodies).toHaveLength(1);
  // Known again: the same button asks it, in the account's own chat.
  acct.id = 't1/-';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('log')).toContainText('answer 2');
  await expect(page.getByRole('log')).toContainText('answer 1');
  expect(bodies[1].question).toBe('asked blind');
});

test('a chat saved before chats had an account is dropped', async ({ page }) => {
  await account(page, 't1/-');
  const bodies = await answers(page);
  await page.addInitScript(() => sessionStorage.setItem('bx:ai-chat', JSON.stringify([
    { role: 'user', text: 'old question' }, { role: 'assistant', text: 'old answer', question: 'old question' },
  ])));
  await page.goto('/#ai');
  await expect(empty(page)).toBeVisible();
  await ask(page, 'new question');
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0].context).toBe('');
  expect(await page.evaluate(() => sessionStorage.getItem('bx:ai-chat'))).toBeNull();
});
