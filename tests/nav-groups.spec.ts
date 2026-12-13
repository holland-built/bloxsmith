import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// These checks need every page available and a writable, synthetic account.
test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// Every page stays reachable. Since 2026-11-09 the page menu down the left
// side holds one list in six collapsible groups, and the header's "All pages" menu is for phones only. The
// All pages tests below therefore run at phone width.
//
//   (a) every hash id still renders its own tab, unchanged
//   (b) a phone has the All pages menu; a wide screen has the page menu instead
//   (c) the header does not overflow horizontally at 1920 OR at 390

// id -> the h1 that tab and only that tab renders (read from ui/src/tabs/*.jsx).
// Matched at the START of the heading so a tab may append to its own title
// without this spec dictating copy.
const TAB_HEADINGS: [string, string][] = [
  ['overview', 'Overview'],
  ['daily', 'Morning review'],
  ['best-practices', 'Check setup'],
  ['value', 'Monthly results'],
  ['visibility', 'Coverage gaps'],
  ['network', 'Networks and DHCP'],
  ['dns', 'DNS'],
  ['security', 'Security events'],
  ['infra', 'Servers and services'],
  ['assets', 'Devices and IP history'],
  ['incidents', 'Incidents'],
  ['audit', 'Activity'],
  ['changes', 'Changes by item'],
  ['automate', 'Make a change'],
  ['drift', 'Compare a site'],
  ['lists', 'Block or allow websites'],
  ['protected-names', 'Check risky names'],
  ['protected-demo', 'Practise with a risky name'],
  ['made', 'Undo a job'],
  ['demo', 'Demo server'],
  ['lab', 'Build a lab'],
  ['ai', 'Ask AI'],
  ['chart', 'Build a chart'],
  ['selfservice', 'Reserve an IP'],
  ['provision', 'Create a network'],
  ['editor', 'Create or edit an item'],
  ['demo-data', 'Regional sites'],
  ['automate?job=demo', 'Build a demo'],
  ['investigate', 'Investigate'],
  ['demos', 'Demos'],
  ['reports', 'Reports'],
];

const GROUP_LABELS = ['Overview', 'Investigate', 'Make a change', 'History', 'Demos', 'Reports'];

// These are the visible menu choices. Search result is the only hidden page.
const GROUP_TABS: Record<string, string[]> = {
  Overview: ['Overview', 'Morning review', 'Ask AI'],
  Investigate: ['Networks and DHCP', 'DNS', 'Devices and IP history', 'Servers and services', 'Security events', 'Incidents', 'Check risky names'],
  'Make a change': ['Make a change', 'Reserve an IP', 'Create a network', 'Create or edit an item', 'Block or allow websites'],
  History: ['Changes by item', 'Activity', 'Undo a job'],
  Demos: ['Build a demo', 'Demo server', 'Regional sites', 'Build a lab', 'Practise with a risky name'],
  Reports: ['Check setup', 'Monthly results', 'Compare a site', 'Build a chart', 'Coverage gaps'],
};
// The groups whose name opens a page of its own, listing what is in them.
const INDEXES = ['Investigate', 'Demos', 'Reports'];
const withIndex = (label: string) => [...(INDEXES.includes(label) ? [label] : []), ...GROUP_TABS[label]];
const MENU_HREFS = [
  '#overview', '#daily', '#ai', '#investigate', '#network', '#dns', '#assets', '#infra', '#security', '#incidents', '#protected-names',
  '#automate', '#automate?job=ip', '#automate?job=network&more=1', '#automate?job=edit', '#lists',
  '#changes', '#audit', '#made', '#demos', '#automate?job=demo', '#demo', '#demo-data', '#lab', '#protected-demo',
  '#reports', '#best-practices', '#value', '#drift', '#chart', '#visibility',
];

