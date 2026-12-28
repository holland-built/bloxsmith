import { test, expect } from './fixtures';
import { everyPage, range } from './pager';

// P4, the DOM half. The unit half — the 24 h window, the grouping, the four
// notability categories and the midpoint-split actor rule — is proved without a
// browser in ui/src/lib/changes.test.js under `cd ui && npm test`. What only a
// browser can show is that Changes.jsx actually renders those shapes: that a
// row outside the window never reaches the page, that rows sit under a group
// header for their resource, that the cap banner appears exactly when
// `truncated` is true, and that all four band cells are on screen with a state
// of their own.
//
// Every payload below is faked with page.route, so nothing here depends on what
// the live tenant happened to be doing.

const HOUR = 60 * 60 * 1000;

function fulfillJson(route: import('@playwright/test').Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

// The row shape measured from the live server on 2026-08-06:
// action, id, resource, result, ts, user, who_kind, who_role. The timestamp is
// `ts` — `created_at` is the upstream ordering param and is not a field here.
function row(over: Partial<Record<string, string>> & { ts: string; id: string }) {
  return {
    action: 'UPDATE',
    resource: 'addressservice',
    result: 'success',
    user: 'provider_id.aaaa',
    who_kind: 'service',
    who_role: 'ib-x-cloud-discovery-admin',
    ...over,
  };
}

const agoIso = (ms: number) => new Date(Date.now() - ms).toISOString();

// The app judges "out of hours" in the BROWSER's time zone, and the browser may
// run on another machine (pw-remote.sh) whose zone differs from this runner's.
// So the page is pinned to UTC below, and the helper reads the UTC hour; keep
// the two together (getUTCHours only matches a UTC page).
const BROWSER_TZ = 'UTC';

// A past instant whose hour in BROWSER_TZ is out of hours (>= 20:00 or < 08:00)
// and which is still inside the last 24 h. Twelve of any 24 consecutive hours
// are out of hours, so this always finds one whatever the clock says.
function outOfHoursAgoIso(): string {
  for (let h = 1; h < 24; h++) {
    const d = new Date(Date.now() - h * HOUR);
    const hour = d.getUTCHours();
    if (hour >= 20 || hour < 8) return d.toISOString();
  }
  throw new Error('no out-of-hours instant inside the last 24 h — impossible, check the clock');
}

// Six hours of span (so the midpoint split has an earlier half to compare
// against), three actors, one deletion and one failure.
//
// The out-of-hours row is deliberately NOT in here. Its timestamp has to land
// on a local hour outside 08:00–20:00, which on some runner clocks is 20 h ago
// — that would stretch the span, drag the midpoint back past 6 h, and change
// which actors count as new. The out-of-hours case gets its own payload below
// so this one's midpoint stays where it can be worked out by hand: earliest
// 6 h ago, latest ~now, so the split sits at about 3 h ago.
function liveWindow(over: { truncated?: boolean } = {}) {
  const rows = [
    row({ id: 'r1', ts: agoIso(6 * HOUR), user: 'actor-old', resource: 'auth_zone' }),
    row({ id: 'r2', ts: agoIso(5 * HOUR), user: 'actor-both', resource: 'addressservice' }),
    row({ id: 'r3', ts: agoIso(4 * HOUR), user: 'actor-old', action: 'DELETE', resource: 'dnsrecord' }),
    row({ id: 'r4', ts: agoIso(3 * HOUR - 60 * 1000), user: 'actor-both', resource: 'subnetservice' }),
    row({ id: 'r5', ts: agoIso(1 * HOUR), user: 'actor-new', result: 'failed: denied', resource: 'addressservice' }),
    row({ id: 'r6', ts: agoIso(2 * 60 * 1000), user: 'actor-both', resource: 'addressservice' }),
  ];
  return { count: rows.length, rows: rows.reverse(), status: 'ok', truncated: over.truncated ?? false };
}

const peopleWindow = () => {
  const page = liveWindow();
  return { ...page, rows: page.rows.map(r => ({ ...r, who_kind: 'person', who_role: '' })) };
};

async function openGroups(page: import('@playwright/test').Page) {
  const buttons = page.locator('[data-changes-group] h2 button');
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
  }
}

const band = (page: import('@playwright/test').Page, key: string) =>
  page.locator(`[data-changes-cell="${key}"]`);

const feedTable = (page: import('@playwright/test').Page) =>
  page.getByRole('table', { name: 'All changes, by kind of item' });

