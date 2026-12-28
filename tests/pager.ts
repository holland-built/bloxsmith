import { expect } from './fixtures';
import type { Locator } from '@playwright/test';

// Previous and Next under a list (ui/src/components/ListParts.jsx, Pager).
// `list` is anything that holds one list and its pager.

/** "1 to 12 of 537 names". */
export const range = (list: Locator) => list.locator('[data-page-range]');
export const next = (list: Locator) => list.getByRole('button', { name: 'Next', exact: true });
export const previous = (list: Locator) => list.getByRole('button', { name: 'Previous', exact: true });

/** Runs `see` on this page and on every page after it. */
export async function everyPage(list: Locator, see: () => Promise<void>) {
  await see();
  while (await next(list).count() && await next(list).getAttribute('aria-disabled') === null) {
    const was = await range(list).textContent();
    await next(list).click();
    await expect(range(list)).not.toHaveText(was!);
    await expect(range(list)).not.toContainText('Loading');
    await see();
  }
}

/** Every row of every page, as `rows` reads them. */
export async function allPages(list: Locator, rows: Locator) {
  const all: string[] = [];
  await everyPage(list, async () => { all.push(...await rows.allTextContents()); });
  return all;
}

/** Next, so many times, each one waited for. */
export async function forward(list: Locator, times: number) {
  for (let i = 0; i < times; i++) {
    const was = await range(list).textContent();
    await next(list).click();
    await expect(range(list)).not.toHaveText(was!);
    await expect(range(list)).not.toContainText('Loading');
  }
}
