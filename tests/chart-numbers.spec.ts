import { openOverviewDetails } from './overview-details';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures';
import { installSecurityHours, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import type { Locator, Page } from '@playwright/test';

// Every chart must draw the numbers it drew before the approved chart list
// (ui/src/charts/chartList.js) took over its looks. chart-numbers.json was
// recorded from master at dc0e5be6, before that change, with the fixed sample
// data in tests/page-fixtures.ts and the rows below. It is the record, so a
// change here means a chart now says a different number: never re-record it to
// make this file pass. RECORD=1 exists only to add a new chart.
// 2026-12-12, the big columns: names were reworded by hand ("9 AM", "Under 70%
// full") and the host states lead with Not online. Every number stayed, except
// Camera's 0.04, which the old chart rounded to a false 0.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const FILE = path.join(__dirname, 'chart-numbers.json');
const RECORD = process.env.RECORD_CHART_NUMBERS === '1';
const saved: Record<string, string[]> = (() => { try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return {}; } })();

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/ so far/g, '').trim();

/** What each point says when it is pointed at: the name and the number, in drawing order. */
async function spoken(page: Page, root: Locator): Promise<string[]> {
  await expect(root.locator('svg.recharts-surface[role="application"], .chart-split-item, .chart-sideways-row').first()).toBeVisible({ timeout: 20_000 });
  // State bars and sideways bars are page text: what they print is what they say.
  const parts = root.locator('.chart-split-item');
  if (await parts.count()) return parts.evaluateAll((els) => els.map((el) => `${el.children[1].textContent} ${el.children[0].textContent}`));
  const bars = root.locator('.chart-sideways-row');
  if (await bars.count()) return (await bars.evaluateAll((els) => els.map((el) => (el.getAttribute('aria-label') ?? '').replace(': ', ' ')))).map(clean);
  const svg = root.locator('svg.recharts-surface[role="application"]').first();
  await expect(svg).toBeVisible({ timeout: 20_000 });
  await svg.scrollIntoViewIfNeeded();
  const tip = root.locator('.recharts-tooltip-wrapper > div').first();
  const out: string[] = [];
  const slices = root.locator('.recharts-pie-sector');
  if (await slices.count()) {
    for (let i = 0; i < await slices.count(); i++) {
      // The middle of the slice's own outline, because a ring's box centre is its hole.
      const at = await slices.nth(i).locator('path').first().evaluate((el) => {
        const p = el as SVGPathElement; const m = p.getScreenCTM()!; const r = p.ownerSVGElement!.getBoundingClientRect();
        const cx = r.left + r.width / 2; const cy = r.top + r.height / 2; const len = p.getTotalLength();
        const pts = Array.from({ length: 400 }, (_, k) => p.getPointAtLength((len * k) / 400)).map((q) => new DOMPoint(q.x, q.y).matrixTransform(m));
        const far = Math.max(...pts.map((q) => Math.hypot(q.x - cx, q.y - cy)));
        const rim = pts.filter((q) => Math.hypot(q.x - cx, q.y - cy) > far - 1);
        const mid = rim[Math.floor(rim.length / 2)]; const d = Math.hypot(mid.x - cx, mid.y - cy); const k = (d - 8) / d;
        return { x: cx + (mid.x - cx) * k, y: cy + (mid.y - cy) * k };
      });
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(80);
      out.push(clean(await tip.innerText()));
    }
    await page.mouse.move(0, 0);
    return out;
  }
  await svg.focus();
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(50);
    const text = clean((await tip.count()) ? await tip.innerText() : '');
    if (i > 0 && text === out[out.length - 1]) break;
    out.push(text);
    await page.keyboard.press('ArrowRight');
  }
  return out;
}

async function same(name: string, got: string[]) {
  expect(got.length, `${name} said nothing`).toBeGreaterThan(0);
  expect(got.every((t) => /\d/.test(t)), `${name}: a point with no number: ${JSON.stringify(got)}`).toBe(true);
  if (RECORD) { saved[name] = got; writeFileSync(FILE, `${JSON.stringify(saved, null, 1)}\n`); return; }
  expect(got).toEqual(saved[name]);
}

