import { expect, type Locator, type Page } from '@playwright/test';
import { pickOption } from './pick-option';

export const wizard = (page: Page) => page.locator('[data-wizard]:visible');

// Reserve an IP has four steps (it reserves one address, so it asks no count);
// every other job, and the job chooser (which shares its data-wizard id), has five.
export async function stepTotal(box: Locator, timeout = 5_000) {
  const count = box.locator('.wizard-count strong');
  await expect(count).toBeVisible({ timeout });
  const section = count.locator('xpath=ancestor::*[@data-wizard][1]');
  return (await section.getAttribute('data-wizard')) === 'job-ip' && (await section.getAttribute('aria-label')) === 'Reserve an IP' ? 4 : 5;
}

export async function expectStep(box: Locator, number: number, title: string) {
  // Step 1 is the first sight of a page that is still loading.
  const wait = number === 1 ? 20_000 : 5_000;
  // The title first. The count is read off whichever job is on screen, and
  // right after a job is picked that can still be the chooser, which has five.
  await expect(box.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible({ timeout: wait });
  const total = await stepTotal(box, wait);
  await expect(box.locator('.wizard-count strong')).toHaveText(`${number} of ${total}`, { timeout: wait });
  const steps = box.getByRole('list', { name: 'Steps', exact: true });
  await expect(steps.locator(':scope > li')).toHaveCount(total);
  await expect(steps.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(steps.locator(':scope > li').nth(number - 1)).toHaveAttribute('aria-current', 'step');
  await expect(box.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
}

export const FIRST: Record<string, string> = { ip: 'Choose a network', network: 'Choose an address block' };
// Choosing a job and opening Where are separate actions. This helper never
// fills an answer or jumps past a requirement.
export async function startJob(page: Page, id: string) {
  await page.goto(`/#automate?job=${id}`);
  const box = wizard(page);
  // These open on a question of their own, without asking what to do again.
  if (FIRST[id]) {
    await expectStep(box, 1, FIRST[id]);
    return page.locator(`[data-automate-job="${id}"]:visible`);
  }
    await expectStep(box, 1, 'What do you want to do');
    await box.getByRole('button', { name: 'Next', exact: true }).click();
  await expectStep(box, 2, 'Where');
  return page.locator(`[data-automate-job="${id}"]:visible`);
}

export async function nextStep(box: Locator, number: number, title: string) {
  // The last question before the review says Preview where the others say Next.
  await box.locator('.wizard-next').getByRole('button', { name: title === 'Check what will be made' ? /^(Next|Preview)$/ : /^Next$/ }).click();
  await expectStep(box, number, title);
}

// What the jobs with steps of their own call their third and last ones, and
// the button that makes it; the others share theirs.
export const detailsTitle = (id: string) => ({ ip: 'Name the device', network: 'Name the network' }[id] ?? 'Details');
export const resultTitle = (id: string) => ({ ip: 'Address reserved', network: 'Network created' }[id] ?? 'Built');
export const NETWORK = 'Create network';

/** Presses a card, or picks from the search box that stands in for a longer list. */
export async function pickIn(box: Locator, label: string, value: string) {
  const group = box.getByRole('group', { name: label, exact: true });
  await expect(group).toBeVisible();
  if (await group.getByRole('combobox').count()) await pickOption(group.getByRole('combobox'), { value });
  else await group.locator(`[data-value="${value}"]`).click();
}

/** The card that is picked in a short list. */
export const chosen = (box: Locator, label: string) => box.getByRole('group', { name: label, exact: true }).locator('[aria-pressed="true"]');

/** Reserve an IP, with its network already picked: on to the device. */
export async function toDevice(box: Locator) {
  await expectStep(box, 1, 'Choose a network');
  await nextStep(box, 2, 'Name the device');
}

/** Reserve an IP: the space, then the network, which opens the device step. */
export async function pickNetwork(box: Locator, space: string, network: string) {
  await pickIn(box, 'IP space', space);
  await pickIn(box, 'Network', network);
  await expectStep(box, 2, 'Name the device');
}

/** Create a network: the space, then the block, which opens the size step. */
export async function pickBlock(box: Locator, space: string, block: string) {
  await pickIn(box, 'IP space', space);
  await pickIn(box, 'Address block', block);
  await expectStep(box, 2, 'How big should it be?');
}

// These helpers walk the visible controls; they never change the address to
// bypass an unanswered step or provide an answer the test did not request.
export async function goToWizardStep(page: Page, target: number) {
  const box = wizard(page);
  await expect(box.locator('.wizard-count strong')).toBeVisible();
  const total = await stepTotal(box);
  let current = Number((await box.locator('.wizard-count strong').innerText()).split(' ')[0]);
  if (current > target) {
    await box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button', { name: new RegExp(`^${target}\\.`) }).click();
    await expect(box.locator('.wizard-count strong')).toHaveText(`${target} of ${total}`);
    return;
  }
  while (current < target) {
    await box.locator('.wizard-next').getByRole('button', { name: /^(Next|Preview)$/ }).click();
    current++;
    await expect(box.locator('.wizard-count strong')).toHaveText(`${current} of ${total}`);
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

/**
 * Looks at the page as it stands at each size, in light and in dark, so one visit
 * covers them all. The app follows the browser's colours while no theme is saved.
 */
export async function eachLook(page: Page, sizes: readonly (readonly [number, number])[], look: (width: number, height: number, theme: 'light' | 'dark') => Promise<void>) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // Drawn at this size, and no colour still on its way from the last one.
      await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        for (const a of document.getAnimations()) if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime))) a.finish();
      });
      await look(width, height, theme);
    }
  }
}