const MENU = 'header button[data-menu]';

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// P6 (a) — every hash still reaches its own tab
// ---------------------------------------------------------------------------
for (const [id, heading] of TAB_HEADINGS) {
  test(`P6a: #${id} renders the ${heading} tab`, async ({ page }) => {
    await page.goto(`/#${id}`);
    await expect(page.locator('h1').first()).toHaveText(new RegExp(`^${esc(heading)}`));
  });
}

// ---------------------------------------------------------------------------
// P6 (b) — one All pages menu, and no group buttons, at 1920 and at 390
// ---------------------------------------------------------------------------
test('P6b: a phone has one All pages menu and no group buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#overview');
  const menu = page.locator(MENU);
  await expect(menu).toBeVisible();
  await expect(menu).toHaveText(/^All pages/);
  await expect(menu).toHaveAttribute('aria-haspopup', 'menu');
  await expect(page.locator('header button[data-group]')).toHaveCount(0);
});

test('P6b: a wide screen has no All pages menu; the page menu down the left holds the groups', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto('/#overview');
  await expect(page.locator('nav[aria-label="Pages"]')).toBeVisible();
  await expect(page.locator(MENU)).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'All pages' })).toHaveCount(0);
  for (const label of GROUP_LABELS) {
    await expect(page.locator('nav[aria-label="Pages"]').getByRole('button', { name: `${label} pages` })).toBeVisible();
  }
});

// ---------------------------------------------------------------------------
// P6 (c) — the header never scrolls sideways, at either width
// ---------------------------------------------------------------------------
for (const [w, h] of [
  [1920, 1080],
  [390, 844],
]) {
  test(`P6c: header does not overflow at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/?cb=p6c-${w}#overview`);
    // The app's own header, the page's banner. Overview has a <header> of its
    // own inside the page, which is not this one.
    const banner = page.getByRole('banner');
    await expect(banner).toHaveCount(1);
    // The right-hand cluster grows AFTER first paint (ConnStatus / UpdateButton
    // fetches resolving). Measuring before that settles would measure a header
    // narrower than the one a user sees.
    await page.waitForTimeout(2500);

    const m = await banner.evaluate((el) => {
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        // Named so a failure says WHICH child overflows instead of only that
        // something does.
        children: [...el.children].map((c) => ({
          w: Math.round(c.getBoundingClientRect().width),
          text: (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32),
        })),
      };
    });

    expect(
      m.scrollWidth,
      `header overflows at ${w}px: scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}. ` +
        `Children: ${JSON.stringify(m.children)}`,
    ).toBeLessThanOrEqual(m.clientWidth);
  });
}

// ---------------------------------------------------------------------------
// The menu itself: contents, groups, Escape, outside click, keyboard.
// P6a only proves the hashes work; these prove a user can REACH every page.
// ---------------------------------------------------------------------------
test('All pages lists every tab under its own group, and Escape returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  const btn = page.locator(MENU);
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  for (const label of GROUP_LABELS) {
    // Prefix-matched: the current page's item also carries a check mark.
    await expect(
      page.locator(`header [role="menu"] [role="group"][aria-label="${label}"] a[role="menuitem"]`),
    ).toHaveText(withIndex(label).map((t) => new RegExp(`^${esc(t)}`)));
  }
  await page.keyboard.press('Escape');
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await expect(btn).toBeFocused();
});

test('the current page is marked in the menu in words, not colour alone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ['audit', 'ai', 'overview']) {
    await page.goto(`/#${id}`);
    await page.locator(MENU).click();
    const marked = await page.evaluate(() =>
      [...document.querySelectorAll('header a[role="menuitem"][aria-current="page"]')].map((a) => a.getAttribute('href')),
    );
    expect(marked, `#${id} should mark exactly its own item`).toEqual([`#${id}`]);
    await page.keyboard.press('Escape');
  }
});

