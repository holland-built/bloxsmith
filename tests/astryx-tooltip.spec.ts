import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

async function description(trigger: Locator) {
  return trigger.evaluate(el => (el.getAttribute('aria-describedby') || '').split(/\s+/)
    .map(id => document.getElementById(id)?.textContent || '').join(' ').trim());
}

async function openTip(page: Page, trigger: Locator) {
  const text = await description(trigger);
  expect(text).not.toBe('');
  return page.getByRole('tooltip').filter({ hasText: text });
}

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

for (const failure of [false, true]) {
  test(`Tip keeps its description, focus and controls through a ${failure ? 'failed' : 'delayed'} download`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await page.route(/\/TooltipLayer-[^/]+\.js$/, async route => {
      requests++;
      await gate;
      if (failure) await route.abort('failed');
      else await route.continue();
    });
    try {
      await page.setViewportSize({ width: 1024, height: 900 });
      await page.goto('/#infra');
      const trigger = page.getByRole('button', { name: 'How hosts are ranked' });
      await expect(trigger).toBeVisible();
      const original = await trigger.elementHandle();
      const text = await description(trigger);
      expect(text).toContain('How the list is ordered');
      await trigger.focus();
      const tip = await openTip(page, trigger);
      await expect(tip).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.blur();
      await trigger.hover();
      await expect(tip).toBeVisible();
      await page.mouse.move(0, 0);
      await trigger.focus();
      await expect.poll(() => requests, 'the Astryx tooltip is downloaded separately').toBeGreaterThan(0);
      release();
      if (failure) await expect(page.locator('[data-ax-failed]').first()).toBeAttached();
      else await expect(page.locator('.astryx-tooltip:visible')).toHaveCount(1);
      await expect(trigger).toBeFocused();
      expect(await trigger.evaluate((el, previous) => el === previous, original)).toBe(true);
      expect(await description(trigger)).toBe(text);
      await expect(trigger).toHaveAccessibleDescription('How the list is ordered Not online or waiting to be set up first, then a service not running, then Review, then busy, then not reported. Ties go by host name. Busy means CPU at or above 90% or memory at or above 80%.');
      const loadedTip = await openTip(page, trigger);
      await expect(loadedTip).toBeVisible();
      const box = await loadedTip.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth);
      await page.keyboard.press('Escape');
      await expect(loadedTip).toBeHidden();
      await page.keyboard.press('Shift');
      await expect(loadedTip).toBeHidden();
      await expect(trigger).toBeFocused();
    } finally { release(); }
  });
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440]) {
    for (const tab of ['daily', 'infra']) {
      test(`Tip picture ${tab} ${theme} ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript(t => localStorage.setItem('theme', t), theme);
        await page.goto(`/#${tab}`);
        const trigger = tab === 'daily'
          ? page.locator('.dy-tipwrap').filter({ hasText: 'top 10' })
          : page.getByRole('button', { name: 'How hosts are ranked' });
        await expect(trigger).toBeVisible();
        await trigger.hover();
        const tip = await openTip(page, trigger);
        await expect(tip).toBeVisible();
        const box = await tip.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        await page.evaluate(() => document.fonts.ready);
        const directory = '/private/tmp/astryx-tooltip-shots';
        mkdirSync(directory, { recursive: true });
        await page.screenshot({ path: `${directory}/${process.env.TIP_SHOTS_PHASE || 'after'}-${tab}-${theme}-${width}.png`, animations: 'disabled' });
      });
    }
  }
}
