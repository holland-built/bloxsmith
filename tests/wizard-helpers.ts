import { expect, type Locator, type Page } from '@playwright/test';

export const wizard = (page: Page) => page.locator('[data-wizard]:visible');

export async function expectStep(box: Locator, number: number, title: string) {
  await expect(box.locator('.wizard-count strong')).toHaveText(`${number} of 5`);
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
