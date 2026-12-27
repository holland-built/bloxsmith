import { expect, openSettings, test } from './fixtures';
import { HOST_TRIAGE, dataPayload } from './page-fixtures';

// Every panel.

const sideways = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const dnsRow = (id: string, name: string) => ({
  absolute_name_spec: `${name}.acme.corp.`, absolute_zone_name: 'acme.corp.', dns_rdata: '10.4.0.53',
  id, name_in_zone: name, ttl: 28800, type: 'A', zone: 'dns/auth_zone/1', comment: '', disabled: false,
});

for (const width of [1024, 1280, 1600]) {
  test(`the search result page does not scroll sideways at ${width}px`, async ({ page }) => {
    await page.route('**/api/search/dns?*', (r) => r.fulfill({ json: {
      availability: 'ok', truncated: false,
      rows: [dnsRow('dns/record/1', 'app-01-prod'), dnsRow('dns/record/2', 'app-02-prod')],
    } }));
    await page.route('**/api/search/ipam?*', (r) => r.fulfill({ json: { availability: 'ok', rows: [], total: 0 } }));
    await page.route('**/api/csp/assets?*', (r) => r.fulfill({ json: { availability: 'ok', rows: [], total: 0 } }));
    await page.route('**/api/csp-audit?*', (r) => r.fulfill({ json: { count: 0, rows: [], status: 'ok', truncated: false } }));
    await page.route('**/api/kentik/traffic?*', (r) => r.fulfill({ json: { availability: 'ok', rows: [] } }));
    await page.route('**/api/dossier?*', (r) => r.fulfill({ json: {
      query: 'app-01-prod.acme.corp', type: 'host',
      summary: { actor: '', assessed: true, country: 'US', malicious: false, max_threat_level: 0, properties: [], registrar: '', threat_classes: [] },
      sources: [{ source: 'whois', whois: '{}' }, { source: 'geo', geo: {} }],
    } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#dossier?q=app-01-prod.acme.corp');
    await page.locator('#sr-dns .sr-fold button').click();
    await expect(page.locator('[data-dossier-extra="dns"]').first()).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('a pressed button dips to 0.96, and a disabled one does not', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(() => {
    const rules = [];
    const walk = (list) => {
      for (const r of list) {
        if (r.cssRules) walk(r.cssRules);
        if (r.selectorText?.includes(':active') && r.style?.scale === '0.96') rules.push(r.selectorText);
      }
    };
    for (const s of document.styleSheets) walk(s.cssRules);
    const on = document.createElement('button');
    const off = document.createElement('button');
    off.disabled = true;
    const matches = (el) => rules.some((sel) => el.matches(sel.replaceAll(':active', '')));
    return { enabled: matches(on), disabled: matches(off) };
  });
  expect(result).toEqual({ enabled: true, disabled: false });
});

test('scrolling inside the Settings panel stays in the panel', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  // The panel's contents load after its frame, so wait for them.
  await expect.poll(() => dialog.evaluate((root) =>
    [root, ...root.querySelectorAll('*')].some((el) => {
      const cs = getComputedStyle(el);
      return /auto|scroll/.test(cs.overflowY) && cs.overscrollBehaviorY === 'contain';
    }),
  )).toBe(true);
});

test('the Servers filter boxes stay inside the page at 1024px', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  // Types come from the shared read, joined to the server by its id.
  await page.route('**/api/csp/host-triage*', (r) => r.fulfill({ json: HOST_TRIAGE }));
  await page.route('**/api/data*', (r) => r.fulfill({ json: { ...dataPayload(), hosts: HOST_TRIAGE.rows.map((h, i) => ({ id: h.id, ip: h.ip, name: h.name, status: h.status, type: i % 2 ? 'VM' : 'onprem' })) } }));
  await page.goto('/#infra');
  const search = page.getByLabel('Filter servers');
  const type = page.getByLabel('Filter by type');
  await expect(search).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState('networkidle');
  const card = page.locator('[data-panel-id="infra-host-inventory"]');
  const edges = await card.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { left: box.left + parseFloat(cs.paddingLeft), right: box.right - parseFloat(cs.paddingRight) };
  });
  for (const control of [search, type]) {
    const box = await control.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(edges.left - 0.5);
    expect(box!.x + box!.width).toBeLessThanOrEqual(edges.right + 0.5);
  }
});

test('tapping the connection chip shows its full name inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/');
  const chip = page.locator('.calm-side').getByRole('button', { name: /This connection|connected/ }).first();
  await expect(chip).toBeVisible({ timeout: 10_000 });
  await chip.click();
  const details = page.locator('.frame-tenant-list');
  await expect(details).toBeVisible();
  await expect(details).toContainText(/This connection|connected/);
  const box = await details.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1024);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
});
