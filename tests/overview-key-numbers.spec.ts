import type { Locator, Page, Route } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, FIXED_NOW, installBaselineWorld } from './page-fixtures';
import { tooltipFor } from './tooltip-helpers';

// Contract: scratchpad/build/contract.md, the picked Overview strip (A 1, B 1).
// Counts, coverage and failures stay truthful at every width.
test.use({ timezoneId: 'UTC', locale: 'en-US' });
const SLOW = { timeout: 20_000 };
const strip = (page: Page) => page.getByRole('region', { name: 'Key numbers' });
const key = (page: Page, name: string) => strip(page).locator(`[data-key="${name}"]`);
const json = (route: Route, body: unknown) => route.fulfill({ json: body });
const down = (route: Route) => route.fulfill({ status: 503, json: { error: 'unavailable' } });
const health = [
  { name: 'DNS', status: 'crit', meta: '3 stopped · 23/26 up', availability: 'ok' },
  { name: 'DHCP', status: 'crit', meta: '8 stopped · 10/18 up', availability: 'ok' },
  { name: 'Security', status: 'warn', meta: '3 stopped · 32/35 up', availability: 'ok' },
];

async function world(page: Page) {
  await installBaselineWorld(page);
  await page.route('**/api/hub/health*', r => json(r, health));
}

async function notChecked(cell: Locator) {
  await expect(cell).toContainText('Not checked', SLOW);
  await expect(cell).not.toHaveAccessibleName(/\b0(?:\.0)?\b|—|Healthy/);
  await expect(cell.getByText(/^0(?:\.0)?(?:\s|$)/)).toHaveCount(0);
  await expect(cell.locator('.chart-drawing')).toHaveCount(0);
  // A missing number has no share, including a misleading 0%.
  await expect(cell.getByText(/^(?:under )?\d+%$/)).toHaveCount(0);
}

test('the five cells are in order, name their numbers, and open their pages', async ({ page }) => {
  await world(page);
  const cells = [
    ['services', 'Services down', '14', '#infra', 'Servers and services'],
    ['hosts', 'Hosts not online', '1', '#infra?status=offline', 'Servers and services'],
    ['subnets', 'Networks 90% full', '1', '#network?minUtil=90&links=1', 'Networks and DHCP'],
    ['dns', 'DNS queries', '125', '#dns', 'DNS'],
    ['threats', 'Threats blocked', '120', '#security', 'Security events'],
  ];
  await page.goto('/#overview');
  await expect(strip(page).locator('[data-key]')).toHaveCount(5);
  expect(await strip(page).locator('[data-key]').evaluateAll(els => els.map(el => el.getAttribute('data-key')))).toEqual(cells.map(c => c[0]));
  await expect(strip(page).getByRole('link')).toHaveCount(5);
  for (const [id, label, count, href, heading] of cells) {
    await expect(key(page, id)).toHaveRole('link');
    await expect(key(page, id)).toHaveAccessibleName(new RegExp(`${label}.*\\b${count}\\b`), SLOW);
    await expect(key(page, id)).toHaveAttribute('href', href);
    await key(page, id).click();
    await expect(page).toHaveURL(u => u.hash === href);
    await expect(page.locator('main h1').first()).toHaveText(heading);
    await page.goto('/#overview');
  }
});

test('a dead inventory read leaves hosts, subnets and leases not checked', async ({ page }) => {
  await world(page);
  await page.route('**/api/data*', down);
  await page.goto('/#overview');
  await notChecked(key(page, 'hosts'));
  await notChecked(key(page, 'subnets'));
  const leases = page.getByRole('region', { name: 'Also today' }).locator('.br-fact', { hasText: 'DHCP leases' });
  await expect(leases).toContainText('Not checked');
  await expect(leases).not.toContainText('0 active');
});

test('a dead health read never calls services zero or healthy', async ({ page }) => {
  await world(page);
  await page.route('**/api/hub/health*', down);
  await page.goto('/#overview');
  await notChecked(key(page, 'services'));
});

for (const [id, path] of [['dns', 'dns-qps'], ['threats', 'threats']]) {
  test(`a dead ${path} read is Not checked`, async ({ page }) => {
    await world(page);
    await page.route(`**/api/csp/${path}*`, down);
    await page.goto('/#overview');
    await notChecked(key(page, id));
  });
}

