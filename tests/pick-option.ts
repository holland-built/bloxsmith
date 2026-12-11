import { expect, type Locator } from '@playwright/test';

type Choice = string | { value: string } | { label: string } | { index: number };

// Custom options are picked by exact accessible name. To pick a different
// underlying value, the option must expose it as data-value (e.g. in an ax wrapper).
export async function pickOption(locator: Locator, choice: Choice): Promise<void> {
  if (await locator.evaluate((element) => element.tagName === 'SELECT')) {
    await locator.selectOption(choice);
    return;
  }

  if (await locator.getAttribute('aria-expanded') !== 'true') await locator.click();
  // Astryx may portal its list outside the field's parent, and only set
  // aria-controls after opening. Wait for it, so the match never widens to
  // other pickers' options on the page; a picker without it fails loudly here.
  await expect(locator).toHaveAttribute('aria-controls', /\S/);
  const listId = (await locator.getAttribute('aria-controls'))!;
  const page = locator.page();
  const scope = page.locator(`[id=${JSON.stringify(listId)}]`);
  const options = scope.getByRole('option');
  let option: Locator;
  if (typeof choice === 'string') {
    option = scope.getByRole('option', { name: choice, exact: true }).or(
      options.and(page.locator(`[data-value=${JSON.stringify(choice)}]`)),
    );
  } else if ('label' in choice) {
    option = scope.getByRole('option', { name: choice.label, exact: true });
  } else if ('value' in choice) {
    option = options.and(page.locator(`[data-value=${JSON.stringify(choice.value)}]`));
  } else {
    option = options.nth(choice.index);
  }
  await option.click();
}
