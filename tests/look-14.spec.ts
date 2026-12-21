import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld, FIXED_NOW } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// The customer presentation, /present.html: made-up data only, and no way to
// send a request. Nothing here fakes an answer for that page, because a fake
// would hide the request it answered.
const PAGE = '/present.html';
const DIST = path.join(__dirname, '..', 'ui', 'dist');
const SENDS = /\b(fetch|EventSource|XMLHttpRequest|WebSocket|sendBeacon)\b/g;

/** Every file a built page can load: what its HTML names, then what those files
 *  name in turn, lazy chunks and fonts included. */
function builtFiles(html: string) {
  const files = new Map<string, string>();
  const queue = [html];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    const text = /\.(html|js|css)$/.test(file);
    const body = fs.readFileSync(path.join(DIST, file), text ? 'utf8' : 'latin1');
    files.set(file, text ? body : '');
    if (!text) continue;
    const names = /\.html$/.test(file) ? /(?:src|href)="\/([^"]+\.\w+)"/g
      : /\.css$/.test(file) ? /url\(["']?\/([^"')]+)["']?\)/g
        : /["'`](?:\.\/|\/?assets\/)([\w.-]+\.(?:js|css|woff2|svg))["'`]/g;
    for (const [, name] of body.matchAll(names)) queue.push(/\.js$/.test(file) ? `assets/${name}` : name);
  }
  return files;
}
const OWN = builtFiles('present.html');
/** Which of the five ways to send a request a set of files names. */
const sendsIn = (files: Map<string, string>) =>
  [...files].flatMap(([name, body]) => [...new Set(body.match(SENDS) ?? [])].map((word) => `${name} names ${word}`));

/** Every request the page tries, split into its own static files and the rest. */
function watch(page: Page) {
  const other: string[] = [];
  const origins = new Set<string>();
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol === 'data:') return;
    origins.add(url.origin);
    if (r.method() !== 'GET' || !OWN.has(url.pathname.slice(1))) other.push(`${r.method()} ${r.url()}`);
  });
  page.on('websocket', (ws) => other.push(`WS ${ws.url()}`));
  return { other, origins };
}

const bar = (page: Page) => page.getByRole('region', { name: 'Presenter controls' });
const press = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true }).click();
const start = async (page: Page) => {
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(bar(page)).toContainText('Stop 1 of 7');
};
const row = (page: Page, name: string | RegExp) => page.locator('.ev-rows').getByRole('button', { name });
const detail = (page: Page) => page.locator('.ev-detail');
// Overview is a table, as in the app: a row opens under itself.
const problem = (page: Page, name: string | RegExp) => page.locator('.ov-table').getByRole('button', { name });
const evidence = (page: Page) => page.locator('.ov-more');
const openStop = (page: Page, name: string) => page.locator('.pv-stops').getByRole('button', { name: new RegExp(`^Open ?: ${name}$`) }).click();

test('the whole presentation asks for nothing but its own files', async ({ page, context }) => {
  test.setTimeout(90_000); // every repeat in 90 minutes of the page's clock really runs
  // First prove the watcher sees a live page's requests.
  const live = await context.newPage();
  const seen = watch(live);
  await live.goto('/');
  await expect.poll(() => seen.other.filter((u) => u.includes('/api/')).length).toBeGreaterThan(0);
  await live.close();

  await page.clock.install({ time: FIXED_NOW });
  const { other, origins } = watch(page);
  await start(page);
  await problem(page, /Servers are offline/).click();
  await press(page, 'Next');
  await row(page, /10\.40\.0\.0\/24/).click();
  await press(page, 'Next');
  await row(page, /baseline-host-b/).click();
  await press(page, 'Next');
  await row(page, /old-printer/).click();
  await press(page, 'Next');
  await row(page, /watch\.baseline/).click();
  await press(page, 'Next');
  await expect(bar(page)).toContainText('Stop 6 of 7');
  await page.clock.runFor('30:00');
  await page.reload();
  await expect(bar(page)).toContainText('Stop 6 of 7');
  await press(page, 'Next');
  await page.getByText('Each day', { exact: true }).click();
  await page.getByRole('button', { name: 'Print report' }).click();
  await page.clock.runFor('30:00');
  await page.reload();
  await expect(bar(page)).toContainText('Stop 7 of 7');
  await page.clock.runFor('30:00');
  await press(page, 'Finish');
  expect(other).toEqual([]);
  expect(origins.size).toBe(1);
});

