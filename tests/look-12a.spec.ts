import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { ACCOUNT, networkWorld, json, NAME, SPACE, sse, switchAccount } from './network-world';

test('3: a network is not made after a switch of account', async ({ page }) => {
  const w = await networkWorld(page);
  await page.route('**/api/ipam/blocks*', (r) => json(r, { blocks: [{ id: 'ipam/address_block/look', address: '10.10.0.0', cidr: 16, name: 'look-block' }] }));
  await page.route('**/api/provision/stream?*', (r) => r.fulfill(sse({ done: true, account: ACCOUNT, subnet: { id: null, address: '10.10.1.0', cidr: 24 } })));
  const back = { known: true, tenant: ACCOUNT, label: NAME, writable: true };
  await page.goto('/#automate?job=network&more=1');
  const card = page.locator('[data-panel-id="provision-subnet-request"]');
  await pickOption(card.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
  await pickOption(card.getByRole('combobox', { name: 'Address block', exact: true }), 'ipam/address_block/look');
  await card.getByRole('button', { name: 'Preview', exact: true }).click();
  const go = card.getByRole('button', { name: /^(Make|Create network|Build)/ }).last();
  await expect(go).toBeEnabled();
  await switchAccount(page, w, { known: true, tenant: 'other/-', label: 'Other account', writable: true });
  await expect(go).toBeDisabled();
  await expect(card).toContainText('The account changed after this preview.');
  await switchAccount(page, w, back);
  await expect(go).toBeEnabled();
  await go.click();
  await expect.poll(() => w.changes.length).toBe(1);
  expect(w.changes[0]).toContain('/api/provision/stream?');
  expect(w.changes[0]).toContain(`&account=${encodeURIComponent(ACCOUNT)}`);
});
