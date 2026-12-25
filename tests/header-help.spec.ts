import { test, expect, openSettings as clickSettings } from './fixtures';

// The help layer for the top bar. Reported symptom: "I didn't know what the
// compact was at the top" — a row of small controls, each explaining itself
// through a `title=` tooltip that does not exist on touch and is never read on a
// desk either.
//
// ONE DIALOG, ONE DOOR. The settings sheet's "What these controls do" row is the
// only way in, and the tests below say so in both directions: present in the
// sheet, absent from the bar.
//
// WHAT THIS FILE STOPPED ASSERTING, AND WHY. The sheet used to print the same
// sentences as always-visible captions, once under each switch and once under
// Updates. Reported as "in a setting kabob why have feature description": a
// settings panel is controls, not a manual. The sentences now exist once, in
// ui/src/lib/controlHelp.js, rendered by one component. The tests below assert
// the absence as hard as they assert the link, because a caption creeping back
// in is exactly the regression that is easy to ship.

const OPEN = { name: 'What these controls do', exact: true };
const SHEET_LINK = { name: 'What these controls do', exact: true };
// Settings is opened from here, so the keyboard goes back here.
const SETTINGS = { name: 'Parts and settings', exact: true };

// The terms the dialog lists, in the order a reader meets the controls: the bar
// left to right, the Parts and settings menu top to bottom, then the bottom line. Written out here
// rather than imported so the test fails if the dictionary is edited to dodge it.
const TERMS = [
  'Dashboard · Automation · Reports',
  'The account name',
  'Update v…',
  'Search',
  'Help',
  'Parts and settings: the four ticks',
  'Parts and settings: Look',
  'Parts and settings: Show every panel',
  'Parts and settings: Settings',
  'Settings: the two row icons',
  'The bottom line: Updated and Refresh',
  'The bottom line: Read with',
  'The bottom line: Changes allowed',
];

// Verbatim out of CONTROL_HELP — the three paragraphs that used to sit in the
// settings sheet.
const EXPLANATIONS = [
  'Auto follows your computer',
  'Compact fits more rows on screen',
  'Appears at the top of the screen only when a newer version exists',
];

const WIDTHS = [[1920, 1000]] as const;

async function openSheet(page: import('@playwright/test').Page, width = 1280, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toBeVisible();
  await clickSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  // The help link, theme and spacing are in the Appearance section.
  await sheet.getByRole('button', { name: 'Appearance', exact: true }).click();
  return sheet;
}

async function openDialog(page: import('@playwright/test').Page, width = 1280, height = 800) {
  const sheet = await openSheet(page, width, height);
  await sheet.getByRole('button', SHEET_LINK).click();
  const dialog = page.getByRole('dialog', { name: 'What these controls do' });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [w, h] of WIDTHS) {
  test(`at ${w}px the top bar has no help button and Settings has the one link`, async ({ page }) => {
    const sheet = await openSheet(page, w, h);

    await expect(page.locator('header').getByRole('button', OPEN)).toHaveCount(0);
    // ONE row, near the top of Appearance — not a link repeated under every
    // switch, which is the same clutter in a new hat.
    await expect(sheet.getByRole('button', SHEET_LINK)).toHaveCount(1);
    await expect(sheet.getByRole('button', SHEET_LINK)).toHaveAttribute('aria-haspopup', 'dialog');
  });
}

test('the link opens a real modal dialog naming every control, in order', async ({ page }) => {
  const dialog = await openDialog(page);

  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  // Asserted by the term list rather than by free text so a paragraph that
  // happens to contain the word "theme" cannot stand in for an entry.
  await expect(dialog.locator('dt')).toHaveText(TERMS);
});

test('the density entry answers the question that was actually asked', async ({ page }) => {
  const dialog = await openDialog(page);
  await expect(dialog).toContainText('Compact fits more rows on screen');
  await expect(dialog).toContainText('Comfortable gives everything more space');
});

test('the dialog says where the other pages are', async ({ page }) => {
  const dialog = await openDialog(page);
  await expect(dialog).toContainText('The other pages of the part you are in are beside the page title');
  await expect(dialog).not.toContainText('Press the keys 1 to 5');
});

test('the link closes Settings and opens the dialog, rather than stacking two', async ({ page }) => {
  const sheet = await openSheet(page);
  await sheet.getByRole('button', SHEET_LINK).click();

  const dialog = page.getByRole('dialog', { name: 'What these controls do' });
  await expect(dialog).toBeVisible();
  // Two modal dialogs at once means two focus traps and two Escape handlers
  // arguing over the same keypress.
  await expect(sheet).toBeHidden();
});

test('Escape closes the dialog and focus goes back to Parts and settings', async ({ page }) => {
  const dialog = await openDialog(page);
  const settings = page.getByRole('button', SETTINGS);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Focus landing on BODY is the failure this guards: a keyboard user would
  // restart at the top of the document every time they read one line of help.
  await expect(settings).toBeFocused();
});

test('the ✕ takes the same route home', async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', SETTINGS)).toBeFocused();
});

test('it is reachable with the keyboard alone', async ({ page }) => {
  const sheet = await openSheet(page);

  // press() sends a real key event to a focused element — no synthesised
  // click — so this fails if the link is pointer-only.
  await sheet.getByRole('button', SHEET_LINK).press('Enter');
  await expect(page.getByRole('dialog', { name: 'What these controls do' })).toBeVisible();
});

test('the settings sheet holds controls, not explanations', async ({ page }) => {
  const sheet = await openSheet(page);

  // The switches and their short labels stay — those are the controls.
  await expect(sheet).toContainText('Light · Auto · Dark');
  await expect(sheet).toContainText('Comfortable · Compact');
  // The three paragraphs do not. This is the complaint, asserted.
  for (const sentence of EXPLANATIONS) {
    await expect(sheet).not.toContainText(sentence);
  }
});

test('Overview explains automatic layout saving', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('overview.Charts', 'open'));
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toBeVisible();

  // "How do I save my layout?" has no button as its answer — every drop and
  // resize writes itself. Overview's intro line used to say so; it went with the
  // panel wall (2026-11-09), and the Arrange window is now where it is said.
  await page.locator('[data-layout-arrange]').first().click();
  const dialog = page.locator('[data-arrange-dialog]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('drag Move');
  await expect(dialog).toContainText('right edge');
  await expect(dialog).toContainText('there is no Save button');
});
