import path from 'node:path';
import { test, expect } from './fixtures';
import { next, previous, range } from './pager';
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

for (const theme of ['light', 'dark']) for (const width of [1440, 1920]) {
  test(`${theme} at ${width}: every chart fits, with nothing cut off or scrolling sideways`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await open(page, theme, width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const cut = await page.evaluate(() => [...document.querySelectorAll('[data-case]')].flatMap((card) => {
      const edge = card.getBoundingClientRect();
      return [...card.querySelectorAll('svg text, .chart-legend span, .chart-sideways-heading > *, .chart-split-item, .chart-big-number, td, th')].filter((t) => {
        const r = t.getBoundingClientRect();
        return r.width > 0 && (r.left < edge.left || r.right > edge.right);
      }).map((t) => `${(card as HTMLElement).dataset.case}: ${t.textContent}`);
    }));
    expect(cut).toEqual([]);
    expect(errors).toEqual([]);
    if (process.env.SHOT_DIR) for (const c of await page.locator('[data-chart]').all()) await c.screenshot({ path: `${process.env.SHOT_DIR}/${await c.getAttribute('data-chart')}-${theme}-${width}.png` });
  });
}

test('plots are 104 high, rings 110, and loading holds the approved space', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars', 'upDownBars']) {
    expect((await box(page, `${id}-typical`).locator('svg.recharts-surface').first().boundingBox())!.height, id).toBe(104);
    expect((await box(page, `${id}-loading`).locator('> :last-child').boundingBox())!.height, `${id} loading`).toBe(104);
  }
  expect((await box(page, 'ring-typical').locator('svg.recharts-surface').first().boundingBox())!.height).toBe(110);
  for (const id of ['splitBar', 'stateRing']) expect((await box(page, `${id}-typical`).locator('.chart-split-track').boundingBox())!.height, id).toBe(28);
});

test('addresses: one square each up to 256 and at most 120 high, the share bar above that, nothing when the count cannot be right', async ({ page }) => {
  for (const width of [1440]) {
    await open(page, 'light', width);
    const typical = box(page, 'addressUse-typical');
    await expect(typical.locator('.chart-address-squares i')).toHaveCount(254);
    await expect(typical.locator('.chart-address-squares i[data-free]')).toHaveCount(5);
    expect((await typical.locator('.chart-address-squares').boundingBox())!.height).toBeLessThanOrEqual(120);
    // Every square is inside the picture, not cut off by its height.
    expect(await typical.locator('.chart-address-squares').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    await expect(typical.locator('.chart-address-key')).toContainText('249 of 254 used');
    // A whole /24 as Infoblox counts it is the fullest picture there is.
    const most = box(page, 'addressUse-many').locator('.chart-address-squares');
    await expect(most.locator('i')).toHaveCount(256);
    expect((await most.boundingBox())!.height).toBeLessThanOrEqual(120);
    expect(await most.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    expect((await box(page, 'addressUse-loading').locator('> :last-child').boundingBox())!.height).toBe(120);
  }
  await expect(box(page, 'addressUse-typical').getByRole('img')).toHaveAttribute('aria-description', '10.30.0.0/24: 249 of 254 used, 5 free.');
  await expect(box(page, 'addressUse-typical').locator('.chart-address-squares i').first()).toHaveCSS('background-color', 'rgb(171, 87, 10)');
  await expect(box(page, 'addressUse-many').locator('.chart-address-squares i').first()).toHaveCSS('background-color', 'rgb(0, 112, 243)');
  await expect(box(page, 'addressUse-long').locator('.chart-address-squares')).toHaveCount(0);
  await expect(box(page, 'addressUse-long').locator('.chart-share-track')).toBeVisible();
  await expect(box(page, 'addressUse-long')).toContainText('300 of 510 used');
  await expect(box(page, 'addressUse-zero').locator('.chart-address-squares i[data-free]')).toHaveCount(6);
  for (const id of ['none', 'negative']) await expect(box(page, `addressUse-${id}`).locator('.chart-addresses, .chart-share')).toHaveCount(0);
});

test('labels show all that fit, or the high, low and latest time values', async ({ page }) => {
  await open(page, 'light', 390);
  await expect.poll(() => words(page, 'bars-typical')).toEqual(expect.arrayContaining(['4,210', '3,120', '1,980', '760', '212']));
  await expect(box(page, 'timeBars-typical').locator('.chart-number-label')).toHaveText(['12.9', '10.5', '10.6']);
  await expect(box(page, 'timeBars-quiet').locator('.chart-number-label')).toHaveText(['50', '4']);
  await expect(box(page, 'stackedBars-typical').locator('.chart-number-label')).toHaveText(['11K', '9,687', '10K', '31K', '30K', '37K', '13K']);
  const collisions = await page.evaluate(() => [...document.querySelectorAll('[data-case]')].flatMap(card => {
    const labels = [...card.querySelectorAll('.chart-number-label')];
    return labels.flatMap((a, i) => labels.slice(i + 1).filter(b => {
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
      return x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top;
    }).map(b => `${(card as HTMLElement).dataset.case}: ${a.textContent} touches ${b.textContent}`));
  }));
  expect(collisions).toEqual([]);
});

test('columns fill 86% of a slot up to 48px; time zeros are quiet 3px stubs', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars-typical', 'bars-one', 'timeBars-many', 'stackedBars-one', 'upDownBars-one']) {
    const widths = await bars(page, id).evaluateAll(els => els.map(el => el.getBoundingClientRect().width));
    expect(widths.length, id).toBeGreaterThan(0);
    expect(Math.max(...widths), id).toBeLessThanOrEqual(48.5);
  }
  expect((await bars(page, 'bars-one').first().boundingBox())!.width).toBeCloseTo(48, 0);
  const plot = (await box(page, 'timeBars-typical').locator('svg.recharts-surface').boundingBox())!;
  expect((await bars(page, 'timeBars-typical').first().boundingBox())!.width).toBeCloseTo(Math.min(48, plot.width / 24 * .86), 0);
  const quiet = await bars(page, 'timeBars-quiet').evaluateAll(els => els.map(el => el.getBoundingClientRect().height));
  expect(quiet).toHaveLength(24);
  expect(quiet.filter(height => Math.abs(height - 3) < .1)).toHaveLength(22);
  expect(await box(page, 'timeBars-zero').locator('.chart-number-label').count()).toBe(0);
  const odd = await bars(page, 'odd-typical').evaluateAll(els => els.map(el => el.getBoundingClientRect().height).filter(height => height > 0));
  expect(odd).toHaveLength(3);
  expect(Math.min(...odd)).toBeGreaterThanOrEqual(3.5);
});

