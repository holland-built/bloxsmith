import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The Ask AI page: one centered chat, with the question box first and the
// answer under it (the owner's pick C 1). An answer keeps its server-counted
// facts; an error shows plainly.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

for (const width of [1440]) {
  test(`one chat at ${width}px: the heading, then the box, then the ideas, and no Threat lookup`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#ai');
    const card = (await page.locator('[data-panel-id="ai-ask"]').boundingBox())!;
    const heading = (await page.getByText('What do you want to know or do?').boundingBox())!;
    const box = (await page.getByPlaceholder('Ask a question or describe a job').boundingBox())!;
    const button = (await page.getByRole('button', { name: 'Ask', exact: true }).boundingBox())!;
    const idea = (await page.getByRole('button', { name: 'Which subnets are over 80% full?' }).boundingBox())!;
    expect(box.y).toBeGreaterThan(heading.y + heading.height - 1);
    expect(idea.y).toBeGreaterThan(box.y + box.height - 1);
    // Beside the box, outside it.
    expect(button.x).toBeGreaterThan(box.x + box.width);
    // Heading and box start at the same left edge, inside the card (the new look, 2026-12-13).
    expect(Math.abs(heading.x - box.x)).toBeLessThan(16);
    expect(heading.x - card.x).toBeLessThan(40);
    expect(await page.locator('[data-panel-id="ai-threat-lookup"]').count()).toBe(0);
    expect(await page.getByRole('heading', { name: 'Threat lookup' }).count()).toBe(0);
    // Nothing to arrange, so no layout buttons.
    expect(await page.locator('[data-layout-handle], [data-layout-resize], [data-layout-hide], [data-layout-arrange]').count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test('the answer reads under the box, centered, with See the hosts beside How I got this', async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill({ json: {
    answer: '**338 of 544 hosts are not online.**',
    trace: [
      { tool: 'get_hosts', args: {}, fact: '544 hosts: 206 online, 338 not online' },
      { tool: 'get_hosts', args: { status: 'offline' }, fact: '338 hosts' },
      { tool: 'get_dns', args: {}, fact: '' },
    ],
  } }));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('Which hosts are offline?');
  await box.press('Enter');
  const log = page.getByRole('log');
  const answer = log.getByText('338 of 544 hosts are not online.');
  await expect(answer).toBeVisible();
  expect((await answer.boundingBox())!.y).toBeGreaterThan((await box.boundingBox())!.y);
  // One link per page, and none for a lookup that returned no count.
  await expect(log.getByRole('link')).toHaveCount(1);
  await expect(log.getByRole('link', { name: 'See the hosts' })).toHaveAttribute('href', '#infra');
});

// A layout saved while Threat lookup was beside the chat, every way it could
// have been saved: the chat squeezed, moved, or taken off the page.
for (const [what, layout] of [
  ['Threat lookup first and the chat narrow', { version: 1, spans: { 'ai-threat-lookup': 4, 'ai-ask': 2 } }],
  ['Threat lookup taken off', { version: 1, spans: {}, hidden: ['ai-threat-lookup'] }],
  ['the chat taken off', { version: 1, spans: {}, hidden: ['ai-ask'] }],
] as const) {
  test(`a saved layout with ${what} still shows the one centered chat`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && /layout|panel/i.test(m.text())) errors.push(m.text()); });
    await page.route('**/api/views/__layout_ai', (r) => r.fulfill({ json: { name: '__layout_ai', widgets: [], folder: '', saved_at: 'x', order: ['ai-threat-lookup', 'ai-ask'], layout } }));
    await page.goto('/#ai');
    const box = page.getByPlaceholder('Ask a question or describe a job');
    await expect(box).toBeVisible();
    await page.waitForTimeout(800);
    const card = (await page.locator('[data-panel-id="ai-ask"]').boundingBox())!;
    const main = (await page.locator('main').boundingBox())!;
    const heading = (await page.getByText('What do you want to know or do?').boundingBox())!;
    expect(card.width).toBeGreaterThan(main.width - 120);
    expect(Math.abs(heading.x + heading.width / 2 - (card.x + card.width / 2))).toBeLessThan(2);
    await expect(page.getByText(/off the page/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('an answer keeps its tool facts and has no AI-generated label; an error shows plainly', async ({ page }) => {
  let n = 0;
  await page.route('**/api/query', (route) => {
    n += 1;
    const body = n === 1
      ? { answer: 'Two hosts are offline.', trace: [{ tool: 'list_hosts', args: { status: 'offline' }, fact: '2 rows' }] }
      : { error: 'provider refused' };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('Which hosts are offline?');
  await box.press('Enter');
  const log = page.getByRole('log');
  await expect(log.getByText('Two hosts are offline.')).toBeVisible();
  await expect(log.getByText('AI-generated', { exact: true })).toHaveCount(0);
  await expect(log.getByText('Counted by Bloxsmith: 2 rows.')).toBeVisible();

  await box.fill('And now?');
  await box.press('Enter');
  await expect(log.getByText('provider refused')).toBeVisible();
});

test('suggestions are square-cornered buttons, not pills', async ({ page }) => {
  await page.goto('/#ai');
  const sg = page.getByRole('button', { name: 'Which sites are on known-bad lists?' });
  const radius = await sg.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  expect(radius).toBeLessThan(12);
});

// One name (2026-12-01): the menu said "AI", the title "AI Assistant" and the
// panel "Ask AI", for one page.
test('the search, the page title and the panel all say Ask AI, and #ai opens it', async ({ page }) => {
  await page.goto('/#ai');
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('Ask AI');
  await expect(page.locator('[data-panel-id="ai-ask"]').getByRole('heading', { level: 2 })).toHaveText('Ask AI');
  await page.goto('/#network');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search tabs, IP or hostname' }).fill('Ask AI');
  await page.getByRole('option', { name: 'Ask AI', exact: true }).click();
  await expect(page).toHaveURL(/#ai$/);
  await expect(page.locator('.calm-top').getByRole('heading', { level: 1 })).toHaveText('Ask AI');
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: Stop uses the error fill and its readable foreground`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('theme', value), theme);
    await page.route('**/api/query', () => {});
    await page.goto('/#ai');
    await page.getByPlaceholder('Ask a question or describe a job').fill('Show the hosts');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toHaveCSS('background-color', theme === 'light' ? 'rgb(197, 0, 0)' : 'rgb(255, 97, 102)');
    await expect(stop).toHaveCSS('color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(10, 10, 10)');
    await stop.click();
    await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeVisible();
  });
}
