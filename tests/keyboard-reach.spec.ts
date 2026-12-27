import { test, expect } from './fixtures';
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
  'network', 'infra', 'assets', 'audit', 'incidents', 'dns',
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

test('incidents: the action drawer paints a real surface, not the scrim', async ({ page }) => {
  // `bg-panel` was never declared in index.css's @theme, so Tailwind emitted no
  // rule and the drawer's content sat straight on the bg-black/40 overlay.
  //
  // The first draft asserted that no `.bg-panel` rule exists in the stylesheet.
  // That is TRUE OF THE BUG — an undeclared token emits nothing — so the check
  // passed against the exact defect it was written for. The drawer has to be
  // opened and its rendered background read instead.
  await page.goto('/#incidents');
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

// ---------- a table that scrolls can be scrolled from the keyboard ----------
//
// Host Apps has no sortable heading and no clickable row, so once its rows
// overflow the box there was nothing in it a keyboard could land on. Chrome and
// Firefox make such a box focusable by themselves; Safari does not, and axe
// reported it on three panels of the live estate (`scrollable-region-focusable`:
// dns-services, dns-dnssec-health, and Infra's old Host Health). The attribute is what is
// asserted, because the behaviour alone already passes in this suite's Chromium.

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

const hostAppsBox = (page: import('@playwright/test').Page) =>
  page.locator('[data-panel-id="infra-onprem-hosts"] div.overflow-y-auto');

test('infra: a table whose rows overflow is a tab stop, shows focus, and scrolls on End', async ({ page }) => {
  await page.route('**/api/csp/onprem-hosts', (route) => route.fulfill({ json: hostApps(40) }));
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const box = hostAppsBox(page);
  await expect(box.getByText('baseline-host-00')).toBeVisible({ timeout: 20_000 });
  // The premise: 40 rows do not fit. Without this the rest proves nothing.
  expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(50);

  await expect(box).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('group', { name: 'Scrollable table' })).toHaveCount(1);

  // Real keys, so :focus-visible is decided the way it is for a person. A
  // scripted .focus() on a div does not satisfy Chrome's heuristic.
  let reached = false;
  for (let i = 0; i < 120 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await box.evaluate((el) => el === document.activeElement);
  }
  expect(reached, 'Tab never landed on the scrolling table').toBe(true);
  expect(await box.evaluate((el) => getComputedStyle(el).boxShadow), 'the focused table paints no ring').not.toBe('none');

  await page.keyboard.press('End');
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('infra: a table that fits is not given a tab stop', async ({ page }) => {
  // One row, from the baseline world. Guards the other direction: a stop on
  // every table, scrolling or not, would be one more Tab press per panel.
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const box = hostAppsBox(page);
  await expect(box.getByText('baseline-onprem-a')).toBeVisible({ timeout: 20_000 });
  expect(await box.evaluate((el) => el.getAttribute('tabindex'))).toBeNull();
  await expect(page.getByRole('group', { name: 'Scrollable table' })).toHaveCount(0);
});

test('infra: the tab stop follows the rows when spacing changes without a render', async ({ page }) => {
  // The spacing switch is a CSS variable on <html>: rows get shorter with no
  // prop or state of the table changing. Nine rows overflow the box at
  // comfortable spacing and fit at compact, so the stop has to come and go with
  // the layout. This pins that behaviour; it does not tell a size observer from
  // a check on render, because a render-only version was tried against it and
  // also passed here.
  await page.route('**/api/csp/onprem-hosts', (route) => route.fulfill({ json: hostApps(9) }));
  await page.goto('/#infra');
  await page.getByRole('tab', { name: /^Health/ }).click();
  const box = hostAppsBox(page);
  await expect(box.getByText('baseline-host-00')).toBeVisible({ timeout: 20_000 });
  const overflow = () => box.evaluate((el) => el.scrollHeight - el.clientHeight);
  const density = (d: string) => page.evaluate((v) => { document.documentElement.dataset.density = v; }, d);

  // The premise, both halves. If either stops holding the row count is wrong
  // for this test, not the product.
  expect(await overflow(), 'nine rows should overflow at comfortable spacing').toBeGreaterThan(1);
  await expect(box).toHaveAttribute('tabindex', '0');

  await density('compact');
  await expect.poll(overflow, { message: 'nine rows should fit at compact spacing' }).toBeLessThanOrEqual(1);
  await expect.poll(() => box.evaluate((el) => el.getAttribute('tabindex'))).toBeNull();
  await expect(page.getByRole('group', { name: 'Scrollable table' })).toHaveCount(0);

  await density('comfortable');
  await expect(box).toHaveAttribute('tabindex', '0');
});
