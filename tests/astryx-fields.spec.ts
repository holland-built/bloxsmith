import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
  test(`fields shots ${theme} ${width}`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    const phase = process.env.FIELD_SHOTS_PHASE;
    const shot = async (place: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (phase) await page.screenshot({ path: `/private/tmp/astryx-fields-shots/${phase}-${theme}-${width}-${place}.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (phase === 'after') {
        const pairs = await page.locator('.ax-field:visible').evaluateAll(fields => {
          const rgb = (value: string) => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
          const luminance = (color: string) => rgb(color).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          const ratio = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
          return fields.map(field => {
            const input = field.matches('input,textarea') ? field : field.querySelector('input,textarea')!;
            const cs = getComputedStyle(field);
            let parent = field.parentElement;
            while (parent?.parentElement && ['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(parent).backgroundColor)) parent = parent.parentElement;
            const outside = getComputedStyle(parent!).backgroundColor;
            return { id: input.id, text: cs.color, fill: cs.backgroundColor, edge: cs.borderTopColor, outside,
              textRatio: ratio(cs.color, cs.backgroundColor), insideRatio: ratio(cs.borderTopColor, cs.backgroundColor), outsideRatio: ratio(cs.borderTopColor, outside) };
          });
        });
        for (const pair of pairs) {
          expect(pair.textRatio, JSON.stringify(pair)).toBeGreaterThanOrEqual(4.5);
          expect(pair.insideRatio, JSON.stringify(pair)).toBeGreaterThanOrEqual(3);
          expect(pair.outsideRatio, JSON.stringify(pair)).toBeGreaterThanOrEqual(3);
        }
        await writeFile(`/private/tmp/astryx-fields-shots/pairs-${theme}-${width}-${place}.json`, JSON.stringify(pairs, null, 2));
      }
    };
    await page.goto('/#provision');
    await expect(page.locator('[data-devices-input]')).toBeVisible();
    await shot('provision');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
    await expect(sheet.getByLabel('Provider address')).toBeVisible();
    await shot('ai-provider');
    await page.keyboard.press('Escape');
    await page.goto('/#demo');
    await page.getByRole('button', { name: 'Show all settings', exact: true }).click();
    await expect(page.locator('#demo-pve')).toBeVisible();
    await shot('demo');
    await page.route('**/api/vault/status*', route => route.fulfill({ json: { vaultMode: true, exists: true, unlocked: false, ready: false, tenants: [] } }));
    await page.reload();
    await expect(page.getByLabel('Passphrase', { exact: true })).toBeVisible();
    await shot('vault');
    // Kept after the before pictures: the old implementation must fail here.
    await expect(page.locator('.astryx-text-input #vu-pass')).toBeVisible();
    const referenceDir = process.env.FIELD_REFERENCE_PATH;
    if (phase === 'after' && referenceDir) {
      const reference = await context.newPage();
      await reference.setViewportSize({ width, height: 900 });
      await reference.route('**/__field-reference/**', async route => {
        const relative = new URL(route.request().url()).pathname.split('/__field-reference/')[1];
        const file = path.join(referenceDir, relative || 'index.html');
        const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html';
        await route.fulfill({ contentType, body: await readFile(file) });
      });
      await reference.goto('/__field-reference/index.html');
      await reference.getByRole('radiogroup', { name: 'Colour mode' }).getByRole('radio', { name: theme === 'light' ? 'Light' : 'Dark', exact: true }).click();
      await reference.getByRole('heading', { name: 'B. Buttons and boxes' }).scrollIntoViewIfNeeded();
      await reference.evaluate(() => document.fonts.ready);
      await reference.screenshot({ path: `/private/tmp/astryx-fields-shots/reference-${theme}-${width}.png` });
      await reference.close();
    }
  });
}

for (const fails of [false, true]) {
  test(`field download ${fails ? 'fails' : 'finishes'} while typing keeps focus and selection`, async ({ page }) => {
    let release!: () => void;
    let held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/FieldControl-*.js', async route => {
      await held;
      if (fails) await route.abort('failed'); else await route.continue();
    });
    await page.route('**/api/vault/status*', route => route.fulfill({ json: { vaultMode: true, exists: true, unlocked: false, ready: false, tenants: [] } }));
    await page.route('**/api/vault/unlock', route => route.fulfill({ json: { ok: false, error: 'Wrong passphrase.' } }));
    await page.goto('/');
    const pass = page.getByLabel('Passphrase', { exact: true });
    await expect(page.locator('.ax-control-stand-in #vu-pass')).toBeVisible();
    await pass.fill('sample secret');
    await pass.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 8));
    const box = page.locator('.ax-field').filter({ has: pass }).or(pass.and(page.locator('.ax-field')));
    const before = await box.boundingBox();
    release();
    await expect(page.locator(fails ? '[data-ax-failed] #vu-pass' : '.astryx-text-input #vu-pass')).toBeVisible();
    await expect(pass).toBeFocused();
    await expect(pass).toHaveValue('sample secret');
    expect(await pass.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([3, 8]);
    const after = await box.boundingBox();
    expect(after?.width).toBeCloseTo(before!.width, 0);
    expect(after?.height).toBeCloseTo(before!.height, 0);
    await expect(pass).toHaveAttribute('autocomplete', 'current-password');
    await pass.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Wrong passphrase.');
    await expect(pass).toHaveAttribute('aria-invalid', 'true');
    await expect(pass).toHaveAccessibleDescription('Wrong passphrase.');

    // Loading must not reclaim focus after the person has tabbed elsewhere.
    held = new Promise<void>(resolve => { release = resolve; });
    await page.reload();
    await expect(page.locator('.ax-control-stand-in #vu-pass')).toBeVisible();
    const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
    await unlock.focus();
    release();
    await expect(page.locator(fails ? '[data-ax-failed] #vu-pass' : '.astryx-text-input #vu-pass')).toBeVisible();
    await expect(unlock).toBeFocused();

    // The same boundary must keep multiline edits and the selection too.
    await page.unroute('**/api/vault/status*');
    held = new Promise<void>(resolve => { release = resolve; });
    await page.goto('/#lists');
    await page.reload();
    await page.getByRole('radio', { name: 'Paste them in' }).check();
    const area = page.getByRole('textbox', { name: 'One site per line, or separated by commas' });
    await expect(area.and(page.locator('.ax-field-plain'))).toBeVisible();
    await area.fill('example.com\nexample.org');
    await area.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 7));
    const areaBox = page.locator('.ax-field').filter({ has: area }).or(area.and(page.locator('.ax-field')));
    const areaBefore = await areaBox.boundingBox();
    release();
    await expect(area.and(page.locator(fails ? '[data-ax-failed] textarea' : '.astryx-text-area textarea'))).toBeVisible();
    await expect(area).toBeFocused();
    await expect(area).toHaveValue('example.com\nexample.org');
    expect(await area.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 7]);
    const areaAfter = await areaBox.boundingBox();
    expect(areaAfter?.width).toBeCloseTo(areaBefore!.width, 0);
    expect(areaAfter?.height).toBeCloseTo(areaBefore!.height, 0);
  });
}
