import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const CHUNKS = /\/assets\/BadgeControl-[^/]+\.js$/;

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

async function dossier(page: Page) {
  await page.route('**/api/dossier?*', route => route.fulfill({ json: {
    query: 'baseline.example', type: 'host',
    summary: { assessed: true, malicious: true, max_threat_level: 3,
      threat_classes: ['Phishing'], properties: ['Suspicious domain'] },
    sources: [{ source: 'baseline-source', detail: {} }],
  } }));
  await page.goto('/#dossier?q=baseline.example');
  await page.locator('#sr-lookup button[aria-controls="sr-lookup-body"]').click();
  await expect(page.getByText('Phishing', { exact: true })).toBeVisible();
}

for (const width of [1440]) for (const theme of ['light', 'dark']) {
  test(`badge appearance ${theme} at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    const phase = process.env.BADGE_SHOTS_PHASE;
    for (const place of ['incidents', 'dossier']) {
      if (place === 'dossier') await dossier(page);
      else {
        await page.goto('/#incidents');
        await expect(page.getByText('Critical', { exact: true }).first()).toBeVisible();
      }
      await page.waitForLoadState('networkidle');
      if (phase !== 'before') await expect(page.locator('.astryx-badge').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (phase) await page.screenshot({ path: `/private/tmp/astryx-badges-shots/${phase}-${theme}-${width}-${place}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (phase !== 'before') {
        await expect(page.locator('.astryx-badge').first()).toBeVisible();
        const pairs = await page.locator('.ax-badge').evaluateAll(elements => {
          const rgb = (value: string) => (value.match(/[\d.]+/g) || []).map(Number);
          const luminance = (value: number[]) => value.slice(0, 3).map(n => {
            n /= 255;
            return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
          }).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
          const background = (el: Element | null): number[] => {
            if (!el) return [255, 255, 255];
            const own = rgb(getComputedStyle(el).backgroundColor);
            const alpha = own[3] ?? 1;
            const behind = alpha < 1 ? background(el.parentElement) : own;
            return own.slice(0, 3).map((n, i) => n * alpha + behind[i] * (1 - alpha));
          };
          return elements.map(el => {
            const fg = rgb(getComputedStyle(el).color);
            const bg = background(el);
            const a = luminance(fg), b = luminance(bg);
            return { text: el.textContent?.trim(), fg, bg,
              ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), minimum: 4.5 };
          });
        });
        console.log(`${theme} ${width} ${place} contrast: ${JSON.stringify(pairs)}`);
        for (const pair of pairs) expect(pair.ratio, JSON.stringify(pair)).toBeGreaterThanOrEqual(pair.minimum);
      }
    }
    const referenceDir = process.env.BADGE_REFERENCE_PATH;
    if (phase === 'after' && referenceDir) {
      const reference = await context.newPage();
      await reference.setViewportSize({ width, height: 900 });
      await reference.route('**/__badge-reference/**', async route => {
        const relative = new URL(route.request().url()).pathname.split('/__badge-reference/')[1];
        const file = path.join(referenceDir, relative || 'index.html');
        const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html';
        await route.fulfill({ contentType, body: await readFile(file) });
      });
      await reference.goto('/__badge-reference/index.html');
      await reference.getByRole('radiogroup', { name: 'Colour mode' }).getByRole('radio', { name: theme === 'light' ? 'Light' : 'Dark', exact: true }).click();
      await reference.evaluate(() => document.fonts.ready);
      await reference.screenshot({ path: `/private/tmp/astryx-badges-shots/reference-${theme}-${width}.png`, fullPage: true });
      await reference.close();
    }
  });
}

test('update dot keeps checking and unavailable words beside its colour', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/csp-audit*', async route => {
    await held;
    await route.fulfill({ status: 503, json: { error: 'Test feed unavailable' } });
  });
  await page.goto('/#changes');
  const pill = page.locator('[data-updated]');
  await expect(pill).toContainText('Checking…');
  await expect(pill.locator('.ax-status-dot.wait')).toBeVisible();
  release();
  await expect(pill).toContainText('Information is unavailable');
  await expect(pill.locator('.ax-status-dot.down')).toBeVisible();
  await expect(pill.getByRole('img')).toHaveCount(0);
});

for (const outcome of ['loaded', 'failed']) {
  test(`badge stand-ins keep their size and the reader's place when ${outcome}`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(CHUNKS, async route => {
      await held;
      if (outcome === 'failed') await route.abort('failed');
      else await route.continue();
    });
    await page.goto('/#incidents');
    const badge = page.locator('.ax-badge').filter({ hasText: /^Critical$/ }).first();
    await expect(page.locator('.ax-badge-plain').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const before = (await badge.boundingBox())!;
    const place = page.locator('main button:visible').first();
    await place.focus();
    release();
    if (outcome === 'loaded') {
      await expect(page.locator('.astryx-badge').first()).toBeVisible();
      await expect(page.locator('.ax-badge-plain')).toHaveCount(0);
    } else {
      await expect(badge.locator('..')).toHaveAttribute('data-ax-failed', 'true');
    }
    await expect(place).toBeFocused();
    const after = (await badge.boundingBox())!;
    for (const axis of ['width', 'height'] as const) expect(after[axis]).toBeCloseTo(before[axis], 1);
    await expect(badge).toHaveText('Critical');
    await dossier(page);
    await expect(page.locator('.ax-badge').filter({ hasText: /^Phishing$/ })).toBeVisible();
  });
}
