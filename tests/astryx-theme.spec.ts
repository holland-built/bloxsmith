import { test, expect, openPartsMenu, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'touch' : 'mouse', () => {
    test.use({ hasTouch, viewport: { width: 1024, height: 900 } });
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`Inter is the computed font inside the ${colorScheme} Astryx Theme wrapper`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto('/#overview');
        const wrapper = page.locator('#root > [data-astryx-theme="bloxsmith-house"]');
        await expect(wrapper).toBeVisible();
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(hasTouch);
        await page.evaluate(() => document.fonts.ready);
        for (const element of [wrapper, wrapper.locator('h1'), wrapper.locator('button').first()]) {
          await expect(element).toHaveCSS('font-family', /^Inter,/);
        }
        expect(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Inter' && f.status === 'loaded'))).toBe(true);
        expect(await page.evaluate(() => [...document.fonts].some(f => /Figtree/i.test(f.family)))).toBe(false);
        const body = await page.locator('body').evaluate(el => {
          const style = getComputedStyle(el);
          return { fontSize: style.fontSize, lineHeight: style.lineHeight };
        });
        await expect(wrapper).toHaveCSS('font-size', body.fontSize);
        await expect(wrapper).toHaveCSS('line-height', body.lineHeight);
        // Overview's first paragraph is the large status line. Test its
        // chosen leading and the inherited defaults on plain text separately.
        await expect(wrapper.locator('main .ov-status')).toHaveCSS('line-height', '28px');
        const paragraph = await wrapper.evaluate(root => {
          const el = root.appendChild(document.createElement('p'));
          const leading = getComputedStyle(el).lineHeight;
          el.remove();
          return leading;
        });
        expect(paragraph).toBe(body.lineHeight);
        const heading = await wrapper.evaluate(main => {
          const el = main.appendChild(document.createElement('h2'));
          const style = getComputedStyle(el);
          const leading = parseFloat(style.lineHeight) / parseFloat(style.fontSize);
          el.remove();
          return leading;
        });
        const bodyLeading = parseFloat(body.lineHeight) / parseFloat(body.fontSize);
        expect(Number.isFinite(bodyLeading)).toBe(true);
        expect(Number.isFinite(heading)).toBe(true);
        expect(heading).toBe(bodyLeading);
        await openSettings(page);
        await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCSS('font-family', /^Inter,/);
      });
    }
  });
}

test('html and Astryx keep the effective theme through Auto, light and dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#overview');
  const html = page.locator('html');
  const wrapper = page.locator('#root > [data-astryx-theme="bloxsmith-house"]');
  const look = async (name: string) => {
    await openPartsMenu(page);
    await page.getByRole('radio', { name: `${name} theme`, exact: true }).click();
    await page.keyboard.press('Escape');
  };
  async function effective(mode: 'light' | 'dark') {
    await expect(html).toHaveAttribute('data-theme', mode);
    await expect(wrapper).toHaveAttribute('data-theme', mode);
    await expect(wrapper).toHaveCSS('color-scheme', mode);
  }
  await effective('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await effective('dark');
  await look('Light'); // Independent of the dark computer.
  await effective('light');
  await page.reload();
  await effective('light');
  await look('Dark');
  await effective('dark');
  await page.reload();
  await effective('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await effective('dark');
  await look('Auto');
  await effective('light');
  await page.reload();
  await effective('light');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await effective('dark');
});

test('body smoothing and a plain button retain the pre-Astryx defaults', async ({ page }) => {
  await page.goto('/#overview');
  await expect(page.locator('#root > [data-astryx-theme]')).toBeVisible();
  const defaults = await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Plain button';
    document.querySelector('#root > [data-astryx-theme]')!.append(button);
    const values = {
      smoothing: getComputedStyle(document.body).getPropertyValue('-webkit-font-smoothing'),
      cursor: getComputedStyle(button).cursor,
    };
    button.remove();
    return values;
  });
  // origin/master's Tailwind reset leaves these browser defaults alone.
  expect(defaults).toEqual({ smoothing: 'auto', cursor: 'default' });
});

for (const [route, report] of [
  ['health-report', '.health-report'],
  ['protected-demo', '.pn-print'],
  ['value', '.vl-report'],
]) {
  test(`${route}: print forces the root and Astryx wrapper to light`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`/#${route}`);
    await expect(page.locator(report)).toBeAttached();
    const wrapper = page.locator('#root > [data-astryx-theme]');
    await expect(wrapper).toHaveCSS('color-scheme', 'dark');
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
    await expect(wrapper).toHaveCSS('color-scheme', 'light');
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect(wrapper).toHaveCSS('color-scheme', 'dark');
  });
}
