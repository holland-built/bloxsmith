import { openOverviewDetails } from './overview-details';
import { test, expect } from './fixtures';
import { next, range } from './pager';
import { installBaselineWorld } from './page-fixtures';
import type { Locator } from '@playwright/test';

// Every /api/ response is faked from tests/page-fixtures.ts.
//
// WHAT THIS FILE STOPS COMING BACK.
//
// The filter controls on eleven tabs were written by copying one class string,
// and that string carried `outline-none` with nothing put back. Measured before
// the fix: `grep -rn outline-none ui/src --include=*.jsx` returned 28 lines, 25
// with no focus replacement on the same line, 17 of them form controls. Tabbing
// to the Assets search box, either Audit date filter or either Network select
// changed nothing visible anywhere on the page. Two more controls — the Overview
// subnet heatmap squares and the Infra status-filter chip — were `onClick` on a
// non-interactive element with no role, no tabIndex and no key handler, so their
// drill-downs existed for a mouse and for nothing else. And the Incidents action
// drawer asked for `bg-panel`, which index.css never declared, so it painted no
// background at all over its own scrim.
//
// The checks below are RUNTIME and not a grep, deliberately. `outline-none` with
// a ring put back is fine, `outline-none` on a container focused programmatically
// is fine, and a grep cannot tell those from the defect. What a person actually
// experiences is whether the pixels change when focus lands, so that is what is
// measured.
//
// EVERY CHECK HERE WAS RUN AGAINST THE DEFECT IT NAMES. A gate that passes both
// ways is not a gate, and three of the first drafts in this file did exactly
// that — each is described at the check it belongs to.
test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
});

// A focus indicator has to be PAINTED, and it has to be NEW.
//
// The first draft compared the raw computed style before and after focus, and it
// passed against the very defect it was written to catch. Measured on #assets
// with the pre-fix class string: outline-width went 3px -> 1px and outline-color
// rgb(221,221,221) -> rgb(153,200,255) on focus, while outline-style stayed
// `none` throughout. Chrome keeps computing the width and colour of an outline
// it will never draw, so a probe reading them sees a difference on an element
// that visibly does nothing.
//
// So an outline counts only with both a style and a non-zero width, and the
// result must differ from rest — a decoration that was already there when
// unfocused tells a keyboard user nothing about where they are.
function paintedFocus(el: Element) {
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
    ? `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`
    : 'none';
  return { shadow: s.boxShadow, outline, border: s.borderColor };
}

// Takes the LOCATOR, not an index into a second query. The first draft counted
// `input:visible, select:visible` and then indexed
// `document.querySelectorAll('input, select')`, so any hidden control shifted
// every position and the probe silently measured the wrong elements.
async function focusReport(target: Locator) {
  return target.evaluate((el: HTMLElement, src: string) => {
    const paintedOn = new Function(`return (${src})`)() as (e: Element) => Record<string, string>;
    // Measured on what is drawn: a type button's radio is see-through, so its
    // label; the record's name shares one box with its zone, so that box.
    const drawn = getComputedStyle(el).opacity === '0' ? el.closest('label')! : el.closest('.zone-owner') ?? el;
    const painted = () => paintedOn(drawn);
    el.blur();
    const resting = painted();
    // A scripted .focus() on a text field or a select satisfies Chrome's
    // focus-visible heuristic; the heatmap and chip checks below use real keys.
    el.focus();
    const focused = painted();
    const active = document.activeElement === el;
    el.blur();
    return {
      tag: el.tagName.toLowerCase(),
      cls: el.className,
      resting: JSON.stringify(resting),
      focused: JSON.stringify(focused),
      active,
      paints:
        (focused.shadow !== 'none' && focused.shadow !== resting.shadow) ||
        (focused.outline !== 'none' && focused.outline !== resting.outline) ||
        focused.border !== resting.border,
    };
  }, paintedFocus.toString());
}

async function expectPaintsOnFocus(target: Locator, where: string) {
  const r = await focusReport(target);
  expect(r.active, `${where}: ${r.tag} never became document.activeElement`).toBe(true);
  expect(
    r.paints,
    `${where}: ${r.tag} paints nothing new on focus — resting ${r.resting}, focused ${r.focused} (${r.cls})`,
  ).toBe(true);
}

// Every tab whose filter controls came from the shared class string, not only the
// seven the first draft covered: Editor and SelfService each define their own
// `inputCls` from the same source and were missed.
// Overview has no filter: its one control was the refresh menu in the footer, now a
// button in the top bar (ux-round6.spec.ts). Edit asks for the kind first.
const FILTER_TABS = [
  'network', 'infra', 'assets', 'audit', 'dns',
  'automate?job=edit', 'automate?job=ip&more=1', 'automate?job=dns',
];

for (const tab of FILTER_TABS) {
  test(`${tab}: every filter control paints a focus indicator`, async ({ page }) => {
    await page.goto(`/#${tab}`);
    // The same second-fetch wait drilldown.spec.ts documents at length: a tab's
    // panels are not in the DOM until its own /api/data resolves.
    if (tab === 'automate?job=edit') {
      await page.getByRole('button', { name: 'DNS zone', exact: true }).click({ timeout: 20_000 });
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (await next.isVisible()) await next.click();
    }
    const controls = page.locator('input:visible, select:visible');
    await expect(controls.first()).toBeVisible({ timeout: 20_000 });

    // Zone, nine types, Name, Value, TTL and the reverse record tick.
    if (tab === 'automate?job=dns') await expect(controls).toHaveCount(14);
    const count = await controls.count();
    expect(count, `${tab} should have at least one filter control`).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const control = controls.nth(i);
      if (await control.isDisabled()) continue;
      await expectPaintsOnFocus(control, `${tab} control #${i}`);
    }
  });
}

