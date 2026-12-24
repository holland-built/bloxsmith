import { test, expect, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// What the run of the 10 real tasks and the demo found (mockups/new-look/clicks-after.md).

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('bloxsmith.nav.open'));
  await installBaselineWorld(page);
});

test('a DNS problem is one click from Overview, also when no line above is about lookups', async ({ page }) => {
  await page.goto('/#overview');
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need');
  await page.locator('.calm-side').getByRole('link', { name: 'DNS', exact: true }).click();
  await expect(page).toHaveURL(/#dns/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DNS');
});

test('the preview names the website it will add', async ({ page }) => {
  await page.route('**/api/lists/targets', (r) => r.fulfill({ json: { ok: true, redirects: [], lists: [], policies: [{ id: 7, name: 'Everyone', rules: [] }] } }));
  await page.route('**/api/lists/apply', (r) => r.fulfill({ json: { ok: true, dry_run: true, fingerprint: 'fp-1', sample: ['games.example.com'],
    list: { name: 'blocked-sites', new: true, will_add: 1, already_there: 0, also_used_by: [] },
    policy: { id: 7, name: 'Everyone', adds_rule: true, existing_rule: 0, after: [{ type: 'custom_list', data: 'blocked-sites', action: 'action_block' }] } } }));
  await page.goto('/#lists');
  const main = page.locator('main');
  const next = () => main.getByRole('button', { name: /^(Next|Preview)$/ }).click();
  const box = main.locator('textarea').first();
  if (!(await box.isVisible())) await main.getByLabel('Paste them in').click();
  await box.fill('games.example.com');
  await next();
  await main.getByRole('textbox', { name: /list name/i }).fill('blocked-sites');
  await next();
  await main.getByRole('combobox', { name: /Policy/ }).first().selectOption('7');
  await next();
  await expect(main.locator('[data-adding]')).toHaveText('Website to add: games.example.com');
  // A short window used to cover the whole preview with the button bar.
  for (const height of [650, 720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    const apply = main.getByRole('button', { name: 'Make these 2 changes' });
    const [name, button] = [(await main.locator('[data-adding]').boundingBox())!, (await apply.boundingBox())!];
    expect(name.y + name.height).toBeLessThan(button.y);
    expect(await main.locator('.wizard-question').evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
  }
});

test('a search result has Help in the header like every other page', async ({ page }) => {
  await page.goto('/#dossier?q=10.1.2.3');
  await openMore(page);
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog', { name: /^Help/ })).toContainText('Moving around');
});

test('the demo ends with a way back to Overview', async ({ page }) => {
  await page.goto('/present.html');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'End', exact: true }).click();
  const back = page.getByRole('link', { name: 'Back to Overview' });
  // The app's own link colour, not the browser's blue.
  expect(await back.evaluate((el) => {
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'color: var(--color-link)' }));
    const [got, want] = [el, probe].map((n) => getComputedStyle(n).color);
    probe.remove();
    return got === want;
  })).toBe(true);
  await back.click();
  await expect(page).toHaveURL(/\/#overview$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
});