test('pending feeds say Loading instead of a zero or a failed check', async ({ page }) => {
  await world(page);
  for (const path of ['**/api/data*', '**/api/hub/health*', '**/api/csp/dns-qps*', '**/api/csp/threats*']) {
    await page.route(path, () => new Promise<void>(() => {}));
  }
  await page.goto('/#overview');
  // A read gives up after 12 s (api.js) and then says "Not checked", rightly. So
  // everything is read in one look, not one wait after another past that point.
  const leases = page.getByRole('region', { name: 'Also today' }).locator('.br-fact', { hasText: 'DHCP leases' });
  await expect(leases).toBeVisible(SLOW);
  const seen = await page.evaluate(() => ({
    keys: [...document.querySelectorAll('[data-key]')].map(el => [el.getAttribute('data-key'), el.textContent, el.querySelectorAll('.chart-drawing').length]),
    leases: [...document.querySelectorAll('.br-fact')].find(el => el.textContent?.includes('DHCP leases'))?.textContent,
  }));
  expect(seen.keys.map(([id]) => id)).toEqual(['services', 'hosts', 'subnets', 'dns', 'threats']);
  for (const [id, text, drawings] of seen.keys) {
    expect(text, `${id}`).toContain('Loading…');
    expect(text, `${id}`).not.toContain('Not checked');
    expect(drawings, `${id}`).toBe(0);
  }
  expect(seen.leases).toContain('Loading…');
});

test('a partly read service list is named beside its counted services', async ({ page }) => {
  await world(page);
  await page.route('**/api/hub/health*', r => json(r, health.map(s => s.name === 'DHCP' ? { ...s, availability: 'partial' } : s)));
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText(/14\s*of 79/, SLOW);
  await expect(key(page, 'services')).toContainText(/partly checked/i);
});

test('an unread service is named and excluded from the total', async ({ page }) => {
  await world(page);
  await page.route('**/api/hub/health*', r => json(r, health.map(s => s.name === 'DHCP' ? { name: 'DHCP', status: 'unknown', availability: 'error', meta: '' } : s)));
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText(/6\s*of 61/, SLOW);
  await expect(key(page, 'services')).toContainText(/DHCP not checked|not checked: DHCP/i);
});

test('the counts and warning marks agree with the Needs action list', async ({ page }) => {
  await world(page);
  // No subnet incident: the list must derive its issue from the same whole-network count.
  await page.route('**/api/incidents*', r => json(r, { incidents: [], signals: [] }));
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText(/14\s*of 79/, SLOW);
  await expect(key(page, 'services')).toContainText('18%');
  for (const [name, up, total] of [['DNS', 23, 26], ['DHCP', 10, 18], ['Security', 32, 35]]) {
    await expect(page.locator(`[data-problem="svc-${name}"]`)).toContainText(`${name} services: ${up} of ${total} up`);
  }
  await expect(key(page, 'services').locator('.br-mark')).toHaveClass(/\bcrit\b/);
  await expect(key(page, 'services')).toContainText('Critical');
  for (const [id, problem, text, tone, word] of [
    ['hosts', 'hosts-offline', '1 of 3 hosts is not online', 'crit', 'Critical'],
    ['subnets', 'network:ipam/subnet/baseline-3', '98%', 'crit', 'Critical'],
  ]) {
    await expect(key(page, id)).toContainText(/1\s*of 3/);
    await expect(key(page, id)).toContainText('33%');
    await expect(key(page, id)).toContainText(word);
    await expect(page.locator(`[data-problem="${problem}"]`)).toContainText(text);
    await expect(key(page, id).locator('.br-mark')).toHaveClass(new RegExp(`\\b${tone}\\b`));
    await expect(page.locator(`[data-problem="${problem}"] .br-mark`)).toHaveClass(new RegExp(`\\b${tone}\\b`));
  }
});

test('all services up shows a real zero with no warning mark', async ({ page }) => {
  await world(page);
  await page.route('**/api/hub/health*', r => json(r, health.map(s => ({ ...s, status: 'ok', meta: '2/2 online' }))));
  await page.route('**/api/hub/security*', r => json(r, { availability: 'ok', counts: { critical: 0, high: 0 }, complete: true }));
  await page.route('**/api/incidents*', r => json(r, { incidents: [], signals: [] }));
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText(/0\s*of 6/, SLOW);
  await expect(key(page, 'services')).toContainText('0%');
  await expect(key(page, 'services').locator('.br-mark')).toHaveCount(0);
  await expect(page.locator('[data-problem^="svc-"]')).toHaveCount(0);
});

