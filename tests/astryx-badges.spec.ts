import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const CHUNKS = /\/assets\/(?:BadgeControl|StatusDotControl)-[^/]+\.js$/;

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
  await expect(page.getByText('Phishing', { exact: true })).toBeVisible();
}

for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
  test(`badge appearance ${theme} at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    const phase = process.env.BADGE_SHOTS_PHASE;
    for (const place of ['incidents', 'dossier']) {
      if (place === 'dossier') await dossier(page);
      else {
        await page.goto('/#incidents');
        await expect(page.locator('[data-updated]')).toContainText('Updated');
        await expect(page.getByText('Critical', { exact: true }).first()).toBeVisible();
      }
      await page.waitForLoadState('networkidle');
      if (phase !== 'before') await expect(page.locator('.astryx-badge').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (phase) await page.screenshot({ path: `/private/tmp/astryx-badges-shots/${phase}-${theme}-${width}-${place}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (phase !== 'before') {
        await expect(page.locator('.astryx-badge').first()).toBeVisible();
        const pairs = await page.locator('.ax-badge, [data-updated], .ax-status-dot').evaluateAll(elements => {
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
            const dot = el.classList.contains('ax-status-dot');
            const fg = rgb(dot ? getComputedStyle(el).backgroundColor : getComputedStyle(el).color);
            const bg = background(dot ? el.parentElement : el);
            const a = luminance(fg), b = luminance(bg);
            return { text: dot ? 'Update dot' : el.textContent?.trim(), fg, bg,
              ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), minimum: dot ? 3 : 4.5 };
          });
        });
        console.log(`${theme} ${width} ${place} contrast: ${JSON.stringify(pairs)}`);
        for (const pair of pairs) expect(pair.ratio, JSON.stringify(pair)).toBeGreaterThanOrEqual(pair.minimum);
        if (width === 390) {
          const sizes = await page.locator('.ax-badge').first().evaluate(el => ({
            actual: getComputedStyle(el).fontSize,
            note: getComputedStyle(el).getPropertyValue('--text-note').trim(),
          }));
          // Phones keep the same small badge text as desktop (picked look B1).
          expect(sizes.actual).toBe(sizes.note);
        }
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
  await page.route('**/api/incidents*', async route => {
    await held;
    await route.fulfill({ status: 503, json: { error: 'Test feed unavailable' } });
  });
  await page.goto('/#incidents');
  const pill = page.locator('[data-updated]');
  await expect(pill).toContainText('Checking…');
  await expect(pill.locator('.ax-status-dot.wait')).toBeVisible();
  release();
  await expect(pill).toContainText('Information is unavailable');
  await expect(pill.locator('.ax-status-dot.down')).toBeVisible();
  await expect(pill.getByRole('img')).toHaveCount(0);
});

for (const outcome of ['loaded', 'failed']) {
  test(`badge stand-ins keep their size and tooltip focus when ${outcome}`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(CHUNKS, async route => {
      await held;
      if (outcome === 'failed') await route.abort('failed');
      else await route.continue();
    });
    await page.goto('/#incidents');
    const pill = page.locator('[data-updated]');
    const badge = page.locator('.ax-badge').filter({ hasText: /^Critical$/ }).first();
    await expect(page.locator('.ax-badge-plain').first()).toBeVisible();
    await expect(pill.locator('.ax-status-dot')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const before = { badge: await badge.boundingBox(), dot: await pill.locator('.ov-live').boundingBox() };
    await pill.focus();
    const description = await pill.getAttribute('aria-describedby');
    // The tip is the trigger's sibling layer (Astryx Tooltip, #620), not inside the pill.
    const tip = page.getByRole('tooltip').filter({ visible: true });
    await expect(tip).toHaveCount(1);
    await expect(tip).toBeVisible();
    // The visible tip must be the pill's own: the text the pill is described by
    // (Astryx keeps a hidden copy, "<tip id>-description") matches the tip.
    const tipId = await tip.getAttribute('id');
    expect((description ?? '').split(/\s+/)).toContain(`${tipId}-description`);
    await expect(page.locator(`[id="${tipId}-description"]`)).toHaveText((await tip.innerText()).trim());
    release();
    if (outcome === 'loaded') {
      await expect(page.locator('.astryx-badge').first()).toBeVisible();
      await expect(page.locator('.ax-badge-plain')).toHaveCount(0);
    } else {
      await expect(badge.locator('..')).toHaveAttribute('data-ax-failed', 'true');
    }
    await expect(pill).toBeFocused();
    await expect(pill).toHaveAttribute('aria-describedby', description!);
    const after = { badge: await badge.boundingBox(), dot: await pill.locator('.ov-live').boundingBox() };
    for (const part of ['badge', 'dot'] as const) for (const axis of ['width', 'height'] as const) {
      expect(after[part]![axis]).toBeCloseTo(before[part]![axis], 1);
    }
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
    await expect(pill).toBeFocused();
    await expect(badge).toHaveText('Critical');
    await dossier(page);
    await expect(page.locator('.ax-badge').filter({ hasText: /^Phishing$/ })).toBeVisible();
  });
}
