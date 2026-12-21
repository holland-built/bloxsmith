import type { Locator, Page, Route } from '@playwright/test';
import { test, expect, openSettings } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { inBothThemes } from './theme-helpers';
import { expectStep, nextStep, startJob, wizard } from './wizard-helpers';

// Step 4b of the new look: the index pages Investigate, Demos and Reports, and
// Ask AI beside Search. The number on each test is its check in checks-4b.md.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const nav = (page: Page) => page.locator('nav[data-job-rail]');
const index = (page: Page) => page.locator('main [data-page-index]');
const headerAsk = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Ask AI', exact: true });
const chat = (page: Page) => page.getByRole('textbox', { name: 'Ask a question or describe a job' });
const send = (page: Page) => page.getByRole('button', { name: 'Ask', exact: true });
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

type World = { groups?: Record<string, boolean>; report?: boolean; tenant?: string; known?: boolean; writable?: boolean };
// The switches and the account, both changeable while a page is open.
async function world(page: Page, w: World = {}) {
  const session = await installBaselineWorld(page);
  const groups: Record<string, boolean> = { dashboard: true, automation: true, reports: true, demos: true, ...w.groups };
  const now = { report: w.report ?? true, tenant: w.tenant ?? 'baseline-tenant', known: w.known ?? true, writable: w.writable ?? false };
  await page.route('**/api/vault/status*', (r) => json(r, { exists: true, ready: true, unlocked: true, vaultMode: true, active: now.tenant, llmSendsTo: 'api.groq.com',
    tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }, { id: 'second', label: 'Second account' }], groups }));
  await page.route('**/api/groups', (r) => { Object.assign(groups, r.request().postDataJSON()); return json(r, { ok: true, groups }); });
  await page.route('**/api/vault/write-target', (r) => json(r, now.known
    ? { known: true, tenant: `${now.tenant}/-`, label: now.tenant, writable: now.writable, health_report: now.report } : { known: false, reason: 'Could not read the account.' }));
  return { session, now };
}

const INDEX = {
  investigate: ['Investigate', [
    ['Network and names', [['Networks and DHCP', '#network', 'Which networks are almost full?'], ['DNS', '#dns', 'Why is a name failing?'], ['Devices and IP history', '#assets', 'Who had this address?']]],
    ['Health and security', [['Servers and services', '#infra', 'Which servers are offline?'], ['Security events', '#security', 'Which requests were blocked?'], ['Incidents', '#incidents', 'What needs a decision?'], ['Check risky names', '#protected-names', 'Which names could cause problems?']]],
  ]],
  demos: ['Demos', [
    ['Samples only', [['Present a demo', 'present.html', 'Lead a 10-minute customer demo.'], ['Practise with a risky name', '#protected-demo', 'Practise fixing a name conflict with samples only.'], ['Check readiness', 'present.html#readiness', 'Check the sample data before a call.']]],
    ['Prepare a demo account', [['Personal examples', '#demos?show=examples', 'Prepare your own practice examples.'], ['Regional sites', '#demo-data', 'Prepare example sites across several regions.'], ['Demo server', '#demo', 'Set up and test a DNS server in a separate demo account.'], ['Build a demo', '#automate?job=demo', 'Prepare one scenario for a later presentation.'], ['Build a lab', '#lab', 'Build a matching practice network on site and in the cloud.'], ['Runs and teardown', '#demos?show=runs', 'Review a past demo and check what can be removed.']]],
  ]],
  reports: ['Reports', [
    ['Check your setup', [['Check setup', '#best-practices', 'Find setup problems and see how to fix them.'], ['Grid health report', '#health-report', 'Document the health of a group of servers.']]],
    ['Results and comparisons', [['Monthly results', '#value', 'Show the results for the last 30 days.'], ['Compare a site', '#drift', 'Find differences between a site and its original plan.'], ['Coverage gaps', '#visibility', 'Find missing records and devices that need attention.'], ['Build a chart', '#chart', 'Turn a question into a chart and save it to a page.']]],
  ]],
} as const;
const IDS = Object.keys(INDEX) as (keyof typeof INDEX)[];
// Something only the real page draws below its heading.
const BODY: Record<string, string> = {
  '#network': '[data-panel-id="network-exhaustion"]', '#dns': '[data-panel-id]', '#assets': '[data-panel-id]', '#infra': '[data-panel-id]', '#security': '[data-panel-id]',
  '#incidents': '[data-panel-id]', '#protected-names': '[aria-label="Risky names on this account"]', '#protected-demo': '.pn-note', '#demo-data': 'button', '#demo': 'button',
  '#demos?show=examples': '[data-demo-data]', '#demos?show=runs': '[data-demo-view="runs"] section',
  '#automate?job=demo': '[data-automate-job="demo"]', '#lab': 'button', '#best-practices': '[data-panel-id]', '#health-report': '[data-health-report]', '#value': 'section, [data-panel-id]',
  'present.html': '.pv-ready', 'present.html#readiness': '.pv-fold',
  '#drift': 'button', '#visibility': 'section, [data-panel-id]', '#chart': 'button',
};

