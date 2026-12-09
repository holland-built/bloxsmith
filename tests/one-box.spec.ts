import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, openTask } from './page-fixtures';
import { startJob } from './wizard-helpers';

// A long list is one box (ui/src/components/FilterSelect.jsx): it reads as a
// text box, opens a list under it, and typing narrows the list. Owner's pick
// B 1, "One box". It replaced a search box stacked on a dropdown.

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const MINE = ['lab-IP-Space', 'lab-lab-test-demo', 'default-lab'];
const spaces = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `ipam/ip_space/${i}`,
  name: MINE[i] ?? `Site ${i}`,
  yours: i < MINE.length,
  reason: i < MINE.length ? 'Matches your name' : `${i} of 900 addresses free`,
}));

async function world(page: Page, n = 848) {
  await installBaselineWorld(page);
  await page.route('**/api/desk/runs', (r) => r.fulfill(json({ runs: [] })));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: spaces(n) })));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: spaces(n) })));
}
async function automate(page: Page, n?: number) {
  await world(page, n);
  await startJob(page, 'network');
  const box = page.locator('[data-automate-job]:not([hidden])').getByRole('combobox', { name: 'IP space', exact: true });
  await expect(box).toHaveValue('lab-IP-Space');
  return box;
}
const list = (page: Page) => page.getByRole('listbox', { name: 'IP space', exact: true });
const rows = (page: Page) => list(page).getByRole('option');
const count = (page: Page) => page.locator('[data-filter-count]');
// The row the box says is marked.
const marked = async (page: Page, box: Locator) => {
  const id = await box.getAttribute('aria-activedescendant');
  return id ? page.locator(`[id="${id}"]`).locator('> :first-child').textContent() : null;
};

test('closed, it is one box holding the pick; there is no second control', async ({ page }) => {
  const box = await automate(page);
  const field = page.locator('[data-automate-job]:not([hidden])').getByRole('group', { name: 'IP space', exact: true });
  expect(await box.evaluate((el) => el.tagName)).toBe('INPUT');
  await expect(field.locator('input, select, button')).toHaveCount(1);
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(list(page)).toHaveCount(0);
});

test('mouse: a click opens it, yours first with the reason on the right, the pick tinted, and a click picks', async ({ page }) => {
  const box = await automate(page);
  await box.click();
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  expect(await box.getAttribute('aria-controls')).toBe(await list(page).getAttribute('id'));
  // The pick stays in the box, selected, so typing replaces it.
  await expect(box).toHaveValue('lab-IP-Space');
  expect(await box.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe('lab-IP-Space');

  const mine = rows(page).filter({ hasText: 'lab-IP-Space' });
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(mine)).not.toBe(await bg(rows(page).nth(2)));
  const name = (await mine.getByText('lab-IP-Space').boundingBox())!;
  const note = (await mine.getByText('Matches your name').boundingBox())!;
  const row = (await mine.boundingBox())!;
  expect(note.x).toBeGreaterThan(name.x + name.width);
  expect(row.x + row.width - (note.x + note.width)).toBeLessThan(16);

  await box.fill('lab');
  await expect(rows(page)).toHaveCount(3);
  await expect(count(page)).toHaveText('3 of 848 match');
  // The count is the last line of the open list, under the rows.
  expect((await count(page).boundingBox())!.y).toBeGreaterThan((await rows(page).last().boundingBox())!.y);
  await rows(page).filter({ hasText: 'default-lab' }).click();
  await expect(box).toHaveValue('default-lab');
  await expect(list(page)).toHaveCount(0);
  await expect(box).toBeFocused();
});

test('keyboard: arrows open and move, Enter picks, typing after a pick starts over', async ({ page }) => {
  const box = await automate(page);
  await box.focus();
  // Focus alone opens nothing.
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(list(page)).toBeVisible();
  expect(await marked(page, box)).toBe('lab-IP-Space');
  await page.keyboard.press('ArrowDown');
  expect(await marked(page, box)).toBe('lab-lab-test-demo');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect(await marked(page, box)).toBe('Pick an IP space');
  await page.keyboard.press('ArrowUp');
  expect(await marked(page, box)).toBe('Pick an IP space');
  await expect(box).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('lab-lab-test-demo');
  await expect(list(page)).toHaveCount(0);

  await page.keyboard.type('default');
  await expect(box).toHaveValue('default');
  expect(await marked(page, box)).toBe('default-lab');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('default-lab');
});

