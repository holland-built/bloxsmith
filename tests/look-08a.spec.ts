import { mkdirSync, readFileSync } from 'node:fs';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, startJob, wizard } from './wizard-helpers';
import type { Locator, Page } from '@playwright/test';

// New look, step 8a: every step-by-step job has one layout. Back and the next
// button never move, the steps are numbered, and one review follows its answers.
// Numbers in the names are the checks in mockups/new-look/checks-8a.md.
const ACCOUNT = 'baseline-tenant/-';
const NAME = 'Baseline Tenant';
const SPACE = 'ipam/ip_space/look';
const BLOCK = 'ipam/address_block/look';
const SUBNET = 'ipam/subnet/look';
const ZONE = 'dns/auth_zone/look';
const TEMPLATE = 'amer/lab/look.yaml';
const MAC = '00:00:5e:00:53:01';
const OFF = 'Preview only, changes are off';
type Body = { dry: boolean } & Record<string, any>;

type Target = { writable: boolean; require_ref?: boolean };
async function world(page: Page, target: Target = { writable: true }) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, ...target } }));
  await page.route('**/api/desk/runs*', (r) => r.fulfill({ json: { tenant: ACCOUNT, runs: [] } }));
  await page.route('**/api/desk/spaces*', (r) => r.fulfill({ json: { spaces: [{ id: SPACE, name: 'Baseline Space' }] } }));
  await page.route('**/api/ipam/blocks*', (r) => r.fulfill({ json: { blocks: [{ id: BLOCK, address: '10.30.0.0', cidr: 16 }] } }));
  await page.route('**/api/ipam/subnets*', (r) => r.fulfill({ json: { subnets: [{ id: SUBNET, address: '10.30.0.0', cidr: 24, utilization: { free: 200 } }] } }));
  await page.route('**/api/dns/zones*', (r) => r.fulfill({ json: { zones: [{ id: ZONE, fqdn: 'baseline.example.' }] } }));
  await page.route('**/api/templates', (r) => r.fulfill({ json: [{ name: TEMPLATE, site: 'Branch office', type: 'site', valid: true }] }));
  await page.route('**/api/mcp/write-status', (r) => r.fulfill({ json: { mcp: true } }));
}
const answer = (b: Body) => b.dry ? {
  ok: true, dry_run: true, addresses: [{ address: '10.30.0.250' }],
  fixed_address: { dry_run: true, address: '10.30.0.250', mac: MAC, name: 'office-printer' },
  would_create: { address: '10.30.1.0', cidr: 28 }, subnets: [{ address: '10.30.1.0/24', name: 'lakeside', id: '(dry-run)' }],
} : { ok: true, addresses: [{ address: '10.30.0.250' }], fixed_address: { ok: true, address: '10.30.0.250', mac: MAC }, run: { objects: [{ kind: 'subnet', label: '10.30.1.0/28' }] } };
const endpoint = (id: string) => (id === 'ip' ? '/api/selfservice/allocate' : id === 'dns' ? '/api/dns/records' : '/api/desk/run');
async function record(page: Page, id: string) {
  const posts: Body[] = [];
  await page.route(`**${endpoint(id)}`, (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill({ json: answer(b) }); });
  return posts;
}
async function where(page: Page, id: string) {
  const box = await startJob(page, id);
  if (id === 'dns') await pickOption(box.getByRole('combobox', { name: 'Zone', exact: true }), ZONE);
  else await pickOption(box.getByRole('combobox', { name: 'IP space', exact: true }), SPACE);
  if (id === 'ip') await pickOption(box.getByRole('combobox', { name: 'Network', exact: true }), SUBNET);
  if (id === 'network') await pickOption(box.getByRole('combobox', { name: 'Address block', exact: true }), BLOCK);
  return box;
}
async function details(page: Page, id: string) {
  const box = await where(page, id);
  await nextStep(box, 3, 'Details');
  if (id === 'branch') {
    await pickOption(box.getByRole('combobox', { name: 'Site template' }), TEMPLATE);
    await box.getByRole('textbox', { name: 'Site name' }).fill('lakeside');
  } else if (id === 'ip') {
    await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await box.getByRole('checkbox', { name: 'Lock to one device (MAC address)' }).check();
    await box.getByRole('textbox', { name: 'Device MAC address' }).fill(MAC);
  } else await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
  return box;
}
const check = (box: Locator) => nextStep(box, 4, 'Check what will be made');
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const footer = (box: Locator) => box.locator('.wizard-nav');