for (const id of IDS) {
  const [title, columns] = INDEX[id];
  test(`9 and 12: ${title} lists its pages in two groups, every link opens the real page and comes back, and Help opens its own section`, async ({ page }) => {
    await world(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#${id}`);
    await expect(page.locator('main h1')).toHaveText(title);
    await expect(index(page).getByRole('heading', { level: 2 })).toHaveText(columns.map(([h]) => h));
    for (const [heading, links] of columns) {
      const group = index(page).getByRole('region', { name: heading, exact: true });
      await expect(group.locator('a strong')).toHaveText(links.map(([name]) => name));
      expect(await group.locator('a').evaluateAll((els) => els.map((a) => a.getAttribute('href')))).toEqual(links.map(([, href]) => href));
      for (const [i, [, , line]] of links.entries()) await expect(group.locator('a').nth(i)).toContainText(line);
    }
    for (const [, links] of columns) for (const [name, href] of links) {
      await index(page).locator(`a[href="${href}"]`).click();
      // Readiness is the customer demo's own first screen, so it has that name.
      await expect(page.locator('main h1:visible').first()).toHaveText(name === 'Check readiness' ? 'Present a demo' : name);
      await expect(page.locator('main').locator(BODY[href]).filter({ visible: true }).first()).toBeVisible();
      await expect(page.locator('main [data-group-off]')).toHaveCount(0);
      await page.goBack();
      await expect(page.locator('main h1')).toHaveText(title);
    }

    await test.step('12: Help opens its own section and gives focus back', async () => {
      const help = page.getByRole('button', { name: 'Help for this page' });
      await help.click();
      const panel = page.getByRole('dialog');
      await expect(panel.getByRole('heading', { level: 2, name: `Help: ${title}`, exact: true })).toBeVisible();
      for (const text of ['What it is for:', 'When to use it:', 'What it can change:', 'How do I']) await expect(panel).toContainText(text);
      if (id === 'demos') await expect(panel).toContainText('every page under Prepare a demo account makes real changes');
      if (id === 'investigate') await expect(panel).toContainText('can change your Infoblox');
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(help).toBeFocused();
    });
  });

  test(`11: opening ${title} from its name in the menu lands, announces, marks and still folds`, async ({ page }) => {
    await world(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Every group folded, as someone left them.
    await page.addInitScript(() => { if (!localStorage.getItem('bloxsmith.nav.open')) localStorage.setItem('bloxsmith.nav.open', '[]'); });
    await page.goto('/#overview');
    const name = nav(page).getByRole('link', { name: title, exact: true });
    const fold = nav(page).getByRole('button', { name: `${title} pages` });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    // Tab goes name, then its fold button.
    await name.focus();
    await page.keyboard.press('Tab');
    await expect(fold).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.locator('main')).toBeFocused();
    await expect(page.locator('main')).toHaveAccessibleName(`${title} page`);
    await expect(page).toHaveTitle(`${title} — Bloxsmith`);
    await expect(page.locator('[data-tab-live]')).toHaveText(`${title} page`);
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText([title]);
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    // Saved folded, but the group of the page you are on opens again.
    await page.reload();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
  });
}

test('11: the phone menu opens an index from its group name, in keyboard order', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#daily');
  await page.locator('header button[data-menu]').click();
  const menu = page.locator('header [role="menu"]');
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('href'));
  for (const href of ['#daily', '#ai', '#investigate', '#network']) { await page.keyboard.press('ArrowDown'); expect(await focused()).toBe(href); }
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('main h1')).toHaveText('Investigate');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await page.locator('header button[data-menu]').click();
  await expect(menu.locator('[aria-current="page"]')).toHaveAttribute('href', '#investigate');
  await page.keyboard.press('Escape');
  await expect(page.locator('header button[data-menu]')).toBeFocused();
});

