import { expect, type Locator } from '@playwright/test';

type Choice = string | { value: string } | { label: string } | { index: number };

// Custom options are picked by exact accessible name, by data-label (the label
// alone, when a note beside it joins the accessible name, as in FilterSelect),
// or by data-value for the underlying value. A picker whose trigger is a text
// box (FilterSelect's search) is typed into when the label is not among the
// rows it shows, because it renders only its first 50 rows.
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
  const page = locator.page();
  const scope = async () => page.locator(`[id=${JSON.stringify((await locator.getAttribute('aria-controls'))!)}]`);
  const attr = (name: string, text: string) => page.locator(`[${name}=${JSON.stringify(text)}]`);
  const match = async () => {
    const list = await scope();
    const options = list.getByRole('option');
    const byLabel = (text: string) => list.getByRole('option', { name: text, exact: true }).or(options.and(attr('data-label', text)));
    if (typeof choice === 'string') return byLabel(choice).or(options.and(attr('data-value', choice)));
    if ('label' in choice) return byLabel(choice.label);
    if ('value' in choice) return options.and(attr('data-value', choice.value));
    return options.nth(choice.index);
  };

  let option = await match();
  const label = typeof choice === 'string' ? choice : 'label' in choice ? choice.label : null;
  const typeable = await locator.evaluate((element) => element.tagName === 'INPUT' && !(element as HTMLInputElement).readOnly);
  if (label && typeable && await option.count() === 0) {
    // Typing narrows the list to rows whose label holds the text. The list may
    // be redrawn under a new id, so the options are found again after.
    await locator.fill(label);
    await expect(locator).toHaveAttribute('aria-controls', /\S/);
    option = await match();
  }
  await option.click();
}