test('1: one look and one confirmed change send exactly the reviewed answers, even on a double press', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'ip');
  const box = await details(page, 'ip');
  expect(posts).toEqual([]);
  await check(box);
  const apply = footer(box).getByRole('button', { name: 'Get the address', exact: true });
  await expect(apply).toBeEnabled();
  const base = { subnet_id: SUBNET, count: 1, name: 'office-printer' };
  expect(posts).toEqual([{ ...base, dhcp: { mac: MAC, name: 'office-printer' }, dry: true }]);
  await apply.dblclick();
  await expectStep(box, 5, 'Built');
  expect(posts.slice(1)).toEqual([{ ...base, dhcp: { mac: MAC, name: 'office-printer', address: '10.30.0.250' }, dry: false }]);
  // The result keeps the two ways on in the same two places.
  await expect(button(footer(box), 'Start another')).toBeVisible();
  await expect(footer(box).getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '#overview');
});

for (const reply of ['success', 'error']) for (const leave of ['Back', 'browser Back', 'another job', 'another account']) {
  test(`2: a late ${reply} reply after ${leave} never brings the review or Apply back`, async ({ page }) => {
    await world(page);
    let release = () => {}, sent = 0, answered = false;
    const held = new Promise<void>((done) => { release = done; });
    let account = ACCOUNT;
    await page.route('**/api/vault/status*', (r) => r.fulfill({ json: { vaultMode: false, ready: true, active: account, tenants: [] } }));
    await page.route('**/api/desk/run', async (r) => {
      sent++; await held;
      await r.fulfill(reply === 'success' ? { json: answer({ dry: true }) } : { status: 502, json: { ok: false, error: 'late failure' } });
      answered = true;
    });
    try {
      const box = await details(page, 'network');
      await check(box);
      await expect.poll(() => sent).toBe(1);
      await expect(button(box, 'Build it')).toHaveCount(0);
      if (leave === 'browser Back') await page.goBack();
      else if (leave === 'Back') {
        // Back waits for nothing here: the numbered steps and Back are off while a check runs.
        await expect(button(box, 'Back')).toBeDisabled();
        await page.evaluate(() => { location.hash = '#automate?job=network&step=3'; });
      } else if (leave === 'another job') await page.evaluate(() => { location.hash = '#automate?job=dns&step=2'; });
      else { account = 'other-tenant/-'; await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed'))); }
      const open = wizard(page);
      await expect(open.locator('.wizard-count strong')).toHaveText(leave.includes('another') ? '2 of 5' : '3 of 5');
      release();
      await expect.poll(() => answered).toBe(true);
      await page.waitForTimeout(300);
      await expect(open.locator('.wizard-count strong')).toHaveText(leave.includes('another') ? '2 of 5' : '3 of 5');
      await expect(page.locator('[data-write-preview]')).toHaveCount(0);
      await expect(page.getByText('late failure')).toHaveCount(0);
      await expect(button(open, 'Build it')).toHaveCount(0);
      expect(sent).toBe(1);
    } finally { release(); }
  });
}

test('2, 12: Change the form returns to the question, and a changed answer is checked afresh', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(box, 'Build it')).toBeEnabled();
  await button(box, 'Change the form').click();
  await expectStep(box, 3, 'Details');
  await expect(box.getByRole('heading', { name: 'Details', exact: true })).toBeFocused();
  await expect(button(box, 'Build it')).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('lobby-printer');
  await check(box);
  await expect(button(box, 'Build it')).toBeEnabled();
  expect(posts.map((p) => [p.dry, p.input.name])).toEqual([[true, 'office-printer'], [true, 'lobby-printer']]);
});