test('6: the indexes ask the server for nothing, and polling is the same as on the 4a shell', async ({ page }) => {
  const { session } = await world(page);
  await page.clock.install();
  const calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`); });
  const minutes = async (n: number) => { for (let t = 0; t < n * 60; t += 15) { await page.clock.runFor(15_000); await page.waitForTimeout(30); } };
  // Only the shell's own reads: the account, the switches, the status dot, the logo and the update check.
  const SHELL = ['GET /api/brand', 'GET /api/data', 'GET /api/update/check', 'GET /api/vault/status', 'GET /api/vault/write-target'];
  // Search result with nothing searched for is the shell and nothing else, on 4a and here.
  await page.goto('/#dossier');
  await expect(page.locator('main h1')).toBeVisible();
  await page.waitForTimeout(500);
  const start = [...calls].sort();
  calls.length = 0;
  await minutes(2);
  const steady = [...calls].sort();
  for (const id of IDS) {
    await page.goto('about:blank');
    calls.length = 0;
    await page.goto(`/#${id}`);
    await expect(page.locator('main h1')).toHaveText(INDEX[id][0]);
    await page.waitForTimeout(500);
    expect([...new Set(calls)].filter((c) => !SHELL.includes(c)), id).toEqual([]);
    expect([...calls].sort(), `${id} at start`).toEqual(start);
    calls.length = 0;
    await minutes(2);
    expect([...calls].sort(), `${id} over two minutes`).toEqual(steady);
  }
  // Moving between them, and back to one already seen, reads nothing at all.
  calls.length = 0;
  for (const id of [...IDS, ...IDS]) {
    await page.evaluate((h) => { location.hash = h; }, id);
    await expect(page.locator('main h1')).toHaveText(INDEX[id][0]);
  }
  await page.waitForTimeout(300);
  expect(calls).toEqual([]);
  expect(session.unmatched()).toEqual([]);
});

async function flip(page: Page, name: string) {
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Pages', exact: true }).click();
  await sheet.getByRole('switch', { name, exact: true }).click();
  await expect(sheet.getByRole('switch', { name, exact: true })).not.toBeChecked();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
}

test('4: turning a switch off empties the open index, the menu, Search and Ask AI at once', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#investigate');
  await expect(headerAsk(page)).toBeVisible();
  await flip(page, 'Product');
  await expect(index(page).locator('a strong')).toHaveText(['Check risky names']);
  await expect(index(page).getByRole('heading', { level: 2 })).toHaveText(['Health and security']);
  await expect(headerAsk(page)).toHaveCount(0);
  await expect(page.locator('a[href="#ai"], a[href="#network"]')).toHaveCount(0);
  await flip(page, 'Health check');
  await expect(page.locator('main [data-group-off]')).toHaveText('This page is switched off. Turn on Product or Health check in Settings.');
  await expect(nav(page).getByRole('link', { name: 'Investigate', exact: true })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.locator('input').fill('investigate');
  await expect(palette.getByRole('option')).toHaveCount(0); // the page and Ask AI are both off
  await expect(palette).toContainText('No match');
  await palette.locator('input').fill('demos');
  await expect(palette.getByRole('option').first()).toHaveText('Demos');
});

test('4: with Demo off the Demos page says so and lists nothing', async ({ page }) => {
  await world(page);
  await page.goto('/#demos');
  await flip(page, 'Demo');
  await expect(page.locator('main [data-group-off]')).toContainText('Turn on Demo in Settings');
  await expect(page.locator('main a')).toHaveCount(0);
  await expect(nav(page).getByRole('link', { name: 'Demos', exact: true })).toHaveCount(0);
  await page.goto('/#reports');
  await expect(index(page).locator('a')).toHaveCount(6);
});