test('partial hosts say read and subnet share uses the whole network total', async ({ page }) => {
  await world(page);
  const data = structuredClone(dataPayload());
  data._totals.hosts = 40;
  data._totals.subnets = 72_414;
  data._totals.subnetsCrit = 947;
  data._totals.subnetsWarn = 947;
  await page.route('**/api/data*', r => json(r, data));
  await page.goto('/#overview');
  await expect(key(page, 'hosts')).toContainText(/1\s*of 3 read/, SLOW);
  await expect(key(page, 'subnets')).toContainText(/947\s*of 72,414/);
  await expect(key(page, 'subnets').getByText('1%', { exact: true })).toBeVisible();
  data._totals.subnetsCrit = 3;
  await page.reload();
  await expect(key(page, 'subnets')).toContainText(/3\s*of 72,414/);
  await expect(key(page, 'subnets')).toContainText('under 1%');
});

test('a failed refresh keeps the earlier DNS number and names the failed check', async ({ page }) => {
  await world(page);
  await page.clock.install({ time: FIXED_NOW });
  let failed = false;
  await page.route('**/api/csp/dns-qps*', r => failed ? down(r) : r.fallback());
  await page.goto('/#overview');
  await expect(key(page, 'dns')).toContainText(/125\s*a second/, SLOW);
  failed = true;
  await page.clock.runFor(31_000);
  await expect(key(page, 'dns')).toContainText(/last check failed/i, SLOW);
  await expect(key(page, 'dns')).toContainText(/125\s*a second/);
  await expect(key(page, 'dns')).toHaveAccessibleDescription(/last check failed/i);
});

test('a missing latest DNS reading is not shown as zero', async ({ page }) => {
  await world(page);
  await page.route('**/api/csp/dns-qps*', r => json(r, { status: 'ok', rows: [
    { hour: '2026-01-01T10:00:00Z', avg_value: 5 },
    { hour: '2026-01-01T11:00:00Z', avg_value: null },
  ] }));
  await page.goto('/#overview');
  await notChecked(key(page, 'dns'));
});

test('a missing threat day is excluded from the number and named in the coverage', async ({ page }) => {
  await world(page);
  await page.route('**/api/csp/threats*', r => json(r, { status: 'ok', rows: Array.from({ length: 7 }, (_, i) => ({
    day: new Date(FIXED_NOW.getTime() - (6 - i) * 86_400_000).toISOString().slice(0, 10), action: 'BLOCK', requests: i === 3 ? null : 10,
  })) }));
  await page.goto('/#overview');
  await expect(key(page, 'threats')).toHaveAccessibleName(/Threats blocked.*\b60\b/, SLOW);
  await expect(key(page, 'threats')).toContainText('6 of 7 days read');
});