test('3: a look-only review stays readable, names how to allow changes, and is made again before Apply', async ({ page }) => {
  const target = { writable: false };
  await world(page, target);
  const posts = await record(page, 'network');
  const permissions: unknown[] = [];
  await page.route('**/api/vault/tenant-writable', (r) => { permissions.push(r.request().postDataJSON()); target.writable = true; return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: NAME, ...target } }));
  const box = await details(page, 'network');
  await check(box);
  await expect(box.locator('[data-write-preview]')).toContainText('Preview. Nothing has been changed yet.');
  const off = button(footer(box), OFF);
  await expect(off).toBeDisabled();
  await expect(off).toHaveAccessibleDescription(`This account is look only. Allow changes for ${NAME}`);
  await expect(button(box, 'Build it')).toHaveCount(0);
  await expect(box.locator('.wizard-access')).toContainText(`To continue, allow changes for ${NAME} and preview again.`);
  await button(footer(box), `Allow changes for ${NAME}`).click();
  const allow = box.getByRole('switch', { name: 'Allow changes' });
  await expect(allow).toBeFocused();
  await page.keyboard.press('Space');
  await button(box, 'Cancel').click();
  expect(permissions).toEqual([]);
  await expect(off).toBeDisabled();
  await allow.click();
  await button(box, 'Yes, allow changes').click();
  await expect(box.getByText('Changes are allowed now. Preview again before you apply.')).toBeVisible();
  expect(permissions).toEqual([{ id: ACCOUNT, writable: true }]);
  await expect(box.locator('[data-write-preview]')).toHaveCount(0);
  await expect(button(box, 'Build it')).toHaveCount(0);
  expect(posts.map((p) => p.dry)).toEqual([true]);
  await button(footer(box), 'Preview').click();
  await expect(button(footer(box), 'Build it')).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
});

for (const [what, status, error] of [
  ['3: a permission taken away since', 403, 'This account is read-only. Nothing was changed.'],
  ['4: a change reference the server still wants', 428, 'needs a change reference. Nothing was changed.'],
] as const) test(`${what} shows the refusal, no result, and no second try`, async ({ page }) => {
  await world(page);
  const posts: Body[] = [];
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); posts.push(b); return r.fulfill(b.dry ? { json: answer(b) } : { status, json: { ok: false, error } }); });
  const box = await details(page, 'network');
  await check(box);
  await button(box, 'Build it').click();
  await expect(box.getByRole('alert')).toContainText('Nothing was changed');
  await expectStep(box, 4, 'Check what will be made');
  await expect(button(box, 'Build it')).toHaveCount(0);
  await expect(button(footer(box), 'Preview')).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, false]);
});

test('4, 6: the reference, its reason and the MCP or API line stand with Apply, and Apply waits for them', async ({ page }) => {
  await world(page, { writable: true, require_ref: true });
  const refs: (string | undefined)[] = [];
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (!b.dry) refs.push(r.request().headers()['x-change-ref']); return r.fulfill({ json: answer(b) }); });
  const box = await details(page, 'network');
  await check(box);
  const foot = footer(box);
  const apply = button(foot, 'Build it');
  await expect(foot.locator('[data-via]')).toHaveText('Through the Infoblox MCP');
  await expect(apply).toBeDisabled();
  await expect(foot.getByText('Add a change reference to apply.')).toBeVisible();
  const ref = foot.getByLabel('Change reference', { exact: true });
  await ref.fill('CHG 12'); await ref.blur();
  await expect(ref).toHaveAttribute('aria-invalid', 'true');
  await expect(apply).toBeDisabled();
  expect(refs).toEqual([]);
  // Both lines are read before the button that they are about.
  const button_ = (await apply.boundingBox())!;
  for (const line of [ref, foot.locator('[data-via]')]) { const b = (await line.boundingBox())!; expect(b.y + b.height).toBeLessThanOrEqual(button_.y); }
  await ref.fill('CHG0012345');
  await apply.click();
  await expectStep(box, 5, 'Built');
  expect(refs).toEqual(['CHG0012345']);
});

