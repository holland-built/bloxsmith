import { test, expect } from './fixtures';
import { execSync } from 'node:child_process';

// P8 (item 6) and the live half of P9a (item 7).
//
// The point of this file is that "the layout persisted" is proven against a
// RESTARTED SERVER PROCESS, not against a browser that still had it in memory.
// localStorage, sessionStorage and an in-memory React state would all pass a
// naive "save it, reload, it's still there" test; only killing the process
// that owns the file separates server-side persistence from browser cache.
//
// Every expected value below is a hand-written literal, read off the JSX in
// ui/src/tabs/Overview.jsx, never recomputed from the app's own code.
//
// ---------------------------------------------------------------------------
// VIEW OWNERSHIP.
//
// A `__layout_<key>` server view has exactly one record per tenant. This file
// owns a separate saved view and aliases the page's reads to it. The complete
// server round-trip and restart checks remain real; concurrent drag tests
// cannot replace this file's saved spans before the page reads them.
//
// Overview is NOT the only tab with a layoutKey any more; since 2026-08-08 all
// 15 carry one, so the shared resource is a namespace rather than a single
// record. The rest of it is spoken for: layout-drag.spec.ts owns
// `__layout_network`, `__layout_dns` and `__layout_security`, and
// tests/hidden-tiles.spec.ts owns `__layout_daily`. Adding a spec that writes
// a layout means claiming a key nobody else writes and deleting it afterwards.
//
// The optional process restart still requires an exclusively owned server.
// ---------------------------------------------------------------------------

const VIEW = '__layout_overview_persist';

// A test may end while its page is still asking for the saved views.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/views', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, views: body.views
      .filter((view: { name: string }) => view.name !== '__layout_overview')
      .map((view: { name: string }) => view.name === VIEW ? { ...view, name: '__layout_overview' } : view) } });
  });
  await page.route('**/api/views/__layout_overview', async (route) => {
    const response = await route.fetch({ url: new URL(`/api/views/${VIEW}`, route.request().url()).href });
    await route.fulfill({ response });
  });
});

// The declared JSX order in Overview.jsx's <CardGrid layoutKey="overview">.
const DECLARED_ORDER = ['overview-key-numbers', 'dns-hero', 'overview-hosts', 'overview-subnets', 'overview-threat-lookups', 'overview-dns-days', 'overview-services', 'license-inventory', 'licence-use'];

// A saved order naming only license-inventory. dns-hero, declared FIRST, is
// deliberately OMITTED — an omitted panel must go to the end rather than vanish
// or keep the front slot it was declared in.
const SAVED_ORDER = ['license-inventory'];

// license-inventory is the interesting one: it is a measuring DataTable panel,
// so the fit system wants it wide. A saved span of 2 proves user > measured.
const SAVED_SPANS = { 'dns-hero': 6, 'license-inventory': 2 };

const EXPECTED_ORDER = [
  'license-inventory',
  'overview-key-numbers', // omitted panels follow the saved order, in their declared order
  'dns-hero',
  'overview-hosts',
  'overview-subnets',
  'overview-threat-lookups',
  'overview-dns-days',
  'overview-services',
  'licence-use',
];

const SAVE_BODY = {
  name: VIEW,
  order: SAVED_ORDER,
  layout: { version: 1, spans: SAVED_SPANS },
};

type Page = import('@playwright/test').Page;

async function gotoOverview(page: Page, width = 1920) {
  await page.setViewportSize({ width, height: 1080 });
  await page.goto('/#overview');
  // All three panels mounted. The layout GET resolves on mount and the grid
  // re-applies on a rAF, so wait for the count and then let that settle.
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-panel-id]').length === n,
    DECLARED_ORDER.length,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(1200);
}

const domOrder = (page: Page) =>
  page.$$eval('[data-panel-id]', (els) => els.map((e) => e.getAttribute('data-panel-id')));

