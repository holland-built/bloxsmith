import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { pickOption } from './pick-option';
import { installBaselineWorld } from './page-fixtures';

for (const choice of ['berlin', 'Berlin Office', { value: 'berlin' }, { label: 'Berlin Office' }, { index: 1 }]) {
  test(`native select accepts ${JSON.stringify(choice)} and fires change`, async ({ page }) => {
    await page.setContent(`
      <select aria-label="Office" onchange="document.querySelector('output').textContent = this.value">
        <option value="">Choose an office</option>
        <option value="berlin">Berlin Office</option>
      </select>
      <output></output>
    `);
    await pickOption(page.getByRole('combobox', { name: 'Office' }), choice);
    await expect(page.getByRole('combobox', { name: 'Office' })).toHaveValue('berlin');
    await expect(page.locator('output')).toHaveText('berlin');
    await pickOption(page.getByRole('combobox', { name: 'Office' }), '');
    await expect(page.getByRole('combobox', { name: 'Office' })).toHaveValue('');
    await expect(page.locator('output')).toHaveText('');
  });
}

for (const choice of ['Berlin Office', 'berlin', { label: 'Berlin Office' }, { value: 'berlin' }, { index: 1 }]) {
  test(`combobox accepts ${JSON.stringify(choice)} from its portalled list`, async ({ page }) => {
    await page.setContent(`
      <section>
        <button role="combobox" aria-label="Office" aria-expanded="false"
          onclick="document.getElementById('office:list').hidden = false; this.setAttribute('aria-expanded', 'true'); this.setAttribute('aria-controls', 'office:list')">Choose</button>
      </section>
      <ul role="listbox" id="unrelated"><li role="option">Berlin Office</li></ul>
      <ul role="listbox" id="office:list" hidden>
        <li role="option" data-value="berlin-annex">Berlin Office Annex</li>
        <li role="option" data-value="berlin">Berlin Office</li>
      </ul>
      <output></output>
      <script>
        document.getElementById('office:list').addEventListener('click', (event) => {
          const option = event.target.closest('[role="option"]');
          if (!option) return;
          document.querySelector('output').textContent = option.dataset.value;
          event.currentTarget.hidden = true;
          document.querySelector('button').setAttribute('aria-expanded', 'false');
        });
      </script>
    `);
    await pickOption(page.getByRole('combobox', { name: 'Office' }), choice);
    await expect(page.locator('output')).toHaveText('berlin');
    await expect(page.getByRole('combobox', { name: 'Office' })).toHaveAttribute('aria-expanded', 'false');
  });
}

test('an already open combobox waits for its option without closing the list', async ({ page }) => {
  await page.setContent(`
    <input role="combobox" aria-label="Office" aria-controls="offices" aria-expanded="true"
      onclick="document.getElementById('offices').hidden = true">
    <ul role="listbox" id="offices"></ul>
  `);
  await page.evaluate(() => {
    setTimeout(() => {
      const option = document.createElement('li');
      option.setAttribute('role', 'option');
      option.textContent = 'Berlin Office';
      option.onclick = () => { document.querySelector('input')!.value = 'Berlin Office'; };
      document.getElementById('offices')!.append(option);
    }, 100);
  });
  await pickOption(page.getByRole('combobox', { name: 'Office' }), { label: 'Berlin Office' });
  await expect(page.getByRole('combobox', { name: 'Office' })).toHaveValue('Berlin Office');
});

// Without aria-controls the helper cannot tell which list is this picker's, so it
// must fail rather than pick a same-named option from another list on the page.
test('a trigger without aria-controls fails instead of searching the whole page', async ({ page }) => {
  await page.setContent(`
    <button aria-haspopup="listbox" onclick="document.querySelector('ul').hidden = false">Office</button>
    <ul role="listbox" hidden>
      <li role="option">Berlin Office Annex</li>
      <li role="option" onclick="document.querySelector('button').textContent = this.textContent">Berlin Office</li>
    </ul>
  `);
  const trigger = page.getByRole('button');
  await expect(pickOption(trigger, { label: 'Berlin Office' })).rejects.toThrow(/toHaveAttribute|aria-controls/);
  await expect(trigger).toHaveText('Office');
});

// The real FilterSelect (ui/src/components/FilterSelect.jsx), with 848 IP
// spaces: rows carry a note beside the name, and only the first 50 are drawn
// until something is typed.
test.describe('FilterSelect', () => {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const MINE = ['lab-IP-Space', 'lab-lab-test-demo', 'default-lab'];
  const spaces = Array.from({ length: 848 }, (_, i) => ({
    id: `ipam/ip_space/${i}`,
    name: MINE[i] ?? `Site ${i}`,
    yours: i < MINE.length,
    reason: i < MINE.length ? 'Matches your name' : `${i} of 900 addresses free`,
  }));
  const box = async (page: Page) => {
    await installBaselineWorld(page);
    await page.route('**/api/desk/runs', (r) => r.fulfill(json({ runs: [] })));
    await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces })));
    await page.route('**/api/ipam/spaces*', (r) => r.fulfill(json({ spaces })));
    await page.goto('/#automate?job=ip&more=1');
    const field = page.locator('[data-automate-job]:not([hidden])').getByRole('combobox', { name: 'IP space', exact: true });
    await expect(field).toHaveAttribute('aria-autocomplete', 'list');
    await field.fill('lab-IP-Space');
    await page.getByRole('option').filter({ hasText: 'lab-IP-Space' }).click();
    await expect(field).toHaveValue('lab-IP-Space');
    return field;
  };

  test('picks by value, which each row carries as data-value', async ({ page }) => {
    const field = await box(page);
    await pickOption(field, { value: 'ipam/ip_space/5' });
    await expect(field).toHaveValue('Site 5');
  });

  for (const choice of [{ label: 'default-lab' }, 'default-lab']) {
    test(`picks ${JSON.stringify(choice)} by its label although its note joins the row's name`, async ({ page }) => {
      const field = await box(page);
      await pickOption(field, choice);
      await expect(field).toHaveValue('default-lab');
    });
  }

  test('types to reach a row past the 50 it draws', async ({ page }) => {
    const field = await box(page);
    await pickOption(field, { label: 'Site 700' });
    await expect(field).toHaveValue('Site 700');
  });
});
