import { tooltipFor } from './tooltip-helpers';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The keyboard, colour and reading audit of 2026-11-23. Every /api/ response is
// faked, so nothing here reaches a tenant.

const focusedIs = (page: Page, selector: string) =>
  page.evaluate((s) => !!document.activeElement?.matches(s), selector);

async function open(page: Page, hash: string, ready = 'main h1') {
  await installBaselineWorld(page);
  await page.addInitScript(() => localStorage.setItem('bloxsmith.nav.open', JSON.stringify(['overview', 'investigate', 'make-a-change', 'history', 'demos', 'reports'])));
  await page.goto(`/#${hash}`);
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 20_000 });
}

// WCAG contrast of two computed colours, the foreground laid over the background.
const contrastOf = (page: Page, fg: string, bg: string) =>
  page.evaluate(([f, b]) => {
    const paint = (value: string, under?: number[]) => {
      const c = document.createElement('canvas').getContext('2d')!;
      if (under) { c.fillStyle = `rgb(${under.join(',')})`; c.fillRect(0, 0, 1, 1); }
      c.fillStyle = value;
      c.fillRect(0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb: number[]) => {
      const [r, g, b2] = rgb.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
    };
    const back = paint(b);
    const [hi, lo] = [lum(paint(f, back)), lum(back)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }, [fg, bg]);

const token = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
}

test.describe('side menu', () => {
  for (const [name, use] of [
    ['with a mouse', { viewport: { width: 1440, height: 900 } }],
    ['on a touch screen', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }],
  ] as const) {
    test.describe(name, () => {
      test.use(use);

      test('Shift+Tab from the page top reaches the foot of the menu, then the last link of an open group, and Tab returns', async ({ page }) => {
        await open(page, 'overview');
        const last = page.locator('.frame-rail .menu-page').last();
        await expect(last).toHaveCount(1);
        await page.locator('.frame-top').locator('a:visible,button:visible,input:visible').first().focus();
        for (const name of ['Open Settings', 'Help for this page']) {
          await page.keyboard.press('Shift+Tab');
          await expect(page.locator('.frame-rail').getByRole('button', { name, exact: true })).toBeFocused();
        }
        await page.keyboard.press('Shift+Tab');
        await expect(last).toBeFocused();
        for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
        expect(await focusedIs(page, '.frame-top *')).toBe(true);
      });
    });
  }
});