// The inline span each managed card ended up with, plus the tracks the grid
// actually has at this width. Reads gridColumn off the element, which is the
// property applyLayout writes and the one that would overflow the page.
function readSpans() {
  const grid = document.querySelector('[data-card-grid]') as HTMLElement;
  const tracks = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
  const spans: Record<string, number | null> = {};
  for (const el of Array.from(document.querySelectorAll('[data-panel-id]'))) {
    const id = el.getAttribute('data-panel-id')!;
    const m = /span (\d+)/.exec((el as HTMLElement).style.gridColumn || '');
    spans[id] = m ? Number(m[1]) : null;
  }
  return { tracks, spans, scrollWidth: grid.scrollWidth, clientWidth: grid.clientWidth };
}

// ---------------------------------------------------------------------------
// The restart. This is the whole predicate, so it is deliberate and checked:
// find the server process by its exact command line, SIGTERM it, and wait for
// scripts/dev-serve.sh's self-heal loop (a 2s tick that restarts the binary
// when the port is dead and the child is gone) to bring back a DIFFERENT pid.
// A same-pid "restart" would prove nothing, so the pid change is asserted.
// ---------------------------------------------------------------------------
function serverPid(): string | null {
  try {
    return execSync('pgrep -f "^/tmp/bloxsmith-dev$"', { encoding: 'utf8' }).trim().split('\n')[0] || null;
  } catch {
    return null; // pgrep exits 1 when nothing matches
  }
}

async function restartServer(): Promise<{ before: string; after: string }> {
  const before = serverPid();
  if (!before) {
    throw new Error(
      'P8 cannot be proven: no process matching "/tmp/bloxsmith-dev" is running, so this run is ' +
        'not pointed at scripts/dev-serve.sh and the binary cannot be restarted from here.',
    );
  }
  execSync(`kill -TERM ${before}`);
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    const now = serverPid();
    if (now && now !== before) return { before, after: now };
  }
  throw new Error(`server did not come back with a new pid within 40s (was ${before})`);
}

test.describe.configure({ mode: 'serial' });

test('with no saved layout the tab renders in its declared order, with no span written', async ({ page, request }) => {
  // The path that must stay pixel-identical to before this feature existed.
  await request.delete(`/api/views/${VIEW}`);
  expect((await request.get(`/api/views/${VIEW}`)).status()).toBe(404);

  await gotoOverview(page);
  expect(await domOrder(page)).toEqual(DECLARED_ORDER);

  // Nothing carries a user override, so the only inline spans present are the
  // fit system's own — and the two non-measuring chart panels have none at all.
  // dns-hero is a chart and never measures, and it is declared as a third of the
  // row with two others beside it, so nothing writes a span on it.
  const { spans } = await page.evaluate(readSpans);
  expect(spans['dns-hero']).toBeNull();
  expect(await page.locator('[data-panel-id="dns-hero"]').evaluate((el) => Math.round((el.closest('[data-card-grid]') as HTMLElement).clientWidth / (el as HTMLElement).offsetWidth))).toBe(3);
  await expect(page.locator('[data-panel-id="dns-hero"]')).not.toHaveAttribute('data-grown', /./);
});

test('a real round-trip through the live endpoint drops nothing and rejects nothing', async ({ request }) => {
  // The bug this catches: ViewWrite builds its record from a whitelist
  // (name, widgets, order, layout, folder, saved_at) and silently discards any
  // other top-level key. A {name, version, spans} blob would POST with
  // {"ok":true} and read back with version and spans simply gone.
  const post = await request.post('/api/views', { data: SAVE_BODY });
  expect(post.ok()).toBeTruthy();

  const got = await (await request.get(`/api/views/${VIEW}`)).json();
  expect(got.order).toEqual(SAVED_ORDER);
  expect(got.layout).toEqual({ version: 1, spans: SAVED_SPANS });
  expect(got.name).toBe(VIEW);
  // The envelope ViewWrite stamps on regardless — parseLoad must tolerate
  // exactly these and no more.
  expect(Object.keys(got).sort()).toEqual(['folder', 'layout', 'name', 'order', 'saved_at', 'widgets']);
});

