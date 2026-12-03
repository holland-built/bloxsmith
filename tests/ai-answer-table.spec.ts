import { test, expect } from './fixtures';

// Layout B for AI answers (picked 2026-11-06). A breakdown answer showed its
// table flush left under a centred answer, numbers ragged, and the "Counted by"
// line read "...exist in total 1447 DNS zones exist in total; the 25 below are
// a sample, not the full list.." because the DNS lookup returns two facts in
// one string and only the first sample clause was removed.

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const answer = [
  '**You have at least 1,607 DNS zones.**',
  '| Zone type | Count |',
  '|---|---|',
  '| Authoritative | 1,447 |',
  '| Forward | 160 |',
  "| Stub | Couldn't check |",
  '| Total | 1,607+ |',
].join('\n');

const trace = [
  { tool: 'api_get', args: { path: '/api/ddi/v1/dns/auth_zone' }, fact: '1447 records exist in total' },
  { tool: 'api_get', args: { path: '/api/ddi/v1/dns/forward_zone' }, fact: '160 records exist in total' },
  {
    tool: 'get_dns', args: {},
    fact: '320 DNS views exist in total; the 25 below are a sample, not the full list. 1447 DNS zones exist in total; the 25 below are a sample, not the full list.',
  },
];

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/query', (r) => r.fulfill(json({ answer, trace, suggestions: [] })));
  await page.goto('/#ai');
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('how many DNS zones do I have');
  await box.press('Enter');
  await expect(page.getByRole('log').getByRole('table')).toBeVisible();
});

test('the counted line lists each fact once, with commas, and no leftover sample wording', async ({ page }) => {
  const line = page.getByRole('log').getByText(/^Counted by Bloxsmith:/);
  await expect(line).toHaveText(
    'Counted by Bloxsmith: 1,447 records exist in total · 160 records exist in total · 320 DNS views exist in total · 1,447 DNS zones exist in total.',
  );
});

test('a breakdown table is centred, numbers line up on the right, the total is bold and a missing part is marked', async ({ page }) => {
  const log = page.getByRole('log');
  const table = log.getByRole('table');
  const answerBox = (await log.locator('p').filter({ hasText: 'You have at least 1,607 DNS zones.' }).boundingBox())!;
  const t = (await table.boundingBox())!;
  const mid = (b: { x: number; width: number }) => b.x + b.width / 2;
  expect(Math.abs(mid(t) - mid(answerBox)), 'table centred under the answer').toBeLessThan(4);

  const count = table.getByRole('cell', { name: '1,447' });
  await expect(count).toHaveCSS('text-align', 'right');
  await expect(table.getByRole('cell', { name: 'Authoritative' })).toHaveCSS('text-align', 'left');

  const total = table.getByRole('row').filter({ hasText: 'Total' });
  expect(Number(await total.evaluate((r) => getComputedStyle(r).fontWeight))).toBeGreaterThanOrEqual(600);

  const missing = table.getByRole('cell', { name: "Couldn't check" });
  const warn = await page.evaluate(() => {
    const d = document.createElement('div');
    d.style.color = 'var(--color-warn)';
    document.body.appendChild(d);
    const c = getComputedStyle(d).color;
    d.remove();
    return c;
  });
  await expect(missing).toHaveCSS('color', warn);
});

test('a table wider than the chat column scrolls instead of being cut off on the left', async ({ page }) => {
  const wide = ['**Here are the subnets.**', '| Subnet | Name | Comment |', '|---|---|---|',
    `| 10.0.0.0/8 | ${'subnetname'.repeat(12)} | ${'a long comment '.repeat(10)} |`].join('\n');
  await page.unroute('**/api/query');
  await page.route('**/api/query', (r) => r.fulfill(json({ answer: wide, suggestions: [] })));
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('list subnets');
  await box.press('Enter');
  const tables = page.getByRole('log').getByRole('table');
  await expect(tables).toHaveCount(2);
  const wrap = tables.nth(1).locator('..');
  const [w, t] = [(await wrap.boundingBox())!, (await tables.nth(1).boundingBox())!];
  expect(t.x, 'the table starts inside its scroll box').toBeGreaterThanOrEqual(w.x - 1);
});

test('an answer table downloads as CSV and JSON with the words the screen shows', async ({ page }) => {
  const log = page.getByRole('log');
  const day = new Date().toISOString().slice(0, 10);

  const [csv] = await Promise.all([page.waitForEvent('download'), log.getByRole('button', { name: 'Download as CSV' }).click()]);
  expect(csv.suggestedFilename()).toBe(`bloxsmith-answer-${day}.csv`);
  const csvText = await (await csv.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  expect(csvText).toBe("Zone type,Count\r\nAuthoritative,\"1,447\"\r\nForward,160\r\nStub,Couldn't check\r\nTotal,\"1,607+\"\r\n");

  const [json] = await Promise.all([page.waitForEvent('download'), log.getByRole('button', { name: 'Download as JSON' }).click()]);
  expect(json.suggestedFilename()).toBe(`bloxsmith-answer-${day}.json`);
  const rows = JSON.parse(await (await json.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8')));
  expect(rows).toEqual([
    { 'Zone type': 'Authoritative', Count: '1,447' },
    { 'Zone type': 'Forward', Count: '160' },
    { 'Zone type': 'Stub', Count: "Couldn't check" },
    { 'Zone type': 'Total', Count: '1,607+' },
  ]);
});

test('an answer with no table offers no download', async ({ page }) => {
  await page.route('**/api/query', (r) => r.fulfill(json({ answer: '**You have 3 hosts.**', trace: [], suggestions: [] })));
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('how many hosts');
  await box.press('Enter');
  const log = page.getByRole('log');
  await expect(log.getByText('You have 3 hosts.')).toBeVisible();
  // The earlier answer's table still has its own pair; the new answer adds none.
  await expect(log.getByRole('button', { name: 'Download as CSV' })).toHaveCount(1);
  await expect(log.getByRole('button', { name: 'Download as JSON' })).toHaveCount(1);
});

test('two tables in one answer each save only their own rows, the second with -2 in its name', async ({ page }) => {
  const two = ['**Two lists.**', '| Zone | Count |', '|---|---|', '| a | 1 |', '', 'Second:', '', '| Host | State |', '|---|---|', '| h1 | up |'].join('\n');
  await page.route('**/api/query', (r) => r.fulfill(json({ answer: two, trace: [], suggestions: [] })));
  const box = page.getByPlaceholder('Ask a question or describe a job');
  await box.fill('two tables');
  await box.press('Enter');
  const log = page.getByRole('log');
  await expect(log.getByText('Two lists.')).toBeVisible();
  const csvLinks = log.getByRole('button', { name: 'Download as CSV' });
  await expect(csvLinks).toHaveCount(3);
  const day = new Date().toISOString().slice(0, 10);
  const read = async (n: number) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), csvLinks.nth(n).click()]);
    return [dl.suggestedFilename(), Buffer.concat(await (await dl.createReadStream()).toArray()).toString('utf8')];
  };
  expect(await read(1)).toEqual([`bloxsmith-answer-${day}.csv`, 'Zone,Count\r\na,1\r\n']);
  expect(await read(2)).toEqual([`bloxsmith-answer-${day}-2.csv`, 'Host,State\r\nh1,up\r\n']);
});
