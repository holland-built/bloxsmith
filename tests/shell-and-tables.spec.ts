import { test, expect } from './fixtures';
import { installFixtures } from './page-fixtures';

// GUI audit round 1, job w2 (2026-11-25): the phone table scroll cue (A1, C3,
// B5), the phone bar showing where you are (A12, D13, E3), the side menu not
// jumping when the current item is bold (E4), and a one-tile strip (B7).

// A1, C3, B5. On a phone a wide table used to swipe sideways behind a fade at
// its right edge. Round 2 (r2a) stacks each row as a block instead, so there is
// nothing off to the right: no swipe and no fade.
test('on a phone a wide table stacks its rows, so it neither swipes nor fades', async ({ page }) => {
  await installFixtures(page, 'network');
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#network');
  const scroller = page.locator('[data-panel-id="network-dhcp-leases"] table').first().locator('xpath=..');
  await expect(scroller).toBeVisible();
  await page.waitForTimeout(300);
  const wide = await scroller.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(wide, 'the lease table should fit a phone screen').toBe(false);
  const fade = await scroller.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--scroll-cue-end')) || 0);
  expect(fade).toBe(0);
});

test('on a wide screen a table that fits has no fade', async ({ page }) => {
  await installFixtures(page, 'network');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#network');
  const scroller = page.locator('[data-panel-id="network-dhcp-leases"] table').first().locator('xpath=..');
  await expect(scroller).toBeVisible();
  await page.waitForTimeout(300);
  const fade = await scroller.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--scroll-cue-end')) || 0);
  expect(fade).toBe(0);
});

// A12, D13, E3. All pages replaces the phone bottom bar. The current
// page is named in words and is the only menu entry marked current.
for (const [id, name] of [['value', 'Monthly results'], ['provision', 'Create a network'], ['lists', 'Block or allow websites'], ['made', 'Undo a job']] as const) {
  test(`on a phone All pages names the current page on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto(`/#${id}`);
    await page.getByRole('button', { name: 'All pages', exact: true }).click();
    const bar = page.getByRole('menu', { name: 'All pages' });
    await expect(bar).toBeVisible();
    const current = bar.locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAccessibleName(name);
    await expect(current).toBeVisible();
    // The name is shown in words, not only read out.
    // Measured on the lasting menu: the stand-in is swapped out as it loads.
    await expect(bar.locator('xpath=ancestor-or-self::*[contains(@class,"ax-menu-fallback")]')).toHaveCount(0);
    const shown = await current.evaluate((el, label) => {
      const r = [...el.querySelectorAll('span')].find((s) => s.textContent === label)?.getBoundingClientRect();
      return !!r && r.width > 20 && r.height > 8;
    }, name);
    expect(shown).toBe(true);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
  });
}

test('on a phone a page is marked once in All pages', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#daily');
  await page.getByRole('button', { name: 'All pages', exact: true }).click();
  const bar = page.getByRole('menu', { name: 'All pages' });
  await expect(bar.getByRole('menuitem', { name: 'Morning review', exact: true })).toHaveCount(1);
  await expect(bar.getByRole('menuitem', { name: 'Morning review', exact: true })).toHaveAttribute('href', '#daily');
  await expect(bar.locator('[aria-current="page"]')).toHaveAccessibleName('Morning review');
  await expect(bar.locator('[aria-current]')).toHaveCount(1);
});

// E4. On Build a chart the bold current item wrapped to two lines, and every
// item below it dropped 8px, so the menu jumped when you changed pages.
test('the side menu items stay in place when the current item turns bold', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tops = async (hash: string) => {
    await page.goto(`/${hash}`);
    const rail = page.locator('[data-job-rail]');
    // On #ai the Ask group is marked; on #chart the Build a chart link is.
    await expect(rail.locator('[aria-current]')).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);
    return rail.locator(':scope > .frame-link, :scope > [data-nav-group] > button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  };
  const onAi = await tops('#ai');
  const onChart = await tops('#chart');
  expect(onChart).toEqual(onAi);
  // Bold is still the non-colour sign of the current item.
  const weight = await page.locator('[data-job-rail] [aria-current="page"]').evaluate((e) => getComputedStyle(e).fontWeight);
  expect(Number(weight)).toBeGreaterThanOrEqual(600);
});

// B7. A strip with one tile fell back to the six-column default, so the tile
// filled a sixth of the row and the rest was an empty grey slab.
for (const width of [1440]) {
  test(`a strip with one tile fills its row at ${width}`, async ({ page }) => {
    await installFixtures(page, 'assets');
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#assets');
    const strip = page.locator('[data-panel-id="assets-coverage"] ul[aria-label="Coverage gaps"]');
    await expect(strip.locator(':scope > li')).toHaveCount(1);
    const [s, t] = await Promise.all([strip.boundingBox(), strip.locator(':scope > li').boundingBox()]);
    expect(t!.width).toBeGreaterThan(s!.width - 4);
  });
}

// Search result is outside the page menu. Opening and dismissing that menu
// must preserve both the current query and the page that names it.
test('on a phone All pages keeps the current search intact', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#dossier?q=app-dc1-prod.acme.corp');
  await expect(page.getByRole('heading', { level: 1, name: 'Search result — everything about app-dc1-prod.acme.corp' })).toBeAttached();
  await expect(page.getByRole('textbox', { name: 'Search everything', exact: true })).toHaveValue('app-dc1-prod.acme.corp');
  await page.getByRole('button', { name: 'All pages', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'All pages' }).locator('[aria-current="page"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#dossier\?q=app-dc1-prod\.acme\.corp$/);
});

test('the Search result heading and search box follow a new search', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#dossier?q=alpha.example');
  const search = page.getByRole('textbox', { name: 'Search everything', exact: true });
  await expect(search).toHaveValue('alpha.example');
  await page.evaluate(() => { location.hash = 'dossier?q=beta.example'; });
  await expect(search).toHaveValue('beta.example');
  await expect(page.getByRole('heading', { level: 1, name: 'Search result — everything about beta.example' })).toBeAttached();
  await expect(page).toHaveURL(/#dossier\?q=beta\.example$/);
});

// Codex review of w2 pinned the swiping table's focus ring. The phone table no
// longer swipes (r2a), so what a keyboard reaches is each row's own button, and
// that button, laid over the row, must cover the whole stacked block.
test('on a phone the button that opens a row covers the whole stacked row', async ({ page }) => {
  await installFixtures(page, 'daily');
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#daily');
  const row = page.locator('[data-panel-id="daily-top-capacity-risks"] tbody tr').first();
  const open = row.locator('[data-row-open]');
  await expect(open).toBeAttached();
  const [r, b] = await Promise.all([row.boundingBox(), open.boundingBox()]);
  expect(r && b, 'row or button has no box').toBeTruthy();
  expect(Math.abs(b!.x - r!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(b!.y - r!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(b!.width - r!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(b!.height - r!.height)).toBeLessThanOrEqual(1);
});
