import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The Risk tabs are where the operator acts (ack, block, filter, load older),
// so each one leads with its working table ("C · Record-first", picked over a
// headline strip and a section rail). Incidents keeps its category chips
// directly above Triage because they filter it, and puts its severity tiles
// first (owner, 2026-11-10): the counts used to sit under the whole Triage
// table, so the page's answer was the last thing on it. Triage is now after
// Suggested actions, what to do before every incident (picked look, step 23).

const CASES = [
  { tab: 'incidents', first: ['incidents-severity', 'incidents-categories', 'incidents-soc-queue', 'incidents-triage'], lead: 'incidents-triage' },
  { tab: 'audit', first: ['audit-log'], lead: 'audit-log' },
];

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

for (const c of CASES) {
  test(`#${c.tab} leads with its working table`, async ({ page }) => {
    await page.goto(`/#${c.tab}`);
    const lead = page.locator(`[data-panel-id="${c.lead}"]`);
    await expect(lead).toBeVisible();

    const order = await page.$$eval('[data-card-grid] [data-panel-id]', (els) => els.map((e) => e.getAttribute('data-panel-id')));
    expect(order.slice(0, c.first.length)).toEqual(c.first);
  });
}

// Security's list of names sits above its grid, like DNS's zones (2026-12-23).
test('#security leads with its list of names, above every panel', async ({ page }) => {
  await page.goto('/#security');
  const list = page.locator('[data-sec-list]');
  await expect(list.locator('tr[data-sec-row]').first()).toBeVisible();
  const first = page.locator('[data-panel-id]').first();
  await expect(first).toBeVisible();
  expect((await list.boundingBox())!.y).toBeLessThan((await first.boundingBox())!.y);
});

test('#changes keeps the cap note above its list', async ({ page }) => {
  await page.goto('/#changes');
  const list = page.getByRole('table', { name: 'All changes, by kind of item' });
  await expect(list).toBeVisible();
  const note = (await page.locator('[data-changes-cap]').boundingBox())!;
  expect(note.y + note.height).toBeLessThanOrEqual((await list.boundingBox())!.y);
});
