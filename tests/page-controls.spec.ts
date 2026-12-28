import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Step 11: page-local buttons moved onto the shared ax/Button. These prove the
// move happened and that the plain stand-in (shown while the Astryx file loads,
// and kept if it fails) still does what the hand-made button did.

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

test('page buttons are the shared Astryx button', async ({ page }) => {
  await page.goto('/#audit');
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  await expect(page.getByRole('main').getByRole('button', { name: 'Search', exact: true })).toHaveClass(/\bax-button\b/);
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  await page.getByRole('button', { name: 'Baseline suspicious domain' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last()).toHaveClass(/\bax-button\b/);
  await page.keyboard.press('Escape');
  await page.goto('/#automate?job=describe');
  await expect(page.getByRole('button', { name: 'Plan it', exact: true })).toHaveClass(/\bax-button\b/);
});

// Plan it is its form's submit button. If the Astryx file never arrives, the
// stand-in that stays must still submit, not be a dead type="button".
test('Plan it still submits when the Astryx button file fails', async ({ page }) => {
  await page.route('**/assets/Button-*.js', (r) => r.abort());
  let asked = false;
  await page.route('**/api/desk/plan', (r) => { asked = true; return r.fulfill({ json: { jobs: [] } }); });
  await page.goto('/#automate?job=describe');
  await page.getByRole('textbox', { name: 'Describe the job' }).fill('reserve an IP for a printer');
  const plan = page.getByRole('button', { name: 'Plan it', exact: true });
  await expect(plan).toHaveClass(/\bax-button-plain\b/);
  await expect(plan).toHaveAttribute('type', 'submit');
  await plan.click();
  await expect.poll(() => asked).toBe(true);
});

// A button in the same row as a text box takes the text box's height, so the
// tops and bottoms line up (Fable review, 2026-12-11: Astryx's small button is
// 28px, a field is 34px, and an items-end form showed the step).
test('a button beside a text box is as tall as the text box', async ({ page }) => {
  await page.goto('/#audit');
  await page.getByRole('tab', { name: /^Portal audit/ }).click();
  const box = page.getByRole('textbox', { name: 'Search user or resource', exact: true });
  const search = page.getByRole('main').getByRole('button', { name: 'Search', exact: true });
  // The real button, not the stand-in shown until its file arrives: the swap
  // replaces the element, so a box read during it is empty.
  await expect(search).toHaveClass(/\bax-button\b/);
  await expect(search).not.toHaveClass(/ax-button-plain/);
  const [b, f] = await Promise.all([search.boundingBox(), box.boundingBox()]);
  expect(Math.abs(b!.height - f!.height), `button ${b!.height}px, field ${f!.height}px`).toBeLessThanOrEqual(1);
  await page.goto('/#made?other=1');
  const find = page.getByRole('button', { name: 'Find item', exact: true });
  await expect(find).toHaveClass(/\bax-button\b/);
  await expect(find).not.toHaveClass(/ax-button-plain/);
  const field = page.getByRole('textbox', { name: 'Name or address', exact: true });
  const [fb, ff] = await Promise.all([find.boundingBox(), field.boundingBox()]);
  expect(Math.abs(fb!.height - ff!.height), `button ${fb!.height}px, field ${ff!.height}px`).toBeLessThanOrEqual(1);
  expect(Math.abs((fb!.y + fb!.height) - (ff!.y + ff!.height)), 'bottoms line up').toBeLessThanOrEqual(1);
});
