import { test, expect } from './fixtures';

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
  return { count: rows.length, rows: rows.reverse(), status: 'ok', truncated: over.truncated ?? false, until: agoIso(0) };
}

const band = (page: import('@playwright/test').Page, key: string) =>
  page.locator(`[data-changes-cell="${key}"]`);

const feedTable = (page: import('@playwright/test').Page) =>
  page.getByRole('table', { name: 'All changes, by kind of item' });

test.describe('#changes — what changed in the last 24 hours', () => {
  test.use({ timezoneId: BROWSER_TZ });

  test('(a) a row outside the 24 h window never reaches the page', async ({ page }) => {
    const payload = liveWindow();
    payload.rows.push(
      row({ id: 'too-old', ts: agoIso(30 * HOUR), resource: 'resource-from-last-week' }),
      // Ahead of the browser clock, so also not "within the last 24 hours".
      row({ id: 'future', ts: new Date(Date.now() + HOUR).toISOString(), resource: 'resource-from-the-future' }),
    );
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, payload));
    await page.goto('/#changes');

    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    await expect(page.getByText('resource-from-last-week')).toHaveCount(0);
    await expect(page.getByText('resource-from-the-future')).toHaveCount(0);
    // The six inside the window are listed, and nothing else.
    await expect(feedTable(page).locator('th[scope="row"]')).toHaveCount(6);
  });

  test('a long feed does not stretch the page: each kind of item starts at five changes', async ({ page }) => {
    // 500 rows made the tab ~14,000px tall on 2026-10-30.
    const rows = Array.from({ length: 400 }, (_, i) =>
      row({ id: `long-${i}`, ts: agoIso((i + 1) * 60 * 1000), resource: `res-${i % 7}` }));
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#changes');
    await expect(page.locator('[data-changes-group]').first()).toBeVisible();
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height).toBeLessThan(3200);
    await expect(feedTable(page).locator('th[scope="row"]')).toHaveCount(7 * 5);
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
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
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
      row({ id: 'o1', ts: outOfHoursAgoIso(), user: 'actor-a' }),
      row({ id: 'o2', ts: agoIso(2 * 60 * 1000), user: 'actor-a' }),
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
      row({ id: 'q1', ts: agoIso(6 * HOUR), user: 'actor-a' }),
      row({ id: 'q2', ts: agoIso(3 * HOUR), user: 'actor-a' }),
      row({ id: 'q3', ts: agoIso(10 * 60 * 1000), user: 'actor-a' }),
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
    await page.route('**/api/csp-audit*', (route) => fulfillJson(route, liveWindow()));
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
      row({ id: 's1', ts: agoIso(40 * 60 * 1000), user: 'actor-a' }),
      row({ id: 's2', ts: agoIso(5 * 60 * 1000), user: 'actor-b' }),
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

  test('an empty read cannot prove that nothing changed', async ({ page }) => {
    await page.route('**/api/csp-audit*', (route) =>
      fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false }),
    );
    await page.goto('/#changes');

    await expect(page.getByText(/nothing changed in the last 24 hours/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Last 24 hours (partial)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load earlier' })).toBeDisabled();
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
    await expect(page.locator('[data-changes-automated]')).toHaveText('434 of these 500 are automated');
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
    let people: object = { count: 0, rows: [], status: 'ok', truncated: true };
    await page.route('**/api/csp-audit*', (route) =>
      new URL(route.request().url()).searchParams.get('kind') === 'people' ? fulfillJson(route, people) : busyTenant(route));
    await page.goto('/#changes');
    for (const key of ['deletions', 'failures', 'outOfHours', 'newActors']) {
      await expect(band(page, key)).toHaveAttribute('data-state', 'unknown');
      await expect(band(page, key).locator('.ov-num')).toContainText('—');
    }
    await expect(page.locator('[data-changes-people-cap]')).toContainText("Older changes by people weren't checked");

    people = { count: 0, rows: [], status: 'error', truncated: false };
    await page.reload();
    await expect(page.getByText("Couldn't load Changes by people")).toBeVisible();
    await expect(page.locator('[data-changes-band]')).toHaveCount(0);
    // The list still has its own good read.
    await expect(page.locator('[data-changes-automated]')).toHaveText('434 of these 500 are automated');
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
    // The clock time it starts at, then how long that is.
    expect(shown).toMatch(/^Since (yesterday )?\d{1,2}:\d\d\s?[AP]M only \(last \d+ (minutes?|hours?)( \d+ minutes?)?\)$/);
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
    const rows = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: outOfHoursAgoIso(), user: 'actor-a' }));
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
    await expect(await under('Item')).toHaveText('Name not recorded');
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
    await expect(headings).toHaveCount(4);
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

