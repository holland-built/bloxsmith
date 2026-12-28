import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The chart styling lives in JS style objects, not utility classes, so
// ui/src/lib/typeScale.test.js and radiusRoles.test.js are both blind to it —
// index.css named it as outstanding for exactly that reason. This spec is the
// gate those two cannot be.
//
// It checks the RESOLVED value in the browser rather than the source text,
// which is the whole point: `fontSize: 'var(--text-note)'` is only a fix if the
// browser actually resolves it there. Recharts spreads a `tick` object onto an
// SVG <text>, and var() in an SVG presentation attribute is not something to
// take on trust — asserting the computed px is what makes it a fact. Reading
// the tokens through getComputedStyle in JS was the alternative and it is worse:
// on a cold load that runs before the stylesheet applies and bakes in an empty
// string, which is Codex's finding 4 on this change.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

const HOVER_SETTLE_MS = 70;
const CHART_READY_MS = 20_000;

// One chart per chart COMPONENT, which is what this spec is really about:
// columns over time, plain columns and the up and down pair.
const AXIS_CHARTS = [
  { tab: 'overview', panel: 'dns-hero', component: 'time columns' },
  { tab: 'dns', panel: 'dns-query-volume-7d', component: 'time columns' },
  { tab: 'security', panel: 'security-threat-feed-activity', component: 'up and down' },
];