test('keyboard: the marked row can be seen, and is scrolled into view', async ({ page }) => {
  const box = await automate(page);
  await box.focus();
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown');
  const id = (await box.getAttribute('aria-activedescendant'))!;
  const row = page.locator(`[id="${id}"]`);
  const r = (await row.boundingBox())!;
  const l = (await list(page).boundingBox())!;
  expect(r.y).toBeGreaterThanOrEqual(l.y - 1);
  expect(r.y + r.height).toBeLessThanOrEqual(l.y + l.height + 1);
  const ring = (el: Element) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}`;
  expect(await row.evaluate(ring)).toBe('solid 2px');
  expect(await rows(page).nth(2).evaluate(ring)).not.toBe('solid 2px');
});

test('Escape puts the pick back, and does nothing else', async ({ page }) => {
  const box = await automate(page);
  await box.fill('site 70');
  await expect(rows(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('lab-IP-Space');
  await expect(list(page)).toHaveCount(0);
  await expect(box).toBeFocused();
});

test('nothing is picked silently: Tab, a click away, no match, or clearing the box', async ({ page }) => {
  const box = await automate(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/ipam/subnets')) asked.push(r.url()); });
  await box.fill('default');
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue('lab-IP-Space');
  await expect(box).not.toBeFocused();
  await expect(list(page)).toHaveCount(0);

  await box.fill('default');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(box).toHaveValue('lab-IP-Space');

  await box.fill('zzz');
  await expect(count(page)).toHaveText('No IP space matches “zzz”.');
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('zzz');
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue('lab-IP-Space');

  await box.fill('');
  expect(await marked(page, box)).toBeNull();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue('lab-IP-Space');
  expect(asked).toEqual([]);
});

test('the list changing under the mark drops the mark, so Enter takes no row that moved there', async ({ page }) => {
  await installBaselineWorld(page);
  // Get an address shows the plain list first; the ranked one, in another
  // order, replaces it when it answers.
  let send = () => {};
  const held = new Promise<void>((ok) => { send = ok; });
  const plain = spaces(12).map((s) => ({ ...s, yours: false, reason: '' }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: plain })));
  await page.route('**/api/desk/spaces*', async (r) => { await held; await r.fulfill(json({ spaces: [...plain].reverse() })); });
  await page.goto('/#selfservice');
  const card = await openTask(page, 'address');
  const box = card.getByRole('combobox', { name: 'IP space', exact: true });
  await expect(box).toHaveJSProperty('tagName', 'INPUT');
  await box.focus();
  await page.keyboard.press('ArrowDown');
  expect(await marked(page, box)).toBe('lab-IP-Space');
  send();
  await expect(rows(page).first()).toHaveText('Site 11');
  expect(await marked(page, box)).toBeNull();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue('');
});

test('a long list: 50 rows, a line saying so, and the pick is always among them', async ({ page }) => {
  const box = await automate(page);
  await box.fill('site');
  await expect(rows(page)).toHaveCount(50);
  await expect(count(page)).toHaveText('845 of 848 match. First 50 shown, keep typing to narrow it.');
  await expect(page.getByRole('status').filter({ hasText: '845 of 848 match' })).toBeAttached();
  await box.fill('Site 700');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('Site 700');
  await page.keyboard.press('ArrowDown');
  await expect(rows(page)).toHaveCount(51); // the row that clears it, and 50
  await expect(rows(page).filter({ hasText: 'Site 700' })).toHaveAttribute('aria-selected', 'true');
  expect(await marked(page, box)).toBe('Site 700');
  await expect(count(page)).toHaveText('First 50 of 848 shown. Type to narrow it.');
});

test('the first row takes the pick back out', async ({ page }) => {
  const box = await automate(page);
  await box.click();
  await rows(page).filter({ hasText: 'Pick an IP space' }).click();
  await expect(box).toHaveValue('');
  await expect(box).toHaveAttribute('placeholder', 'Pick an IP space');
});

test('it is off until the question before it is answered, and closes when that is taken back', async ({ page }) => {
  await world(page);
  const subnets = Array.from({ length: 12 }, (_, i) => ({ id: `ipam/subnet/${i}`, address: `10.0.${i}.0`, cidr: 24 }));
  // The manage list asks for a space first, and its subnets come with one.
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets })));
  await page.goto('/#selfservice');
  const card = await openTask(page, 'addresses');
  const subnet = card.getByRole('combobox', { name: 'Subnet', exact: true });
  await expect(subnet).toBeDisabled();
  const space = card.getByRole('combobox', { name: 'IP space', exact: true });
  await space.fill('site 5');
  await page.keyboard.press('Enter');
  await expect(subnet).toBeEnabled();
  await expect(subnet).toHaveJSProperty('tagName', 'INPUT');
  await subnet.click();
  await expect(card.getByRole('listbox', { name: 'Subnet' })).toBeVisible();
  await space.click();
  await rows(page).filter({ hasText: 'Pick an IP space' }).click();
  await expect(subnet).toBeDisabled();
  await expect(card.getByRole('listbox', { name: 'Subnet' })).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`Get an address at ${width}: the reason is on the right, and a narrow box's list is as wide as the form`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page);
    await page.goto('/#selfservice');
    const card = await openTask(page, 'address');
    const box = card.getByRole('combobox', { name: 'IP space', exact: true });
    await expect(box).toHaveJSProperty('tagName', 'INPUT');
    await box.click();
    const row = rows(page).filter({ hasText: 'lab-IP-Space' });
    await expect(row).toHaveText('lab-IP-SpaceMatches your name');
    const name = (await row.getByText('lab-IP-Space').boundingBox())!;
    const note = (await row.getByText('Matches your name').boundingBox())!;
    expect(note.x).toBeGreaterThan(name.x + name.width);
    expect(Math.abs(note.y - name.y)).toBeLessThan(2);
    // One line each: no row wraps.
    const line = (await row.boundingBox())!.height;
    expect(line).toBeLessThan(45);
    const form = (await card.locator('section').first().boundingBox())!;
    const l = (await page.locator('[data-filter-list]').boundingBox())!;
    expect(Math.abs(l.x - form.x)).toBeLessThan(1);
    expect(Math.abs(l.width - form.width)).toBeLessThan(1);
    // The box shows the name alone once picked.
    await row.click();
    await expect(box).toHaveValue('lab-IP-Space');
  });
}