// ONLY THIS TEST needs process control. The other four in this file assert
// endpoint behaviour, rendering and clamping, and were excluded with it purely
// because playwright.config.ts's testIgnore works per FILE — the same per-file
// mistake that cost this repo 96 tests in LIVE_TENANT_SPECS and another 42 in
// LINUX_CI_UNPROVEN_SPECS. Gating this one returns the other four to CI.
//
// It finds the server with `pgrep -f "^/tmp/bloxsmith-dev$"` — scripts/dev-serve.sh's
// binary, by hardcoded path — SIGTERMs it and asserts the saved layout survives
// the restart. CI has no such process, so it throws "P8 cannot be proven", which
// is a refusal by design rather than a skip. Making it work on CI needs the
// HARNESS to own the restart: scripts/e2e.sh's cleanup trap tracks $SRV, so a
// spec that kills and replaces the process orphans the replacement and loses the
// original environment and log redirection. That is real work and is not done.
test('P8: the layout survives killing and restarting the Go binary', async ({ page, request }) => {
  test.skip(!!process.env.E2E_SKIP_LIVE, 'kills and restarts the server by a hardcoded /tmp/bloxsmith-dev path that no CI runner has — a refusal by design, see the note above');
  test.setTimeout(180_000);

  // Saved by hand — the drag UI does not exist until item 8.
  expect((await request.post('/api/views', { data: SAVE_BODY })).ok()).toBeTruthy();

  const { before, after } = await restartServer();
  expect(after).not.toBe(before);

  // Read back from the process that did NOT write it.
  const reread = await request.get(`/api/views/${VIEW}`);
  expect(reread.status()).toBe(200);
  const blob = await reread.json();
  expect(blob.order).toEqual(SAVED_ORDER);
  expect(blob.layout).toEqual({ version: 1, spans: SAVED_SPANS });

  await gotoOverview(page);

  // DOM order, not CSS order: this is read straight off the document, so it is
  // the same order a screen reader and Tab focus traverse.
  expect(await domOrder(page)).toEqual(EXPECTED_ORDER);

  const { tracks, spans } = await page.evaluate(readSpans);
  expect(tracks).toBe(6); // xl:grid-cols-6 at 1920
  expect(spans['dns-hero']).toBe(6);
  // user > measured: the fit system would have sized this table panel itself.
  expect(spans['license-inventory']).toBe(2);
});

test('P8 clamp: at 390px no managed card exceeds 2 tracks and the grid does not overflow', async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.post('/api/views', { data: SAVE_BODY })).ok()).toBeTruthy();

  await gotoOverview(page, 390);

  await expect.poll(async () => (await page.evaluate(readSpans)).spans).toMatchObject({ 'dns-hero': 2, 'license-inventory': 2 });
  const { tracks, spans, scrollWidth, clientWidth } = await page.evaluate(readSpans);
  expect(tracks).toBe(2); // base grid-cols-2

  for (const [id, span] of Object.entries(spans)) {
    if (span === null) continue;
    expect(span, `${id} asked for ${span} of ${tracks} tracks at 390px`).toBeLessThanOrEqual(2);
  }
  // The saved spans are 6 / 2 and both clamp to 2 — stored unclamped,
  // rendered clamped.
  expect(spans['dns-hero']).toBe(2);
  expect(spans['license-inventory']).toBe(2);

  expect(scrollWidth, `grid scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
});

test('widening the window restores the unclamped intent, because the clamp is render-only', async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.post('/api/views', { data: SAVE_BODY })).ok()).toBeTruthy();

  await gotoOverview(page, 390);
  expect((await page.evaluate(readSpans)).spans['dns-hero']).toBe(2);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(1200); // ResizeObserver -> rAF -> re-clamp
  const wide = await page.evaluate(readSpans);
  expect(wide.tracks).toBe(6);
  expect(wide.spans['dns-hero']).toBe(6);

  // Leave the tenant as this file found it.
  await request.delete(`/api/views/${VIEW}`);
});
