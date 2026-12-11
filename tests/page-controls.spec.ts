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
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveClass(/\bax-button\b/);
  await page.goto('/#incidents');
  await expect(page.getByRole('button', { name: 'Clear seen marks', exact: true })).toHaveClass(/\bax-button\b/);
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
  await page.getByRole('textbox', { name: 'Describe the job' }).fill('make a network');
  const plan = page.getByRole('button', { name: 'Plan it', exact: true });
  await expect(plan).toHaveClass(/\bax-button-plain\b/);
  await expect(plan).toHaveAttribute('type', 'submit');
  await plan.click();
  await expect.poll(() => asked).toBe(true);
});