test('time stays upright; long names are complete above 8px sideways tracks and retain their link', async ({ page }) => {
  await open(page, 'light', 390);
  expect(await box(page, 'timeBars-many').locator('.chart-sideways').count()).toBe(0);
  await expect(bars(page, 'timeBars-many')).toHaveCount(30);
  const first = box(page, 'bars-long').locator('.chart-sideways-row').first();
  await expect(first).toContainText('telemetry-ingest.us-east-1.prod.example.com');
  await expect(first).toHaveAttribute('href', 'https://example.invalid/?name=telemetry-ingest.us-east-1.prod.example.com');
  const heading = (await first.locator('.chart-sideways-heading').boundingBox())!;
  const track = (await first.locator('.chart-sideways-track').boundingBox())!;
  expect(track.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(track.height).toBe(8);
  await first.focus();
  await expect(first).toBeFocused();
  await expect(page.getByRole('tooltip').filter({ hasText: '48,211' })).toBeVisible();
});

test('the pages keep the given order, ten bars to a page, and work from the keyboard', async ({ page }) => {
  await open(page, 'light', 390);
  const card = box(page, 'bars-many');
  const names = card.locator('.chart-sideways-heading > span');
  await expect(names).toHaveText(Array.from({ length: 10 }, (_, i) => `Site ${i + 1}`));
  await expect(range(card)).toHaveText('1 to 10 of 20');
  await next(card).focus();
  await page.keyboard.press('Enter');
  await expect(names).toHaveText(Array.from({ length: 10 }, (_, i) => `Site ${i + 11}`));
  await expect(next(card)).toBeFocused();
  await previous(card).focus();
  await page.keyboard.press('Space');
  await expect(names).toHaveText(Array.from({ length: 10 }, (_, i) => `Site ${i + 1}`));
});

test('every unfinished bar type is dashed and keeps the full value in its tip', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars', 'stateBars', 'timeBars', 'stackedBars', 'upDownBars']) {
    const marks = bars(page, `${id}-unfinished`);
    const dashed = await marks.evaluateAll(els => els.filter(el => getComputedStyle(el).strokeDasharray !== 'none').length);
    expect(dashed, id).toBe(['stackedBars', 'upDownBars'].includes(id) ? 2 : 1);
  }
  expect(await bars(page, 'timeBars-long').evaluateAll(els => els.map(el => getComputedStyle(el).strokeDasharray !== 'none'))).toEqual([false, false, false, false, false, false, true]);
  await bars(page, 'timeBars-long').last().hover({ force: true });
  await expect(box(page, 'timeBars-long').locator('.recharts-tooltip-wrapper')).toContainText('so far');
  await bars(page, 'timeBars-long').first().hover({ force: true });
  await expect(box(page, 'timeBars-long').locator('.recharts-tooltip-wrapper')).not.toContainText('so far');
  await bars(page, 'upDownBars-typical').nth(3).hover({ force: true });
  await expect(box(page, 'upDownBars-typical').locator('.recharts-tooltip-wrapper')).toContainText('28,032');
  const desc = await box(page, 'upDownBars-typical').locator('svg.recharts-surface desc').textContent();
  // Seven days are summed up by their lowest and highest, not listed.
  expect(desc).toContain('highest 33,981 at Dec 10');
  expect(desc).toContain('highest 2,957 at Dec 7');
});

