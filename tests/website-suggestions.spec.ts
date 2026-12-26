import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

test.use({ viewport: { width: 1440, height: 1050 } });

for (const theme of ['light', 'dark'] as const) {
  test(`Website suggestions, preview and typed confirmations (${theme})`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.addInitScript(t => localStorage.setItem('theme', t), theme);
    const tenant = 'baseline-tenant/-';
    const list = { id: 42, name: 'Office websites' };
    const watch = { list_id: list.id, list_name: list.name, use: 'either', top: 100 };
    const proposal = { at: '2026-12-01T12:00:00Z', add: ['docs.example.com'], drop: ['old.example.com'] };
    const writes: any[] = [];
    await page.route('**/api/lists/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/api/lists/'.length);
      const send = (body: object) => route.fulfill({ json: { ok: true, tenant, ...body } });
      if (path === 'targets') return send({ lists: [list] });
      if (path === 'suggestions') return send({
        busiest: ['docs.example.com', 'mail.example.com', 'news.example.com'],
        inforank: ['docs.example.com', 'store.example.com', 'maps.example.com'],
        risky: [{ domain: 'news.example.com', class: 'Phishing', level: 3 }],
        unchecked: ['store.example.com'],
      });
      if (path === 'watches') return send({ watches: { 42: watch } });
      if (path === 'proposals') return send({ proposals: [{ ...watch, proposal }] });
      const body = request.postDataJSON();
      if (!body.dry) writes.push(body);
      if (path === 'watch') return send({ on: body.on });
      const daily = path === 'proposal/apply';
      return send({ list, account: tenant, to_add: daily ? proposal.add : body.domains,
        drop: daily ? proposal.drop : [], policies_known: true, other_policies: ['Branch policy'],
        fingerprint: daily ? 'daily' : 'manual', dry_run: body.dry });
    });
    await page.goto(theme === 'light' ? '/#lists?step=2' : '/#security?tab=suggestions');
    await expect(page.getByRole('tab', { name: 'Website suggestions' })).toHaveAttribute('aria-selected', 'true');
    const table = page.getByRole('table', { name: 'Suggested websites' });
    await expect(table.getByRole('row')).toHaveCount(6);
    for (const text of ['Both', 'Busiest', 'InfoRank', 'Risky', 'Unchecked']) await expect(table).toContainText(text);
    await expect(table.locator('input:checked')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Custom list' }).selectOption('42');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await expect(button('Preview proposal')).toBeVisible();
    await table.getByLabel('mail.example.com').check();
    await button('Preview').click();
    await expect(page.getByText(/Branch policy/)).toBeVisible();
    expect(writes).toEqual([]);
    await button('Apply').click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ fingerprint: 'manual', domains: ['mail.example.com'], dry: false });
    await button('Preview proposal').click();
    const word = page.getByLabel('Type delete');
    await expect(word).toBeVisible();
    await expect(button('Apply proposal')).toBeDisabled();
    await word.fill('disable');
    await expect(button('Apply proposal')).toBeDisabled();
    await word.fill('delete');
    await button('Apply proposal').click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toMatchObject({ fingerprint: 'daily', confirm: 'delete', dry: false });
    await button('Stop watching').click();
    await expect(button('Disable watch')).toBeDisabled();
    await page.getByLabel('Type disable').fill('disable');
    await button('Disable watch').click();
    await expect.poll(() => writes.length).toBe(3);
    expect(writes[2]).toMatchObject({ on: false, confirm: 'disable', list_id: 42 });
  });
}
