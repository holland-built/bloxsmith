import { expectStep, goToWizardStep, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test('Editor finds a name, checks only the changed field, and finishes after Apply', async ({ page }) => {
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [{ id: 'host/7', label: 'web7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'old' } }] } }));
  await page.route('**/api/edit/host/*', r => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    const body = r.request().postDataJSON(); writes.push(body);
    return r.fulfill({ json: body.dry ? { ok: true, would_update: { comment: body.comment } } : { ok: true, message: 'Host updated.' } });
  });
  await page.goto('/#automate?job=edit');
  const box = wizard(page);
  await expectStep(box, 1, 'What kind of thing');
  await expect(box.locator('button.pick')).toHaveCount(6);
  await box.getByRole('button', { name: 'Host', exact: true }).click();
  await goToWizardStep(page, 2);
  await expect(page.getByLabel('Item ID', { exact: true })).toBeHidden();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByPlaceholder('Find by name or comment').fill('web');
  await page.getByRole('button', { name: 'web7', exact: true }).click();
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('new');
  await goToWizardStep(page, 4);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ comment: 'new', dry: true });
  await box.getByRole('button', { name: 'Make this change', exact: true }).click();
  await expectStep(box, 5, 'Done');
  await expect(box.getByText('Host updated.', { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({ comment: 'new', dry: false });
});

test('Enter an ID is an explicit lookup, not permission to change an unchecked item', async ({ page }) => {
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [] } }));
  await page.goto('/#automate?job=edit&type=host');
  await goToWizardStep(page, 2);
  await page.getByText('Enter an ID', { exact: true }).click();
  await page.getByLabel('Item ID', { exact: true }).fill('host/missing');
  await page.getByRole('button', { name: 'Find this item', exact: true }).click();
  await expect(page.getByText(/That item could not be found/)).toBeVisible();
  await expect(wizard(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete Host', exact: true })).toHaveCount(0);
});

for (const status of [401, 502]) {
  test(`ID lookup failure ${status} explains the failed read instead of claiming the item is missing`, async ({ page }) => {
    await page.route('**/api/edit/host/find*', r => r.fulfill({ status, json: { error: 'Service refused the read' } }));
    await page.goto('/#automate?job=edit&type=host');
    await goToWizardStep(page, 2);
    await page.getByText('Enter an ID', { exact: true }).click();
    await page.getByLabel('Item ID', { exact: true }).fill('host/7');
    await page.getByRole('button', { name: 'Find this item', exact: true }).click();
    await expect(wizard(page).getByText("Couldn't load it: Service refused the read", { exact: true })).toBeVisible();
    await expect(wizard(page).getByText(/could not be found/)).toHaveCount(0);
    await expect(wizard(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  });
}

test('a failed Editor preview shows its error once and offers Preview again', async ({ page }) => {
  await page.route('**/api/edit/host/*', r => r.request().method() === 'PATCH'
    ? r.fulfill({ status: 502, json: { error: 'The preview could not be checked.' } }) : r.fallback());
  await page.goto('/#automate?job=edit&type=host&id=host%2F7');
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('new');
  await goToWizardStep(page, 4);
  const box = wizard(page);
  await expect(box.getByRole('alert')).toHaveCount(1);
  await expect(box.getByRole('alert')).toHaveText('The preview could not be checked.');
  await expect(box.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled();
});

// Changing the tags of a whole site left Bloxsmith on 2026-12-24.
test('an old site-only Tags link asks for one address block and sends nothing', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/retag/block', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, dry_run: true } }); });
  await page.goto('/#automate?job=edit&type=tags&site=branch');
  await goToWizardStep(page, 2);
  const box = wizard(page);
  await expectStep(box, 2, 'Find it by name');
  await expect(box.getByRole('combobox', { name: 'Address block' })).toBeVisible();
  await expect(box.getByRole('combobox', { name: /Site/ })).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.waitForTimeout(300);
  expect(sent).toEqual([]);
});

test('another job’s address step cannot preview the kept Editor or lose its answers', async ({ page }) => {
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [{ id: 'host/7', label: 'web7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'old' } }] } }));
  await page.route('**/api/edit/host/*', r => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true, would_update: { comment: 'keep this answer' } } });
  });
  await page.goto('/#automate?job=edit&type=host');
  await goToWizardStep(page, 2);
  await page.getByPlaceholder('Find by name or comment').fill('web');
  await page.getByRole('button', { name: 'web7', exact: true }).click();
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('keep this answer');

  await page.evaluate(() => { window.location.hash = '#automate?job=ip&step=4'; });
  await expect(wizard(page)).toHaveAttribute('data-wizard', 'job-ip');
  await page.evaluate(() => { window.location.hash = '#automate?job=edit&step=3'; });
  await expectStep(wizard(page), 3, 'Change it');
  await expect(page.getByRole('textbox', { name: 'Comment (optional)', exact: true })).toHaveValue('keep this answer');
  expect(writes).toEqual([]);
});

for (const width of [1440]) {
  for (const route of ['automate?job=ip', 'automate?job=edit']) {
    test(`${route} keeps one wide wizard without sideways scrolling at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/#${route}`);
      const box = wizard(page);
      await expect(box).toBeVisible();
      const bounds = (await box.boundingBox())!;
      // The picked layout: steps beside the question when wide, above it when narrow.
      const side = (await box.getByRole('list', { name: 'Steps', exact: true }).boundingBox())!;
      const question = (await box.locator('.wizard-question').boundingBox())!;
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      if (width === 1440) {
        expect(bounds.width).toBeGreaterThan(900);
        expect(side.x + side.width).toBeLessThanOrEqual(question.x);
      } else expect(side.y + side.height).toBeLessThanOrEqual(question.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await expect(box.getByRole('list', { name: 'Steps', exact: true }).locator(':scope > li')).toHaveCount(route.endsWith('ip') ? 4 : 5);
    });
  }
}
