import type { Page, Route } from '@playwright/test';
import { test, expect, openMore } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';
import { expectStep, nextStep, startJob, wizard } from './wizard-helpers';

// The table of demos, the questions that wait in Ask AI, and what a search or a
// job does while the account changes.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const demos = (page: Page) => page.locator('main [data-page-index="demos"]');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const chat = (page: Page) => page.getByRole('textbox', { name: 'Ask a question or describe a job' });
const send = (page: Page) => page.getByRole('button', { name: 'Ask', exact: true });
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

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

// Each link of the table: its name, its address, the page's own heading, and
// something only the real page draws below it.
const LINKS: [string, string, string, string][] = [
  ['Present Customer demo', 'present.html', 'Present a demo', '.pv-stops'],
  // Readiness is the customer demo's own first screen, so it has that name.
  ['Check readiness', 'present.html#readiness', 'Present a demo', '.pv-fold'],
  ['Start Risky names', '#protected-demo', 'Practice with a risky name', '.pn-note'],
  ['Build Demo network', '#demo-data', 'Demo network', 'button'],
  ['Build DNS server', '#demo', 'DNS server', 'button'],
  ['Build Lab', '#lab', 'Lab', 'button'],
  ['Open Personal examples', '#demos?show=examples', 'Personal examples', '[data-demo-data]'],
  ['Demos built and removed', '#demos?show=runs', 'Demos built and removed', '[data-demo-view="runs"] section'],
  ['For one customer', '#demo-ready', 'Build a demo', '[data-automate-job="demo"]'],
];
test('9 and 12: every link of the Demos table opens the real page and comes back, and Help opens its own section', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#demos');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demos');
  for (const [name, href, title, body] of LINKS) await test.step(name, async () => {
    const link = page.locator('main').getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', href);
    await link.click();
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(title);
    await expect(page.locator('main').locator(body).filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator('main [data-group-off]')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demos');
  });
  await test.step('12: Help opens its own section and gives focus back', async () => {
    await openMore(page);
    const help = page.getByRole('button', { name: 'Help for this page' });
    await help.click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { level: 2, name: 'Help: Demos', exact: true })).toBeVisible();
    for (const text of ['What it is for:', 'When to use it:', 'What it can change:', 'How do I']) await expect(panel).toContainText(text);
    await expect(panel).toContainText(/real (changes|items)/);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(help).toBeFocused();
  });
});