test('the browser refuses a request, a stream and a form sent from the page', async ({ page, context }) => {
  const reached: string[] = [];
  await context.route('**/api/probe*', (route) => {
    reached.push(route.request().url());
    return route.fulfill({ json: {} });
  });
  const send = () => page.evaluate(async () => {
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => refused.push(e.effectiveDirective));
    const fetched = await fetch('/api/probe?fetch').then(() => true, () => false);
    new EventSource('/api/probe?stream').onerror = (e) => (e.target as EventSource).close();
    try { new WebSocket(`ws://${location.host}/api/probe`).onerror = () => {}; } catch { /* refused */ }
    navigator.sendBeacon('/api/probe?beacon', 'x');
    await new Promise((r) => setTimeout(r, 300));
    return { fetched, refused };
  });
  // The same calls get through from the live address, so the probe works.
  await page.goto('/');
  expect((await send()).fetched).toBe(true);
  expect(reached.length).toBeGreaterThan(0);

  await page.goto(PAGE);
  reached.length = 0;
  const { fetched, refused } = await send();
  expect(fetched).toBe(false);
  expect(refused.filter((d) => d === 'connect-src').length).toBeGreaterThanOrEqual(4);
  const formRefused = await page.evaluate(() => new Promise<string>((done) => {
    document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective));
    setTimeout(() => done('sent'), 2000);
    const form = Object.assign(document.createElement('form'), { method: 'post', action: '/api/probe?form' });
    document.body.append(form);
    form.submit();
  }));
  expect(formRefused).toBe('form-action');
  expect(await page.evaluate(() => location.pathname)).toBe(PAGE);
  expect(reached).toEqual([]);
});

test('the watcher reports a live app file, even from the same folder', async ({ page }) => {
  const { other } = watch(page);
  await page.goto(PAGE);
  expect(other).toEqual([]);
  const live = [...builtFiles('index.html').keys()].find((f) => /^assets\/index-.*\.css$/.test(f))!;
  await page.evaluate((href) => new Promise((done) => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: done, onerror: done });
    document.head.append(link);
  }), `/${live}`);
  expect(other).toEqual([expect.stringContaining(live)]);
});

