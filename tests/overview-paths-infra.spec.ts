import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';

// The full menu.
test.use({ view: 'advanced' });

// Overview's attention list (its heading is the verdict): one click must reach the failing
// items, filtered and in view, with a way back to the whole list.
const down = (svc: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `${svc}_h${i}`, state: i ? 'stopped' : 'error', host: `${svc}-host-${i}`, ip: `10.9.0.${i + 1}` }));
const bucket = (name: string, up: number, total: number) => ({
  name, status: 'crit', statusLabel: 'critical', availability: 'ok',
  meta: `1 error · ${up}/${total} up`, not_running: down(name.toLowerCase(), total - up),
});
const HEALTH = [bucket('DNS', 25, 28), bucket('DHCP', 10, 18), bucket('Security', 3, 5)];
const health = (page: Page, body: unknown, status = 200) =>
  page.route('**/api/hub/health', (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }));

async function expectInView(page: Page, list: ReturnType<Page['locator']>) {
  await expect(list).toBeInViewport();
  await expect(list).toBeFocused();
  await expect.poll(async () => {
    const box = await list.boundingBox();
    const head = await page.evaluate(() => {
      const h = document.querySelector('header');
      return h ? h.getBoundingClientRect().bottom : 0;
    });
    return !!box && box.y >= head - 1;
  }).toBe(true);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
}

for (const width of [1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const [svc, count] of [['DHCP', 8], ['DNS', 3], ['Security', 2]] as const) {
      test(`${svc}: Open servers lands on the ${count} that are down`, async ({ page }) => {
        await installBaselineWorld(page);
        await health(page, HEALTH);
        await page.goto('/#overview');
        await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need');
        const problem = page.locator(`[data-problem="svc-${svc}"] a`);
        if (!await problem.count()) await page.locator('button.ov-more').click();
        await problem.click();

        await expect(page).toHaveURL(new RegExp(`#infra\\?service=${svc}&status=down$`));
        const list = page.locator(`[data-services-down="${svc}"]`);
        await expect(list.getByRole('heading')).toContainText(`Showing ${count} ${svc} services that are down`);
        await expect(list.getByText(`${svc.toLowerCase()}-host-0`).first()).toBeVisible();
        await expect(list.getByText('stopped').first()).toBeVisible();
        await expectInView(page, list);

        await page.reload();
        await expect(list.getByRole('heading')).toContainText(`Showing ${count}`);
        await list.getByRole('button', { name: 'Show all' }).click();
        await expect(list).toHaveCount(0);
        await page.goBack();
        await expect(list.getByRole('heading')).toContainText(`Showing ${count}`);
      });
    }

    test('Hosts not online lands filtered, in view, with Show all', async ({ page }) => {
      await installBaselineWorld(page);
      await page.goto('/#infra?status=offline');
      const panel = page.locator('[data-panel-id="infra-host-inventory"]');
      await expect(panel.locator('[data-host-filter-line]')).toContainText('Showing 1 host not online');
      await expect(panel.getByText('baseline-host-c').first()).toBeVisible();
      await expect(panel.getByText('baseline-host-a')).toHaveCount(0);
      await expectInView(page, panel);
      await panel.locator('[data-host-filter-line]').getByRole('button', { name: 'Show all' }).click();
      await expect(panel.getByText('baseline-host-a').first()).toBeVisible();
    });
  });
}

test('each Overview problem opens its own item or filtered list', async ({ page }) => {
  await installBaselineWorld(page);
  await health(page, HEALTH);
  const destinations = [
    ['baseline-host-c', '#dossier?kind=server&q=baseline-host-c&id=infra%2Fhost%2Fbaseline-3'],
    ['bad.baseline.example', '#dossier?q=bad.baseline.example'],
    ['3 critical or high security events', '#security?severity=high'],
    ['10.30.0.0/24', '#dossier?kind=network&q=10.30.0.0%2F24&id=ipam%2Fsubnet%2Fbaseline-3'],
    ['10.20.0.0/24', '#dossier?kind=network&q=10.20.0.0%2F24&id=ipam%2Fsubnet%2Fbaseline-2'],
    ['other.example', '#dossier?kind=zone&q=other.example.&view=baseline-view&id=dns%2Fauth_zone%2Fbaseline-2'],
  ];
  for (const [name, address] of destinations) {
    await page.goto('/#overview');
    await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'need');
    const toggle = page.locator('button.ov-more');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    // Include the three service failures checked above, even below the first five.
    await expect(page.locator('[data-problem] a')).toHaveCount(destinations.length + HEALTH.length);
    await page.locator('[data-problem] a', { hasText: name }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(address);
    const kind = new URLSearchParams(address.split('?')[1]).get('kind');
    if (kind) await expect(page.locator(`[data-item-page="${kind}"]`)).toBeVisible();
    else if (address.startsWith('#security')) await expect(page.locator('[data-panel-id="security-triage-inbox"]')).toBeVisible();
    else await expect(page.getByRole('main')).toContainText(name);
  }
});

