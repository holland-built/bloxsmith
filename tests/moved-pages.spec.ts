import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';

// Create a network, Compare a site and Block or allow websites are jobs of
// Proxblox now. Their old addresses say so, show no form and ask Infoblox for
// nothing, and no link or search leads to them. Blocking one website from its
// own page stays (look-10a.spec.ts, block-401.spec.ts).

// Every address the three jobs had, with what a saved link could add to it.
const MOVED = [
  '#automate?job=network',
  '#automate?job=network&step=3',
  '#automate?job=network&more=1',
  '#automate?job=network&space=ipam%2Fip_space%2Fa&block=ipam%2Faddress_block%2Fa1',
  '#provision',
  '#provision?space=ipam%2Fip_space%2Fa',
  '#drift',
  '#drift?step=2',
  '#lists',
  '#lists?step=2',
];

// What the three forms were made of, and what they asked the server for.
const OLD_FORM = '[data-wizard], [data-automate-job], [data-provision-page], [data-drift-form], [data-drift-result]';
const OLD_READS = /\/api\/(provision|drift|templates|lists|desk\/run$|desk\/spaces|ipam\/(spaces|blocks|subnets))/;

let asked: string[] = [];

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  asked = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (OLD_READS.test(pathname)) asked.push(`${r.method()} ${pathname}`);
  });
});

async function expectMoved(page: Page) {
  const main = page.locator('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Moved');
  await expect(page.locator('h1:visible')).toHaveCount(1);
  await expect(main).toContainText('This job moved to Proxblox. Open Proxblox in Holland Hub.');
  await expect(main.locator(OLD_FORM)).toHaveCount(0);
  await expect(main.locator('input, select, textarea, button')).toHaveCount(0);
}

for (const hash of MOVED) {
  test(`${hash} says the job moved to Proxblox, and offers no form`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await expectMoved(page);
    // The address stays as it was typed, so a bookmark still says what it was for.
    expect(new URL(page.url()).hash).toBe(hash);
    await page.waitForLoadState('networkidle');
    expect(asked, 'a moved job asks for nothing').toEqual([]);
    await page.locator('main').getByRole('link', { name: 'Open Overview' }).click();
    await expect(page).toHaveURL(/#overview$/);
    await expect(page.locator('h1:visible')).toHaveText('Overview');
  });
}

for (const hash of ['#automate?job=network', '#provision', '#drift', '#lists']) {
  test(`${hash} says so from an open page and by Back too`, async ({ page }) => {
    await page.goto('/#automate?job=ip');
    await expect(page.locator('[data-automate-job="ip"]')).toBeVisible();
    await page.evaluate((h) => { window.location.hash = h; }, hash);
    await expectMoved(page);
    await page.evaluate(() => { window.location.hash = '#protected-names'; });
    await expect(page.locator('h1:visible')).toHaveText('Risky names');
    await page.goBack();
    await expectMoved(page);
    await page.goBack();
    await expect(page.locator('[data-automate-job="ip"]')).toBeVisible();
  });
}

test('no page a job was started from still links to a moved one', async ({ page }) => {
  for (const [hash, title] of [['network', 'Addresses'], ['security', 'Security'], ['overview', 'Overview'], ['best-practices', 'Setup check'], ['made', 'History']]) {
    await page.goto(`/#${hash}`);
    await expect(page.locator('h1:visible')).toHaveText(title);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('a[href*="job=network"], a[href^="#provision"], a[href^="#drift"], a[href^="#lists"]'), title).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Add network', exact: true }), title).toHaveCount(0);
  }
});

test('search offers none of the three jobs, by their names or by the older ones', async ({ page }) => {
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const box = page.getByRole('combobox', { name: 'Search tabs, IP or hostname' });
  const options = page.getByRole('listbox', { name: 'Results' }).getByRole('option');
  // The box answers for a job that stayed, so an empty list below means something.
  await box.fill('Reserve an IP');
  await expect(options.first()).toContainText('Networks');
  for (const asks of ['Create a network', 'make a new network', 'provision', 'Compare a site', 'compare to template', 'drift',
    'Block or allow websites', 'Block websites', 'site lists']) {
    await box.fill(asks);
    // No page and no job: what was typed is only offered as a question.
    await expect(options, asks).toHaveText([new RegExp(`^${asks}\\s*Ask the AI$`)]);
  }
});
