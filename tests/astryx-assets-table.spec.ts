import { test, expect } from './fixtures';
import { installFixtures } from './page-fixtures';
import { readFileSync } from 'node:fs';
import path from 'node:path';

async function openAssets(page: import('@playwright/test').Page) {
  await installFixtures(page, 'assets');
  await page.route('**/api/csp/assets?*', route => route.fulfill({ json: {
    availability: 'ok', total: 3, has_more: false,
    rows: [
      { cqid: 'pilot-1', name: 'edge-gateway', type: 'Gateway', provider: 'AWS', vendor: 'AWS', managed: true },
      { cqid: 'pilot-2', name: 'office-printer', type: 'Printer', provider: 'AWS', vendor: 'AWS', managed: false },
      { cqid: 'pilot-3', name: 'unknown-device', type: 'Device', provider: 'AWS', vendor: 'AWS', managed: null },
    ],
  } }));
  await page.goto('/#assets');
  await expect(page.getByRole('checkbox', { name: 'Select edge-gateway', exact: true })).toBeVisible();
  return page.locator('[data-panel-id="assets-list"]');
}

test('pilot screenshots in both themes and widths', async ({ page }, testInfo) => {
  // Before rebuilding go/web, its committed assets are the before picture.
  // Serve only those static files; the same fake API data drives both versions.
  if (process.env.ASTRYX_TABLE_PHASE === 'before') {
    await page.route(url => url.pathname === '/' || url.pathname.startsWith('/assets/'), route => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
      const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      return route.fulfill({ contentType, body: readFileSync(path.resolve('go/web', file)) });
    });
  }
  const list = await openAssets(page);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => localStorage.setItem('theme', t), theme);
    await page.reload();
    await page.getByRole('checkbox', { name: 'Select edge-gateway', exact: true }).check();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const name = `${process.env.ASTRYX_TABLE_PHASE || 'after'}-${theme}-${width}.png`;
      await list.screenshot({ path: process.env.ASTRYX_TABLE_SHOTS ? `${process.env.ASTRYX_TABLE_SHOTS}/${name}` : testInfo.outputPath(name) });
    }
  }
});

for (const fail of [false, true]) {
  test(`selection and focus survive a ${fail ? 'failed' : 'delayed'} Astryx download`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/AssetCheckboxControl-[^/]+\.js$/, async route => {
      await gate;
      if (fail) await route.abort('failed');
      else await route.continue();
    });
    const list = await openAssets(page);
    const tick = list.getByRole('checkbox', { name: 'Select edge-gateway', exact: true });
    const unknown = list.getByRole('checkbox', { name: 'Select unknown-device', exact: true });
    try {
      await expect(list.locator('.ax-asset-checkbox-plain')).toHaveCount(4);
      await expect(unknown).toHaveAccessibleDescription('Managed state could not be read');
      await unknown.focus();
      await unknown.press('Space');
      await expect(unknown).not.toBeChecked();
      await tick.focus();
      await tick.press('Space');
      await expect(tick).toBeChecked();
      await expect(page.locator('[data-panel-id="assets-detail"]')).toHaveCount(0);
      const before = await tick.boundingBox();
      release();
      if (fail) await expect(list.locator('[data-ax-failed]')).toHaveCount(4);
      else await expect(list.locator('.astryx-checkbox-input')).toHaveCount(4);
      await expect(tick).toBeFocused();
      await expect(tick).toBeChecked();
      expect(await tick.boundingBox()).toEqual(before);
      await tick.press('Space');
      await expect(tick).not.toBeChecked();
      const all = list.getByRole('checkbox', { name: 'Select all assets on this page', exact: true });
      await all.check();
      await expect(list.getByText('2 selected', { exact: true })).toBeVisible();
      await expect(unknown).toBeDisabled();
      await expect(unknown).toHaveAccessibleDescription('Managed state could not be read');
      await unknown.focus();
      await unknown.press('Space');
      await expect(unknown).not.toBeChecked();
      await tick.uncheck();
      await expect(all).toBeChecked({ indeterminate: true });
      await all.check();
      await expect(list.getByText('2 selected', { exact: true })).toBeVisible();
      await expect(list.getByText('Managed devices, last seen first.', { exact: false })).toBeVisible();
      await list.getByRole('button', { name: 'Name', exact: true }).click();
      await expect(list.getByRole('columnheader', { name: 'Name', exact: true })).toHaveAttribute('aria-sort', 'descending');
      const row = list.getByRole('button', { name: 'View details for edge-gateway', exact: true });
      await row.focus();
      await row.press('Tab');
      await expect(tick).toBeFocused();
      await tick.press('Shift+Tab');
      await expect(row).toBeFocused();
      await row.press('Enter');
      await expect(page.locator('[data-panel-id="assets-detail"]')).toBeVisible();
    } finally { release(); }
  });
}

