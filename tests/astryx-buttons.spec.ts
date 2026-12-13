import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld, openTask } from './page-fixtures';
import { nextStep, startJob } from './wizard-helpers';

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('shared Preview keeps native disabled, blocks clicks while busy, and yields primary emphasis to Apply', async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/{ipam,desk}/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/1', name: 'demo-space' }] })));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets: [{ id: 'ipam/subnet/1', address: '10.250.1.0', cidr: 24, utilization: { free: 200 } }] })));
  let calls = 0;
  let answer: () => void = () => {};
  await page.route('**/api/selfservice/allocate', async (r) => {
    calls++;
    await new Promise<void>((resolve) => { answer = resolve; });
    await r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.250.1.1' }], checked: { spaces: 1, networks: 0, ranges: 0, reservations: 0, hosts: 0 }, skipped: [], warnings: [] }));
  });
  await page.goto('/#automate?job=ip&more=1');
  const form = await openTask(page, 'address');
  const preview = form.getByRole('button', { name: 'Preview', exact: true });
  await expect(preview).toHaveAttribute('disabled', '');
  await expect(preview).toHaveAccessibleDescription('To preview, pick an IP space.');
  await preview.dispatchEvent('click');
  expect(calls).toBe(0);
  await pickOption(form.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/1');
  await expect(preview).toBeEnabled();
  await preview.click();
  await expect.poll(() => calls).toBe(1);
  const busy = form.locator('.ax-button:disabled').first();
  await expect(busy).toBeVisible();
  await busy.dispatchEvent('click');
  await busy.press('Enter');
  await busy.press('Space');
  expect(calls).toBe(1);
  answer();
  // The preview row also holds "Change the form", an ax/Button since #620; Apply is the primary one.
  const apply = form.locator('[data-write-preview] .ax-button[data-variant="primary"]');
  await expect(apply).toBeEnabled();
  await expect(preview).toHaveAttribute('data-variant', 'secondary');
  await expect(form.locator('.ax-button[data-variant="primary"]')).toHaveCount(1);
  await form.getByPlaceholder('host-01').fill('changed-host');
  await expect(apply).toHaveCount(0);
  await expect(preview).toHaveAttribute('data-variant', 'primary');
});

// Use synthetic states in both themes; no operator tenant data is needed.
for (const theme of ['light', 'dark']) {
  for (const phone of [false, true]) {
    test.describe(`${theme} ${phone ? 'phone' : 'desktop'} shared buttons`, () => {
      test.use({ viewport: { width: phone ? 390 : 1440, height: 900 }, hasTouch: phone, isMobile: phone });
      test('write preview and both retry surfaces keep small controls and touch targets', async ({ page }) => {
        await installBaselineWorld(page);
        await page.addInitScript((mode) => localStorage.setItem('theme', mode), theme);
        const controls = [];
        await page.route('**/api/desk/spaces*', (r) => r.fulfill(json({ spaces: [{ id: 'ipam/ip_space/1', name: 'demo-space' }] })));
        await page.route('**/api/ipam/blocks*', (r) => r.fulfill(json({ blocks: [] })));
        await page.route('**/api/ipam/subnets*', (r) => r.fulfill(json({ subnets: [{ id: 'ipam/subnet/1', address: '10.250.1.0', cidr: 24, utilization: { free: 200 } }] })));
        await page.route('**/api/selfservice/allocate', (r) => r.fulfill(json({ ok: true, dry_run: true, addresses: [{ address: '10.250.1.1' }], checked: { spaces: 1, networks: 0, ranges: 0, reservations: 0, hosts: 0, age_seconds: 0 }, skipped: [], warnings: [] })));
        const form = await startJob(page, 'ip');
        await pickOption(form.getByRole('combobox', { name: 'IP space' }), 'ipam/ip_space/1');
        await pickOption(form.getByRole('combobox', { name: 'Network', exact: true }), 'ipam/subnet/1');
        await nextStep(form, 3, 'Details');
        await form.getByPlaceholder('host-01').fill('demo-host');
        await nextStep(form, 4, 'Check what will be made');
        const apply = form.getByRole('button', { name: 'Get the address', exact: true });
        await expect(apply).toBeVisible();
        await expect(apply).toHaveClass(/astryx-button/); // not its plain stand-in
        controls.push(await apply.evaluate((el) => ({ astryx: el.classList.contains('astryx-button'), size: el.getAttribute('data-size'), height: el.getBoundingClientRect().height, minHeight: getComputedStyle(el).minHeight, coarse: matchMedia('(pointer: coarse)').matches })));

        const shell = new Set(['/api/brand', '/api/update/check', '/api/vault/status', '/api/views', '/api/vault/write-target']);
        await page.route('**/api/**', (r) => shell.has(new URL(r.request().url()).pathname) ? r.fallback() : r.fulfill(json({ error: 'Demo feed could not be read.' }, 400)));
        await page.goto('/#network');
        const feed = page.locator('[data-feed-unavailable]').filter({ has: page.getByRole('button', { name: 'Try again', exact: true }) }).first();
        await expect(feed).toBeVisible();
        const retry = feed.getByRole('button', { name: 'Try again', exact: true });
        await expect(retry).toHaveClass(/astryx-button/); // not its plain stand-in
        controls.push(await retry.evaluate((el) => ({ astryx: el.classList.contains('astryx-button'), size: el.getAttribute('data-size'), height: el.getBoundingClientRect().height, minHeight: getComputedStyle(el).minHeight, coarse: matchMedia('(pointer: coarse)').matches })));

        await page.goto('/#automate?job=ip&more=1');
        const error = page.getByRole('alert').filter({ hasText: 'Could not load IP spaces.' });
        await expect(error).toBeVisible();
        const errorRetry = error.getByRole('button', { name: 'Try again', exact: true });
        await expect(errorRetry).toBeVisible();
        await expect(errorRetry).toHaveClass(/astryx-button/); // not its plain stand-in
        controls.push(await errorRetry.evaluate((el) => ({ astryx: el.classList.contains('astryx-button'), size: el.getAttribute('data-size'), height: el.getBoundingClientRect().height, minHeight: getComputedStyle(el).minHeight, coarse: matchMedia('(pointer: coarse)').matches })));
        for (const control of controls) {
          expect(control.coarse).toBe(phone);
          expect(control.astryx).toBe(true);
          expect(control.size).toBe('sm');
          expect(control.height, JSON.stringify(control)).toBeGreaterThanOrEqual(phone ? 44 : 28);
          if (!phone) expect(control.height).toBeLessThan(44);
        }
      });
    });
  }
}