test('4: with only Demo on, a plain address lands on a page that is on and Demos still works', async ({ page }) => {
  await world(page, { groups: { dashboard: false, automation: false, reports: false } });
  await page.goto('/');
  await expect(page).toHaveURL(/#automate/);
  await nav(page).getByRole('link', { name: 'Demos', exact: true }).click();
  await index(page).locator('a[href="#automate?job=demo"]').click();
  await expect(page.locator('[data-automate-job="demo"]')).toBeVisible();
  await expect(headerAsk(page)).toHaveCount(0);
});

test('5: Grid health report leaves the open Reports page when the account does not allow it', async ({ page }) => {
  const { now } = await world(page);
  const reads: string[] = [];
  page.on('request', (r) => { if (/\/api\/(health-report|topology)/.test(r.url())) reads.push(r.url()); });
  await page.goto('/#reports');
  const link = index(page).locator('a[href="#health-report"]');
  await expect(link).toBeVisible(); // a look-only account still has it
  for (const next of [{ report: false, known: true }, { report: true, known: true }, { report: true, known: false }]) {
    Object.assign(now, next, { tenant: now.tenant === 'second' ? 'baseline-tenant' : 'second' });
    await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
    await expect(link).toHaveCount(next.report && next.known ? 1 : 0);
    await expect(index(page).locator('a[href="#best-practices"]')).toBeVisible();
  }
  Object.assign(now, { known: true, report: false });
  await page.goto('about:blank');
  await page.goto('/#health-report');
  await expect(page.locator('[data-health-report]')).toContainText('Turn on “Show the Grid health report”');
  expect(reads).toEqual([]);
});

const Q = 'Which hosts are offline?';
async function asks(page: Page) {
  const sent: { question: string; context: unknown; account: string }[] = [];
  await page.route('**/api/query', (r) => { sent.push(r.request().postDataJSON()); return json(r, { answer: 'Two.', trace: [] }); });
  return sent;
}

for (const width of [1440, 1000]) test(`3: ${width}px: Ask AI sits beside Search and opens the chat without sending what Search holds`, async ({ page }) => {
  await world(page);
  const sent = await asks(page);
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/#overview');
  const search = page.locator('[data-onebox]');
  await search.fill(Q);
  const [s, a] = [(await search.boundingBox())!, (await headerAsk(page).boundingBox())!];
  expect(a.x - (s.x + s.width), 'just right of Search').toBeGreaterThanOrEqual(0);
  expect(a.x - (s.x + s.width)).toBeLessThanOrEqual(24);
  expect(Math.abs(a.y + a.height / 2 - (s.y + s.height / 2)), 'on the same row').toBeLessThanOrEqual(4);
  await search.focus();
  await page.keyboard.press('Tab');
  await expect(headerAsk(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#ai$/);
  await expect(headerAsk(page)).toHaveAttribute('aria-current', 'page');
  await expect(chat(page)).toHaveValue('');
  await expect(search).toHaveValue(Q);
  await page.waitForTimeout(400);
  expect(sent).toEqual([]);
});

// The phone header has no room for it, so it is at the foot of the menu.
test('3: 390px: Ask AI is at the foot of the menu and opens the chat without sending', async ({ page }) => {
  await world(page);
  const sent = await asks(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/#overview');
  await page.locator('header button[data-menu]').click();
  await headerAsk(page).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#ai$/);
  await expect(page.locator('header [role="menu"]')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await expect(chat(page)).toHaveValue('');
  await page.locator('header button[data-menu]').click();
  await expect(headerAsk(page)).toHaveAttribute('aria-current', 'page');
  await page.waitForTimeout(400);
  expect(sent).toEqual([]);
});

const ROUTES: [string, (page: Page) => Promise<void>][] = [
  ['Search', async (page) => { await page.goto('/#overview'); await page.locator('[data-onebox]').fill(Q); await page.locator('[data-onebox]').press('Enter'); }],
  ['quick search', async (page) => {
    await page.goto('/#overview'); await nav(page).waitFor(); await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('dialog').locator('input').fill(Q); await page.keyboard.press('Enter');
  }],
  ['a cold link', async (page) => { await page.goto(`/#ai?q=${encodeURIComponent(Q)}`); }],
];
for (const [name, go] of ROUTES) test(`3: a question from ${name} waits in the box, through reload and Back, until it is sent`, async ({ page }) => {
  await world(page);
  const sent = await asks(page);
  await go(page); // sending to this provider is already allowed (fixtures.ts)
  await expect(chat(page)).toHaveValue(Q);
  await expect(chat(page)).toBeFocused();
  await expect(send(page)).toBeEnabled();
  await page.waitForTimeout(500);
  for (let i = 0; i < 2; i++) { await page.reload(); await expect(chat(page), 'the question is still there after a reload').toHaveValue(Q); await page.waitForTimeout(300); }
  await page.evaluate(() => { location.hash = '#audit'; });
  await expect(page.locator('main h1')).toHaveText('Activity');
  await page.goBack();
  await expect(chat(page), 'and after Back').toHaveValue(Q);
  await page.waitForTimeout(300);
  expect(sent, 'nothing goes out before Ask').toEqual([]);
  await expect(chat(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log')).toContainText('Two.');
  expect(sent).toEqual([{ question: Q, context: '', account: 'baseline-tenant/-' }]);
  // Once asked it is no longer a draft.
  await expect(chat(page)).toHaveValue('');
  await page.reload();
  await expect(page.getByRole('log')).toContainText('Two.');
  await expect(chat(page)).toHaveValue('');
  expect(sent).toHaveLength(1);
});

test('3: a drafted question is not sent after the account changes', async ({ page }) => {
  const { now } = await world(page);
  const sent = await asks(page);
  await page.goto(`/#ai?q=${encodeURIComponent(Q)}`);
  await expect(chat(page)).toHaveValue(Q);
  await expect(send(page)).toBeEnabled();
  await frames(page);
  now.tenant = 'second';
  await send(page).click();
  await expect(page.getByRole('log')).toContainText(/account/i);
  expect(sent).toEqual([]);
});

test('7: Demos keeps samples apart from real work and starts nothing itself', async ({ page }) => {
  await world(page);
  const calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/\/api\/(demo|desk|lab|provision|protected-names)/.test(u.pathname)) calls.push(`${r.method()} ${u.pathname}${u.search}`); });
  await page.goto('/#demos');
  const real = index(page).getByRole('region', { name: 'Prepare a demo account' });
  await expect(real).toContainText('Real changes. These jobs create and delete real items in the connected account.');
  await expect(index(page).getByRole('region', { name: 'Samples only' })).not.toContainText('Real changes');
  // The customer demo is made-up data, so it never sits with the real work.
  await expect(index(page).locator('a[href^="present.html"]')).toHaveCount(2);
  await expect(real.locator('a[href^="present.html"]')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(calls).toEqual([]);
  await page.route('**/api/protected-names**', (r) => json(r, { ok: true, groups: [], policies: [], errors: [], tiles: {} }));
  await index(page).locator('a[href="#protected-demo"]').click();
  await expect(page.locator('main h1').first()).toHaveText('Practise with a risky name');
  await expect.poll(() => calls.length).toBeGreaterThan(0);
  expect(calls.filter((c) => !/^GET \/api\/protected-names\?demo=1$/.test(c))).toEqual([]);
});

test('8: the practice page still opens its samples when the address carries a question mark', async ({ page }) => {
  await world(page);
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/protected-names')) calls.push(r.url()); });
  await page.route('**/api/protected-names**', (r) => json(r, { ok: true, groups: [], policies: [], errors: [], tiles: {} }));
  await page.goto('/#protected-demo?x=1');
  await expect(page.locator('main h1').first()).toHaveText('Practise with a risky name');
  await expect.poll(() => calls.length).toBeGreaterThan(0);
  expect(calls.every((u) => u.includes('demo=1'))).toBe(true);
});

for (const writable of [true, false]) test(`1, 2: Build a demo opened from Demos sends what the 4a entry sends (${writable ? 'changes allowed' : 'look only'})`, async ({ page }) => {
  await world(page, { writable });
  await page.setViewportSize({ width: 1440, height: 900 });
  const sent: unknown[] = [];
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: 'baseline-tenant/-', runs: [] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '250 of 256 addresses free' }] }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/a', name: 'Amsterdam Lab' }] }));
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON();
    sent.push({ method: r.request().method(), path: new URL(r.request().url()).pathname, body });
    return json(r, body.dry ? { ok: true, dry_run: true, subnets: [{ address: '10.30.1.0/24', name: 'acme-bank', id: '(dry-run)' }] } : { ok: true, run: { id: 'r1', job: 'demo', objects: [] } });
  });
  const build = async () => {
    const job = page.locator('[data-automate-job="demo"]:visible');
    await pickOption(job.getByRole('combobox', { name: 'IP space', exact: true }), 'ipam/ip_space/a');
    await nextStep(job, 3, 'Details');
    await job.getByRole('textbox', { name: 'Customer or call name' }).fill('acme-bank');
    await nextStep(job, 4, 'Check what will be made');
    const apply = job.getByRole('button', { name: 'Build it', exact: true });
    if (writable) { await expect(apply).toBeEnabled(); } else { await expect(job.locator('button:enabled', { hasText: 'Build it' })).toHaveCount(0); }
    const preview = [...sent];
    // Leaving before the answer would make the next visit ask to check the last try first.
    if (writable) { await apply.click(); await expect.poll(() => sent.length).toBe(preview.length + 1); await expectStep(wizard(page), 5, 'Built'); }
    return sent.splice(0);
  };
  await startJob(page, 'demo');
  const before = await build();
  await page.goto('about:blank');
  await page.goto('/#demos');
  await index(page).locator('a[href="#automate?job=demo"]').click();
  await expect(wizard(page)).toBeVisible();
  expect(sent, 'opening the link sends nothing').toEqual([]);
  await expectStep(wizard(page), 2, 'Where');
  expect(await build()).toEqual(before);
  expect(before.map((c) => (c as { body: { job: string; dry: boolean } }).body.dry)).toEqual(writable ? [true, false] : [true]);
  expect((before[0] as { body: { job: string } }).body.job).toBe('demo');
});
for (const [width, height] of [[1440, 900], [1000, 900]] as const) {
  test(`13: the indexes fit and read at ${width}x${height} in light and dark`, async ({ page }) => {
    await world(page);
    // 720 by 450 is a 1440 by 900 window at 200% zoom.
    await page.setViewportSize({ width, height });
    for (const id of IDS) {
      await page.goto(`/#${id}`);
      await expect(page.locator('main h1')).toHaveText(INDEX[id][0]);
      const first = index(page).locator('a').first();
      await inBothThemes(page, async (theme) => {
        expect(await sideways(page), id).toBeLessThanOrEqual(0);
        const lefts = await index(page).locator('section').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
        expect(new Set(lefts).size, `${id} columns`).toBe(width >= 768 ? 2 : 1);
        const bad = await index(page).evaluate((el) => {
          const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
          const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
          const lum = (c: string) => rgb(c).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
          return [...el.querySelectorAll('h2, a strong, .page-index-text span, .page-index-real, .page-index-real strong')].map((node) => {
            let back: Element | null = node;
            while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement;
            const [lo, hi] = [lum(getComputedStyle(node).color), lum(back ? getComputedStyle(back).backgroundColor : '#fff')].sort((a, b) => a - b);
            return { text: node.textContent, ratio: (hi + 0.05) / (lo + 0.05), cut: node.scrollWidth - node.clientWidth > 1 };
          }).filter((x) => x.ratio < 4.5 || x.cut);
        });
        expect(bad, `${id} in ${theme}`).toEqual([]);
        await first.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(first).toBeFocused();
        expect(await first.evaluate((el) => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; })).toBe(true);
        await first.evaluate((el) => (el as HTMLElement).blur());
      });
    }
    if (width < 768) await page.locator('header button[data-menu]').click();
    // In a window under 480px high the drawer's foot scrolls with its list. Tried
    // again, because the plain menu is swapped for the Astryx one once that loads.
    const reached = (target: Locator) => expect(async () => {
      if (height < 480) await target.scrollIntoViewIfNeeded({ timeout: 1000 });
      await expect(target).toBeInViewport({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    for (const name of ['Help for this page', 'Open Settings', 'Refresh now']) {
      await reached(page.getByRole('button', { name, exact: true }));
    }
    await reached(headerAsk(page));
    await expect(page.getByRole('banner')).toContainText(/Baseline Tenant\s*Look only/);
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 900 } });
  test('13: Search and Ask AI can be tapped on a phone, and each is a full-size target', async ({ page }) => {
    await world(page);
    await page.goto('/#reports');
    await page.locator('header button[data-menu]').tap();
    for (const target of [page.getByRole('button', { name: 'Search', exact: true }), headerAsk(page)]) {
      await expect(target).toBeVisible();
      // Polled: the plain menu is swapped for the Astryx one once that has loaded.
      await expect.poll(async () => { const box = await target.boundingBox(); return box && Math.min(box.width, box.height); }).toBeGreaterThanOrEqual(36);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Search', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('header button[data-menu]').tap();
    await headerAsk(page).tap();
    await expect(page.locator('main h1')).toHaveText('Ask AI');
  });
});

test('10: the new pages are found in quick search, first', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const id of IDS) {
    await page.goto('/#overview');
    await nav(page).waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.locator('input').fill(id);
    await expect(palette.getByRole('option').first()).toHaveText(INDEX[id][0]);
    await page.keyboard.press('Enter');
    await expect(page.locator('main h1')).toHaveText(INDEX[id][0]);
  }
});

