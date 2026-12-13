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
    await expect(page.locator('input.ax-field.ax-input#vu-pass')).toBeVisible();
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

// Master measured 556,155 B on this route before fields moved to Astryx; a
// lazy Astryx TextInput took it to 860,499 B. Native fields must stay near
// master: measured 556,660 B (2026-12-11). Later steps on the same route
// (Skeleton, dialogs) share the route budget, so this follows it: 562,000 B.
// The TextInput/TextArea chunk check below is what catches Astryx fields.
const NEAR_MASTER_JS = 562_000;

test('Create a network keeps its JavaScript near master', async ({ page }) => {
  const bytes = new Map<string, number>();
  const pending: Promise<unknown>[] = [];
  page.on('response', res => {
    const file = new URL(res.url()).pathname;
    if (file.endsWith('.js')) pending.push(res.body().then(b => bytes.set(file, b.length)));
  });
  await page.goto('/#automate?job=network');
  await expect(page.locator('[data-wizard="job-network"] .wizard-count strong')).toHaveText('1 of 5');
  await page.waitForLoadState('networkidle');
  await Promise.all(pending);
  const total = [...bytes.values()].reduce((a, b) => a + b, 0);
  console.log(`astryx-fields: /#automate?job=network pulled ${total} B of JavaScript`);
  expect([...bytes.keys()].filter(file => /FieldControl|TextInput|TextArea/.test(file))).toEqual([]);
  expect(total, `pulled ${total} B of JavaScript`).toBeLessThanOrEqual(NEAR_MASTER_JS);
});

test('a native field keeps focus, selection, autocomplete, Enter and its error', async ({ page }) => {
  await page.route('**/api/vault/status*', route => route.fulfill({ json: { vaultMode: true, exists: true, unlocked: false, ready: false, tenants: [] } }));
  await page.route('**/api/vault/unlock', route => route.fulfill({ json: { ok: false, error: 'Wrong passphrase.' } }));
  await page.goto('/');
  const pass = page.getByLabel('Passphrase', { exact: true });
  await expect(pass).toHaveClass(/\bax-field\b/);
  await pass.fill('sample secret');
  await pass.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 8));
  await expect(pass).toBeFocused();
  expect(await pass.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([3, 8]);
  await expect(pass).toHaveAttribute('autocomplete', 'current-password');
  // Astryx sm geometry: a 2px outline 2px outside the box while focused.
  expect(await pass.evaluate(el => { const cs = getComputedStyle(el); return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset]; })).toEqual(['solid', '2px', '2px']);
  await pass.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Wrong passphrase.');
  await expect(pass).toHaveAttribute('aria-invalid', 'true');
  await expect(pass).toHaveAccessibleDescription('Wrong passphrase.');
  await expect(pass).toHaveValue('sample secret');
  // A focused wrong entry keeps its red edge, as before the move.
  await expect(pass).toBeFocused();
  const red = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--color-crit)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  await expect(pass).toHaveCSS('border-top-color', red);
  // Text boxes keep the shared FIELD_CLS height, so they match the selects beside them.
  expect(await pass.evaluate(el => getComputedStyle(el).paddingTop)).toBe('6px');

  // Multiline fields use the same entry point and keep edits and selection.
  await page.unroute('**/api/vault/status*');
  await page.goto('/#lists');
  await page.reload();
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  const area = page.getByRole('textbox', { name: 'One website per line, or separated by commas' });
  await expect(area).toHaveClass(/\bax-textarea\b/);
  await area.fill('example.com\nexample.org');
  await area.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 7));
  await expect(area).toBeFocused();
  await expect(area).toHaveValue('example.com\nexample.org');
  expect(await area.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 7]);
});
