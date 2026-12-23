import { test, expect, openSettings } from './fixtures';
import { HEALTH_REPORT, installBaselineWorld } from './page-fixtures';
import type { Locator, Page, Route } from '@playwright/test';
import { stubBlockCheck } from './block-helpers';
import { inBothThemes } from './theme-helpers';

// The picked look's colours, read back from the running app: the page, the marked
// tab, the one near-black button, focus, and every word on the main pages.
// The source tokens are pinned in ui/src/lib/colourRoles.test.js; this file
// proves what a person sees, on the app's own parts and on Astryx's.
const LOOK = {
  light: { page: 'rgb(255, 255, 255)', ink: 'rgb(40, 42, 48)', link: 'rgb(23, 86, 173)', picked: 'rgb(225, 243, 235)', mark: 'rgb(16, 88, 62)', fill: 'rgb(24, 29, 38)', words: 'rgb(255, 255, 255)', hover: 'rgb(51, 58, 71)', press: 'rgb(11, 14, 19)' },
  dark: { page: 'rgb(5, 6, 7)', ink: 'rgb(252, 252, 253)', link: 'rgb(158, 190, 234)', picked: 'rgb(33, 49, 47)', mark: 'rgb(168, 231, 203)', fill: 'rgb(226, 227, 229)', words: 'rgb(19, 20, 22)', hover: 'rgb(201, 203, 207)', press: 'rgb(180, 183, 188)' },
} as const;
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
    const measured = [];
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
      measured.push({ key, ratio: ratio(fg, bg), need: large ? 3 : 4.5, text: el.textContent.trim().slice(0, 40), cls: String(el.className).slice(0, 60) });
    }
    return measured.sort((a, b) => a.ratio - b.ratio);
  };
  const pair = (colour, el) => ratio(over(rgba(colour), behind(el)), behind(el));
  return { words, pair };
})();`;

const json = (route: Route, body: unknown) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

// The app's own filled buttons, each opened the way a person reaches it.
const FILLED: Record<string, (page: Page) => Promise<Locator>> = {
  'Restore it': async (page) => {
    const tenant = 'look-test/-';
    await page.route('**/api/views**', (r) => json(r, { views: [] }));
    await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant, writable: true, require_ref: false }));
    await page.route('**/api/desk/runs', (r) => json(r, { tenant, runs: [{ id: 'gone', source: 'delete', tenant, status: 'built', created: '2026-12-09T14:02:00Z',
      objects: [{ kind: 'dns_record', id: 'dns/record/old', label: 'app1.example.com', state: 'removed', has_copy: true }] }] }));
    await page.route('**/api/made/restore', (r) => json(r, { ok: true, dry_run: true, confirm: 'code', label: 'app1.example.com', not_restored: [],
      would_create: { type: 'A', rdata: { address: '10.1.2.3' }, ttl: 300, zone: 'dns/auth_zone/example.com' } }));
    await open(page, 'made?show=deleted');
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
  'Automation New': async (page) => { await open(page, 'made'); return page.locator('.new-button'); },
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
  test(`${name} has a clear keyboard ring and the shared hover and pressed fills, in light and dark`, async ({ page }) => {
    await installBaselineWorld(page);
    const button = await reach(page);
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await page.evaluate(MEASURE);
    await inBothThemes(page, async (theme) => {
      await page.mouse.move(0, 0);
      await expect(button).toHaveCSS('background-color', LOOK[theme].fill);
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
      await expect(button).toHaveCSS('background-color', LOOK[theme].hover);
      expect(await overlay()).toEqual([]);
      await page.mouse.down();
      await expect(button).toHaveCSS('background-color', LOOK[theme].press);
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
    await expect(page.locator('.calm-top')).toHaveCSS('background-color', look.page);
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
    expect(painted[0]).toEqual([look.page, look.ink, look.fill, look.link, look.picked, look.mark]);
    expect(painted[1]).toEqual(painted[0]);
  });
}

test('the side menu can be read and the open page is marked, in light and dark', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'network');
  await page.evaluate(MEASURE);
  const look = (el: Locator) => el.evaluate((n) => { const css = getComputedStyle(n); return [css.color, css.backgroundColor, css.fontWeight, css.boxShadow, css.borderBottomColor, getComputedStyle(n, '::after').backgroundColor].join(' '); });
  await inBothThemes(page, async () => {
    for (const [id, row] of [['network', '.calm-side'], ['assets', '.calm-more']]) {
      await page.evaluate((id) => { location.hash = '#' + id; }, id);
      await expect(page.locator(`.calm-side a[href="#${id}"][aria-current="page"]`)).toBeVisible();
      const current = page.locator(`${row} a[aria-current="page"]`);
      const other = page.locator(`${row} a:not([aria-current])`).first();
      await expect(current).toHaveCount(1);
      expect(await look(current), row).not.toBe(await look(other));
      const words = await page.locator(row).evaluate((el) => (window as any).__look.words(el));
      expect(words.length).toBeGreaterThan(0);
      expect(words.filter((w: any) => w.ratio < 4.5)).toEqual([]);
      await page.keyboard.press('Tab');
      for (const el of [other, current]) {
        await el.focus();
        await expect(el).toHaveCSS('outline-style', 'solid');
        expect(await el.evaluate((n) => (window as any).__look.pair(getComputedStyle(n).outlineColor, n))).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

test('the main button is the near-black fill, and focus shows on and off it, in light and dark', async ({ page }) => {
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
  await inBothThemes(page, async (theme) => {
    const { fill, words } = LOOK[theme];
    const colours = await page.evaluate(() => ['main-proof', 'focus-proof'].map((id) => { const css = getComputedStyle(document.getElementById(id)!); return [css.backgroundColor, css.color, css.borderTopColor]; }));
    for (const [bg, fg] of colours) expect([bg, fg]).toEqual([fill, words]);
    expect(colours[1][2]).toBe(fill);
    await page.keyboard.press('Tab');
    await page.locator('#focus-proof').focus();
    // The ring sits inside the filled button, so it is the button's own word colour.
    await expect(page.locator('#focus-proof')).toHaveCSS('outline', `${words} solid 2px`);
    await field.focus();
    const ring = await field.evaluate((el) => (window as any).__look.pair(getComputedStyle(el).outlineColor, el.parentElement!));
    expect(ring).toBeGreaterThanOrEqual(3);
  });
});

test('a tick that is on shows against the page, and its mark against the box, in light and dark', async ({ page }) => {
  await installBaselineWorld(page);
  await open(page, 'overview');
  await page.evaluate(MEASURE);
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Parts', exact: true }).click();
  const ticks = sheet.locator('[data-group-switches]').getByRole('checkbox');
  await expect(ticks).toHaveCount(4);
  await expect(ticks.last()).toBeChecked();
  await inBothThemes(page, async () => {
    // Every colour the box and its mark are drawn in, against what is behind the box.
    const seen = await ticks.last().evaluate((el) => {
      const { pair } = (window as any).__look;
      const css = getComputedStyle(el);
      const native = css.appearance !== 'none' && css.accentColor !== 'auto';
      const box = native ? css.accentColor : [el, ...(el.nextElementSibling ? [el.nextElementSibling] : [])].map((n) => getComputedStyle(n).backgroundColor).find((c) => c !== 'rgba(0, 0, 0, 0)');
      return { box, ratio: box ? pair(box, el.parentElement) : 0 };
    });
    expect(seen.ratio, JSON.stringify(seen)).toBeGreaterThanOrEqual(3);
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