test.describe('the page never claims none are down without knowing', () => {
  test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

  test('failed read', async ({ page }) => {
    await health(page, { error: 'boom' }, 500);
    await page.goto('/#infra?service=DHCP&status=down');
    const list = page.locator('[data-services-down="DHCP"]');
    await expect(list.getByRole('heading')).toContainText('could not be loaded');
    await expect(list).not.toContainText('No DHCP services are down');
  });

  test('dead feed bucket', async ({ page }) => {
    await health(page, [{ name: 'DHCP', status: 'error', statusLabel: 'unavailable', meta: 'information unavailable', availability: 'error' }]);
    await page.goto('/#infra?service=DHCP&status=down');
    await expect(page.locator('[data-services-down="DHCP"]').getByRole('heading')).toContainText('could not be loaded');
  });

  test('cut-off list says there may be more', async ({ page }) => {
    await health(page, [{ ...bucket('DHCP', 10, 18), availability: 'partial' }]);
    await page.goto('/#infra?service=DHCP&status=down');
    await expect(page.locator('[data-services-down="DHCP"]').getByRole('heading')).toContainText('there may be more');
  });

  for (const [what, b] of [
    ['a group with no rows before the cut-off', { name: 'DHCP', status: 'unknown', statusLabel: 'not listed', meta: 'beyond the row cap', availability: 'partial', reason: 'cut off' }],
    ['a group whose rows were all up before the cut-off', { ...bucket('DHCP', 18, 18), status: 'ok', availability: 'partial' }],
  ] as const) {
    test(`cut-off list with ${what} is not called clear`, async ({ page }) => {
      await health(page, [b]);
      await page.goto('/#infra?service=DHCP&status=down');
      const heading = page.locator('[data-services-down="DHCP"]').getByRole('heading');
      await expect(heading).toContainText('could not be fully checked');
      await expect(heading).not.toContainText('No DHCP services are down');
    });
  }

  test('complete read with none down says so', async ({ page }) => {
    await health(page, [{ ...bucket('DHCP', 18, 18), status: 'ok' }]);
    await page.goto('/#infra?service=DHCP&status=down');
    await expect(page.locator('[data-services-down="DHCP"]').getByRole('heading')).toContainText('No DHCP services are down');
  });

  test('hosts feed failure is not "no hosts"', async ({ page }) => {
    await page.route('**/api/data*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) }));
    await page.goto('/#infra?status=offline');
    await expect(page.locator('[data-host-filter-line]')).toContainText('could not be loaded');
  });
});

for (const width of [1440]) {
  test.describe(`hosts landing with Host Inventory hidden, at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('shows the hosts for this visit and leaves the saved layout alone', async ({ page }) => {
      await installBaselineWorld(page);
      const name = '__layout_infra';
      const saved = { name, order: ['infra-host-status', 'infra-service-health'], layout: { version: 1, spans: {}, hidden: ['infra-host-inventory'] } };
      const writes: string[] = [];
      await page.route('**/api/views', (r) => {
        if (r.request().method() !== 'GET') { writes.push(r.request().method()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); }
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ views: [{ name }] }) });
      });
      await page.route(`**/api/views/${name}`, (r) => {
        if (r.request().method() !== 'GET') { writes.push(r.request().method()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); }
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify(saved) });
      });

      await page.goto('/#infra?status=offline');
      const list = page.locator('[data-hosts-landing]');
      await expect(list.locator('[data-host-filter-line]')).toContainText('Showing 1 host not online');
      await expect(list.getByText('baseline-host-c').first()).toBeVisible();
      await expect(list.getByText('baseline-host-a')).toHaveCount(0);
      await expectInView(page, list);
      await expect(page.locator('[data-panel-id="infra-host-inventory"]')).toHaveCount(0);
      // The Arrange panels list keeps the panel's real name during the visit.
      await page.getByTestId('hidden-tiles').getByRole('button', { name: 'Arrange panels' }).click();
      await expect(page.getByRole('button', { name: 'Put back on the page: Host Inventory' })).toBeVisible();
      await page.keyboard.press('Escape');

      await list.locator('[data-host-filter-line]').getByRole('button', { name: 'Show all' }).click();
      // Show all means all hosts, for the rest of this visit. The saved layout still hides the panel.
      await expect(list.locator('[data-host-filter-line]')).toHaveCount(0);
      await expect(list.getByText('baseline-host-a').first()).toBeVisible();
      await expect(list.getByText('baseline-host-c').first()).toBeVisible();
      await expect(page.locator('[data-panel-id="infra-host-inventory"]')).toHaveCount(0);
      expect(writes).toEqual([]);
    });
  });
}
