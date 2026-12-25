import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { dataPayload, installBaselineWorld, installFixtures } from './page-fixtures';

// What the narrowest window must still do: show every table column, keep the
// page itself from moving sideways, and leave rows, panel headers, chart
// numbers and small row actions readable with nothing on top of anything else.

const NARROW = [1024];
const TABLE_PAGES = ['network', 'dns', 'incidents', 'security', 'audit', 'daily', 'assets', 'infra'];

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

for (const width of NARROW) {
  for (const tab of TABLE_PAGES) {
    test(`${tab} at ${width}px: every column is on screen and the page stays put`, async ({ page }) => {
      await installBaselineWorld(page);
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/#${tab}`);
      await expect(page.locator('main table').first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(300);

      const problems = await page.$$eval('main table', (tables) =>
        tables.flatMap((t) => {
          const box = t.parentElement as HTMLElement;
          const out: string[] = [];
          for (const th of t.querySelectorAll('thead th')) {
            if (getComputedStyle(th).display === 'none') out.push(`hidden column ${th.textContent}`);
          }
          if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'auto') {
            out.push(`table is ${box.scrollWidth}px in a ${box.clientWidth}px box that cannot swipe`);
          }
          if (box.scrollWidth > box.clientWidth + 1 && box.getAttribute('tabindex') !== '0') {
            out.push('a table wider than its box cannot be scrolled from the keyboard');
          }
          for (const cell of t.querySelectorAll('thead th')) {
            const el = cell as HTMLElement;
            if (el.scrollWidth > el.clientWidth + 1) out.push(`heading cut: ${el.textContent}`);
          }
          return out;
        }),
      );
      expect(problems).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  }

  test(`best practices at ${width}px: an opened check with long values stays on the page`, async ({ page }) => {
    const long = 'a-very-long-host-name-with-no-spaces.datacentre.example.internal';
    const checks = Array.from({ length: 7 }, (_, i) => ({
      id: `check-${i}`, severity: 'high', status: 'problem', title: `Problem number ${i}`, why: 'Why it matters.',
      items: [{ name: long, detail: `${long} is reporting an error state` }],
    }));
    await page.route('**/api/best-practices', (r) => r.fulfill(json({ checks })));
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#best-practices');
    const panel = page.locator('[data-panel-id="bp-checks"]');
    await expect(panel.locator('[data-ev-row]')).toHaveCount(7);
    await panel.locator('[data-ev-row]').first().click();
    await expect(panel.locator('.bp-items li')).toContainText(long);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const off = await panel.locator('.bp-items li > *').evaluateAll((els) =>
      els.filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).length);
    expect(off).toBe(0);
  });

  test(`dns at ${width}px: the zone panel's controls stay inside the card`, async ({ page }) => {
    await installBaselineWorld(page);
    const zone = (id: string, view: string) => ({ id, fqdn: 'lab.example.', view, records: 1, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false });
    await page.route('**/api/data*', (r) => r.fulfill(json({ ...dataPayload(), zones: [zone('a', 'inside'), zone('b', 'outside')] })));
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#dns');
    await page.getByRole('tab', { name: /^Zone details/ }).click();
    const card = page.locator('[data-panel-id="dns-zones"]');
    const compare = card.getByRole('button', { name: 'Compare views' });
    await expect(compare).toBeVisible({ timeout: 20_000 });
    const c = (await card.boundingBox())!;
    for (const el of [compare, card.getByLabel('Filter zones')]) {
      const b = (await el.boundingBox())!;
      expect(b.x, 'left edge inside the card').toBeGreaterThanOrEqual(c.x);
      expect(b.x + b.width, 'right edge inside the card').toBeLessThanOrEqual(c.x + c.width);
    }
    // The standalone About control replaces the old layout menu.
    const about = card.getByRole('button', { name: 'About DNS Zones', exact: true });
    await expect(about).toBeVisible();
    const box = (await about.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(c.x);
    expect(box.x + box.width).toBeLessThanOrEqual(c.x + c.width);
    await expect(card.locator('[data-layout-handle]')).toHaveCount(0);
  });

  test(`build a chart at ${width}px: bar numbers do not overlap`, async ({ page }) => {
    await installFixtures(page, 'chart');
    const rows = Array.from({ length: 10 }, (_, i) => ({
      'DnsActivityV1.device_name': `ws-${i}`, 'DnsActivityV1.device_ip': `10.0.0.${i}`, 'DnsActivityV1.total_query_count': String(48211000 - i * 1000),
    }));
    await page.route('**/api/chart?*', (r) => r.fulfill(json({ status: 'ok', endpoint: '/api/cubejs/v1/query', query: {}, rows })));
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#chart');
    const labels = page.locator('[data-chart-result] :is(.recharts-label-list text, .chart-sideways-heading strong)');
    await expect(labels).toHaveCount(10, { timeout: 20_000 });
    const boxes = await labels.evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom };
    }));
    const hits = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b));
    expect(hits).toEqual([]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('Do a job on a desktop: the job fills the page, with the steps beside the choices', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#automate');
  const job = page.locator('[data-wizard]');
  await expect(job).toBeVisible();
  const form = (await job.boundingBox())!;
  const container = (await page.locator('[data-automate-job]').boundingBox())!;
  expect(form.x).toBeCloseTo(container.x, 0);
  expect(form.width).toBeCloseTo(container.width, 0);
  const steps = (await job.getByRole('list', { name: 'Steps' }).boundingBox())!;
  const choices = (await job.getByRole('radio').first().boundingBox())!;
  expect(steps.x + steps.width).toBeLessThan(choices.x);
  await expect(job.getByRole('radio')).toHaveCount(2);
  for (const name of ['Reserve an IP', 'Add a DNS record']) await expect(job.getByRole('radio', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Jobs' })).toHaveCount(0);
});

test('Incidents: a long action title stays inside its panel, uncut', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await installBaselineWorld(page);
  const title = 'Investigate repeated lookups of a-very-long-suspicious-domain-name-that-never-ends.example.com from the branch office printers';
  await page.route('**/api/actions*', (r) => (new URL(r.request().url()).pathname === '/api/actions'
    ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, availability: 'ok', actions: [{ id: 'long-1', title, priority: 'high', status: 'active', type: 'investigation', last_activity: new Date().toISOString() }] }) })
    : r.fallback()));
  await page.goto('/#incidents');
  const btn = page.locator('[data-panel-id="incidents-soc-queue"] tbody button', { hasText: 'Investigate repeated' }).first();
  await expect(btn).toBeAttached({ timeout: 20_000 });
  await btn.scrollIntoViewIfNeeded();
  const box = await btn.boundingBox();
  const panel = await page.locator('[data-panel-id="incidents-soc-queue"]').boundingBox();
  expect(box!.x + box!.width, 'the action runs past its panel').toBeLessThanOrEqual(panel!.x + panel!.width);
  expect(await btn.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the title is cut off').toBe(true);
});

test('the setup close button keeps its size', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#overview');
  await expect(page.locator('h1')).toHaveText('Overview', { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
  const b = (await page.getByRole('dialog', { name: 'Finish setting up' }).getByRole('button', { name: 'Close' }).boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(32);
  expect(b.height).toBeGreaterThanOrEqual(32);
});
