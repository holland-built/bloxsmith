import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

async function openTip(page: Page, trigger: Locator) {
  await trigger.hover();
  const tip = page.getByRole('tooltip').filter({ visible: true });
  await expect(tip).toHaveCount(1);
  await expect(tip).toBeVisible();
  return tip;
}

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 1000 } });
  for (const fallback of [false, true]) {
    test(`ranking help opens below and leaves Arrange panels tappable (${fallback ? 'fallback' : 'Astryx'})`, async ({ page }) => {
      if (fallback) await page.route(/\/TooltipLayer-[^/]+\.js$/, route => route.abort('failed'));
      await page.goto('/#infra');
      const trigger = page.getByRole('button', { name: 'How hosts are ranked' });
      await trigger.tap();
      const tip = page.getByRole('tooltip').filter({ visible: true });
      if (fallback) await expect(page.locator('[data-ax-failed]').first()).toBeAttached();
      else await expect(page.locator('.astryx-tooltip:visible')).toHaveCount(1);
      await expect.poll(async () => {
        const a = (await trigger.boundingBox())!;
        const t = (await tip.boundingBox())!;
        return t.y - (a.y + a.height);
      }).toBeGreaterThanOrEqual(7);
      await page.getByRole('button', { name: 'Arrange panels', exact: true }).tap();
      await expect(page.locator('[data-arrange-dialog]')).toBeVisible();
      await expect(tip).toBeHidden();
    });
  }
});

test.describe('short phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 480 } });
  for (const fallback of [false, true]) {
    test(`ranking help never covers its trigger and can be read whole (${fallback ? 'fallback' : 'Astryx'})`, async ({ page }) => {
      if (fallback) await page.route(/\/TooltipLayer-[^/]+\.js$/, route => route.abort('failed'));
      await page.goto('/#infra');
      const trigger = page.getByRole('button', { name: 'How hosts are ranked' });
      await trigger.tap();
      const tip = page.getByRole('tooltip').filter({ visible: true });
      if (fallback) await expect(page.locator('[data-ax-failed]').first()).toBeAttached();
      else await expect(page.locator('.astryx-tooltip:visible')).toHaveCount(1);
      await expect(tip).toBeVisible();
      await page.waitForTimeout(300);
      const apart = async () => {
        const a = (await trigger.boundingBox())!;
        const t = (await tip.boundingBox())!;
        return t.y >= a.y + a.height + 7 || t.y + t.height <= a.y - 7;
      };
      expect(await apart(), 'the tip sits clear of its trigger').toBe(true);
      // Whatever side the app picked, scrolling the page brings the whole tip into view.
      const t = (await tip.boundingBox())!;
      if (t.y + t.height > 480) await page.evaluate(by => window.scrollBy(0, by), t.y + t.height - 480 + 8);
      if (t.y < 0) await page.evaluate(by => window.scrollBy(0, by), t.y - 8);
      await expect.poll(async () => {
        const box = (await tip.boundingBox())!;
        return box.y >= 0 && box.y + box.height <= 480;
      }).toBe(true);
      await expect(tip).toBeVisible();
      expect(await apart(), 'still clear of its trigger after scrolling').toBe(true);
    });
  }
});

test.describe('open and closed by hand', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });
  for (const fallback of [false, true]) {
    const name = fallback ? 'fallback' : 'Astryx';
    const setUp = async (page: Page) => {
      if (fallback) await page.route(/\/TooltipLayer-[^/]+\.js$/, route => route.abort('failed'));
      await page.goto('/#overview');
      const trigger = page.locator('.br-label').filter({ hasText: 'New issues' });
      await trigger.waitFor();
      await page.waitForTimeout(400);
      return { trigger, tip: page.getByRole('tooltip').filter({ visible: true }) };
    };

    test(`a tip closed by a second click stays closed when the pointer leaves (${name})`, async ({ page }) => {
      const { trigger, tip } = await setUp(page);
      await trigger.hover();
      await expect(tip).toBeVisible();
      await trigger.click();
      await expect(tip).toBeVisible();
      await trigger.click();
      await expect(tip).toBeHidden();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await expect(tip).toBeHidden();
    });

    test(`Escape on the tip closes it only until the pointer leaves (${name})`, async ({ page }) => {
      const { trigger, tip } = await setUp(page);
      await trigger.hover();
      await expect(tip).toBeVisible();
      const t = (await tip.boundingBox())!;
      await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
      await page.mouse.move(0, 0);
      await trigger.hover();
      await expect(tip, 'the next hover opens it').toBeVisible();
      await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
      await page.mouse.move(0, 0);
      await trigger.focus();
      await expect(tip, 'the next keyboard focus opens it').toBeVisible();
    });

    test(`a keyboard-opened tip stays open while text on it is selected (${name})`, async ({ page }) => {
      const { trigger, tip } = await setUp(page);
      await trigger.focus();
      await expect(tip).toBeVisible();
      // A person reads before selecting; Astryx also ignores presses that land
      // while its layer is still arriving.
      await page.waitForTimeout(600);
      const t = (await tip.boundingBox())!;
      await page.mouse.move(t.x + 14, t.y + t.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(200);
      await expect(tip).toBeVisible();
      await page.mouse.move(t.x + t.width - 14, t.y + t.height / 2, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      await expect(tip).toBeVisible();
      expect(await page.evaluate(() => String(getSelection()))).not.toBe('');
    });
  }
});

