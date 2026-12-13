import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The ways into the customer demo (/present.html) from the app, and the three
// job buttons beside it on Overview.
const LINKS = [
  ['Reserve an IP', '#automate?job=ip'], ['Build a site', '#automate?job=branch'],
  ['Block a website', '#lists'], ['Present a demo', 'present.html'],
];
const actions = (page: Page) => page.getByRole('navigation', { name: 'Start a job' });
async function world(page: Page, groups?: Record<string, boolean>) {
  await installBaselineWorld(page);
  if (groups) await page.route('**/api/vault/status*', async (route) => route.fulfill({ json:
    { exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups: { ...groups, rev: 1 } } }));
}

for (const [width, height] of [[1440, 900], [1000, 900], [834, 1112], [768, 1024], [390, 844], [320, 640]]) for (const theme of ['light', 'dark'] as const) {
  test(`Overview's four buttons fit and read at ${width} wide, ${theme}`, async ({ page }) => {
    await world(page);
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.setViewportSize({ width, height });
    await page.goto('/#overview');
    const links = actions(page).getByRole('link');
    await expect(links).toHaveText(LINKS.map(([name]) => name));
    expect(await links.evaluateAll((els) => els.map((a) => a.getAttribute('href')))).toEqual(LINKS.map(([, href]) => href));
    const boxes = await links.evaluateAll((els) => els.map((a) => {
      const r = a.getBoundingClientRect();
      return { y: Math.round(r.y), w: Math.round(r.width), h: r.height, clipped: a.scrollWidth > a.clientWidth };
    }));
    for (const b of boxes) {
      expect(b.clipped).toBe(false);
      expect(b.h).toBeGreaterThanOrEqual(44);
      expect(Math.abs(b.w - boxes[0].w)).toBeLessThanOrEqual(1);
    }
    expect(new Set(boxes.map((b) => b.y)).size).toBe(width < 1000 ? 2 : 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(links.last()).toHaveCSS('background-color', 'rgb(16, 61, 43)');
    await expect(links.last()).toHaveCSS('color', 'rgb(255, 255, 255)');
  });
}

test('Present a demo opens the customer demo, and Back returns to Overview', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await actions(page).getByRole('link', { name: 'Present a demo' }).click();
  await expect(page).toHaveURL(/\/present\.html$/);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await page.goBack();
  await expect(page.locator('main h1')).toHaveText('Overview');
});

test('with the Demo switch off, the job buttons stay and nothing leads to the demo', async ({ page }) => {
  await world(page, { product: true, health: true, demo: false });
  await page.goto('/#overview');
  await expect(actions(page).getByRole('link')).toHaveText(LINKS.slice(0, 3).map(([name]) => name));
  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('dialog').locator('input');
  await box.fill('present a demo');
  await expect(page.getByRole('dialog').getByText('Present a demo', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const header = page.locator('header').getByRole('textbox').or(page.locator('header').getByRole('searchbox')).first();
  await header.fill('present a demo');
  await header.press('Enter');
  await page.goto('/#demos');
  await expect(page.locator('main [data-group-off]')).toBeVisible();
  await expect(page.locator('a[href^="present.html"]')).toHaveCount(0);
});

test('both searches open the customer demo by name', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const header = page.locator('header').getByRole('textbox').or(page.locator('header').getByRole('searchbox')).first();
  await header.fill('present a demo');
  await header.press('Enter');
  await expect(page).toHaveURL(/\/present\.html$/);
  await page.goto('/#overview');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog').locator('input').fill('present a demo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/present\.html$/);
});

test('Check readiness lists all seven samples, and keeps the place in a demo already going', async ({ page }) => {
  await page.goto('/present.html');
  await expect(page.locator('.pv-fold')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.goto('/#demos');
  await page.locator('main').getByRole('link', { name: /Check readiness/ }).click();
  await expect(page.locator('main h1')).toHaveText('Present a demo');
  await expect(page.locator('.pv-fold .pv-fact')).toHaveCount(7);
  for (const one of await page.locator('.pv-fold .pv-fact').all()) await expect(one).toContainText('Ready');
  await page.getByRole('button', { name: 'Resume · Stop 2' }).click();
  await expect(page.getByRole('region', { name: 'Presenter controls' })).toContainText('Stop 2 of 7');
});

for (const link of ['Check readiness', 'Present a demo']) {
  test(`${link}: a reload keeps the stop, and time spent in the app is not counted`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
    const bar = page.getByRole('region', { name: 'Presenter controls' });
    const open = async () => {
      await page.goto('/#demos');
      await page.clock.runFor('00:01'); // the stopped clock also holds a page that is still loading
      await page.locator('main').getByRole('link', { name: new RegExp(link) }).click();
    };
    await open();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await bar.getByRole('button', { name: 'Next', exact: true }).click();
    await page.clock.runFor('00:20');
    await page.reload();
    await expect(bar).toContainText('Stop 2 of 7');
    await expect(page.getByTestId('time-used')).toHaveText('0:20 used');
    await page.goto('/#overview');
    await page.clock.runFor('30:00');
    await open();
    await page.getByRole('button', { name: 'Resume · Stop 2' }).click();
    await page.clock.runFor('00:05');
    await expect(page.getByTestId('time-used')).toHaveText('0:25 used');
  });
}
