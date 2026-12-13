import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page } from '@playwright/test';

// The picked new look's colours, read back from the running app: the page, the
// dark side menu, the one green button, focus, and every word on the main pages.
// The source tokens are pinned in ui/src/lib/colourRoles.test.js; this file
// proves what a person sees, on the app's own parts and on Astryx's.
const LOOK = {
  light: { page: 'rgb(255, 255, 255)', ink: 'rgb(20, 34, 30)', link: 'rgb(8, 100, 58)', picked: 'rgb(233, 248, 240)', mark: 'rgb(22, 133, 80)' },
  dark: { page: 'rgb(16, 24, 21)', ink: 'rgb(243, 250, 246)', link: 'rgb(129, 239, 175)', picked: 'rgb(18, 59, 44)', mark: 'rgb(95, 237, 131)' },
} as const;
const FILL = 'rgb(9, 102, 62)';
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

async function open(page: Page, theme: Theme, hash: string) {
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await page.goto(`/#${hash}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('h1').first()).toBeVisible();
}

// Contrast of two painted colours; a see-through fill is laid over what is behind it.
const MEASURE = `
window.__look = (() => {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lum = (c) => [0, 1, 2].map((i) => c[i] / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [lo, hi] = [lum(a), lum(b)].sort((x, y) => x - y); return (hi + 0.05) / (lo + 0.05); };
  const behind = (el) => { const stack = []; for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] === 1) break; } return stack.reduceRight((b, c) => over(c, b), [255, 255, 255, 1]); };
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const words = (root) => {
    const worst = new Map();
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('svg, [aria-hidden="true"], :disabled, [aria-disabled="true"], .sr-only')) continue;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const box = el.getBoundingClientRect(); const css = getComputedStyle(el);
      if (box.width < 2 || box.height < 2 || css.visibility === 'hidden' || css.backgroundImage !== 'none') continue;
      let opacity = 1; for (let n = el; n; n = n.parentElement) opacity *= parseFloat(getComputedStyle(n).opacity);
      if (opacity === 0) continue; // shown only while its row is hovered
      const bg = behind(el); const raw = rgba(css.color); raw[3] *= opacity; const fg = over(raw, bg);
      const large = parseFloat(css.fontSize) >= 24 || (parseFloat(css.fontSize) >= 18.66 && +css.fontWeight >= 700);
      const key = hex(fg) + ' on ' + hex(bg) + (large ? ' large' : '');
      if (!worst.has(key)) worst.set(key, { key, ratio: ratio(fg, bg), need: large ? 3 : 4.5, text: el.textContent.trim().slice(0, 40), cls: String(el.className).slice(0, 60) });
    }
    return [...worst.values()].sort((a, b) => a.ratio - b.ratio);
  };
  const pair = (colour, el) => ratio(over(rgba(colour), behind(el)), behind(el));
  return { words, pair };
})();`;

for (const theme of THEMES) {
  const look = LOOK[theme];

  test(`${theme}: the page, its words and the Astryx parts share the picked colours`, async ({ page }) => {
    await installBaselineWorld(page);
    await open(page, theme, 'overview');
    await expect(page.locator('body')).toHaveCSS('background-color', look.page);
    await expect(page.locator('body')).toHaveCSS('color', look.ink);
    await expect(page.locator('.frame-top')).toHaveCSS('background-color', look.page);
    // Astryx sets its own copy on the wrapper; both copies must paint the same.
    const painted = await page.evaluate(() => ['html', '#root > [data-astryx-theme]'].map((where) => {
      const probe = document.createElement('i');
      document.querySelector(where)!.append(probe);
      const colours = ['--color-background-body', '--color-text-primary', '--color-accent', '--color-link', '--color-accent-muted', '--color-accent-mark'].map((token) => {
        probe.style.color = `var(${token})`;
        return getComputedStyle(probe).color;
      });
      probe.remove();
      return colours;
    }));
    expect(painted[0]).toEqual([look.page, look.ink, FILL, look.link, look.picked, look.mark]);
    expect(painted[1]).toEqual(painted[0]);
  });

  test(`${theme}: the side menu is dark, its words readable and the current page marked`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, theme, 'network');
    await page.evaluate(MEASURE);
    const rail = page.locator('.frame-rail');
    await expect(rail).toHaveCSS('background-color', 'rgb(11, 25, 21)');
    const closed = rail.locator('.menu-group-heading[aria-expanded="false"]');
    while (await closed.count()) await closed.first().click();
    const current = rail.locator('.menu-page[aria-current="page"]');
    await expect(current).toHaveCSS('background-color', 'rgb(26, 48, 39)');
    await expect(current).toHaveCSS('color', 'rgb(255, 255, 255)');
    expect(await current.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe('rgb(95, 237, 131)');
    const words = await rail.evaluate((el) => (window as any).__look.words(el));
    expect(words.length).toBeGreaterThan(2);
    expect(words.filter((w: any) => w.ratio < 4.5)).toEqual([]);
    const other = rail.locator('.menu-page:not([aria-current])').first();
    await other.hover();
    await expect(other).toHaveCSS('background-color', 'rgb(26, 48, 39)');
    await page.keyboard.press('Tab');
    for (const el of [other, current, rail.locator('.menu-group-heading').first()]) {
      await el.focus();
      await expect(el).toHaveCSS('outline-style', 'solid');
      expect(await el.evaluate((n) => (window as any).__look.pair(getComputedStyle(n).outlineColor, n))).toBeGreaterThanOrEqual(3);
    }
  });

  test(`${theme}: the main button is the green fill, and focus shows on and off it`, async ({ page }) => {
    await installBaselineWorld(page);
    await open(page, theme, 'automate?job=ip&step=1');
    await page.evaluate(MEASURE);
    await expect(page.locator('.wizard-primary:visible')).toHaveCount(1);
    const colours = await page.evaluate(() => {
      const make = (cls: string) => { const b = document.createElement('button'); b.className = cls; b.textContent = 'Go'; document.querySelector('main')!.append(b); return b; };
      const main = make('wizard-primary');
      const plain = make('bg-accent border border-accent text-on-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset');
      plain.id = 'focus-proof';
      return [main, plain].map((b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).color, getComputedStyle(b).borderTopColor]);
    });
    for (const [bg, fg] of colours) expect([bg, fg]).toEqual([FILL, 'rgb(255, 255, 255)']);
    expect(colours[1][2]).toBe(FILL);
    await page.keyboard.press('Tab');
    await page.locator('#focus-proof').focus();
    // The ring sits inside the green button, so it has to be the button's own word colour.
    expect(await page.locator('#focus-proof').evaluate((el) => getComputedStyle(el).boxShadow)).toContain('rgb(255, 255, 255) 0px 0px 0px 2px inset');
    const field = page.locator('.wizard input:visible, .wizard select:visible, .wizard button:visible').first();
    await field.focus();
    const ring = await field.evaluate((el) => (window as any).__look.pair(getComputedStyle(el).outlineColor, el.parentElement!));
    expect(ring).toBeGreaterThanOrEqual(3);
  });

  test(`${theme}: a switch that is on shows against the page, and its knob against the track`, async ({ page }) => {
    await installBaselineWorld(page);
    await open(page, theme, 'overview');
    await page.evaluate(MEASURE);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
    await expect(sheet.getByRole('switch', { name: 'Demo', exact: true })).toBeChecked();
    await expect(sheet.locator('[data-group-switches] .astryx-switch')).toHaveCount(3);
    const track = sheet.locator('[data-group-switches] .astryx-switch').last();
    await expect(track).toHaveCSS('background-color', look.mark);
    const seen = await track.evaluate((el) => {
      const { pair } = (window as any).__look;
      const knob = [...el.querySelectorAll('*')].map((n) => getComputedStyle(n).backgroundColor).find((c) => c !== 'rgba(0, 0, 0, 0)')!;
      return { track: pair(getComputedStyle(el).backgroundColor, el.parentElement), knob: pair(knob, el) };
    });
    expect(seen.track).toBeGreaterThanOrEqual(3);
    expect(seen.knob).toBeGreaterThanOrEqual(3);
  });

  test(`${theme}: every word on the main pages reaches 4.5 to 1`, async ({ page }) => {
    test.setTimeout(150_000);
    await installBaselineWorld(page);
    const failures: string[] = [];
    for (const hash of ['overview', 'daily', 'network', 'dns', 'assets', 'security', 'incidents', 'audit', 'best-practices', 'automate', 'lists', 'demo-data']) {
      await open(page, theme, hash);
      await expect(page.locator('main .animate-pulse')).toHaveCount(0, { timeout: 15_000 });
      await page.evaluate(MEASURE);
      const words = await page.locator('body').evaluate((el) => (window as any).__look.words(el));
      expect(words.length, hash).toBeGreaterThan(2);
      for (const w of words) if (w.ratio < w.need) failures.push(`${hash}: ${w.key} ${w.ratio.toFixed(2)} "${w.text}" .${w.cls}`);
    }
    expect(failures).toEqual([]);
  });
}