// A long list shows its first five and a button for the rest. What failed or was
// deleted is never behind the button.
test('a long change list shows five, plus what failed or was deleted, until Show all', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = Array.from({ length: 200 }, (_, i) => row({ id: `f${i}`, ts: agoIso((i + 1) * 60 * 1000), user: 'actor-a', ...(i === 100 ? { action: 'DELETE' } : {}), ...(i === 150 ? { result: 'failed: denied' } : {}) }));
  await page.route('**/api/csp-audit*', (route) =>
    fulfillJson(route, { count: rows.length, rows, status: 'ok', truncated: false }),
  );
  await page.goto('/#changes');
  const listed = feedTable(page).locator('th[scope="row"]');
  await expect(listed).toHaveCount(7);
  await expect(feedTable(page).locator('[data-flag="deleted"]')).toHaveCount(1);
  await expect(feedTable(page).locator('[data-flag="failed"]')).toHaveCount(1);
  const more = page.getByRole('button', { name: /^Show all 200/ });
  await more.click();
  await expect(listed).toHaveCount(200);
  await page.getByRole('button', { name: /^Show fewer/ }).click();
  await expect(listed).toHaveCount(7);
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
  await expect(table.getByRole('cell', { name: 'Name not recorded' })).toHaveCount(1);
  await expect(table.locator('th[scope="row"]')).toHaveCount(4);

  await band(page, 'deletions').getByRole('button', { name: 'Show the 2 deletions by people' }).click();
  const count = band(page, 'deletions').getByRole('button', { name: 'Showing the 2 deletions by people' });
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('th[scope="row"]')).toHaveCount(2);
  await expect(table).not.toContainText('sam@example.com');
  await expect(table.locator('[data-flag="deleted"]')).toHaveCount(2);
  await page.getByRole('button', { name: /Showing deletions by people · Show everything/ }).click();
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
  const gone = table.getByRole('row').filter({ hasText: 'old-laptop' });
  await expect(gone.locator('th')).toHaveText('Auto delete (automatic)');
  await expect(gone.locator('td').first()).toHaveText('Automated account');
  await expect(people).not.toContainText('old-laptop');
});

// Review round: the first page names the window end it read; Load earlier
// asks for the next 500 by offset under that same end, so no page comes back.
test('a cut-off History leads with what it read and loads earlier changes by offset', async ({ page }) => {
  const end = agoIso(0);
  const newest = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: agoIso(HOUR + i * 1000) }));
  const middle = Array.from({ length: 500 }, (_, i) => row({ id: `m${i}`, ts: agoIso(HOUR + (500 + i) * 1000) }));
  const last = [row({ id: 'old-1', ts: agoIso(5 * HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', resource_name: 'early.example.' })];
  const asked: string[] = [];
  await page.route('**/api/csp-audit*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('kind') === 'people') return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    const offset = url.searchParams.get('offset');
    if (!offset) return fulfillJson(route, { count: 500, rows: newest, status: 'ok', truncated: true, until: end });
    asked.push(`${offset}|${url.searchParams.get('until')}`);
    return offset === '500'
      ? fulfillJson(route, { count: 500, rows: middle, status: 'ok', truncated: true, until: end })
      : fulfillJson(route, { count: 1, rows: last, status: 'ok', truncated: false, until: end });
  });
  await page.goto('/#history');
  const top = page.locator('.chg-line-top');
  // The real reach comes first on the line, and the day choice says it is partial.
  await expect(top.locator(':scope > *').first()).toHaveAttribute('data-changes-window', '');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('500+');
  const more = page.getByRole('button', { name: 'Load earlier', exact: true });
  await more.click();
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('1000+');
  await more.click();
  await expect(feedTable(page).getByRole('cell', { name: 'early.example.' })).toBeVisible();
  expect(asked).toEqual([`500|${end}`, `1000|${end}`]);
  await expect(more).toBeDisabled();
  await expect(more).toHaveAccessibleDescription('No earlier pages to load.');
  // Read back to the start of the 24 hours: no cut-off words remain.
  await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Last 24 hours', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('1000');
  await expect(page.locator('[data-changes-group="addressservice"]')).not.toContainText('+');
});

// Review round 2: when the edge between two pages falls inside one second, a
// change there may repeat or be missed, so the list never says it is whole.
test('pages that meet inside one second stay partial, even read to the end', async ({ page }) => {
  const end = agoIso(0);
  const same = agoIso(2 * HOUR);
  const newest = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: same }));
  await page.route('**/api/csp-audit*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('kind') === 'people') return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    return url.searchParams.get('offset')
      ? fulfillJson(route, { count: 1, rows: [row({ id: '', ts: same })], status: 'ok', truncated: false, until: end })
      : fulfillJson(route, { count: 500, rows: newest, status: 'ok', truncated: true, until: end });
  });
  await page.goto('/#history');
  await page.getByRole('button', { name: 'Load earlier', exact: true }).click();
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('501+');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
  await expect(page.locator('[data-changes-window]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Load earlier' })).toBeDisabled();
  await expect(page.getByText('No earlier pages to load.')).toBeVisible();
});

