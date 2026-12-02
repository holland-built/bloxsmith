// TEMPORARY, not committed: screenshots of every Automate job for the report.
import { test, expect } from './fixtures';
import { installFixtures, ALL_PAGES, FIXED_NOW } from './page-fixtures';

const OUT = '/private/tmp/claude-502/-Users-sholland-AI-Infoblox-MCP--orca-worktrees-Infoblox-MCP-full-astra/e87777e6-3f4c-46cc-add6-43fff96d0a50/scratchpad/shots';
const JOBS = ['ip', 'dns', 'network', 'branch', 'demo', 'giveback', 'records', 'edit'];

for (const w of [1440, 390, 320]) {
  test(`jobs at ${w}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.clock.setFixedTime(FIXED_NOW);
    await installFixtures(page, ALL_PAGES);
    await page.setViewportSize({ width: w, height: w === 1440 ? 900 : 844 });
    const wide: string[] = [];
    for (const job of JOBS) {
      await page.goto('about:blank');
      await page.goto(`/#automate?job=${job}`);
      await expect(page.locator(`[data-automate-job="${job}"] h2`)).toBeVisible();
      await page.waitForTimeout(800);
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) wide.push(job);
      if (w !== 320) await page.screenshot({ path: `${OUT}/${job}-${w}.png`, fullPage: w === 390 });
    }
    expect(wide, 'jobs that scroll sideways').toEqual([]);
  });
}

test('mockup A1', async ({ page }) => {
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto('file:///Users/sholland/AI/Infoblox%20MCP/.orca/worktrees/Infoblox%20MCP/full-astra/mockups/simpler.html');
    await page.locator('section[data-k="A"] .opt[data-n="1"]').screenshot({ path: `${OUT}/mockup-A1-${w}.png` });
  }
});