test.describe('#changes — what changed in the last 24 hours', () => {
  test.use({ timezoneId: BROWSER_TZ });

  test('(a) a row older than the 24 h window never reaches the page, and one stamped ahead of the clock stays', async ({ page }) => {
    const payload = liveWindow();
    payload.rows.push(
      row({ id: 'too-old', ts: agoIso(30 * HOUR), resource: 'resource-from-last-week' }),
      // Ahead of the browser clock: the Portal's clock can run fast, and it is still a change.
      row({ id: 'future', ts: new Date(Date.now() + HOUR).toISOString(), resource: 'resource-from-the-future' }),
    );
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, payload));
    await page.goto('/#changes');

    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await expect(page.getByText('resource-from-last-week')).toHaveCount(0);
    await expect(page.locator('[data-changes-group="resource-from-the-future"]')).toHaveCount(1);
    await openGroups(page);
    // The six inside the window and the one ahead of the clock are listed, and nothing else.
    await expect(feedTable(page).locator('th[scope="row"]')).toHaveCount(7);
  });

  test('a long feed does not stretch the page: an open kind of item is a page of 12 changes', async ({ page }) => {
    // 500 rows made the tab ~14,000px tall on 2026-10-30.
    const rows = Array.from({ length: 400 }, (_, i) =>
      row({ id: `long-${i}`, ts: agoIso((i + 1) * 60 * 1000), resource: `res-${i % 7}` }));
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#changes');
    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await expect(feedTable(page).locator('th[scope="row"]')).toHaveCount(0);
    await openGroups(page);
    await expect(feedTable(page).locator('th[scope="row"]')).toHaveCount(7 * 12);
    // Each one fits a 900px screen under the 64px top bar, whatever it holds.
    const heights = await feedTable(page).locator('tbody').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    expect(Math.max(...heights)).toBeLessThan(900 - 64);
  });

  test('(b) rows are grouped by resource, one header per resource', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
    await page.goto('/#changes');

    const groups = page.locator('[data-changes-group]');
    await expect(groups).toHaveCount(4); // addressservice, subnetservice, dnsrecord, auth_zone
    await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('3 · 1 failed');
    await expect(page.locator('[data-changes-group="dnsrecord"]')).toContainText('1 · 1 deleted');
  });

  test('(c) the cap banner is in the DOM exactly when truncated is true', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: true })));
    await page.goto('/#changes');

    const banner = page.locator('[data-changes-cap]');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('500');
    await expect(banner).toContainText(/most recent/i);
    // The screen must never claim it is showing the whole day's activity.
    await expect(banner).not.toContainText(/everything/i);
  });

  test('(c) an untruncated response shows no cap banner', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: false })));
    await page.goto('/#changes');

    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await expect(page.locator('[data-changes-cap]')).toHaveCount(0);
  });

  test('(d) all four notability categories render, each with a state of its own', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, peopleWindow()));
    await page.goto('/#changes');

    for (const key of ['deletions', 'failures', 'outOfHours', 'newActors']) {
      await expect(band(page, key)).toBeVisible();
      await expect(band(page, key)).toHaveAttribute('data-state', /populated|none|unknown/);
    }
    await expect(band(page, 'deletions')).toHaveAttribute('data-state', 'populated');
    await expect(band(page, 'failures')).toHaveAttribute('data-state', 'populated');
    // outOfHours is intentionally left to /populated|none/ above: this payload
    // is pinned to the last six hours, and whether those hours are out of hours
    // depends on the runner's own clock. The dedicated case is below.
  });

  test('(d) an out-of-hours row is counted and flagged', async ({ page }) => {
    const rows = [
      row({ id: 'o1', who_kind: 'person', ts: outOfHoursAgoIso(), user: 'actor-a' }),
      row({ id: 'o2', who_kind: 'person', ts: agoIso(2 * 60 * 1000), user: 'actor-a' }),
    ];
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }),
    );
    await page.goto('/#changes');

    await expect(band(page, 'outOfHours')).toHaveAttribute('data-state', 'populated');
    await expect(page.locator('[data-flag="ooh"]').first()).toBeVisible();
    await expect(page.locator('[data-flag="ooh"]').first()).toHaveText('Out of hours');
  });

  test('(d) an empty category says "None" rather than disappearing', async ({ page }) => {
    const rows = [
      row({ id: 'q1', who_kind: 'person', ts: agoIso(6 * HOUR), user: 'actor-a' }),
      row({ id: 'q2', who_kind: 'person', ts: agoIso(3 * HOUR), user: 'actor-a' }),
      row({ id: 'q3', who_kind: 'person', ts: agoIso(10 * 60 * 1000), user: 'actor-a' }),
    ];
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }),
    );
    await page.goto('/#changes');

    await expect(band(page, 'deletions')).toHaveAttribute('data-state', 'none');
    await expect(band(page, 'deletions')).toContainText('None');
    await expect(band(page, 'deletions')).toContainText('0');
  });

  test('the out-of-hours caption states the 20:00–08:00 local rule in words', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
    await page.goto('/#changes');

    const cell = band(page, 'outOfHours');
    await expect(cell).toContainText('20:00');
    await expect(cell).toContainText('08:00');
    await expect(cell).toContainText(/local/i);
  });

  test('the new-actor rule reports the actor that only appears in the recent half', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, peopleWindow()));
    await page.goto('/#changes');

    const cell = band(page, 'newActors');
    await expect(cell).toHaveAttribute('data-state', 'populated');
    // The names and the rule are in the tile's tip, which describes the tile.
    await expect(cell).toHaveAccessibleDescription(/actor-new/);
    // actor-both acted in both halves and actor-old only in the earlier one.
    await expect(cell).not.toHaveAccessibleDescription(/actor-both/);
    await expect(cell).not.toHaveAccessibleDescription(/actor-old/);
    await expect(cell).toHaveAccessibleDescription(/half/i);
  });

  test('the 500-row cap makes the new-actor answer "not enough history", not a zero', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: true })));
    await page.goto('/#changes');

    const cell = band(page, 'newActors');
    await expect(cell).toHaveAttribute('data-state', 'unknown');
    await expect(cell).toHaveAccessibleDescription(/not enough history in this window/i);
    // A 0 in the number lane would be read as "no new actors", which is the
    // misreading this whole guard exists to prevent.
    await expect(cell).toContainText('—');
  });

  test('under two hours of data is also "not enough history"', async ({ page }) => {
    const rows = [
      row({ id: 's1', who_kind: 'person', ts: agoIso(40 * 60 * 1000), user: 'actor-a' }),
      row({ id: 's2', who_kind: 'person', ts: agoIso(5 * 60 * 1000), user: 'actor-b' }),
    ];
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }),
    );
    await page.goto('/#changes');

    const cell = band(page, 'newActors');
    await expect(cell).toHaveAttribute('data-state', 'unknown');
    await expect(cell).toHaveAccessibleDescription(/not enough history in this window/i);
  });

  test('a failed upstream read renders unavailable wording, never an empty window', async ({ page }) => {
    // csp.go answers HTTP 200 with {rows:[],count:0,status:"error"} when the
    // portal read fails. "Nothing changed in the last 24 hours" would be a lie
    // the size of the whole tenant.
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: 0, rows: [], status: 'error', truncated: false }),
    );
    await page.goto('/#changes');

    await expect(page.getByText(/Couldn't load the list of changes/i).first()).toBeVisible();
    await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
    // No band either: four "None" cells would answer four questions nobody
    // could actually ask.
    await expect(page.locator('[data-changes-band]')).toHaveCount(0);
    // Nor a coverage claim: a failed read covers no window at all.
    await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  });

  // Codex review of UX round 1: account checks are left out after the 500-row
  // limit, so a full page of them must not claim nothing changed.
  test('a cut-off page of account checks says only the latest events were read', async ({ page }) => {
    const rows = Array.from({ length: 500 }, (_, i) =>
      row({ id: `chk-${i}`, ts: agoIso((i + 1) * 60 * 1000), resource: 'Validateaccount API', user: 'someone@example.com', who_kind: 'person' }));
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: true }));
    await page.goto('/#changes');
    await expect(page.getByText("No changes in the newest 500 entries. Older changes from these 24 hours, if any, weren't read.")).toBeVisible();
    await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
    await expect(page.getByText(/Validateaccount/i)).toHaveCount(0);
  });

  test('a healthy but silent window is empty, not unavailable or partial', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false }),
    );
    await page.goto('/#changes');

    await expect(page.getByText(/nothing changed in the last 24 hours/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-changes-window]')).toHaveCount(0);
    // The counts by people agree: a quiet account, not an unanswered question.
    await expect(band(page, 'deletions')).toHaveAttribute('data-state', 'none');
    await expect(page.getByText(/Couldn't load the list of changes/i)).toHaveCount(0);
  });

  test('the request asks the server for the last 24 h', async ({ page }) => {
    let requested = '';
    await page.route('**/api/csp-audit*', (route) => {
      requested = route.request().url();
      return fulfillJson(route, liveWindow());
    });
    await page.goto('/#changes');
    await expect(page.locator('[data-changes-group]').first()).toBeVisible();

    const since = new URL(requested).searchParams.get('since');
    expect(since).not.toBeNull();
    const sinceMs = Date.parse(since as string);
    const age = Date.now() - sinceMs;
    // 24 h back, give or take the seconds the page took to load.
    expect(age).toBeGreaterThan(23.9 * HOUR);
    expect(age).toBeLessThan(24.1 * HOUR);
  });

  // ---- the tiles count people, from their own read ----

  // 434 of the newest 500 rows are one automated account, and the only deletion
  // by a person is row 501, which only the people read reaches.
  const busyTenant = (route: import('@playwright/test').Route) => {
    if (new URL(route.request().url()).searchParams.get('kind') === 'people') {
      const rows = Array.from({ length: 66 }, (_, i) => row({ id: `p${i}`, ts: agoIso((i + 1) * 60 * 1000), user: 'someone@example.com', who_kind: 'person' }));
      rows.push(row({ id: 'p-del', ts: agoIso(9 * HOUR), user: 'someone@example.com', who_kind: 'person', action: 'DELETE' }));
      return fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false });
    }
    const rows = Array.from({ length: 500 }, (_, i) => row({
      id: `l${i}`, ts: agoIso((i + 1) * 5 * 1000), ...(i < 434 ? {} : { user: 'someone@example.com', who_kind: 'person' }),
      // A failure by the automated account must not reach the Failed tile.
      ...(i === 0 ? { user: 'nightly-runner', result: 'failure' } : {}),
    }));
    return fulfillJson(route, { count: 500, rows, status: 'ok', truncated: true });
  };

  test('(g) a busy automated account does not hide what people did', async ({ page }) => {
    await page.route('**/api/csp-audit*', busyTenant);
    await page.goto('/#changes');

    await expect(band(page, 'deletions')).toContainText('Deletions by people');
    await expect(band(page, 'deletions').locator('.ov-num')).toHaveText('1');
    await expect(band(page, 'failures')).toContainText('Failed by people');
    await expect(band(page, 'failures')).toHaveAttribute('data-state', 'none');
    await expect(band(page, 'failures').locator('.ov-num')).toHaveText('0');
    await expect(page.locator('[data-changes-automated]')).toHaveText(/^434 of the 500 changes since (yesterday )?\d{1,2}:\d\d\s?[AP]M are automated$/);
    await expect(page.locator('[data-changes-people-cap]')).toHaveCount(0);
    // The list keeps its own limit, on the line above it.
    await expect(page.locator('[data-changes-cap]')).toBeVisible();
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.CHANGES_SHOTS) await page.screenshot({ path: `${process.env.CHANGES_SHOTS}/changes-${width}.png` });
    }
  });

  test('(g) a people read that was cut off is Unknown, and one that failed is unavailable, never 0', async ({ page }) => {
    let failed = false;
    const automatic = Array.from({ length: 500 }, (_, i) => row({ id: `a${i}`, ts: agoIso((i + 1) * 5000) }));
    await page.route('**/api/csp-audit*', (route) => {
      if (new URL(route.request().url()).searchParams.get('kind') === 'people') {
        return fulfillJson(route, { count: 0, rows: [], status: failed ? 'error' : 'ok', truncated: !failed });
      }
      return failed ? busyTenant(route) : fulfillJson(route, { count: 500, rows: automatic, status: 'ok', truncated: true });
    });
    await page.goto('/#changes');
    for (const key of ['deletions', 'failures', 'outOfHours', 'newActors']) {
      await expect(band(page, key)).toHaveAttribute('data-state', 'unknown');
      await expect(band(page, key).locator('.ov-num')).toContainText('—');
    }
    await expect(page.locator('[data-changes-people-cap]')).toContainText("Older changes by people weren't checked");

    await expect(page.locator('[data-changes-people-list]')).not.toContainText('No changes by people');
    failed = true;
    await page.reload();
    await expect(page.getByText("Couldn't load Changes by people")).toBeVisible();
    await expect(page.locator('[data-changes-band]')).toHaveCount(0);
    const section = page.locator('[data-changes-people-list]');
    await expect(section).toContainText("Changes by people couldn't be read.");
    await expect(section.locator('.chg-row')).toHaveCount(12);
    await expect(section).not.toContainText('No changes by people');
    // The list still has its own good read.
    await expect(page.locator('[data-changes-automated]')).toHaveText(/^434 of the 500 changes since (yesterday )?\d{1,2}:\d\d\s?[AP]M are automated$/);
  });

  // ---- the dashboard restyle, 2026-11-10 ----
  //
  // The review of 2026-11-10 found the page titled "last 24 hours" over a feed
  // that the 500-row limit had cut to its last 50 minutes, and the out-of-hours
  // count drawn as a big amber "500", which was only the row limit.

  test('a capped feed names the window it really covers, never "last 24 hours"', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: true })));
    await page.goto('/#changes');

    const pill = page.locator('[data-changes-window]');
    await expect(pill).toBeVisible();
    // innerText: the pill's tip is in the DOM but not on screen.
    const shown = await pill.evaluate((el) => (el.firstChild?.textContent ?? '').trim());
    // How many it read, then the clock time they go back to.
    expect(shown).toMatch(/^Newest 6, back to (yesterday )?\d{1,2}:\d\d\s?[AP]M \(partial\)$/);
    expect(shown).not.toMatch(/24 hours/);
    await expect(page.locator('h1')).not.toContainText(/24/);
  });

  test('an uncapped feed says "Last 24 hours"', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: false })));
    await page.goto('/#changes');
    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // Nothing on the page says the list covers less.
    await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  });

  test('the out-of-hours count is never drawn in a warning colour, even at the row limit', async ({ page }) => {
    const rows = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: outOfHoursAgoIso(), user: 'actor-a', who_kind: 'person' }));
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: true }));
    await page.goto('/#changes');

    const num = band(page, 'outOfHours').locator('.ov-num');
    await expect(num).toHaveText('500+');
    const [numColor, headColor] = await Promise.all([
      num.evaluate((el) => getComputedStyle(el).color),
      page.locator('h1').evaluate((el) => getComputedStyle(el).color),
    ]);
    expect(numColor).toBe(headColor);
  });

  test('machine account ids never show on screen, not even on hover: the job is named by its role', async ({ page }) => {
    const long = 'federation.host.jbeuiwrsmjsteobvhe3geolegjqtoobtmq2teyrugq4dmmzumu2tmytbgq3wizjweaqcaiba';
    const payload = liveWindow();
    payload.rows[5] = row({ id: 'r6', ts: agoIso(2 * 60 * 1000), user: long, resource: 'addressservice' });
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, payload));
    await page.goto('/#changes');

    await openGroups(page);
    const cell = feedTable(page).locator('th[scope="row"]', { hasText: 'Cloud discovery (automatic)' }).first();
    await expect(cell).toHaveAttribute('title', 'Cloud discovery (automatic) · ib-x-cloud-discovery-admin');
    for (const title of await feedTable(page).locator('th[scope="row"]').evaluateAll((els) => els.map((el) => el.getAttribute('title') || ''))) {
      expect(title).not.toContain(long);
      expect(title).not.toContain('provider_id');
    }
  });

  // ---- accessibility audit, 2026-08-07 ----
  //
  // Measured before the fix: the feed held 0 tables, 0 lists and 0 role="row",
  // and its whole aria snapshot was a single text run — "2026-08-07 04:36:47
  // UPDATE success actor-both service OOH" with no column name attached to any
  // value, and group names as plain divs nothing could jump to.

  test('(e) the feed is a table whose columns are named in order', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
    await page.goto('/#changes');

    await expect(feedTable(page)).toBeVisible();
    await expect(feedTable(page).getByRole('columnheader')).toHaveText(['Who', 'Account', 'Change', 'Item', 'Result', 'When']);
  });

  test('(e) each value in a row sits under its own column header', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
    await page.goto('/#changes');

    await openGroups(page);
    // r3 — the only DELETE in the payload, shown as "Deleted" (GUI audit C8),
    // so this locator cannot drift onto another row. Its fields are
    // hand-written from liveWindow() above, never read back out of the page.
    // Matched on the Change cell alone: the group header says "1 deleted" too.
    const deleted = feedTable(page).getByRole('row').filter({ has: page.locator('td', { hasText: /^Deleted$/ }) });
    await expect(deleted).toHaveCount(1);
    const under = async (header: string) => {
      const at = await feedTable(page).locator('thead th').evaluateAll((all, name) => all.findIndex((th) => th.textContent === name), header);
      return deleted.locator('th, td').nth(at);
    };
    await expect(await under('Who')).toHaveText('Cloud discovery (automatic)');
    await expect(await under('Account')).toHaveText('Automated account');
    await expect(await under('Change')).toHaveText('Deleted');
    // No name and no item ID: its audit entry's ID is one press away (UX round 4).
    await expect(await under('Item')).toHaveText('Identity not recorded · Copy audit ID');
    await expect(await under('Result')).toHaveText('Worked');
    await expect(await under('When')).toHaveText(/\d{1,2}:\d\d/);
  });

  test('(e) every resource group is a heading a screen reader can jump to', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
    await page.goto('/#changes');

    // The four resources in liveWindow(), each named once at level 2 under the
    // page title. Scoped to the feed so a heading added
    // elsewhere on the page cannot make this count wrong.
    const headings = feedTable(page).getByRole('heading', { level: 2 });
    await expect(headings).toHaveCount(5);
    await expect(headings.first()).toHaveText('Changes by people');
    // addressservice, subnetservice, dnsrecord and auth_zone, in plain words (GUI audit C8).
    for (const resource of ['IP address', 'Network', 'DNS record', 'DNS zone']) {
      await expect(feedTable(page).getByRole('heading', { level: 2, name: resource })).toBeVisible();
    }

    // And each group is its own labelled row group, so the rows underneath a
    // heading are bound to it rather than merely following it.
    await expect(page.getByRole('rowgroup', { name: /^IP address/ })).toHaveCount(1);
  });

  test('(f) the cap region exists before the message does', async ({ page }) => {
    // Held open until the test releases it, so the page is observed in the
    // state where the answer has not arrived yet.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/csp-audit*', async (route) => {
      await held;
      return fulfillJson(route, liveWindow({ truncated: true }));
    });
    await page.goto('/#changes');

    // Still loading: the live region is already in the DOM, and empty.
    const region = page.locator('[data-changes-cap-region]');
    await expect(region).toHaveCount(1);
    await expect(region).toHaveAttribute('role', 'status');
    await expect(region).toHaveText('');
    await expect(page.locator('[data-changes-cap]')).toHaveCount(0);

    release();

    // The message lands INSIDE the region that was already there — the region
    // is not created carrying it.
    await expect(region.locator('[data-changes-cap]')).toBeVisible();
    await expect(region).toContainText('500');
  });

  test('(f) the cap region stays in place on an untruncated response', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: false })));
    await page.goto('/#changes');

    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    const region = page.locator('[data-changes-cap-region]');
    await expect(region).toHaveCount(1);
    await expect(region).toHaveText('');
  });

  test('(f) the unknown answer is a word, not only an em-dash', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow({ truncated: true })));
    await page.goto('/#changes');

    const cell = band(page, 'newActors');
    await expect(cell).toHaveAttribute('data-state', 'unknown');
    // The dash is still what the eye sees.
    await expect(cell.locator('[aria-hidden="true"]')).toHaveText('—');
    // An em-dash on its own is announced as nothing at all, so the number lane
    // also carries the word the dash stands for.
    await expect(cell.locator('.sr-only')).toHaveText('Not answered');
  });
});