test('the built page cannot send a request, and the live app does not load the samples', async ({ page, request }) => {
  // The files on disk are the ones being served.
  expect(await (await request.get(PAGE)).text()).toBe(OWN.get('present.html'));
  const inline = (s: string) => [...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(inline(OWN.get('present.html')!)).toEqual(inline(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')));
  // Exactly these, by name: a live file joining the page fails here.
  const stems = [...OWN.keys()].map((f) => f.replace(/^assets\//, '').replace(/-[\w-]{8}(\.\w+)$/, '$1')).sort();
  expect(stems).toEqual(['Inter-latin.woff2', 'Inter-other.woff2', 'favicon.svg', 'ibLogo.js', 'present.css', 'present.html', 'present.js', 'rolldown-runtime.js', 'vendor-react.js']);
  const all = [...OWN.values()].join('\n');
  expect(all).toContain('This branch has five addresses left');
  expect(all).not.toContain('/api/');
  // The same search finds the live app's requests, so it would find one here.
  expect(sendsIn(builtFiles('index.html')).length).toBeGreaterThan(0);
  expect(sendsIn(OWN)).toEqual([]);

  await installBaselineWorld(page);
  const scripts: Promise<string>[] = [];
  page.on('response', (r) => { if (r.url().endsWith('.js')) scripts.push(r.text()); });
  await page.goto('/#overview');
  await expect(page.locator('h1').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect((await Promise.all(scripts)).join('\n')).not.toContain('This branch has five addresses left');
});

test.describe('beside the app', () => {
// This page writes nothing the app keeps, so nothing may be set before it.
test.use({ view: null });
test('runs beside a live tab, and a live address opens nothing live', async ({ page, context }) => {
  const live = await context.newPage();
  await installBaselineWorld(live);
  await live.goto('/#overview');
  await expect(live.locator('h1').first()).toBeVisible();
  const kept = () => live.evaluate(() => Object.entries({ ...localStorage }).filter(([k]) => k.startsWith('bloxsmith.')).sort());
  const before = await kept();

  const { other } = watch(page);
  await page.goto(`${PAGE}#security?severity=high`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Present a demo');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.evaluate(() => { location.hash = '#automate?job=branch'; });
  for (const key of ['/', 'Meta+k', 'Control+k']) await page.keyboard.press(key);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await press(page, 'Pause');
  await press(page, 'End');
  expect(other).toEqual([]);

  await expect(live.locator('h1').first()).toBeVisible();
  expect(await kept()).toEqual(before);
  const link = page.getByRole('link', { name: 'Back to Demos' });
  await expect(link).toHaveAttribute('href', '/#demos');
  await installBaselineWorld(page);
  await link.click();
  await expect(page).toHaveURL(/\/#demos$/);
  await expect(page.getByText('Samples', { exact: true })).toHaveCount(0);
});
});

test('only working controls, and the samples label, on every screen', async ({ page }) => {
  await page.goto(PAGE);
  const same = async () => {
    await expect(page.locator('header').getByText('Samples', { exact: true })).toBeVisible();
    await expect(page.locator('footer')).toContainText('Jan 1, 2026 · Updated 12:00 PM');
    await expect(page.locator('footer')).toContainText('Nothing is read from or sent to Infoblox');
    await expect(page.locator('footer')).toContainText('Look only');
    for (const gone of ['Search', 'Ask AI', 'Novice', 'Advanced', 'Refresh', 'Help', 'Settings', 'History', 'Make a change', 'Apply']) {
      await expect(page.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: gone, exact: true })).toHaveCount(0);
    }
  };
  await same();
  const parts = page.getByRole('navigation', { name: 'Parts' });
  const lit = (nav: Locator) => nav.locator('[aria-current="page"]');
  await expect(parts.getByRole('link')).toHaveText(['Dashboard', 'Automation', 'Reports', 'Demos']);
  await expect(lit(parts)).toHaveText('Demos');
  await parts.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  // A page with no stop is its name only, not a link that leads nowhere.
  const pages = page.getByRole('navigation', { name: 'Dashboard pages' });
  await expect(pages.locator('a')).toHaveText(['Overview', 'Networks', 'DNS', 'Devices', 'Servers', 'Security']);
  await expect(pages.getByRole('link')).toHaveText(['Overview', 'Networks', 'DNS', 'Servers', 'Security']);
  await pages.getByRole('link', { name: 'Networks' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await same();
  await parts.getByRole('link', { name: 'Demos' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Present a demo');
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(bar(page)).toContainText('Stop 2 of 7');
  const LIT = [['Dashboard', 'Networks'], ['Dashboard', 'Servers'], ['Dashboard', 'DNS'], ['Dashboard', 'Security'], ['Automation', ''], ['Reports', 'Results']];
  // No stop has a way to a live page, or anything to fill in and send.
  for (let n = 2; n <= 7; n++) {
    await expect(bar(page)).toContainText(`Stop ${n} of 7`);
    await same();
    const [part, one] = LIT[n - 2];
    await expect(lit(parts)).toHaveText(part);
    const beside = lit(page.getByRole('navigation', { name: `${part} pages` }));
    if (one) await expect(beside).toHaveText(one);
    else await expect(beside).toHaveCount(0);
    for (const link of await page.getByRole('link').all()) expect(await link.getAttribute('href')).toMatch(/^#[a-z]+$/);
    await expect(page.locator('form, input, select, textarea')).toHaveCount(0);
    if (n < 7) await press(page, 'Next');
  }
});

/** Opens the page with two faults in its samples: one server belongs to a
 *  network that does not exist, and the month is one blocked lookup over. */
async function openBroken(page: Page) {
  await page.goto(PAGE);
  await expect(page.getByText('7 of 7 samples ready')).toBeVisible();
  let broke = 0;
  await page.route('**/assets/*.js', async (route) => {
    const res = await route.fetch();
    const body = await res.text();
    const bad = body.replace(/networkId:(["'`])net-dallas\1/, 'networkId:"net-gone"');
    const worse = bad.replace('1240,1500', '1241,1500');
    if (bad !== body && worse !== bad) broke++;
    await route.fulfill({ response: res, body: worse });
  });
  // A context without the cache, because the file is marked to keep for a year.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.reload();
  expect(broke).toBeGreaterThan(0);
}

test('a broken sample is named and Start stays off', async ({ page }) => {
  await openBroken(page);
  await expect(page.getByText(/^[0-6] of 7 samples ready$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText(/baseline-host-a.*network/);
  await expect(page.getByRole('alert')).toContainText('48,211 blocked lookups, not 48,210');
  await expect(page.getByRole('navigation', { name: 'Parts' }).getByRole('link')).toHaveText(['Demos']);
  await expect(page.locator('.pv-stops').getByRole('button', { disabled: false })).toHaveCount(0);
});

for (const [stop, title, fault] of [
  [3, 'Servers', /baseline-host-a points at a network that is not there/],
  [7, 'Results', /48,211 blocked lookups, not 48,210/],
] as const) {
  test(`${title}, broken part-way through, names the fault, hides its figures and can be ended`, async ({ page }) => {
    await openBroken(page);
    await page.evaluate((at) => sessionStorage.setItem('bloxsmith.present', JSON.stringify({ screen: 'stop', stop: at, used: 5000, since: null, paused: true })), stop - 1);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByRole('alert')).toContainText('could not be checked');
    await expect(page.getByRole('alert')).toContainText(fault);
    await expect(page.locator('.ev, .ov-keys, .pv-frame, .pv-fact')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
    await press(page, 'End');
    await expect(page.getByText(`Ended at stop ${stop} of 7 · 0:05 used`)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Presentation ended' })).toBeVisible();
    await expect(page.getByText('Presentation complete')).toHaveCount(0);
  });
}

test('the seven stops agree with each other', async ({ page }) => {
  await start(page);
  await expect(page.locator('.ov-key')).toHaveText(['1 of 2DHCP services down', '3 of 12Hosts offline', '1 of 16Networks over 90% full', '125/sDNS queries', '12Threats blocked today']);
  await expect(page.locator('.ov-table tr[data-problem]')).toHaveCount(6);
  await expect(page.locator('.page-end')).toContainText('6 need a look');
  await expect(evidence(page)).toHaveCount(0);
  await problem(page, /10\.30\.0\.0\/24/).click();
  await expect(evidence(page)).toContainText('249 of 254 used');
  await problem(page, /Servers are offline/).click();
  await expect(evidence(page)).toHaveCount(1);
  for (const h of ['a', 'b', 'c']) await expect(evidence(page)).toContainText(`baseline-host-${h}`);
  await problem(page, /DNS lookups failed/).click();
  await expect(evidence(page)).toContainText('1,290 failed lookups');
  await expect(evidence(page)).toContainText('1,200');
  await problem(page, /Serious security events/).click();
  await expect(evidence(page)).toContainText(/Blocked\s*12/);
  await expect(evidence(page)).toContainText(/Logged\s*8/);
  await problem(page, /10\.40\.0\.0\/24/).click();
  await expect(evidence(page)).toContainText('225 of 254 used');
  await problem(page, /One zone/).click();
  await expect(evidence(page)).toContainText('other.example');
  await problem(page, /One zone/).click();
  await expect(evidence(page)).toHaveCount(0);

  await press(page, 'Next');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await expect(detail(page)).toContainText('10.30.0.0/24');
  await expect(detail(page)).toContainText('249 of 254 used');
  await expect(detail(page)).toContainText('5 free');
  await press(page, 'Next');
  await expect(page.getByRole('heading', { name: 'Dallas · 3 offline' })).toBeVisible();
  await expect(page.locator('.ev-row').filter({ hasText: 'Offline' })).toHaveCount(3);
  await row(page, /baseline-host-c/).click();
  await expect(detail(page)).toContainText('10.30.0.7');
  await expect(detail(page)).toContainText('No response');

  // The same totals Overview gave, then the names and requests behind them.
  await press(page, 'Next');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('DNS');
  await expect(page.locator('.ev-list')).toContainText('1,290 failed · 1,200 said “Name not found”');
  await expect(detail(page)).toContainText('1,290 failed lookups');
  const counts = await page.locator('.ev-number').allInnerTexts();
  expect(counts).toHaveLength(10);
  expect(counts.reduce((sum, n) => sum + Number(n.replace(',', '')), 0)).toBe(1290);
  await row(page, /old-printer/).click();
  await expect(detail(page)).toContainText('old-printer.baseline.example');
  await expect(detail(page)).toContainText('250 failures. No reason reported for this name.');

  await press(page, 'Next');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Security');
  await expect(page.locator('.ev-list')).toContainText('12 blocked · 8 logged · 3 critical or high');
  await expect(page.locator('.ev-row').filter({ hasText: 'Blocked' })).toHaveCount(12);
  await expect(page.locator('.ev-row').filter({ hasText: 'Logged' })).toHaveCount(8);
  await expect(page.locator('.ev-row').filter({ hasText: /Critical|High/ })).toHaveCount(3);
  await expect(detail(page)).toContainText('The request was stopped before the website could open.');
  await row(page, /watch\.baseline/).click();
  await expect(detail(page)).toContainText('The request was recorded and allowed through.');
  await expect(detail(page)).toContainText('Jan 1, 2026 · 8:00 AM');
  await press(page, 'Next');
  await expect(page.locator('main')).toContainText('10.170.0.0/24');
  await press(page, 'Next');
  await expect(page.locator('main')).toContainText('December 2–31, 2025');
  await expect(page.getByRole('heading', { name: '48,210' })).toBeVisible();

  // The last stop has no Next to a stop that does not exist: the button finishes.
  await expect(bar(page).getByRole('button', { name: 'Next' })).toHaveCount(0);
  await expect(bar(page).getByRole('button', { name: 'Finish' })).toBeVisible();
  for (const title of ['Build a site', 'Security', 'DNS', 'Servers']) {
    await press(page, 'Back');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  }
  await press(page, 'Back');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Networks');
  await press(page, 'Back');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
});

const TIMES = ['0:00–1:00', '1:00–2:30', '2:30–3:45', '3:45–5:15', '5:15–6:45', '6:45–8:45', '8:45–10:00'];

test('eight actions: open the page, Start and six Next presses reach the printable result', async ({ page }) => {
  let actions = 0;
  const act = async (what: Promise<unknown>) => { await what; actions++; };
  await act(page.goto(PAGE));
  await expect(page.getByRole('heading', { name: 'A 10-minute customer demo' })).toBeVisible();
  await expect(page.getByText('Seven stops · Sample data only · No changes to your network')).toBeVisible();
  expect(await page.locator('.pv-stops tbody td:nth-child(4)').allInnerTexts()).toEqual(TIMES);
  await act(page.getByRole('button', { name: 'Start', exact: true }).click());
  for (const [i, time] of TIMES.entries()) {
    await expect(bar(page)).toContainText(`Stop ${i + 1} of 7 · ${time}`);
    if (i < 6) await act(press(page, 'Next'));
  }
  expect(actions).toBe(8);
  await page.evaluate(() => { window.print = () => { document.title = 'printed'; }; });
  await page.getByRole('button', { name: 'Print report' }).click();
  await expect(page).toHaveTitle('printed');
  await press(page, 'Finish');
  await expect(page.getByRole('heading', { name: 'Presentation complete' })).toBeVisible();
  await expect(page.getByText(/^Ended at stop 7 of 7/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible();
});

test('the preview fits one screen, says nothing is sent, and how to undo it in the words of the real app', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  for (let n = 1; n < 6; n++) await press(page, 'Next');
  const preview = page.locator('.pv-ready');
  await expect(preview.getByRole('heading')).toHaveText(['Lakeside']);
  await expect(preview.locator('.ev-tag')).toHaveText('Sample preview only');
  await expect(preview.locator('.pv-fact')).toHaveText([
    'Office network10.170.0.0/24', 'DHCP addresses10.170.0.20 – 10.170.0.220',
    'Guests network10.170.1.0/24', 'DHCP addresses10.170.1.20 – 10.170.1.220', 'DNS namelakeside.baseline.example',
  ]);
  await expect(preview.locator('p')).toHaveText([
    'Branch office · Baseline Space',
    'No existing networks will change.',
    'Nothing is sent from this demo. On a real network, the job would finish with 2 networks, 2 DHCP ranges and 1 DNS zone.',
    'To undo it there, open Automation, then Made in Bloxsmith, and choose Remove on the whole job.',
  ]);
  await expect(preview.locator('button, a, input')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
});

test('Back, Pause, Leave, End, reload and hidden notes work on each new stop', async ({ page }) => {
  await page.clock.install({ time: FIXED_NOW });
  await page.clock.pauseAt(FIXED_NOW.getTime() + 60_000);
  await start(page);
  const notes = bar(page).locator('details p');
  const used = page.getByTestId('time-used');
  await page.getByText('What to say').click();
  await expect(notes).toBeHidden();
  for (let n = 1; n < 4; n++) await press(page, 'Next');
  const titles = ['DNS', 'Security', 'Build a site', 'Results'];
  for (const [i, title] of titles.entries()) {
    const at = `Stop ${i + 4} of 7`;
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toHaveText(title);
    await expect(notes).toBeHidden();
    // Far past the planned time: it counts, and stays where it is.
    await page.clock.fastForward('10:00');
    await expect(bar(page)).toContainText(at);
    const time = `${(i + 1) * 10}:00 used`;
    await expect(used).toHaveText(time);
    await press(page, 'Pause');
    await page.clock.fastForward('05:00');
    await page.reload();
    await expect(h1).toHaveText(title);
    await expect(bar(page)).toContainText(at);
    await expect(used).toHaveText(time);
    await expect(notes).toBeHidden();
    await press(page, 'Leave');
    await page.clock.fastForward('05:00');
    await page.getByRole('button', { name: `Resume · Stop ${i + 4}` }).click();
    await expect(h1).toHaveText(title);
    await expect(used).toHaveText(time);
    await press(page, 'Back');
    await expect(bar(page)).toContainText(`Stop ${i + 3} of 7`);
    await press(page, 'Next');
    await expect(h1).toHaveText(title);
    if (i < 3) await press(page, 'Next');
  }
  await press(page, 'End');
  await expect(page.getByText('Ended at stop 7 of 7 · 40:00 used')).toBeVisible();
  // End part-way, on each of the other new stops.
  for (const n of [4, 5, 6]) {
    await openStop(page, titles[n - 4]);
    await expect(notes).toBeHidden();
    await press(page, 'End');
    await expect(page.getByText(`Ended at stop ${n} of 7 · 0:00 used`)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Presentation ended' })).toBeVisible();
  }
});

for (const theme of ['light', 'dark']) {
  test(`printing the last stop gives every figure, on white paper, from ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await start(page);
    for (let n = 1; n < 7; n++) await press(page, 'Next');
    const main = page.locator('main');
    await expect(main.getByText('Sample data only.')).toBeHidden();
    await expect(main.getByText('Dec 17', { exact: true })).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await page.setViewportSize({ width: 718, height: 1000 });
    await expect(main.getByText('Sample data only. These are made-up figures')).toBeVisible();
    await expect(main.getByText('December 2–31, 2025')).toBeVisible();
    await expect(main.getByRole('heading', { name: '48,210' })).toBeVisible();
    const facts = await main.locator('.pv-fact').evaluateAll((els) => (els as HTMLElement[])
      .filter((el) => el.checkVisibility({ contentVisibilityAuto: true }) && el.getBoundingClientRect().height > 0)
      .map((el) => [...el.children].map((c) => c.textContent)));
    const days = facts.filter(([label]) => /^Dec \d+$/.test(label!));
    expect(days).toHaveLength(30);
    expect(days.reduce((sum, [, n]) => sum + Number(n!.replace(',', '')), 0)).toBe(48210);
    expect(facts.filter(([label]) => label!.startsWith('baseline-host-'))).toHaveLength(12);
    expect(facts.filter(([label]) => !/^(Dec \d+|baseline-host-\w)$/.test(label!))).toEqual([
      ['DNS queries', '324 million'], ['Answered from cache', '63%'], ['Average server uptime', '99.9%'], ['DHCP addresses assigned', '3,400'],
      ['Jobs completed', '45'], ['Items created', '126'], ['Devices updated', '71'], ['Estimated time saved', '7.5 hours'],
    ]);
    for (const gone of [page.locator('header'), page.locator('footer'), bar(page), page.getByRole('button', { name: 'Print report' })]) await expect(gone).toBeHidden();
    const look = await page.evaluate(() => ({
      ink: getComputedStyle(document.querySelector('h1')!).color, paper: getComputedStyle(document.body).backgroundColor,
      wide: document.documentElement.scrollWidth - innerWidth,
    }));
    expect(look.paper).toBe('rgb(255, 255, 255)');
    expect(look.ink.match(/\d+/g)!.map(Number).every((v) => v < 60)).toBe(true);
    expect(look.wide).toBeLessThanOrEqual(0);
  });
}

test('the month chart says each day, by keyboard and by pointer', async ({ page }) => {
  await start(page);
  for (let n = 1; n < 7; n++) await press(page, 'Next');
  const says = page.locator('output');
  const chart = page.getByRole('group', { name: 'Lookups blocked each day' });
  await expect(chart.getByRole('button')).toHaveCount(30);
  await expect(says).toHaveText('Dec 2 · 1,240');
  await chart.getByRole('button', { name: 'Dec 2 · 1,240' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(says).toHaveText('Dec 3 · 1,500');
  await page.keyboard.press('End');
  await expect(says).toHaveText('Dec 31 · 1,708');
  await chart.getByRole('button', { name: 'Dec 15 · 1,930' }).hover();
  await expect(says).toHaveText('Dec 15 · 1,930');
});

test('the arrow keys on the chart move from the focused day, not from the one under the pointer', async ({ page }) => {
  await start(page);
  for (let n = 1; n < 7; n++) await press(page, 'Next');
  const day = (name: string) => page.getByRole('group', { name: 'Lookups blocked each day' }).getByRole('button', { name });
  await day('Dec 20 · ').focus();
  await day('Dec 10 · ').hover();
  await expect(page.locator('output')).toHaveText('Dec 10 · 1,570');
  await page.keyboard.press('ArrowRight');
  await expect(day('Dec 21 · ')).toBeFocused();
  await expect(page.locator('output')).toHaveText('Dec 21 · 1,732');
  await day('Dec 11 · ').hover();
  await page.keyboard.press('ArrowLeft');
  await expect(day('Dec 20 · ')).toBeFocused();
  // Tab still leaves and comes back to the focused day.
  await day('Dec 5 · ').hover();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(day('Dec 20 · ')).toBeFocused();
});

test('hidden notes are for this tab only: the next demo shows them again', async ({ page, context }) => {
  await start(page);
  const notes = (p: Page) => bar(p).locator('details p');
  await page.getByText('What to say').click();
  // The browser reports the fold a moment after the click, and only then is it saved.
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('bloxsmith.present.notes'))).toBe('hidden');
  await page.reload();
  await expect(notes(page)).toBeHidden();
  const next = await context.newPage();
  await start(next);
  await expect(notes(next)).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bloxsmith.present')))).toEqual([]);
});

test('time counts only while running, never moves on, and survives a reload', async ({ page, context }) => {
  // Stopped, so only runFor moves time: otherwise the seconds the test itself
  // takes would be counted too.
  await page.clock.install({ time: FIXED_NOW });
  await page.clock.pauseAt(FIXED_NOW.getTime() + 60_000);
  await start(page);
  const used = page.getByTestId('time-used');
  await page.clock.runFor('01:10');
  await expect(used).toHaveText('1:10 used');
  await expect(bar(page)).toContainText('Stop 1 of 7');
  const places = () => bar(page).getByRole('button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  const before = await places();
  await press(page, 'Next');
  await press(page, 'Pause');
  expect(await places()).toEqual(before);
  await page.clock.runFor('05:00');
  await expect(used).toHaveText('1:10 used');
  await page.getByText('What to say').click();
  await expect(page.getByText('This branch has five addresses left')).toBeHidden();
  // The browser tells the page a moment after the click that the notes are closed.
  await expect.poll(() => page.evaluate(() => Object.values(sessionStorage).includes('hidden'))).toBe(true);

  await page.reload();
  await expect(bar(page)).toContainText('Stop 2 of 7');
  await expect(used).toHaveText('1:10 used');
  await expect(bar(page).getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(page.getByText('This branch has five addresses left')).toBeHidden();
  await page.goto('/favicon.svg');
  await page.goBack();
  await expect(bar(page)).toContainText('Stop 2 of 7');
  await expect(bar(page).getByRole('button', { name: 'Resume' })).toBeVisible();

  await press(page, 'Resume');
  await press(page, 'Next');
  await expect(page.getByText('Several hosts at one site')).toBeHidden();
  await page.clock.runFor('00:05');
  await expect(used).toHaveText('1:15 used');
  await press(page, 'End');
  await expect(page.getByText('Ended at stop 3 of 7 · 1:15 used')).toBeVisible();
  await expect(page.locator('header').getByText('Samples', { exact: true })).toBeVisible();

  const fresh = await context.newPage();
  await fresh.goto(PAGE);
  await expect(fresh.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  await fresh.evaluate(() => sessionStorage.setItem('bloxsmith.present', '{"screen":"stop","stop":99,"used":"soon"}'));
  await fresh.reload();
  await expect(fresh.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
});

test('the keyboard alone gets from Start to stop 3, into a server and back', async ({ page }) => {
  const focused = () => page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    return { text: el.innerText?.trim() ?? '', ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 };
  });
  const tabTo = async (want: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const now = await focused();
      if (want.test(now.text)) { expect(now.ring, `${now.text} shows focus`).toBe(true); return; }
    }
    throw new Error(`Tab never reached ${want}`);
  };
  await page.goto(PAGE);
  await tabTo(/^Start$/);
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText('Stop 1 of 7');
  await tabTo(/^Next$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toHaveText(/Stop 2 of 7.*Networks/);
  expect((await focused()).text).toBe('Next');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Servers');
  await tabTo(/^baseline-host-a/);
  await page.keyboard.press('ArrowDown');
  expect((await focused()).text).toMatch(/^baseline-host-b/);
  await page.keyboard.press('Enter');
  await expect(detail(page).getByRole('heading')).toHaveText('baseline-host-b');
  await page.keyboard.press('Escape');
  expect((await focused()).text).toMatch(/^baseline-host-b/);
});

// 720x450 is a 1440x900 window at 200% zoom.
test('zoomed in to 200%, a row opens a full page, and Back returns to that row', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await start(page);
  await press(page, 'Next');
  await press(page, 'Next');
  await expect(detail(page)).toBeHidden();
  await row(page, /baseline-host-b/).click();
  await expect(detail(page)).toBeVisible();
  await expect(page.locator('.ev-list')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Back to list' })).toBeFocused();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(row(page, /baseline-host-b/)).toBeFocused();
  await row(page, /baseline-host-c/).click();
  await page.keyboard.press('Escape');
  await expect(row(page, /baseline-host-c/)).toBeFocused();
});

test('a saved row that is gone falls back to the first row, focus included', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await page.goto(PAGE);
  await page.evaluate(() => sessionStorage.setItem('bloxsmith.present', JSON.stringify({ screen: 'stop', stop: 2, used: 0, since: null, paused: true, pick: 999, open: true })));
  await page.reload();
  await expect(detail(page).getByRole('heading')).toHaveText('baseline-host-a');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(row(page, /baseline-host-a/)).toBeFocused();
  await expect(row(page, /baseline-host-a/)).toHaveAttribute('aria-current', 'true');
});

test('the light or dark choice stays in this tab and never changes the live app', async ({ page, context }) => {
  const shown = (p: Page) => p.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const saved = (p: Page) => p.evaluate(() => localStorage.getItem('theme'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(PAGE);
  expect(await shown(page)).toBe('light');
  await page.getByRole('button', { name: 'Dark mode' }).click();
  expect(await shown(page)).toBe('dark');
  expect(await saved(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Light mode' })).toBeVisible();
  expect(await shown(page)).toBe('dark');

  // Another tab starts from the live app's own choice.
  const fresh = await context.newPage();
  await fresh.emulateMedia({ colorScheme: 'light' });
  await fresh.goto(PAGE);
  expect(await shown(fresh)).toBe('light');
  await fresh.evaluate(() => localStorage.setItem('theme', 'dark'));
  await fresh.reload();
  expect(await shown(fresh)).toBe('dark');
  await fresh.getByRole('button', { name: 'Light mode' }).click();
  expect(await shown(fresh)).toBe('light');
  expect(await saved(fresh)).toBe('dark');
});

test('Tab follows the header as it is drawn, at two widths', async ({ page }) => {
  for (const width of [1440, 1000]) await test.step(`${width} wide`, async () => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(PAGE);
    const stops: { name: string; top: number; left: number }[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const box = el.getBoundingClientRect();
        return { inHeader: !!el.closest('header'), name: el.getAttribute('aria-label') ?? el.innerText.trim(), top: Math.round((box.top + box.height / 2) / 20), left: box.left };
      });
      if (at.inHeader) stops.push(at);
      else if (stops.length) break;
    }
    const names = stops.map((s) => s.name);
    expect(names).toEqual(['Dashboard', 'Automation', 'Reports', 'Demos', 'Dark mode']);
    expect(names).toEqual([...stops].sort((a, b) => a.top - b.top || a.left - b.left).map((s) => s.name));
  });
});

// One walk through the stops: each
// screen is measured at every size before the next one opens.
const SIZES = [[1440, 900], [1000, 900]] as const;
for (const theme of ['light', 'dark']) {
  test(`fits and stays readable at every size, ${theme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.goto(PAGE);
    const measure = () => page.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const weak: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (!el.offsetParent || !el.checkVisibility()) continue;
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
        let at: HTMLElement | null = el;
        while (at && rgb(getComputedStyle(at).backgroundColor)[3] === 0) at = at.parentElement;
        const bg = rgb(getComputedStyle(at ?? document.body).backgroundColor);
        const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        if (ratio < 4.5) weak.push(`${el.textContent!.trim().slice(0, 30)} ${ratio.toFixed(2)}`);
      }
      return { weak, wide: document.documentElement.scrollWidth - innerWidth };
    });
    /** The screen as it stands, at every size. */
    const check = async (where: string) => {
      for (const [width, height] of SIZES) {
        await resizeTo(page, width, height);
        const out = await measure();
        expect(out.weak, `${where} at ${width}`).toEqual([]);
        expect(out.wide, `${where} at ${width}`).toBeLessThanOrEqual(0);
      }
    };
    /** Where a detail covers the list, the list is measured too. The last size is a narrow one. */
    const theList = async (where: string) => {
      const list = page.getByRole('button', { name: 'Back to list' });
      if (await list.isVisible()) {
        await list.click();
        await check(`${where}, the list`);
      }
    };
    await check('readiness');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    for (let n = 1; n <= 7; n++) await test.step(`stop ${n}`, async () => {
      await expect(bar(page)).toContainText(`Stop ${n} of 7`);
      await check(`stop ${n}`);
      await theList(`stop ${n}`);
      if (n === 3) {
        const last = row(page, /baseline-host-l/);
        await last.scrollIntoViewIfNeeded();
        await last.click();
        await expect(detail(page)).toContainText('10.130.0.');
        await check('server detail');
      }
      if (n < 7) await press(page, 'Next');
    });
    for (const fold of ['Each day', 'Each server']) await page.getByText(fold, { exact: true }).click();
    await check('stop 7, all open');
  });
}
