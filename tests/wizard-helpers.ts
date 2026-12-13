import { expect, type Locator, type Page } from '@playwright/test';

export const wizard = (page: Page) => page.locator('[data-wizard]:visible');

export async function expectStep(box: Locator, number: number, title: string) {
  // Step 1 is the first sight of a page that is still loading.
  await expect(box.locator('.wizard-count strong')).toHaveText(`${number} of 5`, { timeout: number === 1 ? 20_000 : 5_000 });
  const steps = box.getByRole('list', { name: 'Steps', exact: true });
  await expect(steps.locator(':scope > li')).toHaveCount(5);
  await expect(steps.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(steps.locator(':scope > li').nth(number - 1)).toHaveAttribute('aria-current', 'step');
  await expect(box.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
}

// Choosing a job and opening Where are separate actions. This helper never
// fills an answer or jumps past a requirement.
export async function startJob(page: Page, id: string) {
  await page.goto(`/#automate?job=${id}`);
  const box = wizard(page);
  await expectStep(box, 1, 'What do you want to do');
  await box.getByRole('button', { name: 'Next', exact: true }).click();
  await expectStep(box, 2, 'Where');
  return page.locator(`[data-automate-job="${id}"]:visible`);
}

export async function nextStep(box: Locator, number: number, title: string) {
  await box.getByRole('button', { name: 'Next', exact: true }).click();
  await expectStep(box, number, title);
}

// These helpers walk the visible controls; they never change the address to
// bypass an unanswered step or provide an answer the test did not request.
export async function goToWizardStep(page: Page, target: number) {
  const box = wizard(page);
  await expect(box.locator('.wizard-count strong')).toBeVisible();
  let current = Number((await box.locator('.wizard-count strong').innerText()).split(' ')[0]);
  if (current > target) {
    await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: new RegExp(`^${target}\\.`) }).click();
    await expect(box.locator('.wizard-count strong')).toHaveText(`${target} of 5`);
    return;
  }
  while (current < target) {
    await box.getByRole('button', { name: 'Next', exact: true }).click();
    current++;
    await expect(box.locator('.wizard-count strong')).toHaveText(`${current} of 5`);
  }
}

export async function newEditorItem(page: Page) {
  await goToWizardStep(page, 2);
  await wizard(page).getByRole('button', { name: 'Make a new one', exact: true }).click();
  await goToWizardStep(page, 3);
}

export async function checkWizard(page: Page) {
  const count = wizard(page).locator('.wizard-count strong');
  if ((await count.innerText()).startsWith('4 ')) {
    await wizard(page).getByRole('button', { name: 'Preview', exact: true }).click();
  } else await goToWizardStep(page, 4);
}
