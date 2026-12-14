import { test, expect } from './fixtures';
import { HEALTH_REPORT, installBaselineWorld } from './page-fixtures';
import type { Locator, Page, Route } from '@playwright/test';
import { stubBlockCheck } from './block-helpers';
import { inBothThemes } from './theme-helpers';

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

// With a theme, the one a person picked in Settings; without, the computer's.
async function open(page: Page, hash: string, theme?: Theme) {
  if (theme) await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await page.goto(`/#${hash}`);
  if (theme) await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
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

const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

// The app's own filled green buttons, each opened the way a person reaches it.
const FILLED: Record<string, (page: Page) => Promise<Locator>> = {
  'Restore it': async (page) => {
    const tenant = 'look-test/-';
    await page.route('**/api/views**', (r) => json(r, { views: [] }));
    await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant, writable: true, require_ref: false }));
    await page.route('**/api/desk/runs', (r) => json(r, { tenant, runs: [{ id: 'gone', source: 'delete', tenant, status: 'built', created: '2026-12-09T14:02:00Z',
      objects: [{ kind: 'dns_record', id: 'dns/record/old', label: 'app1.example.com', state: 'removed', has_copy: true }] }] }));
    await page.route('**/api/made/restore', (r) => json(r, { ok: true, dry_run: true, confirm: 'code', label: 'app1.example.com', not_restored: [],
      would_create: { type: 'A', rdata: { address: '10.1.2.3' }, ttl: 300, zone: 'dns/auth_zone/example.com' } }));
    await open(page, 'made');
    await page.getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name: 'Deleted', exact: true }).click();
    await page.getByRole('button', { name: 'Restore app1.example.com', exact: true }).click();
    return page.getByRole('dialog').getByRole('button', { name: 'Restore it', exact: true });
  },
  'Print report': async (page) => {
    await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: false, health_report: true }));
    await page.route('**/api/health-report', (r) => json(r, HEALTH_REPORT));
    await open(page, 'health-report');
    return page.locator('[data-health-report]').getByRole('button', { name: 'Print report', exact: true });
  },
  'asset Search': async (page) => { await open(page, 'assets'); return page.locator('[data-asset-search]'); },
  'Overview first action': async (page) => { await open(page, 'overview'); return page.locator('a.br-btn'); },
  'Value print': async (page) => { await open(page, 'value'); return page.locator('.vl-print'); },
  'Astryx Block this website': async (page) => { await stubBlockCheck(page); await open(page, 'dossier?q=games.example.com'); return page.locator('.astryx-button', { hasText: 'Block this website' }); },
  'stand-in Block this website': async (page) => {
    const chunk = /\/assets\/Button-[^/]+\.js/;
    await page.route(chunk, (r) => r.abort());
    const failed = page.waitForEvent('requestfailed', (r) => chunk.test(r.url()));
    await stubBlockCheck(page);
    await open(page, 'dossier?q=games.example.com');
    await failed; // until then the loading stand-in can still be swapped for the lasting one
    return page.locator('.ax-button-plain', { hasText: 'Block this website' });
  },
};

for (const [name, reach] of Object.entries(FILLED)) {
  test(`${name} has a clear keyboard ring and the shared hover and pressed greens, in light and dark`, async ({ page }) => {
    await installBaselineWorld(page);
    const button = await reach(page);
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await page.evaluate(MEASURE);
    await inBothThemes(page, async () => {
      await page.mouse.move(0, 0);
      await expect(button).toHaveCSS('background-color', FILL);
      await page.keyboard.press('Tab');
      await button.focus();
      // Each ring drawn, against every colour it touches: the fill when it sits
      // inside the button, the page when it sits outside, both when on the edge.
      await expect(button).toBeFocused();
      const readRings = () => button.evaluate((el) => {
        const { pair } = (window as any).__look;
        const css = getComputedStyle(el); const out: { ring: string; ratio: number }[] = [];
        const seen = (c: string) => pair(c, el) > 1.001 || pair(c, el.parentElement) > 1.001;
        for (const part of css.boxShadow.split(/,(?![^(]*\))/)) {
          const colour = part.match(/[a-z]+\([^)]*\)/)?.[0];
          if (part.includes('inset') && colour && seen(colour)) out.push({ ring: part.trim(), ratio: pair(colour, el) });
        }
        const offset = parseFloat(css.outlineOffset); const width = parseFloat(css.outlineWidth);
        if (css.outlineStyle !== 'none' && width > 0) {
          const touches = [offset < 0 && pair(css.outlineColor, el), offset + width > 0 && pair(css.outlineColor, el.parentElement), offset === 0 && pair(css.outlineColor, el)].filter((v) => v !== false) as number[];
          out.push({ ring: `outline ${css.outlineStyle} ${width} ${offset} ${css.outlineColor}`, ratio: Math.min(...touches) });
        }
        return out;
      });
      await expect.poll(async () => (await readRings()).length).toBeGreaterThan(0);
      const rings = await readRings();
      expect(rings.filter((r) => r.ratio < 3)).toEqual([]);

      const overlay = () => button.evaluate((el) => {
        // Any see-through layer Astryx lays over the fill has to be clear.
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        return (getComputedStyle(el).backgroundImage.match(/(?:rgba?|color|oklab)\([^)]*\)/g) ?? []).filter((c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return ctx.getImageData(0, 0, 1, 1).data[3] > 0; });
      });
      await button.hover();
      await expect(button).toHaveCSS('background-color', 'rgb(5, 73, 44)');
      expect(await overlay()).toEqual([]);
      await page.mouse.down();
      await expect(button).toHaveCSS('background-color', 'rgb(4, 58, 35)');
      expect(await overlay()).toEqual([]);
      await page.mouse.move(0, 0);
      await page.mouse.up();
    });
  });
}

