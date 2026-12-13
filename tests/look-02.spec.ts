import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { pickOption } from './pick-option';

// New look, step 2: Undo shows only work Bloxsmith recorded. Deleting anything
// else has its own place, #made?other=1. Every call is faked and every name is
// made up; nothing reaches Infoblox.

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const HERE = 'tenant-a/-';
const PRINTER = { id: 'dns/record/r9', label: 'printer.example.com' };
const CAMERA = { id: 'dns/record/r10', label: 'camera.example.com' };
const SPACE = { id: 'ipam/ip_space/sp1', label: 'lab-space' };
const BLOCKS = [{ id: 'ipam/address_block/b1', label: '10.241.0.0/16' }, { id: 'ipam/address_block/b2', label: '10.242.0.0/16' }];
const RUNS = { tenant: HERE, runs: [{ id: 'j1', title: 'Network branch-one', created: '2026-12-07T12:00:00Z', tenant: HERE, status: 'built',
  objects: [{ kind: 'subnet', id: 's/1', label: '10.251.0.0/24', state: 'created' }] }] };

type World = { finds: string[]; checks: any[]; deletes: any[]; alive: Set<string>; hold: Record<string, Promise<void>>; holdFind: Promise<void> | null };

async function world(page: Page, { groups = { product: true, health: true, demo: true }, writable = true, runs = RUNS as unknown } = {}): Promise<World> {
  const w: World = { finds: [], checks: [], deletes: [], alive: new Set([PRINTER, CAMERA, SPACE, ...BLOCKS].map((x) => x.id)), hold: {}, holdFind: null };
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => r.fulfill(json({ exists: true, ready: true, unlocked: true, vaultMode: true, active: 'a', tenants: [{ id: 'a', label: 'Example' }], groups })));
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: HERE, label: 'Example', writable })));
  await page.route('**/api/desk/runs*', (r) => r.fulfill(json(runs)));
  await page.route('**/api/made/find*', async (r) => {
    const url = new URL(r.request().url());
    w.finds.push(url.search);
    const results = url.searchParams.get('kind') === 'ip_space' ? [SPACE] : [PRINTER, CAMERA];
    if (w.holdFind) await w.holdFind;
    await r.fulfill(json({ ok: true, results })).catch(() => {});
  });
  await page.route('**/api/made/delete', async (r) => {
    const b = r.request().postDataJSON();
    const label = [PRINTER, CAMERA, SPACE, ...BLOCKS].find((x) => x.id === b.id)!.label;
    const inside = b.id === SPACE.id ? BLOCKS.filter((x) => w.alive.has(x.id)).map((x) => ({ kind: 'address_block', made: false, ...x })) : [];
    const said = { kind: b.kind, id: b.id, label, made: false, changed: false, gone: !w.alive.has(b.id), blocked: inside.length ? 'This IP space still holds address blocks.' : '', inside, more: 0, unlisted: 0 };
    if (b.dry) {
      w.checks.push(b);
      if (w.hold[b.id]) await w.hold[b.id];
      return r.fulfill(json({ ok: true, dry_run: true, confirm: `code-${b.id}`, ...said })).catch(() => {});
    }
    w.deletes.push(b);
    w.alive.delete(b.id);
    // The real server names the item it deleted (go/internal/server/made.go).
    return r.fulfill(json({ ...said, ok: true }));
  });
  return w;
}

const finder = (page: Page) => page.locator('[data-panel-id="made-find"]');
const history = (page: Page) => page.locator('[data-panel-id="made-all"]');
const row = (page: Page, id: string) => page.locator(`[data-delete-check="${id}"]`);
const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const other = (page: Page) => page.getByRole('link', { name: 'Delete another item', exact: true });

async function find(page: Page, text = 'example') {
  await page.getByRole('textbox', { name: 'Name or address' }).fill(text);
  await page.getByRole('button', { name: 'Find item' }).click();
  await expect(page.locator('[data-found] > li').first()).toBeVisible();
}