for (const target of ['edge', 'gap']) {
  for (const fallback of [false, true]) {
    test(`pointer can rest on the ${target} (${fallback ? 'fallback' : 'Astryx'})`, async ({ page }) => {
      if (fallback) await page.route(/\/TooltipLayer-[^/]+\.js$/, route => route.abort('failed'));
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto('/#overview');
      const trigger = page.locator('.br-label').filter({ hasText: 'New issues' });
      // The section slides up 12px as it arrives, and the row is only 20px
      // tall: hovering before it lands leaves the pointer under the row.
      await trigger.evaluate((el) => Promise.all(document.getAnimations()
        .filter((a) => (a.effect as KeyframeEffect | null)?.target?.contains(el)).map((a) => a.finished)));
      const tip = await openTip(page, trigger);
      await expect(page.locator(fallback ? '[data-ax-failed]' : '.astryx-tooltip:visible').first()).toBeAttached();
      const t = (await tip.boundingBox())!;
      const a = (await trigger.boundingBox())!;
      const x = Math.max(a.x, t.x) + 2;
      const below = t.y > a.y;
      const y = target === 'edge' ? t.y + 1 : below ? a.y + a.height + 4 : a.y - 4;
      await page.mouse.move(x, y);
      await page.waitForTimeout(250);
      await expect(tip).toBeVisible();
      await page.mouse.move(t.x + 1, t.y + t.height / 2);
      await page.waitForTimeout(250);
      await expect(tip).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(tip).toBeHidden();
    });
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`ranking help keeps card colours and copy size ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(t => localStorage.setItem('theme', t), theme);
      await page.goto('/#infra');
      const tip = await openTip(page, page.getByRole('button', { name: 'How hosts are ranked' }));
      const actual = await tip.evaluate(el => {
        const style = getComputedStyle(el);
        const sample = document.createElement('span');
        sample.style.cssText = 'font-size:var(--text-copy);background:var(--color-card);border:1px solid var(--color-card-border)';
        document.body.append(sample);
        const expected = getComputedStyle(sample);
        const result = { actual: [style.fontSize, style.backgroundColor, style.borderTopColor], expected: [expected.fontSize, expected.backgroundColor, expected.borderTopColor] };
        sample.remove();
        return result;
      });
      expect(actual.actual).toEqual(actual.expected);
    });

    for (const place of ['audit', 'briefing', 'updated', 'daily']) {
      test(`placement picture ${place} ${theme} ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript(t => localStorage.setItem('theme', t), theme);
        await page.goto(`/#${place === 'audit' ? 'audit' : place === 'daily' ? 'daily' : 'overview'}`);
        const trigger = place === 'audit' ? page.locator('.au-cmd .ov-tipwrap')
          : place === 'briefing' ? page.locator('.br-label').filter({ hasText: 'New issues' })
          : place === 'updated' ? page.locator('.br-updated .ov-tipwrap')
          : page.locator('.dy-tipwrap').filter({ hasText: 'top 10' });
        await trigger.waitFor();
        await page.evaluate(() => document.fonts.ready);
        // Let the page's one-time entrance motion finish before hovering, so
        // the row does not slide out from under a resting pointer.
        await page.waitForTimeout(400);
        const tip = await openTip(page, trigger);
        // And the tip's own entrance motion.
        await tip.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
        await page.waitForTimeout(400);
        const a = (await trigger.boundingBox())!;
        const t = (await tip.boundingBox())!;
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        const right = place === 'updated' || place === 'daily';
        const expectedLeft = Math.max(8, Math.min(right ? a.x + a.width - t.width : a.x, clientWidth - t.width - 8));
        const directory = '/private/tmp/astryx-tooltip-shots';
        mkdirSync(directory, { recursive: true });
        await page.screenshot({ path: `${directory}/${process.env.TIP_SHOTS_PHASE || 'fixed'}-${place}-${theme}-${width}.png`, animations: 'disabled' });
        expect(t.x).toBeCloseTo(expectedLeft, 0);
        if (place === 'audit') expect(t.y).toBeCloseTo(a.y + a.height + 8, 0);
        if (place === 'briefing' || place === 'updated') expect(t.width).toBeLessThanOrEqual(Math.min(280, width - 64));
      });
    }
  }
}