for (const theme of THEMES) {
  const look = LOOK[theme];

  test(`${theme}: the page, its words and the Astryx parts share the picked colours`, async ({ page }) => {
    await installBaselineWorld(page);
    await open(page, 'overview', theme);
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
}

test('the side menu is dark, its words readable and the current page marked, in light and dark', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'network');
  await page.evaluate(MEASURE);
  const rail = page.locator('.frame-rail');
  const closed = rail.locator('.menu-group-heading[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
  const current = rail.locator('.menu-page[aria-current="page"]');
  const other = rail.locator('.menu-page:not([aria-current])').first();
  await inBothThemes(page, async () => {
    await expect(rail).toHaveCSS('background-color', 'rgb(11, 25, 21)');
    await expect(current).toHaveCSS('background-color', 'rgb(26, 48, 39)');
    await expect(current).toHaveCSS('color', 'rgb(255, 255, 255)');
    expect(await current.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe('rgb(95, 237, 131)');
    const words = await rail.evaluate((el) => (window as any).__look.words(el));
    expect(words.length).toBeGreaterThan(2);
    expect(words.filter((w: any) => w.ratio < 4.5)).toEqual([]);
    await other.hover();
    await expect(other).toHaveCSS('background-color', 'rgb(26, 48, 39)');
    await page.keyboard.press('Tab');
    for (const el of [other, current, rail.locator('.menu-group-heading').first()]) {
      await el.focus();
      await expect(el).toHaveCSS('outline-style', 'solid');
      expect(await el.evaluate((n) => (window as any).__look.pair(getComputedStyle(n).outlineColor, n))).toBeGreaterThanOrEqual(3);
    }
    await page.mouse.move(700, 600);
  });
});

test('the main button is the green fill, and focus shows on and off it, in light and dark', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page, 'automate?job=ip&step=1');
  await page.evaluate(MEASURE);
  await expect(page.locator('.wizard-primary:visible')).toHaveCount(1);
  await page.evaluate(() => {
    const make = (id: string, cls: string) => { const b = document.createElement('button'); b.id = id; b.className = cls; b.textContent = 'Go'; document.querySelector('main')!.append(b); };
    make('main-proof', 'wizard-primary');
    make('focus-proof', 'bg-accent border border-accent text-on-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset');
  });
  const field = page.locator('.wizard input:visible, .wizard select:visible, .wizard button:visible').first();
  await inBothThemes(page, async () => {
    const colours = await page.evaluate(() => ['main-proof', 'focus-proof'].map((id) => { const css = getComputedStyle(document.getElementById(id)!); return [css.backgroundColor, css.color, css.borderTopColor]; }));
    for (const [bg, fg] of colours) expect([bg, fg]).toEqual([FILL, 'rgb(255, 255, 255)']);
    expect(colours[1][2]).toBe(FILL);
    await page.keyboard.press('Tab');
    await page.locator('#focus-proof').focus();
    // The ring sits inside the green button, so it is the button's own word colour.
    await expect(page.locator('#focus-proof')).toHaveCSS('outline', 'rgb(255, 255, 255) solid 2px');
    await field.focus();
    const ring = await field.evaluate((el) => (window as any).__look.pair(getComputedStyle(el).outlineColor, el.parentElement!));
    expect(ring).toBeGreaterThanOrEqual(3);
  });
});

test('a switch that is on shows against the page, and its knob against the track, in light and dark', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page, 'overview');
  await page.evaluate(MEASURE);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
  await expect(sheet.getByRole('switch', { name: 'Demo', exact: true })).toBeChecked();
  await expect(sheet.locator('[data-group-switches] .astryx-switch')).toHaveCount(3);
  const track = sheet.locator('[data-group-switches] .astryx-switch').last();
  await inBothThemes(page, async (theme) => {
    await expect(track).toHaveCSS('background-color', LOOK[theme].mark);
    const seen = await track.evaluate((el) => {
      const { pair } = (window as any).__look;
      const knob = [...el.querySelectorAll('*')].map((n) => getComputedStyle(n).backgroundColor).find((c) => c !== 'rgba(0, 0, 0, 0)')!;
      return { track: pair(getComputedStyle(el).backgroundColor, el.parentElement), knob: pair(knob, el) };
    });
    expect(seen.track).toBeGreaterThanOrEqual(3);
    expect(seen.knob).toBeGreaterThanOrEqual(3);
  });
});

test('every word on the main pages reaches 4.5 to 1, in light and dark', async ({ page }) => {
  test.setTimeout(150_000);
  await installBaselineWorld(page);
  const failures: string[] = [];
  for (const hash of ['overview', 'daily', 'network', 'dns', 'assets', 'security', 'incidents', 'audit', 'best-practices', 'automate', 'lists', 'demo-data']) {
    // A page of its own each time, so no word is measured on the page before.
    await page.goto('about:blank');
    await open(page, hash);
    await expect(page.locator('main .animate-pulse')).toHaveCount(0, { timeout: 15_000 });
    await page.evaluate(MEASURE);
    await inBothThemes(page, async (theme) => {
      const words = await page.locator('body').evaluate((el) => (window as any).__look.words(el));
      expect(words.length, hash).toBeGreaterThan(2);
      for (const w of words) if (w.ratio < w.need) failures.push(`${theme} ${hash}: ${w.key} ${w.ratio.toFixed(2)} "${w.text}" .${w.cls}`);
    });
  }
  expect(failures).toEqual([]);
});
