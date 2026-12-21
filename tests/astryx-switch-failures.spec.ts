import { test, expect, openSettings } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';
import path from 'node:path';
import { build } from '../ui/node_modules/vite/dist/node/index.js';

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// The change-reference switch, kept by a server that answers.
async function serveRef(page: Page, on: boolean) {
  const seen = { posts: 0 };
  await page.route('**/api/vault/write-target', route => route.fulfill({ json: { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: true, require_ref: on } }));
  await page.route('**/api/vault/tenant-require-ref', route => {
    seen.posts++;
    on = route.request().postDataJSON().require_ref;
    return route.fulfill({ json: { ok: true } });
  });
  return seen;
}
const refSwitch = (sheet: Locator) => sheet.getByRole('switch', { name: 'Ask for a change reference', exact: true });
const fieldOf = (input: Locator) => input.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ax-switch ")][1]');

test('disabled reason stays a tooltip through loading and failed downloads', async ({ page }) => {
  // Exercise the public prop even though no current app caller supplies it.
  // This small fixture uses the real wrapper, theme and installed Vite build.
  const built = await build({
    root: path.resolve('ui'), configFile: path.resolve('ui/vite.config.js'), logLevel: 'silent',
    resolve: { dedupe: ['react', 'react-dom', '@astryxdesign/core'] },
    build: { write: false, rollupOptions: { input: path.resolve('tests/fixtures/disabled-switch.jsx') } },
  });
  const output = (Array.isArray(built) ? built[0] : built) as import('../ui/node_modules/rolldown/dist/index.js').RolldownOutput;
  const entry = output.output.find(file => file.type === 'chunk' && file.isEntry)!;
  const css = output.output.filter(file => file.type === 'asset' && file.fileName.endsWith('.css'));
  const html = `<div id="root"></div>${css.map(file => `<link rel="stylesheet" href="${file.fileName}">`).join('')}<script type="module" src="${entry.fileName}"></script>`;
  for (const fail of [false, true]) {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/__switch-fixture/**', async route => {
      const fileName = new URL(route.request().url()).pathname.split('/__switch-fixture/')[1];
      if (fileName === 'index.html') return route.fulfill({ contentType: 'text/html', body: html });
      if (/\/SwitchControl-[^/]+\.js$/.test('/' + fileName)) {
        await gate;
        if (fail) return route.abort('failed');
      }
      const file = output.output.find(file => file.fileName === fileName);
      if (!file) return route.abort();
      return route.fulfill({ contentType: fileName.endsWith('.css') ? 'text/css' : 'text/javascript', body: file.type === 'chunk' ? file.code : Buffer.from(file.source) });
    });
    await page.goto('/__switch-fixture/index.html');
    const input = page.getByRole('switch', { name: 'Notifications' });
    const reason = page.getByRole('tooltip');
    await expect(input).toBeDisabled();
    await expect(reason).toBeHidden();
    await input.focus();
    await expect.soft(reason).toHaveText('Only an admin can change this');
    await expect.soft(reason).toBeVisible();
    release();
    if (fail) await expect(page.locator('[data-ax-failed]')).toHaveCount(1);
    else await expect(page.locator('.astryx-switch')).toHaveCount(1);
    await expect(input).toBeFocused();
    await expect(reason).toBeVisible();
    await expect(input).toHaveAccessibleDescription('Account updates Only an admin can change this');
    await input.press('Space');
    await expect(input).not.toBeChecked();
    await input.press('Escape');
    await expect(reason).toBeHidden();
    await page.getByRole('button', { name: 'Next control' }).focus();
    await input.focus();
    await expect(reason).toBeVisible();
    await page.unroute('**/__switch-fixture/**');
  }
});

for (const fail of [false, true]) {
  test(`JSX switch labels survive a ${fail ? 'failed' : 'delayed'} download`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/SwitchControl-[^/]+\.js$/, async route => {
      await gate;
      if (fail) await route.abort('failed');
      else await route.continue();
    });
    await page.goto('/#overview');
    await openSettings(page);
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Allow changes', exact: true }).click();
    for (const name of ['Show the Grid health report', 'Ask for a change reference']) {
      const input = sheet.locator('.ax-switch-fallback').filter({ hasText: name }).getByRole('switch');
      await expect.soft(input).toHaveAccessibleName(name);
    }
    release();
    if (fail) await expect(sheet.locator('[data-ax-failed] .ax-switch-fallback:visible')).toHaveCount(2);
    else await expect(sheet.locator('.astryx-switch:visible')).toHaveCount(2);
    for (const name of ['Show the Grid health report', 'Ask for a change reference']) {
      await expect(sheet.getByRole('switch', { name, exact: true })).toBeVisible();
    }
  });

  test(`on/off focus survives a ${fail ? 'failed' : 'loaded'} switch download`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/SwitchControl-[^/]+\.js$/, async route => {
      await gate;
      if (fail) await route.abort('failed');
      else await route.continue();
    });
    await serveRef(page, true);
    await page.goto('/#overview');
    await openSettings(page);
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Allow changes', exact: true }).click();
    const ref = refSwitch(sheet);
    await ref.focus();
    await ref.press('Space');
    await expect(ref).not.toBeChecked();
    await expect(ref).toBeEnabled();
    release();
    if (fail) await expect(sheet.locator('[data-ax-failed] .ax-switch-fallback:visible')).toHaveCount(2);
    else await expect(sheet.locator('.astryx-switch:visible')).toHaveCount(2);
    await expect(ref).toBeFocused();
    await expect(ref).not.toBeChecked();
    await page.keyboard.press('Space');
    await expect(ref).toBeChecked();
    await expect(ref).toBeFocused();
  });
}

test('stand-in and Astryx segments share horizontal and Home/End keys', async ({ page }) => {
  test.setTimeout(60_000);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/SegmentedControlControl-[^/]+\.js$/, async route => { await gate; await route.continue(); });
  await page.goto('/#overview');
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
  for (const phase of ['stand-in', 'loaded']) {
    if (phase === 'loaded') {
      release();
      await expect(sheet.locator('.astryx-segmented-control')).toHaveCount(2);
    }
    const light = sheet.getByRole('radio', { name: 'Light theme' });
    const dark = sheet.getByRole('radio', { name: 'Dark theme' });
    const auto = sheet.getByRole('radio', { name: 'Auto theme' });
    await dark.click();
    await dark.press('Home');
    await expect.soft(light, phase).toBeChecked();
    await expect.soft(light, phase).toBeFocused();
    await page.keyboard.press('End');
    await expect.soft(auto, phase).toBeChecked();
    await expect.soft(auto, phase).toBeFocused();
    await light.click();
    await light.press('ArrowDown');
    await expect.soft(light, phase).toBeChecked();
    await light.click();
    await light.press('ArrowUp');
    await expect.soft(light, phase).toBeChecked();
    await light.click();
    await light.press('ArrowLeft');
    await expect(auto).toBeChecked();
    await auto.press('ArrowRight');
    await expect(light).toBeChecked();
  }
});

for (const theme of ['light', 'dark']) {
  test(`switch colours and title alignment survive loading in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/SwitchControl-[^/]+\.js$/, async route => { await gate; await route.continue(); });
    await serveRef(page, true);
    await page.goto('/#overview');
    await openSettings(page);
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Allow changes', exact: true }).click();
    const ref = refSwitch(sheet);
    const expectedTrack = theme === 'light' ? 'rgb(121, 121, 131)' : 'rgb(131, 136, 145)';
    const expectedKnob = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(5, 6, 7)';
    for (const phase of ['stand-in', 'loaded']) {
      if (phase === 'loaded') {
        release();
        await expect(sheet.locator('.astryx-switch:visible')).toHaveCount(2);
      }
      await expect(ref).toBeChecked();
      await ref.click();
      await expect(ref).not.toBeChecked();
      await expect(ref).toBeEnabled();
      await sheet.getByRole('heading', { name: 'Allow changes', exact: true }).hover();
      const field = fieldOf(ref);
      const track = field.locator('.ax-switch-track, .astryx-switch').first();
      await expect.soft(track, `${phase} off track`).toHaveCSS('background-color', expectedTrack);
      const offset = await field.evaluate(el => {
        const label = el.querySelector('.ax-switch-label, .astryx-switch-label')!;
        const track = el.querySelector('.ax-switch-track, .astryx-switch')!;
        return Math.abs(track.getBoundingClientRect().top + 10 - label.getBoundingClientRect().top - parseFloat(getComputedStyle(label).lineHeight) / 2);
      });
      expect.soft(offset, `${phase} track is centred on the title line`).toBeLessThanOrEqual(1);
      await ref.click();
      await expect(ref).toBeChecked();
      await expect(ref).toBeEnabled();
      await sheet.getByRole('heading', { name: 'Allow changes', exact: true }).hover();
      await expect.soft(track.locator(':scope > span, :scope > .astryx-switch-thumb').first(), `${phase} on knob`).toHaveCSS('background-color', expectedKnob);
    }
  });
}

for (const fail of [false, true]) {
  test(`${fail ? 'failed' : 'delayed'} switch downloads keep Settings usable`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await page.route(/\/(SwitchControl|SegmentedControlControl)-[^/]+\.js$/, async route => {
      requests++;
      await gate;
      if (fail) await route.abort('failed');
      else await route.continue();
    });
    const seen = await serveRef(page, true);
    await page.goto('/#overview');
    await openSettings(page);
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Allow changes', exact: true }).click();
    const ref = refSwitch(sheet);
    await expect(ref).toBeChecked();
    await ref.focus();
    await page.keyboard.press('Space');
    await expect(ref).not.toBeChecked();
    const switchBox = await fieldOf(ref).boundingBox();
    await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
    const light = sheet.getByRole('radio', { name: 'Light theme' });
    await light.click();
    await page.keyboard.press('ArrowRight');
    await expect(sheet.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const segmentBox = await sheet.getByRole('radiogroup', { name: 'Theme' }).boundingBox();
    await expect.poll(() => requests).toBe(2);
    release();
    if (fail) {
      // The rejection has completed, rather than merely observing Suspense.
      await expect(sheet.locator('[data-ax-failed] .ax-segments-fallback')).toHaveCount(2);
      await expect(sheet.getByRole('radio', { name: 'Dark theme' })).toBeFocused();
      await expect(sheet.locator('.astryx-segmented-control')).toHaveCount(0);
    } else {
      await expect(sheet.locator('.astryx-segmented-control')).toHaveCount(2);
      await expect(sheet.getByRole('radio', { name: 'Dark theme' })).toBeFocused();
      const loaded = await sheet.getByRole('radiogroup', { name: 'Theme' }).boundingBox();
      expect([loaded?.width, loaded?.height]).toEqual([segmentBox?.width, segmentBox?.height]);
    }
    await page.keyboard.press('ArrowRight');
    await expect(sheet.getByRole('radio', { name: 'Auto theme' })).toBeChecked();
    await sheet.getByRole('radio', { name: 'Compact density' }).click();
    expect(await page.evaluate(() => localStorage.getItem('density'))).toBe('compact');
    await sheet.getByRole('button', { name: 'Allow changes', exact: true }).click();
    const loaded = await fieldOf(ref).boundingBox();
    expect([loaded?.width, loaded?.height]).toEqual([switchBox?.width, switchBox?.height]);
    await ref.focus();
    await page.keyboard.press('Enter');
    await expect(ref).toBeChecked();
    expect(seen.posts).toBe(2);
    await expect(page.getByText('This tab could not load')).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('bx:chunk-reload'))).toBeNull();
  });
}

test('a pending or failed group save preserves its value and can be retried', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let posts = 0;
  await page.route('**/api/groups', async route => {
    posts++;
    if (posts === 1) {
      await gate;
      await route.fulfill({ status: 500, json: { error: 'Test save refused', refused: true } });
    } else await route.fulfill({ json: { ok: true, groups: { dashboard: false, automation: true, reports: true, demos: true } } });
  });
  await page.goto('/#overview');
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Parts', exact: true }).click();
  const part = sheet.getByRole('checkbox', { name: 'Dashboard', exact: true });
  await part.click();
  await expect(part).toHaveAttribute('aria-disabled', 'true');
  await expect(part).toBeChecked();
  await part.focus();
  await page.keyboard.press('Space');
  expect(posts).toBe(1);
  release();
  await expect(sheet.getByRole('alert')).toContainText('Test save refused');
  await expect(part).not.toHaveAttribute('aria-disabled', 'true');
  await expect(part).toBeChecked();
  await part.press('Space');
  await expect(part).not.toBeChecked();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  expect(posts).toBe(2);
});