test.describe('tips', () => {
  for (const width of [320, 390, 1440]) {
    test(`no tip crosses a screen edge at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const hash of ['overview', 'daily', 'audit']) {
        await open(page, hash, '.ov-tipwrap, .dy-tipwrap');
        await page.keyboard.press('Tab');
        const bad: string[] = [];
        // The layout width, not the window: a vertical scrollbar takes its share.
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        for (const wrap of await page.locator('.ov-tipwrap, .dy-tipwrap').all()) {
          const tip = await tooltipFor(page, wrap);
          await wrap.focus();
          await expect(tip).toBeVisible();
          const r = (await tip.boundingBox())!;
          if (r.x < 0 || r.x + r.width > clientWidth) bad.push(`${Math.round(r.x)}..${Math.round(r.x + r.width)} ${(await tip.textContent())?.slice(0, 30)}`);
        }
        expect(bad, hash).toEqual([]);
      }
    });
  }

  test('the pointer can move from the word onto its tip without the tip closing', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, 'overview', '.ov-tipwrap.ov-day');
    // The charts above change height as their data arrives, so let the page
    // settle: measuring while it moves points the mouse at the wrong place.
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-panel-id="dns-hero"] .recharts-bar-rectangle').first()).toBeAttached();
    const day = page.locator('.ov-tipwrap.ov-day').first();
    await day.scrollIntoViewIfNeeded();
    await day.hover();
    const tip = await tooltipFor(page, day);
    await expect(tip).toBeVisible();
    await expect(async () => {
      const before = await tip.boundingBox();
      await page.waitForTimeout(150);
      expect(await tip.boundingBox()).toEqual(before);
    }).toPass();
    const t = (await tip.boundingBox())!;
    const d = (await day.boundingBox())!;
    // Across the gap between them, on whichever side the tip opened.
    await page.mouse.move(d.x + d.width / 2, t.y > d.y ? d.y + d.height + 4 : d.y - 4, { steps: 3 });
    await expect(tip).toBeVisible();
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 3 });
    await expect(tip).toBeVisible();
  });
});

test.describe('200% zoom', () => {
  test.use({ viewport: { width: 720, height: 450 } });
  for (const hash of ['network', 'dns', 'assets', 'infra', 'security', 'incidents']) {
    test(`no Tab stop on ${hash} is fully covered by a sticky header`, async ({ page }) => {
      await open(page, hash);
      await page.locator('main').focus();
      const covered: string[] = [];
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const hit = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body || !el.closest('main')) return null;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return null;
          const xs = [r.left + 1, r.left + r.width / 2, r.right - 1];
          const ys = [r.top + 1, r.top + r.height / 2, r.bottom - 1];
          let seen = false;
          for (const x of xs) for (const y of ys) {
            const at = document.elementFromPoint(x, y);
            if (at && (el === at || el.contains(at) || at.contains(el))) seen = true;
          }
          return seen ? '' : `${el.tagName} ${(el.getAttribute('aria-label') || el.textContent || '').slice(0, 30)}`;
        });
        if (hit) covered.push(hit);
      }
      expect(covered).toEqual([]);
    });
  }
});

test.describe('Ask', () => {
  test('the question box shows the focus ring from the keyboard', async ({ page }) => {
    await open(page, 'ai');
    const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
    await box.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(box).toBeFocused();
    const shadow = await box.locator('..').evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).not.toBe('none');
    await expect(box).toHaveAttribute('placeholder', 'Ask a question or describe a job');
  });

  test('Ask stays inside its card at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, 'ai');
    const button = page.getByRole('button', { name: 'Ask', exact: true });
    const card = button.locator('xpath=ancestor::*[@data-panel-id or contains(@class,"rounded-surface")][1]');
    const b = (await button.boundingBox())!;
    const c = (await card.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width);
  });

  test('a failed lookup is announced', async ({ page }) => {
    await page.route('**/api/threat-lookup*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"lookup failed"}' }));
    await page.goto('/#dossier?q=bad.example');
    await expect(page.getByRole('alert').filter({ hasText: 'lookup failed' })).toBeVisible({ timeout: 15_000 });
  });
});

test('a warning day differs from a critical day by more than colour', async ({ page }) => {
  await open(page, 'overview', '.ov-tipwrap.ov-day');
  await page.evaluate(() => {
    const host = document.querySelector('.ov-strip')!;
    host.insertAdjacentHTML('beforeend', '<span id="w" class="ov-day warn"></span><span id="c" class="ov-day crit"></span>');
  });
  const image = (id: string) => page.locator(id).evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(await image('#w')).toContain('gradient');
  expect(await image('#c')).toBe('none');
});

test('a day tile with an open problem names its severity first', async ({ page }) => {
  await open(page, 'overview', '.ov-tipwrap.ov-day');
  const days = page.locator('.ov-strip :is(.ov-day.crit, .ov-day.warn)');
  expect(await days.count()).toBeGreaterThan(0);
  for (const day of await days.all()) await expect(day).toHaveAccessibleDescription(/^(Review|Needs action)\b/);
});

test('status and severity colours read at 4.5:1 in both themes', async ({ page }) => {
  await open(page, 'overview');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    const pairs: [string, string][] = [
      ['--color-sev-high', '--color-card'],
      ['--color-sev-high', '--color-bg'],
      ['--color-muted', '--color-card'],
      ['--color-link', '--color-card'],
      ['--pill-crit-fg', '--pill-crit-bg'],
      ['--pill-warn-fg', '--pill-warn-bg'],
      ['--pill-neutral-fg', '--pill-neutral-bg'],
      ['--color-on-crit', '--color-crit'],
    ];
    for (const [fg, bg] of pairs) {
      const ratio = await contrastOf(page, await token(page, fg), await token(page, bg));
      expect(ratio, `${theme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('the Best Practices critical mark uses the on-critical text colour', async ({ page }) => {
  await open(page, 'best-practices');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<span id="ring" class="bp-ring crit">!</span>'));
  const ring = await page.locator('#ring').evaluate((el) => getComputedStyle(el).color);
  const onCrit = await page.evaluate(() => {
    const p = document.createElement('i');
    p.style.color = 'var(--color-on-crit)';
    document.body.append(p);
    return getComputedStyle(p).color;
  });
  expect(ring).toBe(onCrit);
});

test('links are underlined in the light theme too', async ({ page }) => {
  await open(page, 'overview');
  await setTheme(page, 'light');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<a id="l" class="text-link" href="#overview">x</a>'));
  expect(await page.locator('#l').evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('underline');
});

test('Security: the events panel is by hour, with plain totals and no colour key', async ({ page }) => {
  await open(page, 'security');
  const card = page.locator('[data-panel-id="security-threat-events"]');
  await expect(card.getByRole('heading', { name: 'Threat Events by hour' })).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText('High', { exact: false }).first()).toBeVisible();
  await expect(card.locator('i.rounded-mark')).toHaveCount(0);
});

test('Security: Threat Feed Activity prints its two totals, with their colours, above the chart', async ({ page }) => {
  await open(page, 'security');
  const card = page.locator('[data-panel-id="security-threat-feed-activity"]');
  await expect(card.getByText('Last 7 days', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(card.locator('.chart-totals i')).toHaveCount(2);
  await expect(card.locator('.chart-totals')).toHaveText('120 blocked0 allowed');
  const legend = await card.locator('.chart-totals').boundingBox();
  const chart = await card.locator('.recharts-surface').boundingBox();
  expect(legend!.y + legend!.height).toBeLessThanOrEqual(chart!.y);
});

// The picked wizard shows its selection with a checked radio as well as colour.
test('Make a change: the chosen job has a checked radio and advances to Where', async ({ page }) => {
  await open(page, 'automate');
  const job = page.getByRole('radio', { name: 'Add a DNS record', exact: true });
  // A pick moves straight on to the Where step.
  await job.click();
  await expect(page.getByRole('heading', { name: 'Where', exact: true })).toBeFocused();
  await expect(page.locator('.wizard-bar [aria-current="step"]')).toContainText('Where');
  // Going back shows the choice as a checked radio, and only that one.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Add a DNS record', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Reserve an IP', exact: true })).not.toBeChecked();
});

test('Assets: sorting keeps keyboard focus on the column heading', async ({ page }) => {
  await open(page, 'assets', 'table');
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/csp/assets*', async (route) => { await held; await route.fallback(); });
  const head = page.getByRole('columnheader', { name: /Name/ }).first();
  const sorter = head.locator('button').first();
  const target = (await sorter.count()) ? sorter : head;
  await target.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('main table').first()).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest('th'))).toBe(true);
  release();
});

test('Assets: sorting back to the first order before it loads keeps focus', async ({ page }) => {
  await open(page, 'assets', 'table');
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/csp/assets*', async (route) => { await held; await route.fallback(); });
  const head = page.getByRole('columnheader', { name: /Last seen/i }).first();
  const sorter = head.locator('button').first();
  await sorter.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('main table').first()).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest('th'))).toBe(true);
  release();
});

test('Assets: opening a row moves focus to its detail', async ({ page }) => {
  await open(page, 'assets', 'table');
  await page.getByRole('row', { name: /baseline-asset-a/ }).getByRole('button').first().focus();
  await page.keyboard.press('Enter');
  const detail = page.locator('[data-panel-id="assets-detail"]');
  await expect(detail).toBeVisible();
  await expect.poll(() => detail.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Enter');
  await expect(detail).toHaveCount(0);
  expect(await page.evaluate(() => !!document.activeElement?.closest('table'))).toBe(true);
});

test('Incidents: each acknowledge box names its item', async ({ page }) => {
  await open(page, 'incidents');
  await expect(page.getByRole('checkbox', { name: 'Mark baseline-net-c as seen' })).toBeVisible({ timeout: 20_000 });
});

test('Skip to content is the first Tab stop and moves focus to the page', async ({ page }) => {
  await open(page, 'overview');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  const skip = page.getByRole('button', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  const hash = await page.evaluate(() => location.hash);
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  expect(await page.evaluate(() => location.hash)).toBe(hash);
});