test('a menu item navigates to its tab and the menu closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await page.locator(MENU).click();
  await page.locator('header a[role="menuitem"]', { hasText: /^Incidents$/ }).click();
  await expect(page.locator('h1').first()).toHaveText(/^Incidents/);
  await expect(page.locator('header [role="menu"]')).toHaveCount(0);
});

test('clicking outside closes the menu', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.goto('/#overview');
  const btn = page.locator(MENU);
  await btn.click();
  await expect(page.locator('header [role="menu"]')).toHaveCount(1);
  // The menu opens at the left, so the right of the page is outside it.
  await page.mouse.click(700, 600);
  await expect(page.locator('header [role="menu"]')).toHaveCount(0);
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
});

test('at 390px All pages still reaches every tab', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?cb=p6-390#overview');
  await page.locator(MENU).click();
  const hrefs = await page.evaluate(() =>
    [...document.querySelectorAll('header [role="menu"] a[role="menuitem"]')].map((a) =>
      (a as HTMLAnchorElement).getAttribute('href'),
    ),
  );
  expect(hrefs).toEqual(MENU_HREFS);
});

// The top bar no longer carries the theme switch at ANY width: it lives in
// Settings, which is reachable everywhere. A move that DELETED the control would
// satisfy "not on the bar" just as well, so this is the clause that tells the
// two apart: the switch has to still be there, and still work, from inside the
// sheet.
test('at 390px the theme switch is not on the bar and still works from Settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?cb=fold-390#overview');

  await expect(page.locator('header').getByRole('radio', { name: 'Light theme' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Appearance', exact: true }).click();
  const lightInSheet = page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('radio', { name: 'Light theme' });
  await expect(lightInSheet).toBeVisible();
  await lightInSheet.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

// A `role="menu"` that announces as a menu and does not move focus is worse
// than no role at all: a screen reader in menu mode gets nothing to steer.
test('the open menu owns focus, and arrow keys move within it instead of scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.goto('/#overview');

  const focusedHref = () =>
    page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { role: a?.getAttribute('role') ?? null, href: a?.getAttribute('href') ?? null };
    });

  await page.locator(MENU).click();
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#overview' });
  await page.keyboard.press('ArrowDown');
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#daily' });
  await page.keyboard.press('End');
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#visibility' });
  // Wraps both ways.
  await page.keyboard.press('ArrowDown');
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#overview' });
  await page.keyboard.press('ArrowUp');
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#visibility' });
  await page.keyboard.press('Home');
  expect(await focusedHref()).toEqual({ role: 'menuitem', href: '#overview' });

  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('header [role="menu"]')).toHaveCount(0);
  await expect(page.locator(MENU)).toBeFocused();
});

// Only the AI tab's send button answers to "Ask"; nothing in the header does.
test('no header control shares the name of the AI send button', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/#ai');
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toHaveCount(1);
});

// Activating a menu item left focus on BODY and announced nothing, so every
// tab change restarted a keyboard user at the top of the document.
test('activating a menu item moves focus into the new tab and announces it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await page.locator(MENU).click();
  await page.locator('header a[role="menuitem"][href="#incidents"]').click();

  await expect(page.locator('h1').first()).toHaveText(/^Incidents/);
  const focused = await page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return { tag: a?.tagName ?? null, label: a?.getAttribute('aria-label') ?? null };
  });
  expect(focused).toEqual({ tag: 'MAIN', label: 'Incidents page' });
  await expect(page.locator('[data-tab-live]')).toHaveText('Incidents page');
});

// role="menu" may own menuitems, groups and separators — not bare divs.
test('the menu keeps the six groups as real groups', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?cb=groups-390#overview');
  await page.locator(MENU).click();

  const groups = page.locator('header [role="menu"] > [role="group"]');
  await expect(groups).toHaveCount(6);
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(GROUP_LABELS);
  for (const label of GROUP_LABELS) {
    await expect(
      page.locator(`header [role="menu"] [role="group"][aria-label="${label}"] a[role="menuitem"]`),
    ).toHaveCount(withIndex(label).length);
  }
});

