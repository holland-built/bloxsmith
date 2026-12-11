import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { build } from '../ui/node_modules/vite/dist/node/index.js';

let output: import('../ui/node_modules/rolldown/dist/index.js').RolldownOutput;
test.beforeAll(async () => {
  const built = await build({
    root: path.resolve('ui'), configFile: path.resolve('ui/vite.config.js'), logLevel: 'silent',
    resolve: { dedupe: ['react', 'react-dom', '@astryxdesign/core'] },
    build: { write: false, rollupOptions: { input: path.resolve('tests/fixtures/status-parts.jsx') } },
  });
  output = (Array.isArray(built) ? built[0] : built) as typeof output;
});

async function fixture(page: Page, outcome = 'loaded') {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const entry = output.output.find(file => file.type === 'chunk' && file.isEntry)!;
  const css = output.output.filter(file => file.type === 'asset' && file.fileName.endsWith('.css'));
  const html = `<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>${css.map(file => `<link rel="stylesheet" href="${file.fileName}">`).join('')}<script type="module" src="${entry.fileName}"></script>`;
  await page.route('**/__status-fixture/**', async route => {
    const fileName = new URL(route.request().url()).pathname.split('/__status-fixture/')[1];
    if (fileName === 'index.html') return route.fulfill({ contentType: 'text/html', body: html });
    if (/\/(EmptyState|Skeleton|StatusBannerControl)-[^/]+\.js$/.test('/' + fileName)) {
      await gate;
      if (outcome === 'failed') return route.abort('failed');
    }
    const file = output.output.find(file => file.fileName === fileName);
    if (!file) return route.abort();
    return route.fulfill({ contentType: fileName.endsWith('.css') ? 'text/css' : fileName.endsWith('.woff2') ? 'font/woff2' : 'text/javascript', body: file.type === 'chunk' ? file.code : Buffer.from(file.source) });
  });
  await page.goto('/__status-fixture/index.html');
  return release;
}

for (const outcome of ['loaded', 'failed']) {
  test(`status stand-ins keep size, copy and retry focus when downloads ${outcome}`, async ({ page }) => {
    const release = await fixture(page, outcome);
    const feed = page.locator('[data-case="feed"]');
    const retry = feed.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeVisible();
    const sizes = () => page.locator('[data-case]').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height));
    const before = await sizes();
    await expect(page.locator('[data-case="empty"] .ax-control-stand-in')).toHaveCount(1);
    await expect(page.locator('[data-case="default"] .ax-control-stand-in')).toHaveCount(1);
    await expect(feed.locator('.ax-control-stand-in')).toHaveCount(1);
    await retry.focus();
    release();
    if (outcome === 'failed') {
      await expect(feed.locator('[data-ax-failed]')).toHaveCount(1);
      await expect(page.locator('[data-case="empty"] [data-ax-failed]')).toHaveCount(1);
      await expect(page.locator('[data-case="default"] [data-ax-failed]')).toHaveCount(1);
    }
    else {
      await expect(feed.locator('.astryx-banner-frame')).toHaveCount(1);
      await expect(page.locator('.astryx-empty-state')).toHaveCount(1);
      await expect(page.locator('.astryx-skeleton')).toHaveCount(3);
    }
    await expect(retry).toBeFocused();
    expect(await sizes()).toEqual(before);
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Retry count')).toHaveText('1');
    await expect(feed.getByRole('status').filter({ hasText: /Asset list/ })).toContainText('upstream timeout');
    await expect(page.getByRole('alert')).toHaveText('Could not load IP spaces. upstream timeout. The list below may be out of date.');
    await expect(page.locator('[data-case="denied"]').getByRole('button')).toHaveCount(0);
  });
}

test('rich empty children keep their control and focus while the other status parts load', async ({ page }) => {
  const release = await fixture(page);
  const choose = page.getByRole('button', { name: 'Choose network' });
  await choose.focus();
  await choose.evaluate(el => { (window as any).__emptyControl = el; });
  release();
  await expect(page.locator('.astryx-empty-state')).toHaveCount(1);
  await expect(choose).toBeFocused();
  expect(await choose.evaluate(el => el === (window as any).__emptyControl)).toBe(true);
  await choose.press('Enter');
  await expect(page.getByLabel('Retry count')).toHaveText('1');
});

test('a completed download does not steal focus from the next control', async ({ page }) => {
  const release = await fixture(page);
  await page.getByRole('button', { name: 'Try again' }).focus();
  const next = page.getByRole('button', { name: 'Next control' });
  await next.focus();
  release();
  await expect(page.locator('.astryx-empty-state')).toHaveCount(1);
  await expect(page.locator('.astryx-banner-frame')).toHaveCount(3);
  await expect(next).toBeFocused();
});

test('skeleton heights and one loading announcement survive the swap with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const release = await fixture(page);
  for (const phase of ['plain', 'astryx']) {
    if (phase === 'astryx') { release(); await expect(page.locator('.astryx-skeleton')).toHaveCount(3); }
    for (const [name, height] of [['default', 140], ['short', 72], ['css-height', 128]] as const) {
      const box = page.locator(`[data-case="${name}"]`);
      const status = box.getByRole('status');
      await expect(status).toHaveText('Loading…');
      expect(await status.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
      expect(await box.locator('[aria-hidden="true"]').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    }
  }
});

for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
  test(`status appearance ${theme} ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme as 'light' | 'dark' });
    const release = await fixture(page);
    release();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveAttribute('data-size', 'sm');
    if (process.env.STATUS_SHOT_PHASE !== 'before') {
      await expect(page.locator('.astryx-empty-state')).toHaveCount(1);
      await expect(page.locator('.astryx-skeleton')).toHaveCount(3);
      await expect(page.locator('.astryx-banner-frame')).toHaveCount(3);
      const loading = page.locator('[data-case="default"] span').filter({ hasText: /^Loading…$/ });
      expect(await loading.evaluate(el => getComputedStyle(el).fontSize)).toBe(width === 390 ? '14px' : '11px');
    }
    const pairs = await page.evaluate(() => {
      const rgb = (s: string) => s.match(/[\d.]+/g)!.map(Number);
      const luminance = (c: number[]) => c.slice(0, 3).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
      const background = (el: Element): number[] => {
        const c = rgb(getComputedStyle(el).backgroundColor);
        const under = el.parentElement ? background(el.parentElement) : [255, 255, 255];
        const a = c[3] ?? 1;
        return c.slice(0, 3).map((n, i) => n * a + under[i] * (1 - a));
      };
      return ['[data-case="empty"]', '[data-case="error"] .font-semibold', '[data-case="feed"] [data-failure-reason]', '[data-case="default"] > div > span:last-child'].map(selector => {
        const container = document.querySelector(selector)!;
        const el = container.querySelector('.astryx-empty-state-title') || container.querySelector('div') || container;
        const fg = rgb(getComputedStyle(el).color);
        const sibling = el.previousElementSibling;
        const bg = selector.includes('default') ? rgb(getComputedStyle(sibling!.querySelector('[aria-hidden="true"]') || sibling!).backgroundColor) : background(el);
        const a = luminance(fg), b = luminance(bg);
        return { selector, foreground: fg, background: bg, ratio: Number(((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toFixed(2)) };
      });
    });
    console.log(`Status contrast ${theme} ${width}: ${JSON.stringify(pairs)}`);
    if (process.env.STATUS_SHOT_PHASE) {
      await page.screenshot({ path: `/private/tmp/astryx-status-shots/${process.env.STATUS_SHOT_PHASE}-parts-${theme}-${width}.png`, fullPage: true });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