for (const [width, rows] of [[1440, [5]], [900, [2, 2, 1]], [390, [1, 1, 1, 1, 1]]] as const) {
  test(`all five cells fit without sideways scroll or clipped words at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await world(page);
    await page.goto('/#overview');
    await expect(key(page, 'services')).toContainText(/14\s*of 79/, SLOW);
    await expect(key(page, 'threats')).toContainText('120', SLOW);
    await expect.poll(() => strip(page).locator('[data-key]').evaluateAll(els => {
      const tops = els.map(el => Math.round(el.getBoundingClientRect().top));
      return [...new Set(tops)].map(top => tops.filter(y => y === top).length);
    })).toEqual(rows);
    if (width === 900) {
      const first = (await key(page, 'services').boundingBox())!;
      const last = (await key(page, 'threats').boundingBox())!;
      expect(last.width).toBeGreaterThan(first.width * 1.9);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const clipped = await strip(page).evaluate(root => {
      const failures: string[] = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const node = walk.currentNode;
        const parent = node.parentElement!;
        if (!node.textContent?.trim() || parent.closest('.sr-only, svg, [aria-hidden="true"]')) continue;
        if (!parent.getClientRects().length || getComputedStyle(parent).visibility === 'hidden') continue;
        const cell = parent.closest('[data-key]');
        if (!cell) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (!rect.width || !rect.height) continue;
          for (let el: Element | null = parent; el; el = el.parentElement) {
            const box = el.getBoundingClientRect();
            const css = getComputedStyle(el);
            const xClips = el === cell || /hidden|clip|auto|scroll/.test(css.overflowX);
            const yClips = el === cell || /hidden|clip|auto|scroll/.test(css.overflowY);
            if ((xClips && (rect.left < box.left - 1 || rect.right > box.right + 1)) ||
                (yClips && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1))) {
              failures.push(`${cell.getAttribute('data-key')}: ${node.textContent!.trim()}`);
              break;
            }
            if (el === root) break;
          }
        }
      }
      return [...new Set(failures)];
    });
    expect(clipped).toEqual([]);
  });
}

test('phone rows hide their drawings while a not-checked warning stays visible', async ({ page }) => {
  await world(page);
  await page.route('**/api/hub/health*', r => json(r, health.filter(s => s.name !== 'DHCP')));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#overview');
  await expect(key(page, 'services')).toContainText(/6\s*of 61/, SLOW);
  await expect(key(page, 'dns').locator('.chart-drawing')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(strip(page).locator('.chart-drawing:visible')).toHaveCount(0);
  await expect(key(page, 'services').getByText(/DHCP not checked|not checked: DHCP/i)).toBeVisible();
});

test('Tab focus opens the cell tip with the count and its scope', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await expect(key(page, 'hosts')).toContainText(/1\s*of 3/, SLOW);
  await key(page, 'services').focus();
  await page.keyboard.press('Tab');
  await expect(key(page, 'hosts')).toBeFocused();
  const tip = await tooltipFor(page, key(page, 'hosts'));
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('1 of 3 hosts read are not online');
  await page.keyboard.press('Escape');
  await expect(tip).not.toBeVisible();
  await expect(key(page, 'hosts')).toBeFocused();
});

test('Hosts rows show each number and its share in severity order', async ({ page }) => {
  await world(page);
  const data = structuredClone(dataPayload());
  data.hosts = ['offline', 'degraded', 'online', 'online', 'online', 'online', 'online', 'unknown', 'unknown', 'pending'].map((status, i) => ({
    id: `infra/host/key-${i}`, ip: `10.0.0.${i + 1}`, name: `key-host-${i}`, status, type: 'onprem',
  }));
  data._totals.hosts = 10;
  await page.route('**/api/data*', r => json(r, data));
  await page.goto('/#overview');
  const panel = page.locator('[data-panel-id="overview-hosts"]');
  await expect(panel).toContainText('10 in all', SLOW);
  const rows = panel.locator('.chart-sideways-row');
  await expect(rows).toHaveCount(5);
  for (const [i, [name, n, pct]] of [['Not online', 1, 10], ['Review', 1, 10], ['Active', 5, 50], ['Waiting to be set up', 1, 10], ['Unknown', 2, 20]].entries()) {
    await expect(rows.nth(i)).toContainText(new RegExp(`${name}\\s*${n}\\s*${pct}%`));
    await expect(rows.nth(i).locator('strong')).toHaveText(String(n));
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: the small grey words in the strip clear AA contrast`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    await world(page);
    await page.route('**/api/csp/threats*', down);
    await page.goto('/#overview');
    await expect(key(page, 'threats')).toContainText('Not checked', SLOW);
    for (const words of [key(page, 'services').locator('.ov-key-line'), key(page, 'services').locator('.ov-key-number small'), key(page, 'threats').locator('.ov-key-unread')]) {
      const ratio = await words.evaluate(el => {
        const lum = (s: string) => s.match(/[\d.]+/g)!.slice(0, 3).map(n => +n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
        const [a, b] = [getComputedStyle(el).color, getComputedStyle(el.closest('[data-panel-id]')!).backgroundColor].map(lum).sort((x, y) => y - x);
        return (a + .05) / (b + .05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test('the strip is the same height while it loads, so nothing below it jumps', async ({ page }) => {
  await world(page);
  const held: Array<() => void> = [];
  let open = false;
  for (const url of ['**/api/data*', '**/api/hub/health*', '**/api/csp/dns-qps*', '**/api/csp/threats*']) {
    await page.route(url, async route => {
      if (!open) await new Promise<void>(resolve => held.push(resolve));
      await route.fallback();
    });
  }
  await page.goto('/#overview');
  await expect(strip(page).locator('.ov-key-unread')).toHaveCount(5, SLOW);
  const before = (await strip(page).boundingBox())!.height;
  open = true;
  held.forEach(go => go());
  await expect(strip(page).locator('.ov-key-unread')).toHaveCount(0, SLOW);
  await expect(strip(page).locator('.chart-drawing').last()).toBeVisible();
  expect(Math.abs((await strip(page).boundingBox())!.height - before)).toBeLessThanOrEqual(1);
});