// The eight findings of the step 4b review. "R" is the finding's number.

// The account answers are held, each with the account in use when it was asked
// for, until let go; a switch is answered at once.
async function slowAccount(page: Page) {
  const w = await world(page);
  let letGo = () => {};
  const held = new Promise<void>((ok) => { letGo = ok; });
  await page.route('**/api/vault/write-target', async (r) => {
    const tenant = w.now.tenant;
    if (tenant === 'baseline-tenant') await held;
    await json(r, { known: true, tenant: `${tenant}/-`, label: tenant, writable: false, health_report: true });
  });
  return { ...w, letGo };
}

test('R1: a Build carries the account its preview was made for, and a refusal asks for a new preview', async ({ page }) => {
  await world(page, { writable: true });
  const bodies: { dry: boolean; account?: string }[] = [];
  const refusal = 'This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one.';
  await page.route('**/api/desk/runs*', (r) => json(r, { tenant: 'baseline-tenant/-', runs: [] }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: 'ipam/ip_space/a', name: 'Amsterdam Lab', yours: false, reason: '' }] }));
  await page.route('**/api/desk/run', (r) => {
    const body = r.request().postDataJSON();
    bodies.push(body);
    return body.dry ? json(r, { ok: true, dry_run: true, account: 'baseline-tenant/-', subnets: [] })
      : r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, error: refusal }) });
  });
  const job = await startJob(page, 'demo');
  await pickOption(job.getByRole('combobox', { name: 'IP space', exact: true }), 'ipam/ip_space/a');
  await nextStep(wizard(page), 3, 'Details');
  await job.getByRole('textbox', { name: 'Customer or call name' }).fill('acme-bank');
  await nextStep(wizard(page), 4, 'Check what will be made');
  await job.getByRole('button', { name: 'Build it', exact: true }).click();
  await expect(job).toContainText(refusal);
  await expect(job.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  expect(bodies.map((b) => [b.dry, b.account])).toEqual([[true, undefined], [false, 'baseline-tenant/-']]);
});