async function chartBox(page: import('@playwright/test').Page, panel: string) {
  const wrapper = page.locator(`[data-panel-id="${panel}"] .recharts-surface`).first();
  await expect(wrapper).toBeVisible({ timeout: CHART_READY_MS });
  // The chart replaces its first SVG after measuring the available width.
  await expect(async () => {
    await wrapper.scrollIntoViewIfNeeded({ timeout: 1500 });
    await expect(wrapper.locator('text.recharts-cartesian-axis-tick-value').first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: CHART_READY_MS });
  const box = await wrapper.boundingBox();
  expect(box, `panel "${panel}" has a recharts surface with no box`).toBeTruthy();
  return box!;
}

test('every chart axis tick paints at the chart label token, not a hand-written size', async ({ page }) => {
  const wrong: string[] = [];
  for (const c of AXIS_CHARTS) {
    await page.goto(`/#${c.tab}`);
    if (c.tab === 'dns') await page.getByRole('tab', { name: /^Traffic/ }).click();
    if (c.tab === 'security') await page.getByRole('tab', { name: /^Threats/ }).click();
    await expect(page.locator('h1').first()).toBeVisible();
    await chartBox(page, c.panel);
    const sizes = await page.evaluate((panel) => {
      const root = document.querySelector(`[data-panel-id="${panel}"]`);
      if (!root) return null;
      const note = getComputedStyle(document.documentElement).getPropertyValue('--chart-label-size').trim();
      const ticks = Array.from(root.querySelectorAll('text.recharts-cartesian-axis-tick-value'));
      return {
        note,
        seen: Array.from(new Set(ticks.map((t) => getComputedStyle(t).fontSize))),
        count: ticks.length,
      };
    }, c.panel);

    if (!sizes || sizes.count === 0) {
      wrong.push(`${c.panel} (${c.component}): no axis ticks found to measure`);
      continue;
    }
    // The picked look prints chart words at 12px. Comparing against the token rather than the literal
    // means moving the token moves this assertion with it.
    if (sizes.seen.length !== 1 || sizes.seen[0] !== sizes.note) {
      wrong.push(
        `${c.panel} (${c.component}): ticks paint at ${sizes.seen.join(', ')}, --chart-label-size is ${sizes.note}`,
      );
    }
  }
  expect(wrong, `Axis ticks off the type scale:\n  ${wrong.join('\n  ')}`).toEqual([]);
});

test('the chart tooltip paints at the note and surface tokens', async ({ page }) => {
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toBeVisible();
  const box = await chartBox(page, 'dns-hero');

  // Sweep for a point that answers, the same reason tests/chart-tooltips.spec.ts
  // does: an area chart only responds near its own line.
  let found: any = null;
  for (const fy of [0.5, 0.28, 0.72]) {
    for (const fx of [0.2, 0.32, 0.44, 0.5, 0.56, 0.68, 0.8]) {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(HOVER_SETTLE_MS);
      found = await page.evaluate(() => {
        const tip = document.querySelector('.recharts-tooltip-wrapper > div');
        if (!tip) return null;
        const cs = getComputedStyle(tip);
        const rootCs = getComputedStyle(document.documentElement);
        const swatch = tip.querySelector('i');
        return {
          fontSize: cs.fontSize,
          borderRadius: cs.borderTopLeftRadius,
          note: rootCs.getPropertyValue('--text-note').trim(),
          surface: rootCs.getPropertyValue('--radius-surface').trim(),
          mark: rootCs.getPropertyValue('--radius-mark').trim(),
          background: cs.backgroundColor,
          border: cs.borderTopColor,
          shadow: cs.boxShadow,
          expectedShadow: rootCs.getPropertyValue('--shadow-chart-tooltip').trim(),
          swatchRadius: swatch ? getComputedStyle(swatch).borderTopLeftRadius : null,
        };
      });
      if (found) break;
    }
    if (found) break;
  }

  expect(found, 'swept the DNS Query Rate chart and no tooltip ever appeared').toBeTruthy();
  // An unresolved var() computes to the initial value — 'normal'/'0px', never
  // the token — so these comparisons catch a var() that did not resolve as
  // surely as they catch a hand-written number.
  expect(found.shadow).not.toBe('none');
  expect(found.shadow.split(/,(?![^()]*\))/)).toHaveLength(1);
  expect(found.fontSize, 'tooltip text is not --text-note').toBe(found.note);
  expect(found.borderRadius, 'tooltip corner is not --radius-surface').toBe(found.surface);
  if (found.swatchRadius !== null) {
    expect(found.swatchRadius, 'legend swatch corner is not --radius-mark').toBe(found.mark);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: the picked row of the list keeps its words readable`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.goto('/#security');
    // The opened row: its risk word and its name stay readable on its colour.
    await page.getByLabel('Filter requests').fill('bad.baseline.example');
    await page.locator('[data-sec-list] tr[data-list-row] button').click();
    const row = page.locator('[data-sec-list] tr[data-list-row][aria-current]');
    await expect(row).toHaveCount(1);
    const found = await row.evaluate((el) => {
      const rgb = (c: string) => { const x = document.createElement('canvas').getContext('2d')!; x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
      const light = ([r, g, b]: number[]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const behind = (n: Element): number[] => { const c = rgb(getComputedStyle(n).backgroundColor); return c[3] === 255 || !n.parentElement ? c : behind(n.parentElement); };
      const words = [...el.querySelectorAll('*')].filter((n) => [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent!.trim()) && n.getClientRects().length);
      return { bg: getComputedStyle(el).backgroundColor, words: words.map((n) => { const [a, b] = [light(rgb(getComputedStyle(n).color)), light(behind(n))]; return { text: n.textContent, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }; }) };
    });
    expect(found.bg).not.toBe('rgba(0, 0, 0, 0)');
    expect(found.words.length).toBeGreaterThan(2);
    expect(found.words.filter((w) => w.ratio < 4.5)).toEqual([]);
  });
}

for (const [theme, count, patterned] of [['light', 4, false], ['light', 5, true], ['dark', 6, false], ['dark', 7, true], ['light', 10, true]] as const) {
  test(`${theme}: ${count} categories use the ordered palette and readable shapes`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await page.route('**/api/chart?*', r => r.fulfill({ json: { status: 'ok', rows: Array.from({ length: count }, (_, i) => ({ 'DnsActivityV1.query_type': `Type ${i}`, 'DnsActivityV1.total_query_count': i === 0 ? 96 : 1 })) } }));
    await page.goto('/#chart?count=dns&split=qtype&window=7d&over=none&top=10');
    const chart = page.locator('[data-chart-result]');
    const expected = Math.min(count, 8);
    await expect(chart.locator('.recharts-pie-sector')).toHaveCount(expected);
    await expect(chart.locator('.chart-legend > span')).toHaveCount(expected);
    await expect(chart.locator('.chart-legend svg')).toHaveCount(patterned ? expected : 0);
    await expect(chart.locator('.recharts-pie-label-text')).toHaveCount(0);
    const colors = await chart.locator('.recharts-pie-sector path').evaluateAll(els => els.map(el => [el.getAttribute('fill')!, getComputedStyle(el).fill]));
    if (patterned) {
      expect(new Set(colors.map(c => c[0])).size).toBe(expected);
      expect(colors.every(c => c[0].startsWith('url(#'))).toBe(true);
      const shapes = await chart.locator('pattern path').evaluateAll(els => els.map(el => el.getAttribute('d')));
      expect(new Set(shapes).size).toBe(expected);
    } else {
      const expectedColors = await page.evaluate(n => Array.from({ length: n }, (_, i) => {
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = `var(--color-series-${i + 1})`;
        const painted = getComputedStyle(probe).color;
        probe.remove();
        return painted;
      }), count);
      expect(new Set(expectedColors).size).toBe(count);
      expect(colors.map(c => c[1])).toEqual(expectedColors);
    }
    if (count > 8) await expect(chart.locator('.chart-legend')).toContainText('Other');
    await page.screenshot({ path: `mockups/al-shared/donut-${theme}-${count}.png`, fullPage: true });
  });
}

// Exercise the panels with their sections already open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
  });
});
