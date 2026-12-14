import { pickOption } from './pick-option';
import { test, expect } from './fixtures';

// Compare a site: an answer belongs to the template and IP space it was
// asked for. Changing either takes it off the screen, drops a reply still on
// its way, and leaves Compare ready to press.

const answer = (template: string) => ({ found: true, site: null, drifted: true, drifts: [{ category: 'subnet', severity: 'error', message: `missing subnet for ${template}` }] });

async function open(page: import('@playwright/test').Page, reply: (b: Record<string, string>) => Promise<{ status?: number; json: unknown }>) {
  await page.route('**/api/templates*', (r) => r.fulfill({ json: [{ name: 'site-a', type: 'site' }, { name: 'site-b', type: 'site' }] }));
  await page.route('**/api/ipam/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: 's1', name: 'Default' }] } }));
  await page.route('**/api/drift/check', async (r) => r.fulfill(await reply(r.request().postDataJSON())));
  await page.goto('/#drift');
  await pickOption(page.getByRole('combobox', { name: 'Template', exact: true }), 'site-a');
}
const compare = (page: import('@playwright/test').Page) => page.locator('.wizard-nav').getByRole('button', { name: 'Compare', exact: true });
// The choices are one step back; going there takes the answer off the screen.
const back = (page: import('@playwright/test').Page) => page.locator('.wizard-nav').getByRole('button', { name: 'Back', exact: true }).click();
const result = (page: import('@playwright/test').Page) => page.locator('[data-drift-result]');

test('changing the template or the IP space clears the result', async ({ page }) => {
  await open(page, async (b) => ({ json: answer(b.template) }));
  await compare(page).click();
  await expect(result(page)).toContainText('missing subnet for site-a');
  await back(page);
  await pickOption(page.getByRole('combobox', { name: 'IP space (optional)' }), 'Default');
  await expect(result(page)).toContainText('Pick a template and press Compare.');
  await compare(page).click();
  await expect(result(page)).toContainText('missing subnet for site-a');
  await back(page);
  await pickOption(page.getByRole('combobox', { name: 'Template', exact: true }), 'site-b');
  await expect(result(page)).toContainText('Pick a template and press Compare.');
});

const SWITCHES = [
  { what: 'template', box: 'Template', to: 'site-b' },
  { what: 'IP space', box: 'IP space (optional)', to: 'Default' },
];

for (const s of SWITCHES) test(`changing the ${s.what} clears an error`, async ({ page }) => {
  await open(page, async () => ({ status: 500, json: { error: 'the template could not be read' } }));
  await compare(page).click();
  await expect(result(page).getByRole('alert')).toHaveText('the template could not be read');
  await back(page);
  await pickOption(page.getByRole('combobox', { name: s.box, exact: true }), s.to);
  await expect(result(page).getByRole('alert')).toHaveCount(0);
});

for (const s of SWITCHES) for (const late of ['an answer', 'an error'] as const) {
  test(`${late} for the old ${s.what} is dropped, and Compare works at once`, async ({ page }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await open(page, async (b) => {
      if (b.template === 'site-a' && !b.ip_space) {
        await held;
        return late === 'an answer' ? { json: answer('the old choice') } : { status: 500, json: { error: 'late failure' } };
      }
      return { json: answer('the new choice') };
    });
    await compare(page).click();
    await expect(result(page)).toContainText('Comparing…');
    await back(page);
    await pickOption(page.getByRole('combobox', { name: s.box, exact: true }), s.to);
    await expect(compare(page)).toBeEnabled();
    await compare(page).click();
    await expect(result(page)).toContainText('missing subnet for the new choice');
    const landed = page.waitForResponse((r) => r.url().includes('/api/drift/check'));
    release();
    await (await landed).finished();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(result(page)).toContainText('missing subnet for the new choice');
    await expect(result(page)).not.toContainText(/the old choice|late failure/);
  });
}