test('R2: a question opened on one account is not sent to the next while the first check is still out', async ({ page }) => {
  const { now, letGo } = await slowAccount(page);
  const sent = await asks(page);
  await page.goto(`/#ai?q=${encodeURIComponent(Q)}`);
  await expect(chat(page)).toHaveValue(Q);
  await expect(send(page)).toBeEnabled();
  now.tenant = 'second';
  await send(page).click();
  await page.waitForTimeout(500);
  expect(sent, 'Ask waits for the first check').toEqual([]);
  letGo();
  await expect(page.getByRole('log')).toContainText('The account changed, so that question was not asked.');
  expect(sent).toEqual([]);
});

test('R2: on the same account Ask waits for the first check, then sends once', async ({ page }) => {
  const { letGo } = await slowAccount(page);
  const sent = await asks(page);
  await page.goto(`/#ai?q=${encodeURIComponent(Q)}`);
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await page.waitForTimeout(300);
  expect(sent).toEqual([]);
  letGo();
  await expect(page.getByRole('log')).toContainText('Two.');
  expect(sent.map((s) => s.account)).toEqual(['baseline-tenant/-']);
});

test('R2: a question opened while the account could not be read asks for a second press', async ({ page }) => {
  const { now } = await world(page, { known: false });
  const sent = await asks(page);
  await page.goto(`/#ai?q=${encodeURIComponent(Q)}`);
  await expect(send(page)).toBeEnabled();
  await page.waitForTimeout(300);
  now.known = true;
  await send(page).click();
  await expect(page.getByRole('log')).toContainText("Couldn't tell which Infoblox account this question was opened on");
  await expect(chat(page)).toHaveValue(Q);
  expect(sent).toEqual([]);
  await send(page).click();
  await expect(page.getByRole('log')).toContainText('Two.');
  expect(sent).toHaveLength(1);
});