// A first page that does not say whether more is left is not called whole.
test('a page that does not say it is the last stays partial', async ({ page }) => {
  await page.route('**/api/csp-audit*', (route) => fulfillJson(route, { count: 2, rows: [row({ id: 'a', ts: agoIso(HOUR) }), row({ id: 'b', ts: agoIso(2 * HOUR) })], status: 'ok' }));
  await page.goto('/#history');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
});

// Review round: a refresh replaces the newest page. The older pages stay while
// the new page still reaches back to them; once it does not, the list goes back
// to the newest page and says it is partial, never complete with a gap.
test('older pages stay across a refresh only while nothing is missing between them', async ({ page }) => {
  await page.clock.install();
  // Ten seconds back, so a change a second after it is already past for the page.
  const end = agoIso(10 * 1000);
  const first = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: agoIso(HOUR + i * 1000) }));
  const older = [row({ id: 'old-1', ts: agoIso(5 * HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', resource_name: 'early.example.' })];
  // The first refresh overlaps the first page; the second holds only newer changes.
  let reads = 0;
  await page.route('**/api/csp-audit*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('kind') === 'people') return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false });
    if (url.searchParams.get('offset')) return fulfillJson(route, { count: 1, rows: older, status: 'ok', truncated: false, until: end });
    reads += 1;
    const later = new Date(Date.now()).toISOString();
    if (reads === 1) return fulfillJson(route, { count: 500, rows: first, status: 'ok', truncated: true, until: end });
    if (reads === 2) return fulfillJson(route, { count: 500, rows: [row({ id: 'new-1', ts: new Date(Date.parse(end) + 1000).toISOString() }), ...first.slice(0, 499)], status: 'ok', truncated: true, until: later });
    const flood = Array.from({ length: 500 }, (_, i) => row({ id: `f${i}`, ts: agoIso(1000 + i) }));
    return fulfillJson(route, { count: 500, rows: flood, status: 'ok', truncated: true, until: later });
  });
  await page.goto('/#history');
  await page.getByRole('button', { name: 'Load earlier', exact: true }).click();
  const early = feedTable(page).getByRole('cell', { name: 'early.example.' });
  await expect(early).toBeVisible();
  await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  const refresh = async () => {
    const before = reads;
    for (let n = 0; n < 70 && reads === before; n++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(20);
    }
    expect(reads).toBe(before + 1);
  };
  await refresh();
  // Overlaps the end the older page was read under: still whole.
  await expect(page.locator('[data-changes-group="addressservice"]')).toContainText('501');
  await expect(early).toBeVisible();
  await expect(page.locator('[data-changes-window]')).toHaveCount(0);
  await refresh();
  // 500 newer changes: what lay between them was never read, so back to partial.
  await expect(early).toHaveCount(0);
  await expect(page.locator('[data-changes-window]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load earlier', exact: true })).toBeVisible();
});

// Review round: every change with no ID is its own row, and people's changes
// read for the counts are listed even when the newest 500 of everything did
// not reach them.
test('changes with no ID all show, and people the counts found are listed', async ({ page }) => {
  // Even identical rows from separate reads cannot be identified as the same change.
  const blanks = [0, 1, 2].map((n) => row({ id: '', ts: agoIso((n + 1) * 60 * 1000), user: 'sam@example.com', who_kind: 'person', who_role: '', resource_name: `blank-${n}.example.` }));
  const general = [...blanks, ...Array.from({ length: 497 }, (_, i) => row({ id: `a${i}`, ts: agoIso(10 * 60 * 1000 + i * 1000) }))];
  const person = row({ id: 'p-old', ts: agoIso(6 * HOUR), user: 'pat@example.com', who_kind: 'person', who_role: '', resource_name: 'older.example.' });
  await page.route('**/api/csp-audit*', (route) => {
    const people = new URL(route.request().url()).searchParams.get('kind') === 'people';
    return people
      ? fulfillJson(route, { count: 4, rows: [...blanks, person], status: 'ok', truncated: false })
      : fulfillJson(route, { count: 500, rows: general, status: 'ok', truncated: true });
  });
  await page.goto('/#history');
  const people = feedTable(page).locator('[data-changes-people-list]');
  for (const n of [0, 1, 2]) await expect(people.getByRole('cell', { name: `blank-${n}.example.` })).toHaveCount(2);
  await expect(people.getByRole('cell', { name: 'older.example.' })).toBeVisible();
  await expect(people.locator('th[scope="row"]')).toHaveCount(7);
});