test('disabled: the box looks off and does not open', async ({ page }) => {
  await world(page, 9);
  // A DHCP range keeps its space, so an existing one's is switched off.
  await page.goto('/#editor?type=dhcp_range&id=ipam%2Frange%2F1');
  const box = page.locator('[data-editor-form]').getByRole('combobox', { name: 'IP space', exact: true });
  await expect(box).toHaveJSProperty('tagName', 'INPUT', { timeout: 20_000 });
  await expect(box).toBeDisabled();
  expect(await box.evaluate((el) => getComputedStyle(el).cursor)).toBe('not-allowed');
  await box.click({ force: true });
  await expect(list(page)).toHaveCount(0);
});

test('a list of eight stays a dropdown, with the reason in brackets', async ({ page }) => {
  await world(page, 8);
  await startJob(page, 'network');
  const sel = page.locator('[data-automate-job]:not([hidden])').getByRole('combobox', { name: 'IP space', exact: true });
  await expect(sel).toHaveValue('ipam/ip_space/0');
  expect(await sel.evaluate((el) => el.tagName)).toBe('SELECT');
  await expect(sel.locator('option').nth(1)).toHaveText('lab-IP-Space (Matches your name)');
});

test('a list that loads while its short dropdown has focus keeps the focus', async ({ page }) => {
  await world(page);
  let send = () => {};
  const held = new Promise<void>((ok) => { send = ok; });
  await page.route('**/api/desk/spaces*', async (r) => { await held; await r.fulfill(json({ spaces: spaces(848) })); });
  await startJob(page, 'network');
  const box = page.locator('[data-automate-job]:not([hidden])').getByRole('combobox', { name: 'IP space', exact: true });
  await box.focus();
  send();
  await expect(box).toHaveValue('lab-IP-Space');
  await expect(box).toBeFocused();
});

