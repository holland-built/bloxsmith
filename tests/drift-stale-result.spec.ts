import { test, expect } from './fixtures';

// Compare to template: an answer belongs to the template and IP space it was
// asked for. Changing either takes it off the screen, drops a reply still on
// its way, and leaves Compare ready to press.

const answer = (template: string) => ({ found: true, site: null, drifted: true, drifts: [{ category: 'subnet', severity: 'error', message: `missing subnet for ${template}` }] });

async function open(page: import('@playwright/test').Page, reply: (b: Record<string, string>) => Promise<{ status?: number; json: unknown }>) {
  await page.route('**/api/templates*', (r) => r.fulfill({ json: [{ name: 'site-a', type: 'site' }, { name: 'site-b', type: 'site' }] }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: 's1', name: 'Default' }] } }));
  await page.route('**/api/drift/check', async (r) => r.fulfill(await reply(r.request().postDataJSON())));
  await page.goto('/#drift');
  await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('site-a');
}
const compare = (page: import('@playwright/test').Page) => page.locator('[data-drift-form] button', { hasText: /^Compar/ });
const result = (page: import('@playwright/test').Page) => page.locator('[data-drift-result]');

test('changing the template or the IP space clears the result', async ({ page }) => {
  await open(page, async (b) => ({ json: answer(b.template) }));
  await compare(page).click();
  await expect(result(page)).toContainText('missing subnet for site-a');
  await page.getByRole('combobox', { name: 'IP space (optional)' }).selectOption('Default');
  await expect(result(page)).toContainText('Pick a template and press Compare.');
  await compare(page).click();
  await expect(result(page)).toContainText('missing subnet for site-a');
  await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('site-b');
  await expect(result(page)).toContainText('Pick a template and press Compare.');
});

test('changing the template clears an error', async ({ page }) => {
  await open(page, async () => ({ status: 500, json: { error: 'the template could not be read' } }));
  await compare(page).click();
  await expect(result(page).getByRole('alert')).toHaveText('the template could not be read');
  await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('site-b');
  await expect(result(page).getByRole('alert')).toHaveCount(0);
});

for (const late of ['an answer', 'an error'] as const) {
  test(`${late} for the old template is dropped, and Compare works at once`, async ({ page }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await open(page, async (b) => {
      if (b.template === 'site-a') {
        await held;
        return late === 'an answer' ? { json: answer('site-a') } : { status: 500, json: { error: 'late failure' } };
      }
      return { json: answer(b.template) };
    });
    await compare(page).click();
    await expect(compare(page)).toHaveText('Comparing…');
    await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('site-b');
    await expect(compare(page)).toHaveText('Compare');
    await compare(page).click();
    await expect(result(page)).toContainText('missing subnet for site-b');
    const landed = page.waitForResponse((r) => r.url().includes('/api/drift/check'));
    release();
    await (await landed).finished();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(result(page)).toContainText('missing subnet for site-b');
    await expect(result(page)).not.toContainText(/site-a|late failure/);
  });
}
