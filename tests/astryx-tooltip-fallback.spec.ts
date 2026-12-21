import { test, expect } from './fixtures';
import path from 'node:path';
import { build } from '../ui/node_modules/vite/dist/node/index.js';

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 900 } });

  for (const failure of [false, true]) {
    test(`Tip touch, hoverable text and nested Escape survive a ${failure ? 'failed' : 'delayed'} download`, async ({ page }) => {
      const built = await build({
        root: path.resolve('ui'), configFile: path.resolve('ui/vite.config.js'), logLevel: 'silent',
        resolve: { dedupe: ['react', 'react-dom', '@astryxdesign/core'] },
        build: { write: false, rollupOptions: { input: path.resolve('tests/fixtures/tooltip.jsx') } },
      });
      const output = (Array.isArray(built) ? built[0] : built) as import('../ui/node_modules/rolldown/dist/index.js').RolldownOutput;
      const entry = output.output.find(file => file.type === 'chunk' && file.isEntry)!;
      const css = output.output.filter(file => file.type === 'asset' && file.fileName.endsWith('.css'));
      const html = `<div id="root"></div>${css.map(file => `<link rel="stylesheet" href="${file.fileName}">`).join('')}<script type="module" src="${entry.fileName}"></script>`;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/__tooltip-fixture/**', async route => {
        const fileName = new URL(route.request().url()).pathname.split('/__tooltip-fixture/')[1];
        if (fileName === 'index.html') return route.fulfill({ contentType: 'text/html', body: html });
        if (/\/TooltipLayer-[^/]+\.js$/.test('/' + fileName)) {
          await gate;
          if (failure) return route.abort('failed');
        }
        const file = output.output.find(file => file.fileName === fileName);
        if (!file) return route.abort();
        return route.fulfill({ contentType: fileName.endsWith('.css') ? 'text/css' : 'text/javascript', body: file.type === 'chunk' ? file.code : Buffer.from(file.source) });
      });
      try {
        await page.goto('/__tooltip-fixture/index.html');
        const trigger = page.getByRole('button', { name: 'Help', exact: true });
        const next = page.getByRole('button', { name: 'Next control' });
        const tip = page.getByRole('tooltip');
        for (const phase of ['loading', 'settled']) {
          if (phase === 'settled') {
            await next.focus();
            release();
            if (failure) await expect(page.locator('[data-ax-failed]')).toHaveCount(1);
            else await expect(page.locator('.ax-tip-plain')).toHaveCount(0);
            await expect(next).toBeFocused();
          }
          await expect(trigger).toHaveAccessibleDescription('Existing description. The same tooltip text while loading and after it loads.');
          const ids = (await trigger.getAttribute('aria-describedby'))!.split(/\s+/);
          expect(ids).toHaveLength(2);
          for (const id of ids) await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
          await trigger.tap();
          await expect(tip).toBeVisible();
          await tip.tap();
          // Wait past the 100ms pointer bridge: reading by touch must stay open.
          await page.waitForTimeout(150);
          await expect(tip).toBeVisible();
          await next.focus();
          await expect(tip).toBeHidden();
          await trigger.tap();
          await expect(tip).toBeVisible();
          await trigger.tap();
          await expect(tip).toBeHidden();
          await next.focus();
          await trigger.hover();
          await expect(tip).toBeVisible();
          await tip.hover();
          await expect(tip).toBeVisible();
          await tip.click();
          await expect(tip).toBeVisible();
          await page.mouse.move(0, 0);
          // Keyboard focus opens it; focus left by a click does not (:focus-visible).
          await next.focus();
          await page.keyboard.press('Shift+Tab');
          await expect(trigger).toBeFocused();
          await expect(tip).toBeVisible();
          await trigger.press('Escape');
          await expect(tip).toBeHidden();
          await expect(trigger).toBeFocused();
          await expect(page.getByLabel('Dialog escapes')).toHaveText('0');
        }
        const empty = page.getByTestId('empty');
        await expect(empty).toHaveClass('empty-tip');
        expect(await empty.evaluate(el => el.tagName)).toBe('DIV');
        await expect(empty).not.toHaveAttribute('tabindex');
        await expect(empty).not.toHaveAttribute('aria-describedby');
        await page.waitForTimeout(150);
        await expect(tip).toBeHidden();
        await trigger.press('Escape');
        await expect(page.getByLabel('Dialog escapes')).toHaveText('1');
        const child = page.getByRole('textbox', { name: 'Stateful child' });
        await child.fill('edited text');
        // Tip text that comes and goes adds and removes the description,
        // and the child keeps what was typed into it.
        for (const enabled of [true, false, true]) {
          await page.getByRole('button', { name: 'Toggle description' }).click();
          await expect(child).toHaveValue('edited text');
          if (enabled) await expect(page.getByTestId('changing-tip')).toHaveAttribute('aria-describedby', /\S+/);
          else await expect(page.getByTestId('changing-tip')).not.toHaveAttribute('aria-describedby');
        }
      } finally { release(); }
    });
  }
});

test('Tip migration records the cold chart-free route bytes', async ({ page }, testInfo) => {
  const bytes = new Map<string, number>();
  const pending: Promise<unknown>[] = [];
  page.on('response', response => {
    const file = new URL(response.url()).pathname;
    if (!/\.(js|css)$/.test(file)) return;
    pending.push(response.body().then(body => bytes.set(file, body.length)));
  });
  await page.goto('/#automate?job=network');
  await expect(page.locator('[data-wizard="job-network"] .wizard-count strong')).toHaveText('1 of 5');
  await page.waitForLoadState('networkidle');
  await Promise.all(pending);
  const totals = Object.fromEntries(['js', 'css'].map(extension => [extension,
    [...bytes].filter(([file]) => file.endsWith(`.${extension}`)).reduce((sum, [, size]) => sum + size, 0)]));
  console.log('Measured cold-route bytes:', JSON.stringify(totals));
  await testInfo.attach('bundle-bytes', { body: JSON.stringify({ totals, files: Object.fromEntries(bytes) }, null, 2), contentType: 'application/json' });
});
