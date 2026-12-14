import { pickOption } from './pick-option';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// The overnight update writes an entry every night, and most of them say only
// that there was nothing to install. Those fold into one line on the Audit
// page. The log itself, its verdict and every count still cover all of them.

const night = (seq: number, outcome: string, from: string, tag = '') => ({
  actor: 'overnight-update', event: 'auto-update-result', ts: 1785200000 + seq * 86400,
  detail: { outcome, tag, from }, hash: `h${seq}`, prev_hash: seq ? `h${seq - 1}` : '', seq,
});
const OLDER = [night(0, 'no-update', 'v3.70.1'), night(1, 'no-update', 'v3.70.2')];
const NEWEST = [night(2, 'no-update', 'v3.80.0'), night(3, 'failed', 'v3.80.0', 'v3.81.0'), night(4, 'no-update', 'v3.80.0')];

const card = (page: Page) => page.locator('[data-panel-id="audit-log"]');
const rows = (page: Page) => card(page).locator('tbody tr');
const line = (page: Page, n: number) => card(page).getByRole('button', { name: `${n} nightly checks, nothing new` });

async function open(page: Page, entries: object[], paged = false) {
  await installBaselineWorld(page);
  const verdict = { chain_valid: true, broken_index: null, chain_verify_error: null };
  await page.route((u) => u.pathname === '/api/audit/log', (r) => {
    const before = new URL(r.request().url()).searchParams.get('before');
    const total = paged ? OLDER.length + entries.length : entries.length;
    return r.fulfill({ json: before
      ? { ...verdict, entries: OLDER, returned: OLDER.length, total, truncated: true, first_index: 0, next_before: null }
      : paged
        ? { ...verdict, entries, returned: entries.length, total, truncated: true, first_index: OLDER.length, next_before: OLDER.length }
        : { ...verdict, entries, total, append_failures: 0 } });
  });
  await page.goto('/#audit');
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 });
}

test('two checks with nothing new are one line, the failure stays, and the counts cover all three', async ({ page }) => {
  await open(page, NEWEST);
  await expect(line(page, 2)).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: 'failed' })).toHaveCount(1);
  await expect(page.locator('[data-verdict="ok"]')).toContainText('3 entries checked');
  await expect(page.locator('[data-panel-id="audit-activity-summary"]')).toContainText('3 recorded events');
  // The log's own count beside the filter box is entries, not lines.
  await expect(card(page).getByText('3', { exact: true })).toBeVisible();
});

test('the line opens and closes from the keyboard', async ({ page }) => {
  await open(page, NEWEST);
  await expect(line(page, 2)).toHaveAttribute('aria-expanded', 'false');
  // Reached with Tab alone, from the event menu above the table.
  await card(page).getByLabel('Filter by event').focus();
  for (let i = 0; i < 12 && !(await line(page, 2).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(line(page, 2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(line(page, 2)).toHaveAttribute('aria-expanded', 'true');
  await expect(line(page, 2)).toBeFocused();
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).filter({ hasText: 'no-update' })).toHaveCount(2);
  await page.keyboard.press('Space');
  await expect(rows(page)).toHaveCount(2);
});

test('a real update is never folded, and neither is a lone check', async ({ page }) => {
  await open(page, [night(0, 'updated', 'v3.80.0', 'v3.80.0'), night(1, 'no-update', 'v3.80.0'), night(2, 'skipped-busy', 'v3.80.0')]);
  await expect(rows(page)).toHaveCount(3);
  await expect(card(page).getByRole('button', { name: /nightly check/ })).toHaveCount(0);
});

test('older checks join the same line, and a filter by their version finds them', async ({ page }) => {
  await open(page, NEWEST, true);
  await expect(line(page, 2)).toBeVisible();
  await card(page).getByRole('button', { name: 'Load older' }).click();
  await expect(line(page, 4)).toBeVisible();
  await expect(card(page).getByRole('button', { name: /nightly checks/ })).toHaveCount(1);
  await expect(rows(page)).toHaveCount(2);

  const filter = card(page).getByLabel('Filter audit entries');
  await filter.fill('3.70.1');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('3.70.1');
  await filter.fill('no-update');
  await expect(rows(page)).toHaveCount(4);
  await filter.fill('');
  await expect(line(page, 4)).toBeVisible();
  // Choosing the kind shows each entry too.
  await pickOption(card(page).getByLabel('Filter by event'), 'auto-update-result');
  await expect(rows(page)).toHaveCount(5);
});

// The table draws 50 rows. Opening the line must not push other entries out.
test('opening a long line keeps the other entries on the page', async ({ page }) => {
  const many = Array.from({ length: 60 }, (_, i) => night(i + 1, 'no-update', 'v3.80.0'));
  await open(page, [night(0, 'failed', 'v3.79.0', 'v3.80.0'), ...many]);
  await line(page, 60).click();
  await expect(rows(page)).toHaveCount(62);
  await expect(rows(page).last()).toContainText('failed');
});

for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`the line fits at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page, NEWEST);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await line(page, 2).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  });
}

// On a phone the line looked unlike its neighbours: no "Detail:" label, tight
// under the event pill, and too small to tap.
for (const w of [390, 320]) {
  test.describe(`touch at ${w}px`, () => {
    test.use({ viewport: { width: w, height: 844 }, hasTouch: true, isMobile: true });
    test('the line is labelled, spaced like other rows and tall enough to tap', async ({ page }) => {
      await open(page, NEWEST);
      const parts = (row: ReturnType<typeof rows>) => row.evaluate((tr) => {
        const [event, detail] = [...tr.querySelectorAll('td')].slice(-2).map((td) => td.getBoundingClientRect());
        const label = [...tr.querySelectorAll('.dt-label')].find((l) => l.textContent === 'Detail');
        return { gap: Math.round(detail.top - event.bottom), left: Math.round(label!.getBoundingClientRect().left), shown: label!.getBoundingClientRect().width > 0 };
      });
      const fold = rows(page).filter({ hasText: 'nightly checks' });
      const plain = rows(page).filter({ hasText: 'failed' });
      const a = await parts(fold);
      expect(a.shown, 'the Detail label is drawn').toBe(true);
      expect(a).toEqual(await parts(plain));
      for (const open of [false, true]) {
        await expect(line(page, 2)).toHaveAttribute('aria-expanded', String(open));
        // Layout size: a press shrinks a button to 0.96 for a moment (index.css).
        const box = await line(page, 2).evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        if (!open) await line(page, 2).tap();
      }
    });
  });
}
