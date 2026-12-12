import path from 'node:path';
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { build } from '../ui/node_modules/vite/dist/node/index.js';

// Every approved chart, drawn by the real parts with the owner's mockup data:
// sizes, labels, colours and the hard cases, in both themes and at phone and
// desktop width. The page is tests/fixtures/charts.jsx.
let output: import('../ui/node_modules/rolldown/dist/index.js').RolldownOutput;
test.beforeAll(async () => {
  const built = await build({
    root: path.resolve('ui'), configFile: path.resolve('ui/vite.config.js'), logLevel: 'silent', base: '/__charts/',
    resolve: { dedupe: ['react', 'react-dom', '@astryxdesign/core'] },
    build: { write: false, rollupOptions: { input: path.resolve('tests/fixtures/charts.jsx') } },
  });
  output = (Array.isArray(built) ? built[0] : built) as typeof output;
});

async function open(page: Page, theme: string, width: number) {
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  const entry = output.output.find((f) => f.type === 'chunk' && f.isEntry)!;
  const css = output.output.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'));
  const html = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>${css.map((f) => `<link rel="stylesheet" href="${f.fileName}">`).join('')}<script type="module" src="${entry.fileName}"></script>`;
  await page.route('**/__charts/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/__charts/')[1];
    if (name === 'index.html') return route.fulfill({ contentType: 'text/html', body: html });
    const file = output.output.find((f) => f.fileName === name);
    if (!file) return route.abort();
    return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : name.endsWith('.woff2') ? 'font/woff2' : 'text/javascript', body: file.type === 'chunk' ? file.code : Buffer.from(file.source) });
  });
  await page.goto('/__charts/index.html');
  await expect(page.locator('[data-case="line-many"] svg.recharts-surface')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
}
const box = (page: Page, id: string) => page.locator(`[data-case="${id}"]`);
const bars = (page: Page, id: string) => box(page, id).locator('.recharts-bar-rectangle path');
/** The short words drawn on the chart, such as the numbers above bars. */
const words = (page: Page, id: string) => box(page, id).locator('svg.recharts-surface text').allTextContents();

for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
  test(`${theme} at ${width}: every chart fits, with nothing cut off or scrolling sideways`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await open(page, theme, width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const cut = await page.evaluate(() => [...document.querySelectorAll('[data-case]')].flatMap((card) => {
      const edge = card.getBoundingClientRect();
      return [...card.querySelectorAll('svg text, .chart-legend span, td, th')].filter((t) => {
        const r = t.getBoundingClientRect();
        return r.width > 0 && (r.left < edge.left || r.right > edge.right);
      }).map((t) => `${(card as HTMLElement).dataset.case}: ${t.textContent}`);
    }));
    expect(cut).toEqual([]);
    expect(errors).toEqual([]);
    if (process.env.SHOT_DIR) for (const c of await page.locator('[data-chart]').all()) await c.screenshot({ path: `${process.env.SHOT_DIR}/${await c.getAttribute('data-chart')}-${theme}-${width}.png` });
  });
}

test('every plot is 220 high and every ring 160, and loading holds the same space', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars']) {
    expect((await box(page, `${id}-typical`).locator('svg.recharts-surface').first().boundingBox())!.height, id).toBe(220);
    expect((await box(page, `${id}-loading`).locator('> :last-child').boundingBox())!.height, `${id} loading`).toBe(220);
  }
  for (const id of ['ring', 'stateRing']) expect((await box(page, `${id}-typical`).locator('svg.recharts-surface').first().boundingBox())!.height, id).toBe(160);
});

test('bars show every number when they fit, and only the highest when they do not', async ({ page }) => {
  await open(page, 'light', 390);
  expect(await words(page, 'bars-typical')).toEqual(expect.arrayContaining(['4,210', '3,120', '1,980', '760', '212']));
  expect((await words(page, 'timeBars-typical')).filter((t) => /^[\d,]+$/.test(t))).toEqual(['171']);
  expect((await words(page, 'stackedBars-typical')).filter((t) => /^[\d,]+$/.test(t))).toEqual(['499,670']);
});

test('bars are at most 40 wide, zero draws nothing, and a tiny number still shows', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars-typical', 'bars-one', 'timeBars-many', 'stackedBars-one']) {
    for (const b of await bars(page, id).all()) expect((await b.boundingBox())!.width, id).toBeLessThanOrEqual(40.5);
  }
  const odd = await bars(page, 'odd-typical').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height).filter((h) => h > 0));
  expect(odd).toHaveLength(3);
  expect(Math.min(...odd)).toBeGreaterThanOrEqual(3.5);
});

test('time never turns sideways, and long names do', async ({ page }) => {
  await open(page, 'light', 390);
  const lying = (id: string) => bars(page, id).first().evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > r.height; });
  expect(await lying('timeBars-many')).toBe(false);
  expect(await lying('bars-long')).toBe(true);
});

test('only the unfinished bar is dashed, and its tip says so far', async ({ page }) => {
  await open(page, 'light', 1440);
  const dashed = await bars(page, 'timeBars-long').evaluateAll((els) => els.map((el) => getComputedStyle(el).strokeDasharray !== 'none'));
  expect(dashed).toEqual([false, false, false, false, false, false, true]);
  await bars(page, 'timeBars-long').last().hover({ force: true });
  await expect(box(page, 'timeBars-long').locator('.recharts-tooltip-wrapper')).toContainText('so far');
  await bars(page, 'timeBars-long').first().hover({ force: true });
  await expect(box(page, 'timeBars-long').locator('.recharts-tooltip-wrapper')).not.toContainText('so far');
});

test('lines start at zero with a scale on the left', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['area-typical', 'line-typical']) expect(await words(page, id), id).toEqual(expect.arrayContaining(['0', '200', '400']));
});

test('no data says so in words and never draws a zero', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars', 'ring', 'stateRing', 'number', 'table']) {
    await expect(box(page, `${id}-none`), id).toContainText('No data');
    await expect(box(page, `${id}-none`).locator('svg'), id).toHaveCount(0);
  }
});