// A long group is pages of 12. What failed or was deleted is always on the first.
test('a long change list is pages of 12, with what failed or was deleted on the first', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = Array.from({ length: 200 }, (_, i) => row({ id: `f${i}`, ts: agoIso((i + 1) * 60 * 1000), user: 'actor-a', ...(i === 100 ? { action: 'DELETE' } : {}), ...(i === 150 ? { result: 'failed: denied' } : {}) }));
  await page.route('**/api/csp-audit*', (route) =>
    fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }),
  );
  await page.goto('/#changes');
  await openGroups(page);
  const listed = feedTable(page).locator('th[scope="row"]');
  await expect(listed).toHaveCount(12);
  await expect(range(feedTable(page))).toHaveText('1 to 12 of 200 changes');
  await expect(feedTable(page).locator('[data-flag="deleted"]')).toHaveCount(1);
  await expect(feedTable(page).locator('[data-flag="failed"]')).toHaveCount(1);
  let seen = 0;
  await everyPage(feedTable(page), async () => { seen += await listed.count(); });
  expect(seen).toBe(200);
});

test('History opens old links, filters by person and opens the named record', async ({ page }) => {
  await page.route('**/api/csp-audit*', route => fulfillJson(route, { rows: [
    row({ id: 'a', user: 'alex', who_kind: 'person', ts: agoIso(1000), resource: 'record', resource_name: 'app.example', resource_id: 'dns/record/1' }),
    row({ id: 'b', user: 'lee', who_kind: 'person', ts: agoIso(2000) }),
  ] }))
  await page.goto('/#changes')
  await expect(page).toHaveURL(/#history$/)
  await page.locator('.chg-table').getByRole('button', {name:'alex'}).click()
  await expect(page.locator('.chg-table')).not.toContainText('lee')
  await page.getByRole('link', { name:'app.example' }).click()
  await expect(page).toHaveURL(/#dossier\?kind=record&q=app.example&id=dns%2Frecord%2F1/)
  await page.goto('/#audit')
  await expect(page).toHaveURL(/#history\?view=audit/)
  await expect(page.getByRole('tab', {name:'Audit log', exact:true})).toHaveAttribute('aria-selected','true')
  await page.goto('/#missing-screen')
  await expect(page.getByText('This page moved.', {exact:false})).toBeVisible()
})

// UX round 2: each change names its item, and a count lists what it counted.
test('each change names its item, and a count of deletions lists only those', async ({ page }) => {
  const people = [
    row({ id: 'd1', user: 'pat@example.com', who_kind: 'person', ts: agoIso(10 * 60 * 1000), action: 'DELETE', resource: 'dnsrecord', resource_name: 'old.corp.example.' }),
    row({ id: 'd2', user: 'pat@example.com', who_kind: 'person', ts: agoIso(20 * 60 * 1000), action: 'DELETE', resource: 'addressservice', resource_desc: '10.0.0.5' }),
    row({ id: 'u1', user: 'sam@example.com', who_kind: 'person', ts: agoIso(30 * 60 * 1000), resource: 'auth_zone', resource_name: 'corp.example.' }),
  ];
  const automatic = [row({ id: 'a1', ts: agoIso(5 * 60 * 1000), resource_id: 'ipam/fixed_address/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' })];
  await page.route('**/api/csp-audit*', (route) => {
    const all = [...automatic, ...people];
    const rows = route.request().url().includes('kind=people') ? people : all;
    return fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  await expect(table.getByRole('cell', { name: 'old.corp.example.' })).toBeVisible();
  await expect(table.getByRole('cell', { name: '10.0.0.5' })).toBeVisible();
  await openGroups(page);
  await expect(table.getByRole('cell', { name: 'Name not recorded' })).toHaveCount(1);
  await expect(table.locator('th[scope="row"]')).toHaveCount(4);

  await band(page, 'deletions').getByRole('button', { name: 'Show the 2 deletions by people' }).click();
  const count = band(page, 'deletions').getByRole('button', { name: 'Showing the 2 deletions by people' });
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('th[scope="row"]')).toHaveCount(2);
  await expect(table).not.toContainText('sam@example.com');
  await expect(table.locator('[data-flag="deleted"]')).toHaveCount(2);
  await page.getByRole('button', { name: /Showing deletions by people · Show everything/ }).click();
  await openGroups(page);
  await expect(table.locator('th[scope="row"]')).toHaveCount(4);
});

// Review round: the count and the list it opens come from the same read, so a
// count still lists its changes when the main list could not be read.
test('a count lists its changes even when the main list failed to load', async ({ page }) => {
  const people = [row({ id: 'd1', user: 'pat@example.com', who_kind: 'person', ts: agoIso(10 * 60 * 1000), action: 'DELETE', resource: 'dnsrecord', resource_name: 'old.corp.example.' })];
  await page.route('**/api/csp-audit*', (route) => route.request().url().includes('kind=people')
    ? fulfillJson(route, { count: 1, rows: people, status: 'ok', truncated: false })
    : fulfillJson(route, { status: 'error', rows: [], reason: 'timed out' }));
  await page.goto('/#history');
  await expect(page.getByText("Couldn't load The list of changes")).toBeVisible();
  await band(page, 'deletions').getByRole('button', { name: 'Show the 1 deletion by people' }).click();
  const table = feedTable(page);
  await expect(table.locator('th[scope="row"]')).toHaveCount(1);
  await expect(table.getByRole('cell', { name: 'old.corp.example.' })).toBeVisible();
  await expect(page.getByText("Couldn't load The list of changes")).toHaveCount(0);
});

// UX round 3. People's changes lead, newest first; the Portal's Auto deleted
// job is automatic; an unnamed item shows its ID; nothing recorded says Unknown.
test("History lists people's changes first and never counts Auto deleted as a person", async ({ page }) => {
  const automatic = Array.from({ length: 30 }, (_, i) => row({ id: `a${i}`, ts: agoIso((i + 1) * 60 * 1000) }));
  const rows = [
    ...automatic,
    row({ id: 'gone', ts: agoIso(40 * 60 * 1000), user: 'Auto deleted', who_kind: 'user', who_role: '', action: 'DELETE', resource: 'roamingdevice', resource_name: 'old-laptop' }),
    row({ id: 'pat', ts: agoIso(50 * 60 * 1000), user: 'pat@example.com', who_kind: 'person', who_role: '', resource: 'roamingdevice', resource_id: 'roaming/device/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab' }),
    row({ id: 'nobody', ts: agoIso(55 * 60 * 1000), user: '', who_kind: 'other', who_role: '', resource: 'dnsrecord', resource_name: 'www.example.' }),
  ];
  await page.route('**/api/csp-audit*', (route) => {
    const people = route.request().url().includes('kind=people');
    // As the server's people read does (auditPeople): no automatic accounts, Auto deleted included.
    const list = people ? rows.filter((r) => r.who_kind !== 'service' && r.user !== 'Auto deleted') : rows;
    return fulfillJson(route, { count: list.length, rows: list, status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  const people = table.locator('[data-changes-people-list]');
  // The first two changes listed are the people's, newest first, above every automatic group.
  await expect(people.locator('th[scope="row"]')).toHaveText(['pat@example.com', 'Unknown']);
  await expect(table.locator('tbody').first()).toHaveAttribute('data-changes-people-list', '');
  await expect(people).toContainText('Changed Roaming device');
  // No name: its ID is one press from the clipboard, and never printed as the item.
  const copy = people.getByRole('button', { name: /Copy the item's ID/ });
  await expect(copy).toHaveText('Copy ID');
  await expect(copy).toHaveAttribute('data-item-id', 'roaming/device/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab');
  await expect(people).not.toContainText('2f34e1ed');
  // Auto deleted is an automatic job, listed below with the others.
  await table.locator('[data-changes-group="roamingdevice"] h2 button').click();
  const gone = table.getByRole('row').filter({ hasText: 'old-laptop' });
  await expect(gone.locator('th')).toHaveText('Auto delete (automatic)');
  await expect(gone.locator('td').first()).toHaveText('Automated account');
  await expect(people).not.toContainText('old-laptop');
});

// The list is one read. A full one says how many it read and how far back they
// go, and nothing on the page offers or asks for an earlier page.
test('a cut-off History leads with what its one read reached', async ({ page }) => {
  const newest = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: agoIso(HOUR + i * 1000) }));
  const asked: string[] = [];
  await page.route('**/api/csp-audit*', (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    if (url.searchParams.get('kind') === 'people') return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    return fulfillJson(route, { count: 500, rows: newest, status: 'ok', truncated: true });
  });
  await page.goto('/#history');
  const top = page.locator('.chg-line-top');
  // The real reach comes first on the line, and the day choice says it is partial.
  const reach = top.locator(':scope > *').first();
  await expect(reach).toHaveAttribute('data-changes-window', '');
  expect(await reach.evaluate((el) => (el.firstChild?.textContent ?? '').trim())).toMatch(/^Newest 500, back to (yesterday )?\d{1,2}:\d\d\s?[AP]M \(partial\)$/);
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('500+');
  await expect(page.getByRole('button', { name: /earlier/i })).toHaveCount(0);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((q) => /offset/.test(q))).toEqual([]);
});

// A first page that does not say whether more is left is not called whole.
test('a page that does not say it is the last stays partial', async ({ page }) => {
  await page.route('**/api/csp-audit*', (route) => fulfillJson(route, { count: 2, rows: [row({ id: 'a', ts: agoIso(HOUR) }), row({ id: 'b', ts: agoIso(2 * HOUR) })], status: 'ok' }));
  await page.goto('/#history');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

// Each refresh replaces the list with that read's rows. Nothing is kept from
// the read before, so a change is never repeated, and a failed refresh says so.
test('a refresh replaces the list with the new read', async ({ page }) => {
  await page.clock.install();
  let reads = 0;
  await page.route('**/api/csp-audit*', (route) => {
    if (new URL(route.request().url()).searchParams.has('kind')) return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    reads += 1;
    if (reads === 1) return fulfillJson(route, { count: 2, rows: [row({ id: '', ts: agoIso(HOUR), resource_name: 'blank.example.' }), row({ id: 'a', ts: agoIso(2 * HOUR), resource_name: 'first.example.' })], status: 'ok', truncated: false });
    if (reads === 2) return fulfillJson(route, { count: 1, rows: [row({ id: 'b', ts: agoIso(HOUR), resource_name: 'second.example.' })], status: 'ok', truncated: false });
    if (reads === 3) return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    return fulfillJson(route, { count: 0, rows: [], status: 'error', truncated: false });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  await openGroups(page);
  await expect(table.getByRole('cell', { name: 'blank.example.' })).toHaveCount(1);
  await expect(table.getByRole('cell', { name: 'first.example.' })).toHaveCount(1);
  // A change with no ID makes the read partial.
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
  const refresh = async () => {
    const before = reads;
    for (let n = 0; n < 70 && reads === before; n++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(20);
    }
    expect(reads).toBe(before + 1);
  };
  await refresh();
  await expect(table.getByRole('cell', { name: 'second.example.' })).toHaveCount(1);
  await expect(table.getByRole('cell', { name: 'blank.example.' })).toHaveCount(0);
  await expect(table.getByRole('cell', { name: 'first.example.' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toBeVisible();
  await refresh();
  await expect(page.getByText(/nothing changed in the last 24 hours/i)).toBeVisible();
  await expect(table.locator('.chg-row')).toHaveCount(0);
  await expect(table.locator('[data-changes-people-list]')).toContainText('No changes by people in the last 24 hours.');
  await refresh();
  await expect(page.getByText("Couldn't load The list of changes")).toBeVisible();
  await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
});

// However many times the same answer comes back, a change with no ID is listed once.
test('a change with no ID is listed once across identical refreshes', async ({ page }) => {
  await page.clock.install();
  const event = row({ id: '', ts: agoIso(HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', resource_name: 'same.example.' });
  let reads = 0;
  await page.route('**/api/csp-audit*', (route) => {
    if (!new URL(route.request().url()).searchParams.has('kind')) reads += 1;
    // Both reads hold it, and every answer is the same, byte for byte.
    return fulfillJson(route, { rows: [event], count: 1, status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  const cells = feedTable(page).getByRole('cell', { name: 'same.example.' });
  await expect(cells).toHaveCount(1);
  for (let poll = 0; poll < 3; poll++) {
    const before = reads;
    for (let n = 0; n < 70 && reads === before; n++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(20);
    }
    expect(reads).toBe(before + 1);
    await expect(cells).toHaveCount(1);
  }
  await expect(feedTable(page).locator('[data-changes-people-list]')).toContainText('Changes by people1+');
});

// Astra's review: the screen's clock ticks every half minute, and a change made
// after the last tick was hidden until the next one, behind "Nothing changed".
// A change is listed as of the moment its read arrives.
test('a change made since the last clock tick is listed, never hidden behind nothing changed', async ({ page }) => {
  await page.route('**/api/csp-audit*', async (route) => {
    if (new URL(route.request().url()).searchParams.has('kind')) return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    // The page's own clock, a moment after it opened: later than its first tick.
    await new Promise((done) => setTimeout(done, 300));
    const now = await page.evaluate(() => Date.now());
    const ts = new Date(now).toISOString();
    return fulfillJson(route, { count: 1, rows: [row({ id: 'fresh', ts, resource_name: 'fresh.example.' })], status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  await openGroups(page);
  await expect(feedTable(page).getByRole('cell', { name: 'fresh.example.' })).toBeVisible();
  await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toBeVisible();
});

// Astra's review: the main read is empty and only the people read sees a
// change, stamped ahead of this clock. It is listed; "Nothing changed" shows
// only when neither read has a change.
test('a change only the people read sees, stamped ahead of the clock, is never nothing changed', async ({ page }) => {
  await page.route('**/api/csp-audit*', async (route) => {
    if (!new URL(route.request().url()).searchParams.has('kind')) return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    const ahead = new Date((await page.evaluate(() => Date.now())) + 2 * 60 * 1000).toISOString();
    return fulfillJson(route, { count: 1, rows: [row({ id: 'skew', ts: ahead, user: 'pat@example.com', who_kind: 'person', who_role: '', action: 'DELETE', resource_name: 'skew.example.' })], status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  await expect(feedTable(page).getByRole('cell', { name: 'skew.example.' })).toBeVisible();
  await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
  await expect(band(page, 'deletions')).toHaveAttribute('data-state', 'populated');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

// The reads overlap even for events without IDs. Only the people read sees the older change.
test('changes with no ID each show once, and a count lists the people read\'s own rows', async ({ page }) => {
  const blanks = [0, 1, 2].map((n) => row({ id: '', ts: agoIso((n + 1) * 60 * 1000), user: 'sam@example.com', who_kind: 'person', who_role: '', resource_name: `blank-${n}.example.` }));
  const general = [...blanks, ...Array.from({ length: 497 }, (_, i) => row({ id: `a${i}`, ts: agoIso(10 * 60 * 1000 + i * 1000) }))];
  // Older than the newest 500 of everything: only the people read reached it.
  const person = row({ id: 'p-old', ts: agoIso(6 * HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', action: 'DELETE', resource_name: 'older.example.' });
  await page.route('**/api/csp-audit*', (route) => {
    const people = new URL(route.request().url()).searchParams.get('kind') === 'people';
    return people
      ? fulfillJson(route, { count: 4, rows: [...blanks, person], status: 'ok', truncated: false })
      : fulfillJson(route, { count: 500, rows: general, status: 'ok', truncated: true });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  const people = table.locator('[data-changes-people-list]');
  for (const n of [0, 1, 2]) await expect(people.getByRole('cell', { name: `blank-${n}.example.` })).toHaveCount(1);
  await expect(people.locator('th[scope="row"]')).toHaveCount(4);
  await expect(table.getByRole('cell', { name: 'older.example.' })).toHaveCount(1);
  // The automated fraction describes the main read alone.
  await expect(page.locator('[data-changes-automated]')).toHaveText(/^497 of the 500 changes since (yesterday )?\d{1,2}:\d\d\s?[AP]M are automated$/);
  await band(page, 'deletions').getByRole('button', { name: 'Show the 1 deletion by people' }).click();
  await expect(page.locator('[data-changes-automated]')).toHaveCount(0);
  await expect(table.locator('th[scope="row"]')).toHaveCount(1);
  await expect(table.getByRole('cell', { name: 'older.example.' })).toBeVisible();
});

// Review round 2: people's changes read for the counts still show when the
// main list failed or holds nothing, beside what went wrong.
for (const main of ['failed', 'empty'] as const) {
  test(`people's changes show when the main list ${main === 'failed' ? 'failed' : 'is empty'}`, async ({ page }) => {
    const person = row({ id: '', ts: agoIso(HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', resource_name: 'kept.example.' });
    await page.route('**/api/csp-audit*', (route) => {
      if (new URL(route.request().url()).searchParams.get('kind') === 'people') return fulfillJson(route, { count: 1, rows: [person], status: 'ok', truncated: false });
      return main === 'failed'
        ? fulfillJson(route, { status: 'error', rows: [], count: 0, truncated: false })
        : fulfillJson(route, { status: 'ok', rows: [], count: 0, truncated: false });
    });
    await page.goto('/#history');
    const people = feedTable(page).locator('[data-changes-people-list]');
    await expect(people.getByRole('cell', { name: 'kept.example.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
    if (main === 'failed') await expect(page.getByText("Couldn't load The list of changes")).toBeVisible();
    else await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
  });
}

const zoneID = '00000000-0000-4000-8000-000000000001';
const missingID = '00000000-0000-4000-8000-000000000002';
const objectID = 'dns/auth_zone/' + zoneID;
const namedZone = (name: string) => ({ status: 'ok', items: { [objectID]: { id: objectID, name, view: 'dns/view/example' } } });

test('History reads only visible unnamed items, shares a batch and searches current names', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const zones = [zoneID, missingID, zoneID].map((id, i) => row({
    id: 'zone-' + i, ts: agoIso((i + 1) * 60000), resource: 'auth_zone', resource_id: id,
  }));
  const recorded = row({ id: 'recorded', ts: agoIso(4 * 60000), resource: 'auth_zone', resource_name: 'recorded.example', resource_id: missingID });
  const address = row({ id: 'addr', ts: agoIso(5 * 60000), resource_id: zoneID });
  const all = [...zones, recorded, address];
  await page.route('**/api/csp-audit?*', r => {
    const rows = r.request().url().includes('kind=people') ? [] : all;
    return fulfillJson(r, { status: 'ok', count: rows.length, rows, truncated: false });
  });
  const requests: string[] = [];
  let retry = false;
  let release!: () => void;
  const hold = new Promise<void>(done => { release = done; });
  await page.route('**/api/csp-audit-names?*', async r => {
    const params = new URL(r.request().url()).searchParams;
    requests.push(params.get('type') + ':' + params.get('ids'));
    await hold;
    if (params.get('type') === 'auth_zone') return fulfillJson(r, namedZone('current.example'));
    const id = 'ipam/address/' + zoneID;
    return fulfillJson(r, retry ? { status: 'ok', items: { [id]: { id, name: '192.0.2.1 (Lab)', space: 'ipam/ip_space/example' } } } : { status: 'error' });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  const zone = table.locator('[data-changes-group="auth_zone"]');
  await expect(table.getByText('No changes by people in the last 24 hours.')).toBeVisible();
  await expect(zone).toContainText('Newest');
  expect(requests).toEqual([]);
  await zone.locator('h2 button').press('Enter');
  await expect(zone.getByText('Finding the name…')).toHaveCount(3);
  await expect.poll(() => requests).toEqual(['auth_zone:' + zoneID + ',' + missingID]);
  release();
  const links = zone.getByRole('link', { name: 'current.example' });
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute('href', '#dossier?kind=zone&q=current.example&view=dns%2Fview%2Fexample&id=dns%2Fauth_zone%2F' + zoneID);
  await expect(zone.getByText('No longer in Infoblox', { exact: false })).toContainText('Copy ID');
  await expect(zone.getByText('recorded.example')).toBeVisible();
  await zone.locator('td .chg-open').first().click();
  await expect(zone.locator('[data-change-facts]')).toContainText('Name todaycurrent.example');
  await zone.locator('h2 button').click();
  const find = page.getByRole('searchbox', { name: 'Find a change' });
  await find.fill('CURRENT.example');
  await expect(zone.locator('h2 button')).toHaveAttribute('aria-expanded', 'true');
  await expect(links).toHaveCount(2);
  await find.fill('IP address');
  const ip = table.locator('[data-changes-group="addressservice"]');
  await expect(ip.locator('.chg-name')).toHaveText('Name could not be read · Copy ID');
  await expect(ip.locator('[data-item-id]')).toHaveAttribute('data-item-id', zoneID);
  expect(requests).toEqual(['auth_zone:' + zoneID + ',' + missingID, 'addressservice:' + zoneID]);
  retry = true;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(ip.getByRole('link', { name: '192.0.2.1 (Lab)' })).toHaveAttribute('href', '#dossier?kind=address&q=192.0.2.1&space=ipam%2Fip_space%2Fexample&id=ipam%2Faddress%2F' + zoneID);
  await find.fill('current.example');
  await expect(links).toHaveCount(2);
  expect(requests).toEqual(['auth_zone:' + zoneID + ',' + missingID, 'addressservice:' + zoneID, 'addressservice:' + zoneID]);
});

test('History discards a pending lookup on an account change, even for the same UUID', async ({ page }) => {
  const entry = row({ id: 'person', user: 'operator@example.com', who_kind: 'person', ts: agoIso(60000), resource: 'auth_zone', resource_id: zoneID });
  await page.route('**/api/csp-audit?*', r => fulfillJson(r, { status: 'ok', count: 1, rows: [entry], truncated: false }));
  let calls = 0;
  let release!: () => void;
  const hold = new Promise<void>(done => { release = done; });
  await page.route('**/api/csp-audit-names?*', async r => {
    const first = ++calls === 1;
    if (first) await hold;
    return fulfillJson(r, namedZone(first ? 'old.example' : 'new.example'));
  });
  await page.goto('/#history');
  await expect.poll(() => calls).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(feedTable(page).getByText('new.example')).toBeVisible();
  release();
  await page.getByRole('searchbox', { name: 'Find a change' }).fill('example');
  await expect(feedTable(page).locator('.chg-name')).toHaveText('new.example');
  expect(calls).toBe(2);
});

test('History waits for off-screen changes to scroll into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  const rows = Array.from({ length: 12 }, (_, i) => row({
    id: 'person-' + i, user: 'operator@example.com', who_kind: 'person', ts: agoIso((i + 1) * 60000),
    resource: 'auth_zone', resource_name: i === 11 ? '' : 'recorded.example', resource_id: i === 11 ? zoneID : missingID,
  }));
  await page.route('**/api/csp-audit?*', r => fulfillJson(r, { status: 'ok', count: rows.length, rows, truncated: false }));
  const seen: string[] = [];
  await page.route('**/api/csp-audit-names?*', r => {
    seen.push(new URL(r.request().url()).searchParams.get('ids')!);
    return fulfillJson(r, namedZone('last.example'));
  });
  await page.goto('/#history');
  const last = feedTable(page).locator('.chg-name').last();
  await expect(last).toHaveText('Finding the name…');
  await expect(last).not.toBeInViewport();
  expect(seen).toEqual([]);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toHaveText('last.example');
  expect(seen).toEqual([zoneID]);
});
