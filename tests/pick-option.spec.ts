import { test, expect } from './fixtures';
import { pickOption } from './pick-option';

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
