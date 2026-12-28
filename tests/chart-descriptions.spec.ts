import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { installSecurityHours, installBaselineWorld } from './page-fixtures';
import type { Page } from '@playwright/test';

// Every /api/ response is faked from tests/page-fixtures.ts.
//
// A chart is a recharts surface with role="application". Until this file each
// one had no name and no description, so a screen reader said "application"
// and nothing about what was drawn: ten charts on six pages.
//
// Each chart now carries a name, its panel's title, and a description built
// from the points it draws (ui/src/lib/chartSummary.js). The checks below ask
// the BROWSER what it computed, not only the page what it wrote: an attribute
// can be present and still not reach the accessibility tree.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  // Other chart files save their own charts on the same test server meanwhile.
  await page.route('**/api/views', (route) => route.fulfill({ json: { views: [] } }));
});

const CHART = 'svg.recharts-surface[role="application"]';

// What the page wrote on each chart.
async function chartsOnPage(page: Page) {
  return page.locator(CHART).evaluateAll((els) =>
    els.map((el) => ({
      label: el.getAttribute('aria-label') || '',
      desc: el.querySelector(':scope > desc')?.textContent || '',
      // An SVG <title> pops up as a browser tooltip over the whole chart.
      title: el.querySelector(':scope > title')?.textContent || '',
    })),
  );
}

// What Chrome exposes to assistive technology for each chart.
async function chartsInAccessibilityTree(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  return nodes
    .filter((n) => !n.ignored && n.role?.value === 'application')
    .map((n) => ({ name: String(n.name?.value ?? ''), description: String(n.description?.value ?? '') }));
}

// The charts the fixture world draws, page by page, by name.
const PAGES: [string, string[]][] = [
  ['overview', ['DNS queries, last 24 hours chart', 'Threat lookups chart', 'DNS queries by day chart']],
  ['dns', ['DNS Query Rate, 24h chart', 'Query Volume, 7d chart']],
  ['security', ['Threat events by hour chart', 'Threat list activity chart']],
  // Incidents open inside Overview, whose Charts section these tests keep open.
  ['incidents', ['Action volume chart', 'DNS queries, last 24 hours chart', 'Threat lookups chart', 'DNS queries by day chart']],
];

for (const [tab, names] of PAGES) {
  test(`every chart on "${tab}" has a name and says what it shows`, async ({ page }) => {
    if (tab === 'security') await installSecurityHours(page);
    await page.goto(`/#${tab}`);
    if (tab === 'incidents') await openOverviewDetails(page);
    const group = ({ dns: 'Traffic', infra: 'Health', network: 'IP spaces' } as Record<string, string>)[tab];
    if (group) await page.getByRole('tab', { name: new RegExp('^' + group) }).click();
    if (tab === 'security') await page.getByRole('tab', { name: /^Threats/ }).click();
    await expect(page.locator(CHART)).toHaveCount(names.length, { timeout: 20_000 });

    const written = await chartsOnPage(page);
    expect(written.map((c) => c.label).sort()).toEqual([...names].sort());
    for (const c of written) {
      expect(c.desc, `${tab}: "${c.label}" has no description`).not.toBe('');
      expect(c.desc, `${tab}: "${c.label}" describes a chart that has data as empty`).not.toBe('No data.');
      expect(c.title, `${tab}: "${c.label}" carries an SVG title, which shows as a second tooltip`).toBe('');
    }

    const exposed = await chartsInAccessibilityTree(page);
    for (const c of written) {
      const node = exposed.find((n) => n.name === c.label);
      expect(node, `${tab}: the browser exposes no application named "${c.label}"`).toBeTruthy();
      expect(node!.description, `${tab}: the browser does not expose the description of "${c.label}"`).toBe(c.desc);
    }
  });
}

// The sentences below are worked out from tests/page-fixtures.ts, not copied
// from the page: three subnets using 25, 215 and 249 addresses; three hosts,
// one "ok", one degraded, one offline; seven days of 1000 + 250 per day.
const descriptionOf = async (page: Page, name: string) =>
  (await chartsOnPage(page)).find((c) => c.label === name)?.desc;

// State bars are ordinary page text, not a Recharts drawing: a named group
// whose description says every part, and a tip on each part you can see.
for (const [tab, name, says] of [
  // "ok" counts as online (lib/statusBucket.js); it used to be drawn as Other.
  ['infra', 'Host Status chart', 'Hosts: Not online 1, Review 1, Active 1.'],
  ['overview', 'Hosts chart', 'Hosts: Not online 1, Review 1, Active 1.'],
  ['network', 'Utilization Distribution chart', 'Networks: Under 70% full 1, 70 to 89% full 1, 90% full or more 1.'],
  ['overview', 'Networks chart', 'Networks: 90% full or more 1, 70 to 89% full 1, Under 70% full 1.'],
] as const) {
  test(`a state bar says each part: ${name} on "${tab}"`, async ({ page }) => {
    await page.goto(`/#${tab}`);
    const group = ({ dns: 'Traffic', infra: 'Health', network: 'IP spaces' } as Record<string, string>)[tab];
    if (group) await page.getByRole('tab', { name: new RegExp('^' + group) }).click();
    const bar = page.getByRole('group', { name, exact: true });
    await expect(bar).toHaveAttribute('aria-description', says, { timeout: 20_000 });
    const parts = bar.locator(tab === 'overview' ? '.chart-sideways-row' : '.chart-split-part');
    await expect(parts).toHaveCount(3);
    await parts.first().hover();
    await expect(page.getByRole('tooltip').filter({ visible: true })).toContainText(/: 1 (host|network) \(\d+%\)/);
  });
}

test('a long run gives its ends, its lowest and its highest: a week of queries', async ({ page }) => {
  await page.goto('/#dns');
  await page.getByRole('tab', { name: /^Traffic/ }).click();
  await expect(page.locator(CHART)).toHaveCount(2, { timeout: 20_000 });
  // Polled: one look right after the charts arrive can be too early.
  await expect.poll(() => descriptionOf(page, 'Query Volume, 7d chart'), { timeout: 20_000 }).toBe(
    'Queries: 7 values, Dec 26 to Jan 1. Lowest 1,000 at Dec 26, highest 2,500 at Jan 1.',
  );
});

// Exercise the panels with their sections already open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('overview.Charts', 'open');
  });
});