test('5: a change with no clear answer says to check first and is never sent again by itself', async ({ page }) => {
  await world(page);
  let live = 0;
  await page.route('**/api/desk/run', (r) => { const b = r.request().postDataJSON(); if (b.dry) return r.fulfill({ json: answer(b) }); live++; return r.abort(); });
  const box = await details(page, 'network');
  await check(box);
  await button(box, 'Build it').click();
  await expect(box.getByRole('alert')).toBeVisible();
  await page.waitForTimeout(500);
  expect(live).toBe(1);
  await expect(button(box, 'Build it')).toHaveCount(0);
  await expectStep(box, 4, 'Check what will be made');
});

test('8: a link to a later step stops at the first missing answer and checks nothing', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  for (const step of ['4', '5', '99']) {
    await page.goto('/#overview');
    await page.goto(`/#automate?job=network&step=${step}`);
    await expectStep(wizard(page), 2, 'Where');
    await expect(button(wizard(page), 'Next')).toBeDisabled();
  }
  expect(posts).toEqual([]);
});

test('9: a reload at the check step keeps the answers and makes a new check', async ({ page }) => {
  await world(page);
  const posts = await record(page, 'network');
  const box = await details(page, 'network');
  await check(box);
  await expect(button(box, 'Build it')).toBeEnabled();
  await page.reload();
  await expect(button(box, 'Build it')).toBeEnabled();
  expect(posts.map((p) => p.dry)).toEqual([true, true]);
  expect(posts[1]).toEqual(posts[0]);
});

test('12: the steps are named, only earlier ones open, and reading order is steps, question, footer', async ({ page }) => {
  await world(page);
  const box = await where(page, 'network');
  const steps = box.getByRole('list', { name: 'Steps', exact: true }).getByRole('button');
  await expect(steps).toHaveText(['1Job', '2Where', '3Details', '4Preview', '5Result']);
  await expect(steps.nth(1)).toHaveAccessibleName('2. Where, current step');
  for (const n of [1, 2, 3, 4]) await expect(steps.nth(n)).toBeDisabled();
  const order = await box.locator('.wizard').evaluate((el) => {
    const all = [...el.querySelectorAll('button:not(:disabled), input, select, a[href]')];
    return ['.wizard-side', '.wizard-question', '.wizard-nav'].map((part) => all.findIndex((c) => c.closest(part)));
  });
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order.every((n) => n >= 0)).toBe(true);
  await button(box, 'Back').focus();
  await page.keyboard.press('Tab');
  await expect(button(box, 'Next')).toBeFocused();
  await steps.nth(0).focus();
  await page.keyboard.press('Enter');
  await expectStep(wizard(page), 1, 'What do you want to do');
  await expect(button(wizard(page), 'Back')).toBeDisabled();
});