test('up and down shares one scale and leaves a 2px gap at zero', async ({ page }) => {
  await open(page, 'light', 1440);
  const marks = await bars(page, 'upDownBars-one').all();
  expect(marks).toHaveLength(2);
  const up = (await marks[0].boundingBox())!, down = (await marks[1].boundingBox())!;
  expect(up.height / down.height).toBeCloseTo(10, 1);
  expect(down.y - (up.y + up.height)).toBeCloseTo(2, 1);
  expect(await box(page, 'upDownBars-one').locator('.chart-number-label').allTextContents()).toEqual(['100', '10']);
  await marks[1].hover({ force: true });
  await expect(box(page, 'upDownBars-one').locator('.recharts-tooltip-wrapper')).toContainText('10');
  await expect(box(page, 'upDownBars-one').locator('.recharts-tooltip-wrapper')).not.toContainText('-10');
});

for (const theme of ['light', 'dark']) test(`${theme}: state rings use the split bar, with all values, ordered parts and warning edges`, async ({ page }) => {
  await open(page, theme, 390);
  for (const id of ['splitBar', 'stateRing']) {
    const card = box(page, `${id}-typical`);
    await expect(card.locator('.recharts-pie')).toHaveCount(0);
    await expect(card.locator('.chart-split-key strong')).toHaveText(['337', '19', '141', '12', '42']);
    await expect(card.locator('.chart-split-item > span:first-of-type')).toHaveText(['Not online', 'Review', 'Active', 'Unknown', 'Other']);
    for (const part of await card.locator('.chart-split-part').all()) expect((await part.boundingBox())!.width).toBeGreaterThanOrEqual(10);
    const warning = card.locator('[data-state="warn"]');
    await expect(warning).toHaveCSS('background-color', theme === 'light' ? 'rgb(171, 87, 10)' : 'rgb(245, 166, 35)');
    if (theme === 'light') await expect(warning).toHaveCSS('border-top-color', 'rgb(171, 87, 10)');
    await card.locator('[data-state="crit"]').focus();
    await expect(page.getByRole('tooltip').filter({ hasText: '337 hosts' })).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('time uses quiet green except for the latest, including saved colours', async ({ page }) => {
  await open(page, 'dark', 1440);
  await expect(bars(page, 'timeBars-typical').first()).toHaveCSS('fill', 'rgb(63, 144, 221)');
  await expect(bars(page, 'timeBars-typical').last()).toHaveCSS('fill', 'rgb(82, 168, 255)');
  await expect(bars(page, 'timeBars-quiet').nth(8)).toHaveCSS('fill', 'rgb(63, 144, 221)');
  await expect(bars(page, 'timeBars-quiet').nth(9)).toHaveCSS('fill', 'rgb(82, 168, 255)');
  await expect(bars(page, 'timeBars-saved').last()).toHaveCSS('fill', 'rgb(217, 232, 255)');
  expect(await bars(page, 'timeBars-saved').first().evaluate(el => getComputedStyle(el).fill)).not.toBe('rgb(63, 144, 221)');
});

test('lines are 4px and mark high, low and latest; the single number uses the large figure size', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['area', 'line']) {
    await expect(box(page, `${id}-typical`).locator(`.recharts-${id}-curve`)).toHaveCSS('stroke-width', '4px');
    expect(await box(page, `${id}-typical`).locator('.chart-number-label').allTextContents()).toEqual(['12.9', '10.5', '10.6']);
    expect(await words(page, `${id}-typical`)).toEqual(expect.arrayContaining(['0', '5', '10', '15']));
  }
  await expect(box(page, 'number-typical').locator('.chart-big-number')).toHaveCSS('font-size', '26px');
});

test('no data is separate from zero, negative values keep their signs, and missing values are named', async ({ page }) => {
  await open(page, 'light', 1440);
  for (const id of ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars', 'upDownBars', 'splitBar', 'ring', 'stateRing', 'number', 'table']) {
    await expect(box(page, `${id}-none`), id).toContainText('No data');
    await expect(box(page, `${id}-none`).locator('svg'), id).toHaveCount(0);
    await expect(box(page, `${id}-zero`), id).not.toContainText('No data');
  }
  for (const id of ['splitBar', 'stateRing', 'ring']) await expect(box(page, `${id}-negative`)).toContainText('Parts include negative values');
  expect(await words(page, 'odd-typical')).toContain('-25');
  // Over time, a period with no reading keeps its place and says so.
  for (const id of ['timeBars', 'upDownBars']) {
    await expect(box(page, `${id}-missing`).locator('[data-no-data]'), id).toHaveText('No data');
    await expect(box(page, `${id}-zero`).locator('[data-no-data]'), id).toHaveCount(0);
  }
  await expect(box(page, 'splitBar-missing').locator('.chart-split')).toHaveAttribute('aria-description', /Not reported No data/);
});

test('forced colours keep state borders and printed values readable', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page, 'light', 390);
  const part = box(page, 'splitBar-typical').locator('.chart-split-part').first();
  await expect(part).toHaveCSS('border-top-style', 'solid');
  await expect(box(page, 'splitBar-typical').locator('.chart-split-key strong').first()).toHaveText('337');
  await page.emulateMedia({ media: 'print', forcedColors: 'none' });
  await expect(part).toHaveCSS('border-top-style', 'solid');
});