const PANELS = [
  ['overview', 'dns-hero'], ['network', 'network-utilization-distribution'], ['dns', 'dns-query-rate'],
  ['dns', 'dns-query-volume-7d'], ['security', 'security-threat-events'], ['security', 'security-threat-feed-activity'],
  ['infra', 'infra-host-status'], ['incidents', 'incidents-action-volume'],
];
for (const [tab, panel] of PANELS) {
  test(`${panel} draws the recorded numbers`, async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await installBaselineWorld(page);
    if (panel === 'security-threat-events') await installSecurityHours(page);
    await page.goto(`/#${tab}`);
    if (tab === 'incidents') await openOverviewDetails(page);
    if (tab === 'dns') await page.getByRole('tab', { name: /^Traffic/ }).click();
    if (tab === 'network') await page.getByRole('tab', { name: /^IP spaces/ }).click();
    if (tab === 'infra') await page.getByRole('tab', { name: /^Health/ }).click();
    if (tab === 'security') await page.getByRole('tab', { name: /^Threats/ }).click();
    await same(panel, await spoken(page, page.locator(`[data-panel-id="${panel}"]`)));
  });
}

const C = 'DnsActivityV1.total_query_count';
const devices = [['Laptop', 48211.26], ['Router', 1200], ['Printer', 37], ['Camera', 0.04]].map(([n, v], i) => ({ 'DnsActivityV1.device_name': n, 'DnsActivityV1.device_ip': `10.0.0.${i}`, [C]: String(v) }));
const kinds = Array.from({ length: 10 }, (_, i) => ({ 'DnsActivityV1.query_type': `Type ${i}`, [C]: String(1000 - i * 90) }));
const daily = [5, 0, 12, 400].map((v, i) => ({ 'DnsActivityV1.timestamp.day': `2026-10-2${i}T00:00:00.000`, [C]: String(v) }));
const hits = [[41, 3], [0, 9], [120, 44]].flatMap(([b, a], i) => [['Block', b], ['Allow', a]].map(([act, v]) => ({ 'PortunusAggThreat_ch.timestamp.day': `2026-10-2${i}T00:00:00.000`, 'PortunusAggThreat_ch.action': act, 'PortunusAggThreat_ch.requests': String(v) })));
const BUILT: [string, string, unknown[]][] = [
  ['builder bars', 'count=dns&split=device&window=7d&over=none&top=10', devices],
  ['builder sideways bars', 'count=dns&split=device&window=7d&over=none&top=10&show=sideways', devices],
  ['builder doughnut', 'count=dns&split=qtype&window=7d&over=none&top=10&show=donut', kinds],
  ['builder area', 'count=dns&split=none&window=7d&over=day', daily],
  ['builder line', 'count=dns&split=none&window=7d&over=day&show=line', daily],
  ['builder bars over time', 'count=dns&split=none&window=7d&over=day&show=bar', daily],
  ['builder stacked', 'count=threats&split=action&window=7d&over=day', hits],
  ['builder stacked sideways', 'count=threats&split=action&window=7d&over=day&show=sideways', hits],
  ['builder stacked lines', 'count=threats&split=action&window=7d&over=day&show=line', hits],
];
for (const [name, picks, rows] of BUILT) {
  test(`${name} draws the recorded numbers`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.route('**/api/chart?*', (r) => r.fulfill({ json: { status: 'ok', rows, query: {} } }));
    await page.goto(`/#chart?${picks}`);
    await same(name, await spoken(page, page.locator('[data-chart-result]')));
  });
}

for (const [name, rows] of [['any data', [['ws-014.lab', '48211'], ['ws-020.lab', '1200']]], ['any data, long names', [['telemetry-ingest.us-east-1.example.com', '48211'], ['ntp.example.org', '7']]]] as const) {
  test(`${name} draws the recorded numbers`, async ({ page }) => {
    await installBaselineWorld(page);
    const dim = 'DnsActivityV1.device_name';
    await page.route('**/api/chart/cubes', (r) => r.fulfill({ json: { status: 'ok', cubes: [{ name: 'DnsActivityV1', title: 'DNS Activity' }] } }));
    await page.route('**/api/chart/fields?*', (r) => r.fulfill({ json: { status: 'ok', cube: { name: 'DnsActivityV1', title: 'DNS Activity', measures: [{ name: C, title: 'Total Query Count', type: 'number' }], dimensions: [{ name: dim, title: 'Device Name', type: 'string' }] } } }));
    await page.route('**/api/chart/any?*', (r) => r.fulfill({ json: { status: 'ok', query: {}, rows: new URL(r.request().url()).searchParams.get('split') ? rows.map(([n, v]) => ({ [dim]: n, [C]: v })) : [{ [C]: '50123' }] } }));
    await page.goto('/#chart');
    await page.getByRole('button', { name: 'Chart other Infoblox data' }).click();
    await pickOption(page.getByLabel('Data', { exact: true }), { label: 'DNS Activity' });
    await pickOption(page.getByLabel('Split by'), { label: 'Device Name' });
    await same(name, await spoken(page, page.locator('[data-chart-result]')));
  });
}

// Exercise the panels with their sections already open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
  });
});