const SIZES = [[1440, 900], [1000, 900], [390, 844]] as const;
// Pictures for the reviewer: LOOK_08A_PICTURES=<folder>, LOOK_08A_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_08A_PICTURES;
const MOCKUP = process.env.LOOK_08A_MOCKUP;
if (PICTURES) mkdirSync(PICTURES, { recursive: true });
for (const theme of ['light', 'dark']) for (const [width, height] of SIZES) for (const [id, writable] of [['ip', false], ['branch', true]] as const) {
  test(`13: ${id} keeps Back and the next button in one place at ${width}px in ${theme}`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await world(page, { writable });
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await record(page, id);
    const spots: { back: number[]; next: number[] }[] = [];
    const look = async (step: number, last: string) => {
      const box = wizard(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const frame = (await box.locator('.wizard-split').boundingBox())!;
      const back = (await button(footer(box), step === 5 ? 'Start another' : 'Back').boundingBox())!;
      const next = (await footer(box).getByRole(step === 5 ? 'link' : 'button', { name: last, exact: true }).boundingBox())!;
      // Measured inside the box, because the page itself may be scrolled.
      spots.push({ back: [back.x - frame.x, back.y - frame.y].map(Math.round), next: [next.x + next.width - frame.x, next.y - frame.y].map(Math.round) });
      const steps = (await box.locator('.wizard-bar').boundingBox())!, question = (await box.locator('.wizard-question').boundingBox())!;
      if (width === 1440) expect(steps.x + steps.width).toBeLessThanOrEqual(question.x);
      else expect(steps.y + steps.height).toBeLessThanOrEqual(question.y);
      expect(question.y + question.height).toBeLessThanOrEqual(back.y);
      // On a computer the footer is on screen without scrolling the page.
      if (width > 390) expect(frame.y + frame.height + await page.evaluate(() => scrollY)).toBeLessThanOrEqual(height + 10);
      for (const n of await box.locator('.wizard-num').all()) await expect(n).toBeVisible();
      if (PICTURES) {
        await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, 0); });
        await page.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-app.png`, fullPage: true });
      }
    };
    await page.goto(`/#automate?job=${id}`);
    await expectStep(wizard(page), 1, 'What do you want to do');
    await look(1, 'Next');
    const box = await where(page, id);
    await look(2, 'Next');
    await nextStep(box, 3, 'Details');
    if (id === 'branch') {
      await pickOption(box.getByRole('combobox', { name: 'Site template' }), TEMPLATE);
      await box.getByRole('textbox', { name: 'Site name' }).fill('lakeside');
    } else await box.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('office-printer');
    await look(3, 'Next');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    await look(4, writable ? 'Build it' : OFF);
    if (writable) {
      await button(box, 'Build it').click();
      await expectStep(box, 5, 'Built');
      await look(5, 'Overview');
    }
    for (const spot of spots) expect(spot).toEqual(spots[0]);
    if (PICTURES && MOCKUP) {
      const mock = await context.newPage();
      await mock.setViewportSize({ width, height });
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const step of [1, 2, 3, 4, 5]) {
        await mock.goto(`http://mockup.test/?screen=wizard&job=${id === 'ip' ? 'ip' : 'site'}&step=${step}&mode=novice&theme=${theme}${writable ? '&access=write' : ''}`);
        await mock.screenshot({ path: `${PICTURES}/${id}-${step}-${width}-${theme}-mockup.png`, fullPage: true });
      }
      await mock.close();
    }
  });
}

test('13: at 200% zoom nothing covers the review, and touch targets stay 44px', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 720, height: 450 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    await world(page, { writable: true, require_ref: true });
    await record(page, 'network');
    const box = await details(page, 'network');
    await check(box);
    await expect(box.locator('[data-write-preview]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const question = box.locator('.wizard-question');
    expect(await question.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    const q = (await question.boundingBox())!, f = (await footer(box).boundingBox())!;
    expect(q.y + q.height).toBeLessThanOrEqual(f.y + 1);
    for (const name of ['Back', 'Build it']) expect((await button(footer(box), name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const step of await box.locator('.wizard-bar button').all()) {
      const b = (await step.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
    }
  } finally { await context.close(); }
});

for (const theme of ['light', 'dark']) test(`13: step and footer words pass 4.5:1 in ${theme}`, async ({ page }) => {
  await world(page, { writable: false });
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await record(page, 'network');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await details(page, 'network');
    await check(box);
    await expect(button(box, OFF)).toBeVisible();
    const low = await box.locator('.wizard').evaluate((root) => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = (c: number[]) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
      const behind = (el: Element | null): number[] => { while (el) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3] === 1) return c; el = el.parentElement; } return [255, 255, 255]; };
      return [...root.querySelectorAll<HTMLElement>('.wizard-num, .wizard-step-name, .wizard-count, .wizard-account, .wizard-fact span, .wizard-reason, .wizard-reason button, .wizard-back, .wizard-primary, .wizard-access p')]
        .filter((el) => el.offsetParent).flatMap((el) => {
          const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x);
          const ratio = (a + .05) / (b + .05);
          return ratio < 4.5 ? [`${el.className} "${el.textContent}" ${ratio.toFixed(2)}`] : [];
        });
    });
    expect(low).toEqual([]);
  }
});