test('R2: a draft reloaded on another account is not sent there', async ({ page }) => {
  const { now } = await world(page);
  const sent = await asks(page);
  await page.goto(`/#ai?q=${encodeURIComponent(Q)}`);
  await expect(chat(page)).toHaveValue(Q);
  await expect.poll(() => page.evaluate(() => history.state?.aiDraft?.account)).toBe('baseline-tenant/-');
  now.tenant = 'second';
  await page.reload();
  await expect(chat(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  await expect(chat(page)).toHaveValue('');
});

test('R3: a held Enter opens the draft and never sends it', async ({ page }) => {
  await world(page);
  const sent = await asks(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  await page.locator('[data-onebox]').fill(Q);
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await expect(chat(page)).toBeFocused();
  for (let i = 0; i < 5; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(40); }
  await page.waitForTimeout(300);
  expect(sent).toEqual([]);
  await expect(chat(page)).toHaveValue(Q);
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log')).toContainText('Two.');
  expect(sent).toHaveLength(1);
});

const OFF_ROUTES = [Q, 'chart of DNS queries', 'give me an address in Dublin'];
test('R4: with Product off neither search offers the AI, a chart or an address form', async ({ page }) => {
  await world(page, { groups: { dashboard: false, automation: false } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#reports');
  const box = page.locator('[data-onebox]');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  for (const typed of OFF_ROUTES) {
    await box.fill(typed);
    await expect(page.getByRole('search')).toContainText('No match');
    await expect(page.getByRole('search')).not.toContainText('Enter:');
    await box.press('Enter');
    await expect(page).toHaveURL(/#reports$/);
    await page.keyboard.press('ControlOrMeta+k');
    await palette.locator('input').fill(typed);
    await expect(palette.getByRole('option')).toHaveCount(0);
    await expect(palette).toContainText('No match');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
  }
  // Looking something up has no switch, so it stays.
  await box.fill('10.80.0.5');
  await expect(page.getByRole('search')).toContainText('Enter: Look it up');
});

test('R5: the header box opens a page by its new or old name, as quick search does', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  const box = page.locator('[data-onebox]');
  for (const [typed, says, url] of [
    ['Reports', 'Reports', /#reports$/], ['Investigate', 'Investigate', /#investigate$/],
    ['Provision', 'Create a network', /#automate\?job=network&more=1$/], ['Editor', 'Create or edit an item', /#automate\?job=edit$/],
  ] as const) await test.step(typed, async () => {
    await expect(page.locator('main h1').first()).toHaveText('Overview');
    await box.fill(typed);
    await expect(page.getByRole('search')).toContainText(`Enter: ${says}`);
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.locator('input').fill(typed);
    await expect(palette.getByRole('option').first()).toContainText(says);
    await page.keyboard.press('Escape');
    await box.press('Enter');
    await expect(page).toHaveURL(url);
    await page.evaluate(() => { location.hash = '#overview'; });
  });
});

test('R7: Tab visits the header in the order it reads, at every width', async ({ page }) => {
  await world(page);
  await page.goto('/#reports');
  for (const width of [1440, 1000]) await test.step(`${width}px`, async () => {
    await page.setViewportSize({ width, height: 844 });
    await frames(page);
    await expect(page.locator('header button.frame-conn')).toBeVisible();
    // The page must be there for Tab to leave the header, or it goes round again.
    await expect(page.locator('main').locator('a, button').first()).toBeVisible();
    await page.locator('.frame-skip').focus();
    const stops: { name: string; x: number; y: number }[] = [];
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const b = el.getBoundingClientRect();
        return { header: !!el.closest('header.frame-top'), main: !!el.closest('main'), name: el.getAttribute('aria-label') || el.textContent || el.tagName, x: b.x, y: b.y + b.height / 2 };
      });
      if (at.main) break;
      if (at.header) stops.push({ name: at.name, x: at.x, y: at.y });
    }
    expect(stops.length, JSON.stringify(stops)).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < stops.length; i++) {
      const [a, b] = [stops[i - 1], stops[i]];
      expect(Math.abs(a.y - b.y) < 12 ? b.x > a.x : b.y > a.y, `${a.name} then ${b.name}: ${JSON.stringify(stops)}`).toBe(true);
    }
  });
});

test('R7: resizing the window keeps the cursor and the text in Search', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#reports');
  const box = page.locator('[data-onebox]');
  await box.fill('printer');
  for (const width of [1000, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await frames(page);
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('printer');
  }
});

test('R8: choosing the page you are on in the phone menu puts focus on the page', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  for (const [hash, name] of [['reports', 'Reports'], ['network', 'Networks and DHCP']]) {
    await page.goto(`/#${hash}`);
    await page.getByRole('button', { name: 'All pages' }).click();
    const item = page.getByRole('menuitem', { name, exact: true });
    await item.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();
  }
});