test('select all remains reachable on a phone and unknown states explain why', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  const list = await openAssets(page);
  const all = list.getByRole('checkbox', { name: 'Select all assets on this page', exact: true });
  await all.focus();
  await all.press('Space');
  await expect(list.getByText('2 selected', { exact: true })).toBeVisible();
  const unknown = list.getByRole('checkbox', { name: 'Select unknown-device', exact: true });
  await expect(unknown).toHaveAccessibleDescription('Managed state could not be read');
  await unknown.focus();
  await unknown.press('Space');
  await expect(unknown).not.toBeChecked();
  await expect(list.getByRole('combobox', { name: 'Sort by' })).toBeVisible();
  await expect(list.locator('table')).toHaveClass(/dt-stack/);
  // The visible words are the box's label: tapping them toggles it.
  await list.locator('.ax-asset-select-all > span[aria-hidden]').click();
  await expect(all).not.toBeChecked();
});

for (const theme of ['light', 'dark']) {
  test(`selection contrast and geometry match before and after loading in ${theme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/AssetCheckboxControl-[^/]+\.js$/, async route => { await gate; await route.continue(); });
    const list = await openAssets(page);
    const tick = list.getByRole('checkbox', { name: 'Select edge-gateway', exact: true });
    const pairs: unknown[] = [];
    try {
      for (const phase of ['plain', 'loaded']) {
        if (phase === 'loaded') {
          release();
          await expect(list.locator('.astryx-checkbox-input')).toHaveCount(4);
        }
        for (const checked of [false, true]) {
          await tick.setChecked(checked);
          await page.mouse.move(0, 0);
          const host = tick.locator('xpath=ancestor::span[contains(@class,"ax-asset-checkbox")][1]');
          const mark = host.locator('.astryx-checkbox-indicator, .ax-asset-checkbox-mark');
          // Wait for the press/hover transition to finish before measuring.
          await expect(mark).toHaveCSS('background-color', checked ? (theme === 'light' ? 'rgb(22, 133, 80)' : 'rgb(95, 237, 131)') : theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(16, 24, 21)');
          const pair = await host.evaluate(host => {
            const mark = host.querySelector('.astryx-checkbox-indicator, .ax-asset-checkbox-mark')!;
            const css = getComputedStyle(mark);
            // CSS color-mix can resolve to oklab; let the browser convert to
            // sRGB instead of treating its coordinates as 0–255 RGB channels.
            const context = document.createElement('canvas').getContext('2d')!;
            const luminance = (value: string) => {
              context.fillStyle = value;
              context.fillRect(0, 0, 1, 1);
              return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)
              .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
              .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
            };
            const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
            let surface: Element | null = host.parentElement;
            while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
            const background = getComputedStyle(surface!).backgroundColor;
            const label = getComputedStyle(document.querySelector('.ax-asset-select-all')!);
            return { edge: css.borderColor, fill: css.backgroundColor, ink: css.color, background,
              label: label.color, labelSize: label.fontSize, copySize: label.getPropertyValue('--text-copy').trim(),
              labelRatio: contrast(label.color, background),
              edgeRatio: contrast(css.borderColor, background), markRatio: contrast(css.color, css.backgroundColor) };
          });
          pairs.push({ theme, phase, checked, ...pair });
          expect(pair.edgeRatio).toBeGreaterThanOrEqual(3);
          expect(pair.labelRatio).toBeGreaterThanOrEqual(4.5);
          expect(pair.labelSize).toBe(pair.copySize);
          if (checked) expect(pair.markRatio).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally { release(); }
    console.log(`Selection contrast ${JSON.stringify(pairs)}`);
    await testInfo.attach(`selection-contrast-${theme}`, { body: JSON.stringify(pairs, null, 2), contentType: 'application/json' });
  });
}

test('report the budget route download bytes', async ({ page }) => {
  const bytes = new Map<string, number>();
  const pending: Promise<unknown>[] = [];
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (/\.(js|css)$/.test(path)) pending.push(response.body().then(body => bytes.set(path, body.length)));
  });
  await page.goto('/#automate?job=network');
  await expect(page.locator('[data-wizard="job-network"] .wizard-count strong')).toHaveText('1 of 5');
  await page.waitForLoadState('networkidle');
  await Promise.all(pending);
  console.log('Budget route bytes', JSON.stringify(Object.fromEntries(['js', 'css'].map(ext => [ext,
    [...bytes].filter(([path]) => path.endsWith(`.${ext}`)).reduce((sum, [, n]) => sum + n, 0)]))));
});
