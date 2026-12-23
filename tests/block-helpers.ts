import { expect, type Locator, type Page } from '@playwright/test';

// The check Block this website makes before anything is sent: one read of the
// list set up for Bloxsmith (go/internal/server/lists.go, blockListCheck).
export const BLOCK_CHECK = {
  ok: true, configured: true, list: '77', name: 'Blocked websites', account: 't/-',
  policies: ['All offices', 'Guests'] as string[] | null, listed: false as boolean | null, never_add: false,
};
export type BlockCheck = Partial<typeof BLOCK_CHECK> & Record<string, unknown>;

/** Answers the check and returns every one asked for. `now` is read per call. */
export async function stubBlockCheck(page: Page, now: () => BlockCheck = () => ({})) {
  const asked: string[] = [];
  await page.route('**/api/lists/items?id=blocked*', (r) => {
    asked.push(new URL(r.request().url()).searchParams.get('site') ?? '');
    return r.fulfill({ json: { ...BLOCK_CHECK, ...now() } });
  });
  return asked;
}

export const siteReview = (scope: Page | Locator) => scope.locator('[data-website-review]');
export const CONFIRM = { block: 'Add it to the list', unblock: 'Take it off the list' } as const;

/** Presses the one button that sends, once the check has answered. */
export async function confirmSite(page: Page, action: keyof typeof CONFIRM = 'block') {
  const button = siteReview(page).getByRole('button', { name: CONFIRM[action], exact: true });
  await expect(button).toBeEnabled();
  await button.click();
}

const inbox = (page: Page) => page.locator('[data-sec-list]');
/** Opens one name's row on Security and returns its details under it, where its Block is. */
export async function openEvent(page: Page, name: string) {
  // Already open stays open: the same button closes it.
  const button = inbox(page).getByRole('button', { name: `Details for ${name}`, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const detail = inbox(page).getByRole('region', { name: `${name} details`, exact: true });
  await expect(detail).toBeVisible();
  return detail;
}
