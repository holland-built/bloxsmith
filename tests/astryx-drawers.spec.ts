import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { dataPayload, installBaselineWorld, installFixtures } from './page-fixtures';
import type { Locator, Page } from '@playwright/test';

// The host settings viewer (Infra) and the IQ action detail drawer (Incidents)
// moved onto the Astryx Drawer through ui/src/components/ax/Dialog.jsx. These
// check the shell is the Astryx one (a real modal <dialog>) and that the
// focusTrap.js behaviour survived the move: focus in, Tab stays in, Escape
// closes, focus back on the opener. The old shells were plain <div>s, so the
// data-ax-overlay and :modal checks fail on the old code.

async function modalDrawer(page: Page, dialog: Locator, opener: Locator, shot: string) {
  await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
  const phase = process.env.DIALOG_SHOTS_PHASE;
  if (phase) await page.screenshot({ path: `/private/tmp/astryx-dialogs-shots/${phase}-light-${shot}.png` });
  expect(await dialog.evaluate((el) => el instanceof HTMLDialogElement && el.matches(':modal'))).toBe(true);
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(i % 3 ? 'Tab' : 'Shift+Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // Phones get the whole width; no sideways scroll at any size.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
}

for (const width of [1440]) {
  test(`host settings viewer is an Astryx drawer at ${width}px`, async ({ page }) => {
    await installFixtures(page, 'infra');
    await page.setViewportSize({ width, height: 900 });
    const hosts = [{ id: 'infra/host/x1', name: 'nios-x-east', ip: '10.10.0.2', status: 'ok', type: 'DNS', ophid: '0123456789abcdef0123456789abcde3', host_type: '3' }];
    await page.route('**/api/item/server?*', (route) => route.fulfill({ json: { availability: 'ok', rows: hosts.map((h) => ({ id: h.id, display_name: h.name, ip_address: h.ip, composite_status: 'online', ophid: h.ophid, host_type: h.host_type })) } }));
    await page.route('**/api/host-config*', (route) => route.fulfill({ json: { status: 'ok', hidden: 0, files: [{ name: 'named.conf', text: 'options {};\n' }] } }));
    await page.goto('/#dossier?kind=server&q=nios-x-east');
    const opener = page.getByRole('button', { name: 'View settings for this server' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Settings on nios-x-east' });
    await expect(dialog.getByRole('region', { name: 'named.conf' })).toBeVisible();
    // As below: measure the Astryx drawer, not the stand-in it replaces.
    await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
    const box = await dialog.boundingBox();
    expect(Math.round(box!.width)).toBe(Math.min(760, width));
    expect(Math.round(box!.x + box!.width)).toBe(width);
    await modalDrawer(page, dialog, opener, `${width}-host-config`);
  });

  test(`IQ action detail is an Astryx drawer at ${width}px`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#incidents');
    await openOverviewDetails(page);
    const opener = page.getByRole('button', { name: 'Baseline suspicious domain' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Action detail' });
    await expect(dialog).toContainText('baseline-action-1');
    // The loading stand-in is swapped for the Astryx drawer; measure the real one.
    await expect(dialog).toHaveAttribute('data-ax-overlay', 'ready');
    const box = await dialog.boundingBox();
    expect(Math.round(box!.width)).toBe(Math.min(420, width));
    expect(Math.round(box!.x + box!.width)).toBe(width);
    await modalDrawer(page, dialog, opener, `${width}-action-detail`);
  });
}