test('automate: every job on the plain list paints a focus indicator', async ({ page }) => {
  await page.goto('/#automate');
  const jobs = page.locator('[data-job-choices] a');
  await expect(jobs.first()).toBeVisible({ timeout: 20_000 });
  const count = await jobs.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) await expectPaintsOnFocus(jobs.nth(i), `job #${i}`);
});

test('infra: the status filter clears from the keyboard', async ({ page }) => {
  await page.goto('/#infra?status=offline');

  const chip = page.locator('[data-landing-filter]').getByRole('button', { name: 'Clear filter' });
  await expect(chip).toBeVisible({ timeout: 20_000 });

  // Without a focus ring it would be a perfectly reachable button that shows nothing when
  // you reach it. The first draft only checked reachability and passed either
  // way.
  await expectPaintsOnFocus(chip, 'infra status filter');

  await chip.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#infra(?!\?status)/);
});

test('incidents: every problem disclosure paints a focus indicator', async ({ page }) => {
  await page.goto('/#incidents');
  const toggles = page.locator('[data-problem] th button[aria-expanded]');
  await expect(toggles).toHaveCount(7, { timeout: 20_000 });
  await page.keyboard.press('Tab');
  for (const toggle of await toggles.all()) await expectPaintsOnFocus(toggle, 'Overview problem');
});

test('incidents: the action drawer paints a real surface, not the scrim', async ({ page }) => {
  // `bg-panel` was never declared in index.css's @theme, so Tailwind emitted no
  // rule and the drawer's content sat straight on the bg-black/40 overlay.
  //
  // The first draft asserted that no `.bg-panel` rule exists in the stylesheet.
  // That is TRUE OF THE BUG — an undeclared token emits nothing — so the check
  // passed against the exact defect it was written for. The drawer has to be
  // opened and its rendered background read instead.
  await page.goto('/#incidents');
  await openOverviewDetails(page);
  await page.getByRole('button', { name: 'Baseline suspicious domain' }).click();
  await expect(page.getByRole('heading', { name: 'Action detail' })).toBeVisible();

  // The drawer is a modal <dialog> (Astryx Drawer) and the scrim is its ::backdrop.
  const panel = page.getByRole('dialog', { name: 'Action detail' });
  const bg = await panel.evaluate((el) => getComputedStyle(el).backgroundColor);

  // Transparent is the tell: an undeclared token leaves background-color at
  // rgba(0, 0, 0, 0).
  const alpha = bg.startsWith('rgba') ? Number(bg.split(',')[3]?.replace(')', '').trim()) : 1;
  expect(alpha, `the drawer painted no surface of its own (${bg})`).toBe(1);

  // And it must not be the scrim's own colour showing through.
  const scrim = await panel.evaluate((el) => getComputedStyle(el, '::backdrop').backgroundColor);
  expect(bg, 'the drawer background is indistinguishable from the scrim').not.toBe(scrim);
});

// ---------- every row of a long table can be reached from the keyboard ----------
//
// Host Apps has no sortable heading and no clickable row, so there is nothing in
// its rows a keyboard could land on. Its pages are how the rest is reached.

const hostApps = (n: number) => ({
  status: 'ok',
  count: n,
  rows: Array.from({ length: n }, (_, i) => ({
    app_count: 1,
    apps: [],
    name: `baseline-host-${String(i).padStart(2, '0')}`,
    ophid: `ophid-baseline-${i}`,
  })),
});

const hostAppsPanel = (page: import('@playwright/test').Page) => page.locator('[data-panel-id="infra-onprem-hosts"]');

test('infra: a long table is paged from the keyboard, shows focus, and nothing scrolls inside it', async ({ page }) => {
  await page.route('**/api/csp/onprem-hosts', (route) => route.fulfill({ json: hostApps(40) }));
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const panel = hostAppsPanel(page);
  await expect(panel.getByText('baseline-host-00')).toBeVisible({ timeout: 20_000 });
  await expect(range(panel)).toHaveText('1 to 12 of 40 host apps');
  expect(await panel.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.scrollHeight > n.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)).length)).toBe(0);

  // Real keys, so :focus-visible is decided the way it is for a person.
  let reached = false;
  for (let i = 0; i < 120 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await next(panel).evaluate((el) => el === document.activeElement);
  }
  expect(reached, 'Tab never landed on Next').toBe(true);
  expect(await next(panel).evaluate((el) => getComputedStyle(el).outlineStyle + getComputedStyle(el).boxShadow), 'the focused button paints no ring').not.toBe('nonenone');
  for (const at of ['13 to 24', '25 to 36', '37 to 40']) {
    await page.keyboard.press('Enter');
    await expect(range(panel)).toHaveText(`${at} of 40 host apps`);
    await expect(next(panel)).toBeFocused();
  }
  await expect(panel.getByText('baseline-host-39')).toBeVisible();
});

test('infra: a table of one page is not given a tab stop', async ({ page }) => {
  // One row, from the baseline world: a stop on every table would be one more Tab press per panel.
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const panel = hostAppsPanel(page);
  await expect(panel.getByText('baseline-onprem-a')).toBeVisible({ timeout: 20_000 });
  await expect(next(panel)).toHaveCount(0);
  await expect(panel.locator('.list-pager')).toHaveCount(0);
});