for (const [name, runs] of [['recorded work', RUNS], ['nothing recorded', { tenant: HERE, runs: [] }]] as const) {
  test(`Undo with ${name} has no finder, asks for nothing to find, and links to it`, async ({ page }) => {
    const w = await world(page, { runs });
    await page.goto('/#made');
    await expect(title(page, 'Undo and history')).toBeVisible();
    await expect(history(page)).toContainText(runs.runs.length ? '10.251.0.0/24' : 'Nothing made with Bloxsmith yet.');
    await expect(finder(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Find item' })).toHaveCount(0);
    await other(page).click();
    await expect(page).toHaveURL(/#made\?other=1$/);
    await expect(title(page, 'Delete another item')).toBeFocused();
    await expect(finder(page)).toBeVisible();
    await expect(history(page)).toHaveCount(0);
    expect(w.finds).toEqual([]);
  });
}

test('other address fields survive, and Back, Forward and reload show the right view with no old confirmation', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made?from=mail');
  await history(page).getByRole('button', { name: 'Remove', exact: true }).first().waitFor();
  await other(page).click();
  await expect(page).toHaveURL(/#made\?from=mail&other=1$/);
  await find(page);
  await row(page, PRINTER.id).getByRole('button', { name: /^Delete/ }).click();
  await expect(row(page, PRINTER.id)).toContainText('Not made by Bloxsmith. Are you sure?');
  await page.getByRole('link', { name: 'Back to Undo and history' }).click();
  await expect(page).toHaveURL(/#made\?from=mail$/);
  await expect(history(page)).toBeVisible();
  await expect(finder(page)).toHaveCount(0);
  await page.goBack();
  await expect(finder(page)).toBeVisible();
  await expect(history(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  await page.goForward();
  await expect(history(page)).toBeVisible();
  await expect(finder(page)).toHaveCount(0);
  await page.goBack();
  await page.reload();
  await expect(title(page, 'Delete another item')).toBeVisible();
  await expect(finder(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  expect(w.finds).toHaveLength(1);
  expect(w.deletes).toEqual([]);
});

for (const width of [1440, 390]) {
  test(`${width}px: Automate reaches the finder from its first form and from its job list`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page);
    await page.goto('/#automate');
    await other(page).click();
    await expect(finder(page)).toBeVisible();
    await page.goto('/#automate?job=records');
    const jobs = page.getByRole('navigation', { name: 'Automate jobs' });
    if (width === 390) await page.getByRole('button', { name: 'Pick another job' }).click();
    await expect(jobs.getByRole('link', { name: 'Made with Bloxsmith' })).toBeVisible();
    await expect(other(page)).toHaveCount(1);
    await jobs.getByRole('link', { name: 'Delete another item', exact: true }).click();
    await expect(page).toHaveURL(/#made\?other=1$/);
    await expect(finder(page)).toBeVisible();
  });
}

test('with Product off the links are gone, the address says how to turn it on, and demo work can still be removed', async ({ page }) => {
  const item = { id: 'dns/record/d1', kind: 'dns_record', label: 'app.demo.example', state: 'created' };
  const w = await world(page, { groups: { product: false, health: false, demo: true },
    runs: { tenant: HERE, demo: {}, older_demos: [], runs: [{ id: 'r-1', job: 'demo', title: 'Demo for Example', tenant: HERE, created: '2026-12-01T00:00:00Z', status: 'built', objects: [item] }] } });
  const removes: unknown[] = [];
  await page.route('**/api/desk/remove', (r) => {
    const b = r.request().postDataJSON();
    removes.push(b);
    return r.fulfill(json(b.dry ? { dry_run: true, would_remove: [{ id: item.id, label: item.label, exists: true }] } : { ok: true }));
  });
  await page.goto('/#made?other=1');
  await expect(page.locator('main [data-group-off]')).toHaveText('This page is switched off. Turn on Product in Settings.');
  await expect(finder(page)).toHaveCount(0);
  await page.goto('/#automate');
  const made = page.locator('[data-recent-changes]');
  await page.mouse.wheel(0, 4000);
  await expect(made).toContainText('Demo for Example');
  await expect(other(page)).toHaveCount(0);
  await made.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(made.locator('[data-remove-plan]')).toContainText(item.label);
  await made.locator('[data-remove-plan]').getByRole('button').first().click();
  await expect.poll(() => removes).toEqual([{ run: 'r-1', dry: true }, expect.objectContaining({ run: 'r-1', dry: false })]);
  expect(w.finds).toEqual([]);
});

test('Cancel sends nothing, and confirming sends one delete for the checked item', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made?other=1');
  await find(page, '  example ');
  expect(w.finds).toEqual(['?kind=dns_record&q=example']);
  const printer = row(page, PRINTER.id);
  await printer.getByRole('button', { name: /^Delete/ }).press('Enter');
  await expect(printer).toContainText('Not made by Bloxsmith. Are you sure?');
  // A second Enter straight after the check opens must not delete.
  await page.keyboard.press('Enter');
  expect(w.deletes).toEqual([]);
  await printer.getByRole('button', { name: 'Cancel' }).click();
  await expect(printer.getByRole('button', { name: 'Delete it' })).toHaveCount(0);
  expect(w.deletes).toEqual([]);
  await printer.getByRole('button', { name: /^Delete/ }).click();
  await printer.getByRole('button', { name: 'Delete it' }).dblclick();
  await expect(printer).toHaveCount(0);
  await expect(row(page, CAMERA.id)).toBeVisible();
  const check = { kind: 'dns_record', id: PRINTER.id, dry: true };
  expect(w.checks).toEqual([check, check]);
  expect(w.deletes).toEqual([{ kind: 'dns_record', id: PRINTER.id, dry: false, confirm: `code-${PRINTER.id}` }]);
});

test('a late check for an earlier item arms nothing', async ({ page }) => {
  const w = await world(page);
  let release = () => {};
  w.hold[PRINTER.id] = new Promise((r) => { release = r; });
  await page.goto('/#made?other=1');
  await find(page);
  await row(page, PRINTER.id).getByRole('button', { name: /^Delete/ }).click();
  await expect.poll(() => w.checks.length).toBe(1);
  await row(page, CAMERA.id).getByRole('button', { name: /^Delete/ }).click();
  await expect(row(page, CAMERA.id).getByRole('button', { name: 'Delete it' })).toBeVisible();
  const late = page.waitForResponse((r) => r.url().includes('/api/made/delete') && r.request().postDataJSON().id === PRINTER.id);
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(page.getByRole('button', { name: 'Delete it' })).toHaveCount(1);
  await expect(row(page, PRINTER.id).getByRole('button', { name: /^Delete/ })).toBeEnabled();
  expect(w.deletes).toEqual([]);
});

test('a late search for an earlier kind, or another account, lists nothing', async ({ page }) => {
  const w = await world(page);
  let release = () => {};
  w.holdFind = new Promise((r) => { release = r; });
  await page.goto('/#made?other=1');
  await page.getByRole('textbox', { name: 'Name or address' }).fill('example');
  await page.getByRole('button', { name: 'Find item' }).click();
  await expect.poll(() => w.finds.length).toBe(1);
  await pickOption(page.getByRole('combobox', { name: 'What' }), 'ip_space');
  const late = page.waitForResponse((r) => r.url().includes('/api/made/find'));
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(page.locator('[data-found]')).toHaveCount(0);
  w.holdFind = null;
  await find(page, 'lab');
  expect(w.finds.at(-1)).toBe('?kind=ip_space&q=lab');
  await row(page, SPACE.id).getByRole('button', { name: /^Delete/ }).click();
  await expect(page.locator('[data-delete-open]')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')));
  await expect(page.locator('[data-found]')).toHaveCount(0);
});

test('deleting one thing inside keeps its container listed until the container itself is deleted', async ({ page }) => {
  const w = await world(page);
  await page.goto('/#made?other=1');
  await pickOption(page.getByRole('combobox', { name: 'What' }), 'ip_space');
  await find(page, 'lab');
  const space = row(page, SPACE.id);
  await space.getByRole('button', { name: /^Delete/ }).click();
  for (const b of BLOCKS) {
    await row(page, b.id).getByRole('button', { name: /^Delete/ }).click();
    await row(page, b.id).getByRole('button', { name: 'Delete it' }).click();
    await expect(row(page, b.id)).toHaveCount(0);
    await expect(space).toContainText('lab-space');
  }
  await space.getByRole('button', { name: 'Delete it' }).click();
  await expect(space).toHaveCount(0);
  expect(w.deletes.map((d) => d.id)).toEqual([...BLOCKS.map((b) => b.id), SPACE.id]);
});

test('on a look-only account the check runs and only the final Delete is off', async ({ page }) => {
  await world(page, { writable: false });
  await page.goto('/#made?other=1');
  await expect(page.locator('[data-read-only-note]')).toContainText('Example is read-only.');
  await find(page);
  await row(page, PRINTER.id).getByRole('button', { name: /^Delete/ }).click();
  await expect(row(page, PRINTER.id).getByRole('button', { name: 'Delete it' })).toBeDisabled();
});

// Pictures, only when asked: LOOK_SHOTS=<folder>/before or /after. The sizes
// are checked for sideways scroll on every run.
for (const width of [1440, 1000, 390]) for (const theme of ['light', 'dark']) {
  test(`${width}px ${theme}: both views fit with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await world(page);
    const shoot = async (name: string) => {
      if (process.env.LOOK_SHOTS) await page.screenshot({ path: path.join(process.env.LOOK_SHOTS, `${name}-${width}-${theme}.png`), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    };
    await page.goto('/#made');
    await expect(history(page)).toContainText('10.251.0.0/24');
    await shoot('undo');
    await page.goto('/#automate?job=records');
    await expect(page.locator('[data-automate-job="records"]')).toBeVisible();
    if (width === 390) await page.getByRole('button', { name: 'Pick another job' }).click();
    await shoot('automate-list');
    await page.goto('/#automate?job=ip');
    await expect(page.locator('[data-automate-job="ip"]').first()).toBeVisible();
    await page.waitForTimeout(800);
    await shoot('automate');
    await page.goto('/#made?other=1');
    await find(page);
    await row(page, PRINTER.id).getByRole('button', { name: /^Delete/ }).click();
    await expect(row(page, PRINTER.id)).toContainText('Are you sure?');
    await shoot('finder');
    await expect(history(page)).toHaveCount(0);
  });
}