test('the list is not cut off by its card, and opens upward near the bottom of the screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const box = await automate(page);
  await box.click();
  const whole = async () => {
    const l = (await page.locator('[data-filter-list]').boundingBox())!;
    const b = (await box.boundingBox())!;
    expect(l.y).toBeGreaterThanOrEqual(0);
    expect(l.y + l.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    expect(Math.abs(l.x - b.x)).toBeLessThan(1);
    expect(Math.abs(l.width - b.width)).toBeLessThan(1);
    // Each corner of the list is the list, not something drawn over it.
    const onTop = await page.locator('[data-filter-list]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [[r.left + 14, r.top + 14], [r.right - 14, r.bottom - 14]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    });
    expect(onTop).toBe(true);
    return { l, b };
  };
  let g = await whole();
  expect(g.l.y).toBeGreaterThan(g.b.y + g.b.height);
  await page.keyboard.press('Escape');

  const y = (await box.boundingBox())!.y;
  await page.setViewportSize({ width: 1440, height: Math.round(y + 90) });
  await box.click();
  g = await whole();
  expect(g.l.y + g.l.height).toBeLessThan(g.b.y);
  // It stays with its box when the page moves under it.
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.mouse.move(5, 5);
  await page.evaluate(() => window.scrollBy(0, 40));
  await expect.poll(async () => {
    const l = (await page.locator('[data-filter-list]').boundingBox())!;
    const b = (await box.boundingBox())!;
    return Math.min(Math.abs(l.y - (b.y + b.height)), Math.abs(b.y - (l.y + l.height)));
  }).toBeLessThan(6);
});

test('the open list follows its box when the window changes size, with no page error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const box = await automate(page);
  await box.click();
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect.poll(async () => {
    const l = (await page.locator('[data-filter-list]').boundingBox())!;
    const b = (await box.boundingBox())!;
    return Math.abs(l.width - b.width) + Math.abs(l.x - b.x);
  }).toBeLessThan(2);
  expect(errors).toEqual([]);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a tap opens it, every row and the box are 44px tall, and nothing is wider than the screen', async ({ page }) => {
    const box = await automate(page);
    await box.tap();
    await expect(list(page)).toBeVisible();
    expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const row of (await rows(page).all()).slice(0, 5)) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const l = (await page.locator('[data-filter-list]').boundingBox())!;
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(l.x + l.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await rows(page).filter({ hasText: 'default-lab' }).tap();
    await expect(box).toHaveValue('default-lab');
    await expect(list(page)).toHaveCount(0);
  });
});

for (const theme of ['dark', 'light']) {
  test(`${theme}: every word in the open list reads at 4.5:1`, async ({ page }) => {
    const box = await automate(page);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await box.click();
    await expect(list(page)).toBeVisible();
    const worst = await page.locator('[data-filter-list]').evaluate((panel) => {
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
      const paint = (cols: string[]) => {
        ctx.clearRect(0, 0, 1, 1);
        for (const c of cols) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); }
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const lum = (c: number[]) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
      const base = getComputedStyle(panel).backgroundColor;
      return Math.min(...[...panel.querySelectorAll('li > span, [data-filter-count]')].map((el) => {
        const bg = [base, getComputedStyle(el.closest('li') ?? el).backgroundColor];
        const [a, b] = [lum(paint(bg)), lum(paint([...bg, getComputedStyle(el).color]))].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      }));
    });
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
}

// Editor greys Preview until every required box is filled, so this mark cannot
// be reached by a click today. It is the guard behind that one, so the test
// calls the button's own handler.
test('Editor: an empty required picker of nine or more is marked and says why', async ({ page }) => {
  await installBaselineWorld(page);
  const all = Array.from({ length: 9 }, (_, i) => ({ id: `ipam/ip_space/${i}`, name: `space ${i}` }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces: all })));
  await page.goto('/#editor?type=address_block');
  const box = page.locator('[data-editor-form]').getByRole('combobox', { name: 'IP space', exact: true });
  await expect(box).toBeVisible({ timeout: 20_000 });
  for (const b of await page.locator('[data-editor-form] [data-field] input:not([role="combobox"])').all()) {
    if (await b.isEditable()) await b.fill((await b.getAttribute('type')) === 'number' ? '200' : '10.0.0.0');
  }
  const look = () => box.evaluate((el) => getComputedStyle(el).borderTopColor);
  const before = await look();
  await page.getByRole('button', { name: 'Preview', exact: true }).first().evaluate((el) => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'))!;
    (el as unknown as Record<string, { onClick: () => void }>)[key].onClick();
  });
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(box).toHaveAccessibleDescription(/\S/);
  await expect(box).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await look()).not.toBe(before);
  await box.fill('space 3');
  await page.keyboard.press('Enter');
  await expect(box).not.toHaveAttribute('aria-invalid', 'true');
});