// The "…" settings sheet was a bare div.fixed: no dialog role, no focus move,
// no trap, no Escape — 177 Tab presses from the trigger to its own ✕. Below lg
// it is the ONLY route to tenant switching, version, theme and density.
test('the settings sheet is a real modal dialog: focus, trap, Escape, return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?cb=sheet-390#overview');

  const trigger = page.getByRole('button', { name: 'Settings', exact: true });
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toHaveAttribute('aria-modal', 'true');

  // Focus is inside it on open, and its ✕ is one Tab away — not 177.
  expect(
    await page.evaluate(
      () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
    ),
  ).toBe(true);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();

  // Nothing behind the sheet can take focus while it is open.
  expect(
    await page.evaluate(() => {
      const bg = document.querySelector('header button[data-menu]') as HTMLElement;
      bg.focus();
      return document.activeElement === bg;
    }),
  ).toBe(false);

  // Tab is trapped: backwards from the first control wraps to the last one
  // inside the sheet, it does not walk out into the page behind.
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(
      () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
    ),
  ).toBe(true);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

// ---------------------------------------------------------------------------
// The side menu is the same six groups, with no repeated shortcut row.
test('the page menu reaches every visible page, and lists each once', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const nav = page.locator('nav[aria-label="Pages"]');
  for (const label of GROUP_LABELS) {
    const btn = nav.getByRole('button', { name: `${label} pages` });
    if ((await btn.getAttribute('aria-expanded')) === 'false') await btn.click();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
  }
  const links = await nav.getByRole('link').allTextContents();
  expect(links).toEqual(GROUP_LABELS.flatMap(withIndex));
  expect(new Set(links).size).toBe(links.length);
  await expect(nav.locator(':scope > a')).toHaveCount(0);
});

test('a group folds, stays as you left it after a reload, and opens for its current page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const nav = page.locator('nav[aria-label="Pages"]');
  const demo = nav.getByRole('button', { name: 'Demos pages' });
  await demo.click();
  await expect(demo).toHaveAttribute('aria-expanded', 'true');
  // Left open, it is open after a reload.
  await page.reload();
  await expect(demo).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Regional sites', exact: true })).toBeVisible();
  await demo.click();
  await page.reload();
  await expect(demo).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Regional sites', exact: true })).toHaveCount(0);
  await page.goto('/#demo-data');
  await expect(demo).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Regional sites', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('widening the window past phone size closes an open All pages menu and keeps focus visible', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.goto('/#overview');
  await page.locator(MENU).click();
  await expect(page.locator('header [role="menu"]')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(page.locator('header [role="menu"]')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
});

test('widening the window with focus on the All pages button moves focus to the page', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.goto('/#overview');
  await page.locator(MENU).focus();
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(page.locator('main')).toBeFocused();
});

test('the phone menu and the side menu use the same names and order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#overview');
  await page.locator(MENU).click();
  const menu = page.locator('header [role="menu"]');
  const headings = await menu.locator('[role="group"] > div[aria-hidden="true"]').allTextContents();
  // The other three groups are headed by the link to their own page.
  expect(headings.map((h) => h.trim())).toEqual(GROUP_LABELS.filter((label) => !INDEXES.includes(label)));
  const menuPages = (await menu.getByRole('menuitem').allTextContents()).map((t) => t.replace('✓', '').trim());

  await page.setViewportSize({ width: 1440, height: 900 });
  const rail = page.locator('nav[aria-label="Pages"]');
  for (const label of GROUP_LABELS) {
    const button = rail.getByRole('button', { name: `${label} pages` });
    if (await button.getAttribute('aria-expanded') === 'false') await button.click();
  }
  await expect(rail.getByRole('link')).toHaveText(menuPages);
  await expect(page.locator('[data-job-bar]')).toHaveCount(0);
});
