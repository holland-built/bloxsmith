import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { openOverviewDetails } from './overview-details';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

test('Copy and Print match Overview and send nothing', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).copied = t; } } });
    window.print = () => { (window as any).printed = true; window.dispatchEvent(new Event('beforeprint')); };
  });
  await installBaselineWorld(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) sent.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.goto('/#daily');
  const needs = page.getByRole('region', { name: 'Needs a look' });
  await expect(needs).toContainText('baseline-host-c');
  await expect(needs).toContainText('Critical or high security events');
  await openOverviewDetails(page);
  await expect(page.locator('[data-panel-id="incidents-soc-queue"]')).toBeVisible();
  expect(sent.filter((s) => !s.startsWith('GET'))).toEqual([]);
  const before = sent.length;
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied.')).toBeVisible();
  const text: string = await page.evaluate(() => (window as any).copied);
  for (const row of ['New since yesterday', 'Needs a look', 'baseline-host-c', 'Network is nearly full', '1 zone', 'Critical or high security events']) expect(text).toContain(row);
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  expect(await page.evaluate(() => (window as any).printed)).toBe(true);
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.dy-paper');
  await expect(paper).toBeVisible();
  await expect(paper.locator('h1,h2')).toHaveText(['New since yesterday', 'Needs a look']);
  await expect(paper.locator('li')).toHaveText(text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)));
  expect(sent.slice(before).filter((s) => !s.startsWith('GET'))).toEqual([]);
  const BOARD = /\/api\/(?:incidents|hub\/health|csp\/dns-health|csp\/licen[cs]e)/;
  const board = sent.filter((s) => BOARD.test(s));
  expect(board.some((s) => s.includes('licen')), 'the license read is one of those watched').toBe(true);
  expect(new Set(board).size, board.join(', ')).toBe(board.length);
  expect(sent.slice(before).filter((s) => BOARD.test(s))).toEqual([]);
});

test('Resolve and Reopen still ask first and send nothing on Cancel', async ({ page }) => {
  await installBaselineWorld(page);
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/api/actions/')) posts.push(r.url()); });
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  for (const [id, verb] of [['baseline-action-1', 'Resolve'], ['baseline-action-2', 'Reopen']]) {
    await expect(page.locator(`[data-action-status="${id}"]`)).toBeEnabled();
    await page.locator(`[data-action-status="${id}"]`).click();
    const ask = page.getByRole('dialog', { name: `${verb} this incident?` });
    await expect(ask).toBeVisible();
    await expect(ask.getByRole('button', { name: `${verb} this incident` })).toBeVisible();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
  }
  expect(posts).toEqual([]);
});