// Review round: Load earlier says which way it was read, and why not the MCP.
test('Load earlier says when it used the API, and why', async ({ page }) => {
  const end = agoIso(0);
  const newest = Array.from({ length: 500 }, (_, i) => row({ id: `n${i}`, ts: agoIso(HOUR + i * 1000) }));
  const why = "the MCP's answer here hasn't been checked against the API yet";
  await page.route('**/api/csp-audit*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('kind') === 'people') return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false, _via: { mcp: 1, api: 0 } });
    // Named by what it read, as the server does, so the line lists it whatever
    // else the page read. A path of its own: the test server's reads name the
    // audit log too, and the line keeps one entry per path.
    if (url.searchParams.get('offset')) return fulfillJson(route, { count: 0, rows: [], status: 'ok', truncated: false, until: end, _via: { mcp: 0, api: 1, why, by: [{ path: '/test/older-history', what: 'older History changes', mcp: 0, api: 1, why }] } });
    return fulfillJson(route, { count: 500, rows: newest, status: 'ok', truncated: true, until: end, _via: { mcp: 1, api: 0 } });
  });
  await page.goto('/#history');
  await expect(page.locator('.frame-via')).toHaveCount(0);
  await page.getByRole('button', { name: 'Load earlier', exact: true }).click();
  const line = page.locator('.frame-via');
  await expect(line.locator('summary')).toHaveText('Read with the Infoblox MCP, some with the API');
  await line.locator('summary').click();
  await expect(line).toContainText('older History changes');
  // Leaving History takes its reason with it.
  await page.goto('/#dns');
  await expect(page.locator('.calm-top h1')).not.toHaveText('History');
  await expect(page.getByText(/older History changes/)).toHaveCount(0);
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
    if (main === 'failed') await expect(page.getByText("Couldn't load The list of changes")).toBeVisible();
  });
}

test('polling keeps unidentified changes from both reads when the next reply is short', async ({ page }) => {
  await page.clock.install();
  const reads = { main: 0, people: 0 };
  await page.route('**/api/csp-audit*', route => {
    const source = new URL(route.request().url()).searchParams.get('kind') ? 'people' : 'main';
    const n = ++reads[source];
    const event = row({ id: n === 1 ? ' ' : source, ts: agoIso(HOUR), user: 'pat@example.com', who_kind: 'person', resource_name: source + n + '.example.' });
    return fulfillJson(route, { rows: [event], count: 1, until: agoIso(0), status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  const table = feedTable(page);
  await expect(table).toContainText('people1.example.');
  await expect(table).toContainText('main1.example.');
  await page.clock.runFor(61000);
  await expect(table).toContainText('main2.example.');
  await expect(table).toContainText('people2.example.');
  await expect(table).toContainText('people1.example.');
  await expect(table).toContainText('main1.example.');
  await expect(page.getByRole('button', { name: 'Last 24 hours (partial)' })).toBeVisible();
});

for (const status of ['ok', 'error']) {
  test(`a blank-ID automatic change survives an empty ${status} refresh`, async ({ page }) => {
    await page.clock.install();
    let reads = 0;
    await page.route('**/api/csp-audit*', route => {
      const people = new URL(route.request().url()).searchParams.has('kind');
      const rows = !people && ++reads === 1 ? [row({ id: '', ts: agoIso(HOUR), resource_name: 'machine.example.' })] : [];
      return fulfillJson(route, { rows, count: rows.length, until: agoIso(0), status: people || rows.length ? 'ok' : status, truncated: false });
    });
    await page.goto('/#history');
    await expect(feedTable(page)).toContainText('machine.example.');
    await page.clock.runFor(61000);
    await expect.poll(() => reads).toBe(2);
    await expect(page.locator('[data-changes-automated]')).toHaveCount(0);
    await expect(feedTable(page)).toContainText('machine.example.');
    await expect(page.getByRole('button', { name: 'Last 24 hours (partial)' })).toBeVisible();
  });
}

test('identical refresh replies cannot identify a change with no ID', async ({ page }) => {
  await page.clock.install();
  const event = row({ id: '', ts: agoIso(HOUR), resource_name: 'same.example.' });
  const until = agoIso(0);
  await page.route('**/api/csp-audit*', route => {
    const rows = new URL(route.request().url()).searchParams.has('kind') ? [] : [event];
    return fulfillJson(route, { rows, count: rows.length, until, status: 'ok', truncated: false });
  });
  await page.goto('/#history');
  const cells = feedTable(page).getByRole('cell', { name: 'same.example.' });
  await expect(cells).toHaveCount(1);
  await page.clock.runFor(61000);
  await expect(cells).toHaveCount(2);
});