test('5: Grid health leaves the Reports pages when the account does not allow it', async ({ page }) => {
  const { now } = await world(page);
  const reads: string[] = [];
  page.on('request', (r) => { if (/\/api\/(health-report|topology)/.test(r.url())) reads.push(r.url()); });
  await page.goto('/#value');
  const pages = page.locator('.calm-more');
  const link = pages.getByRole('link', { name: 'Grid health', exact: true });
  await expect(link).toBeVisible(); // a look-only account still has it
  for (const next of [{ report: false, known: true }, { report: true, known: true }, { report: true, known: false }]) {
    Object.assign(now, next, { tenant: now.tenant === 'second' ? 'baseline-tenant' : 'second' });
    await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
    await expect(link).toHaveCount(next.report && next.known ? 1 : 0);
    await expect(pages.getByRole('link', { name: 'Setup check', exact: true })).toBeVisible();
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

const ROUTES: [string, (page: Page) => Promise<void>][] = [
  ['the Search button', async (page) => {
    await page.goto('/#overview'); await page.getByRole('banner').getByRole('button', { name: 'Search', exact: true }).click();
    await palette(page).getByRole('combobox').fill(Q); await page.keyboard.press('Enter');
  }],
  ['quick search', async (page) => {
    await page.goto('/#overview'); await page.locator('.calm-side').waitFor(); await page.keyboard.press('ControlOrMeta+k');
    await palette(page).getByRole('combobox').fill(Q); await page.keyboard.press('Enter');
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('History');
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

test('7: Demos keeps samples apart from real work and changes nothing itself', async ({ page }) => {
  await world(page);
  const calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/\/api\/(demo|desk|lab|provision|protected-names)/.test(u.pathname)) calls.push(`${r.method()} ${u.pathname}${u.search}`); });
  await page.goto('/#demos');
  const [samples, real] = [demos(page).locator('tbody').nth(0), demos(page).locator('tbody').nth(1)];
  await expect(samples.locator('.calm-group')).toHaveText('Sample dataChanges nothing');
  await expect(real.locator('.calm-group')).toContainText('Real account');
  await expect(real.locator('.calm-group')).toContainText('Adds items to');
  await expect(real.locator('.calm-group')).toContainText('Use a separate demo account');
  // The customer demo is made-up data, so it never sits with the real work.
  await expect(samples.locator('a[href^="present.html"]')).toHaveCount(2);
  await expect(real.locator('a[href^="present.html"]')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(calls.filter((c) => !c.startsWith('GET ')), 'the table only reads how far each demo is').toEqual([]);
  await page.route('**/api/protected-names**', (r) => json(r, { ok: true, groups: [], policies: [], errors: [], tiles: {} }));
  calls.length = 0;
  await samples.locator('a[href="#protected-demo"]').click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Practice with a risky name');
  await expect.poll(() => calls.filter((c) => c.includes('protected-names')).length).toBeGreaterThan(0);
  expect(calls.filter((c) => !/^GET \/api\/protected-names\?demo=1$/.test(c))).toEqual([]);
});

test('8: the practice page still opens its samples when the address carries a question mark', async ({ page }) => {
  await world(page);
  const calls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/protected-names')) calls.push(r.url()); });
  await page.route('**/api/protected-names**', (r) => json(r, { ok: true, groups: [], policies: [], errors: [], tiles: {} }));
  await page.goto('/#protected-demo?x=1');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Practice with a risky name');
  await expect.poll(() => calls.length).toBeGreaterThan(0);
  expect(calls.every((u) => u.includes('demo=1'))).toBe(true);
});

for (const writable of [true, false]) test(`1, 2: Build a demo opened from Demos sends what its own address sends (${writable ? 'changes allowed' : 'look only'})`, async ({ page }) => {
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
  await demos(page).getByRole('link', { name: 'For one customer', exact: true }).click();
  await expect(wizard(page)).toBeVisible();
  expect(sent, 'opening the link sends nothing').toEqual([]);
  await expectStep(wizard(page), 2, 'Where');
  expect(await build()).toEqual(before);
  expect(before.map((c) => (c as { body: { job: string; dry: boolean } }).body.dry)).toEqual(writable ? [true, false] : [true]);
  expect((before[0] as { body: { job: string } }).body.job).toBe('demo');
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
  await page.locator('.calm-side').waitFor();
  await page.keyboard.press('ControlOrMeta+k');
  await palette(page).getByRole('combobox').fill(Q);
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
test('R4: with Dashboard and Automation off, search offers no AI, chart of theirs or address form', async ({ page }) => {
  await world(page, { groups: { dashboard: false, automation: false, reports: false } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#demos');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demos');
  await page.keyboard.press('ControlOrMeta+k');
  const box = palette(page).getByRole('combobox');
  for (const typed of OFF_ROUTES) {
    await box.fill(typed);
    await expect(palette(page).getByRole('option')).toHaveCount(0);
    await expect(palette(page)).toContainText('No match');
    await box.press('Enter');
    await expect(page).toHaveURL(/#demos$/);
    await expect(palette(page)).toBeVisible();
  }
  // Looking something up has no switch, so it stays.
  await box.fill('10.80.0.5');
  await expect(palette(page).getByRole('option').first()).toContainText('Look it up');
});

test('R5: search opens a page by its new or old name', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#overview');
  for (const [typed, says, url] of [
    ['Demos', 'Demos', /#demos$/], ['Provision', 'Create a network', /#automate\?job=network&more=1$/], ['Editor', 'Create or edit an item', /#automate\?job=edit$/],
  ] as const) await test.step(typed, async () => {
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText('Overview');
    await page.keyboard.press('ControlOrMeta+k');
    await palette(page).getByRole('combobox').fill(typed);
    await expect(palette(page).getByRole('option').first()).toContainText(says);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(url);
    await page.evaluate(() => { location.hash = '#overview'; });
  });
});

test('R7: Tab visits the header in the order it reads, at every width', async ({ page }) => {
  await world(page);
  await page.goto('/#value');
  for (const width of [1440, 1024]) await test.step(`${width}px`, async () => {
    await page.setViewportSize({ width, height: 844 });
    await frames(page);
    await expect(page.locator('.calm-side button.frame-conn')).toBeVisible();
    // The page must be there for Tab to leave the header, or it goes round again.
    await expect(page.locator('main').locator('a, button').first()).toBeVisible();
    await page.locator('.frame-skip').focus();
    const stops: { name: string; x: number; y: number; side: boolean; menu: boolean }[] = [];
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const b = el.getBoundingClientRect();
        // Compare positions in the scrollable list, even when Tab scrolls the next link into view.
        const menu = el.closest('.calm-side .menu');
        const y = menu ? b.y - menu.getBoundingClientRect().top + menu.scrollTop + (el.closest('.calm-more')?.scrollTop ?? 0) : b.y;
        return { menu: !!menu, header: !!el.closest('.calm-top, .calm-side'), side: !!el.closest('.calm-side'), main: !!el.closest('main'), name: el.getAttribute('aria-label') || el.textContent || el.tagName, x: b.x, y: y + b.height / 2 };
      });
      if (at.main) break;
      if (at.header) stops.push({ menu: at.menu, side: at.side, name: at.name, x: at.x, y: at.y });
    }
    expect(stops.length, JSON.stringify(stops)).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < stops.length; i++) {
      const [a, b] = [stops[i - 1], stops[i]];
      if (a.side !== b.side) { expect(a.side).toBe(true); continue; }
      if (a.menu !== b.menu) continue;
      expect(Math.abs(a.y - b.y) < 12 ? b.x > a.x : b.y > a.y, `${a.name} then ${b.name}: ${JSON.stringify(stops)}`).toBe(true);
    }
  });
});
