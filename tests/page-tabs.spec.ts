import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

for (const [hash, first, destination, panel] of [
  ['network?focus=overlaps', 'Networks', 'IP spaces', 'network-overlaps'],
  ['network?focus=spaces', 'Networks', 'IP spaces', 'network-ipam-spaces'],
  ['network?lease=10.10.0.5', 'Networks', 'Leases', 'network-dhcp-leases'],
  ['network?plan=baseline', 'Networks', 'IP spaces', 'network-cloud-plan'],
  ['network?focus=leases', 'Networks', 'Leases', 'network-dhcp-leases'],
  ['network?focus=subnets', 'Networks', 'All networks', 'network-exhaustion'],
  ['dns?issues=1', 'Zones', 'Zone details', 'dns-zones'],
  ['dns?failed=1', 'Traffic', 'Zones', 'dns-failed-lookups'],
  ['infra?status=offline', 'Servers', 'Hosts', 'infra-host-inventory'],
  ['infra?focus=service-status', 'Servers', 'Health', 'infra-service-health'],
  ['assets?type=Unclassified', 'Devices', 'Coverage', 'assets-filter-bar'],
  ['assets?gap=aws', 'Devices', 'Coverage', 'assets-coverage'],
]) {
  test(hash + ' opens its tab from another page and again after switching away', async ({ page }) => {
    await installBaselineWorld(page);
    await page.goto('/#audit');
    // Audit log is now a tab on History, so its own Log tab sits inside that one.
    await expect(page.getByRole('tab', { name: 'Audit log', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Log', exact: true })).toBeVisible();
    for (let i = 0; i < 2; i++) {
      await page.evaluate(h => {
        const link = document.createElement('a');
        link.href = '#' + h;
        document.body.append(link);
        link.click();
        link.remove();
      }, hash);
      await expect(page.getByRole('tab', { name: new RegExp('^' + destination) })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-panel-id="' + panel + '"]')).toBeInViewport();
      await page.getByRole('tab', { name: new RegExp('^' + first) }).click();
    }
  });
}

test('Audit log opens on Log and keeps Summary and Portal audit separate', async ({ page }) => {
  await installBaselineWorld(page);
  await page.goto('/#audit');
  for (const [name, panel] of [['Log', 'audit-log'], ['Summary', 'audit-activity-summary'], ['Portal audit', 'audit-csp-portal']]) {
    const tab = page.getByRole('tab', { name: new RegExp('^' + name) });
    if (name !== 'Log') await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    // The History tab's own panel holds this one; read the Audit log tab's panel.
    await expect(page.getByRole('tabpanel', { name: new RegExp('^' + name) }).locator('[data-panel-id]')).toHaveAttribute('data-panel-id', panel);
  }
});

for (const [id, hash, destination] of [['network', 'focus=leases', 'Leases'], ['dns', 'failed=1', 'Zones']]) {
  test(id + ' links find Show anyway when the service is absent', async ({ page }) => {
    await installBaselineWorld(page);
    await page.route('**/api/service-inventory', route => route.fulfill({ json: { availability: 'ok', service_types: [] } }));
    await page.goto('/#' + id);
    await page.getByRole('tab', { name: /^(IP spaces|Zone details)/ }).click();
    await page.goto('/#' + id + '?' + hash);
    await expect(page.getByRole('tab', { name: new RegExp('^' + destination) })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Show anyway' })).toBeInViewport();
  });
}
