import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import type { Page } from '@playwright/test';

// All API requests are mocked. Run on the test server with E2E_SKIP_LIVE=1.
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const BEFORE = [{ type: 'custom_list', data: 'Office allow', action: 'action_allow' }, { type: 'named_feed', data: 'Base threats', action: 'action_block' }];
const AFTER = [{ type: 'custom_list', data: 'Bloxsmith protected names', action: 'action_block' }, ...BEFORE];
const WARNING = 'Blocking lookups does not stop a device registering the name again.';

async function world(page: Page, options: { applied?: boolean; stale?: boolean; failedRead?: boolean; readonly?: boolean; partial?: boolean } = {}) {
  await installBaselineWorld(page);
  // The shared fixtures deliberately let saved layouts reach the server. This
  // page needs none, so intercept that exception too.
  await page.route('**/api/views**', (r) => r.fulfill(json({ views: [] })));
  await page.route('**/api/vault/write-target', (r) => r.fulfill(json({ known: true, tenant: 'test', label: 'Lab', writable: !options.readonly })));
  const calls: { path: string; method: string; body: any }[] = [];
  let applied = !!options.applied;
  let planted = false;
  let demoApplied = false;
  const report = (demo: boolean) => ({
    ok: true, checked_at: '2026-12-04T14:00:00Z', own_domains: [demo ? 'person.bloxsmith-demo.test' : 'corp.example'],
    errors: demo ? [] : ['Branch records could not be read.'],
    tiles: { in_use: demo ? (planted && !demoApplied ? 1 : 0) : 1, open: demo ? (planted ? 0 : 1) : null, blocked: demo ? (demoApplied ? 1 : 0) : null, unchecked: demo ? 0 : 1 },
    listed_not_tested: !demo && applied ? 1 : 0,
    groups: [
      { key: 'rare', title: 'Almost never a real device', default: true, rows: [
        { name: demo ? 'wpad.person.bloxsmith-demo.test' : 'wpad.corp.example', label: 'wpad', zone: demo ? 'person.bloxsmith-demo.test' : 'corp.example', view: 'Office', holder: demo ? (planted ? 'Sample device, 192.0.2.7' : '') : 'LAPTOP-7, 192.0.2.7', state: demo ? (demoApplied ? 'blocked' : planted ? 'in_use' : 'open') : 'in_use', suggested: 'Block lookups', can_block: true, preticked: true },
        ...demo ? [] : [
          { name: 'isatap.corp.example', label: 'isatap', zone: 'corp.example', view: 'Office', holder: '', state: applied ? 'listed' : 'open', suggested: 'Block lookups', can_block: true, preticked: true },
          { name: 'wpad.branch.example', label: 'wpad', zone: 'branch.example', view: 'Branch', holder: '', state: 'unchecked', state_text: 'Could not check', suggested: 'Run check again', can_block: false, preticked: false },
        ],
      ] },
      { key: 'servers', title: 'Real servers often use these', default: false, rows: [
        { name: 'mail.corp.example', label: 'mail', zone: 'corp.example', view: 'Office', holder: 'Mail server', state: 'owned', suggested: 'Protect the real record', can_block: false, preticked: false },
      ] },
    ],
    policies: [{ id: 7, name: demo ? 'Sample policy' : 'Office', is_default: false }, { id: 8, name: 'Other policy', is_default: true }],
    applied: (demo ? demoApplied : applied) ? { at: '2026-12-04T14:01:00Z', policy: demo ? 'Sample policy' : 'Office', list: 'Bloxsmith protected names', names: [demo ? 'wpad.person.bloxsmith-demo.test' : 'isatap.corp.example'] } : null,
  });
  await page.route('**/api/protected-names**', (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const body = req.method() === 'GET' ? null : req.postDataJSON();
    calls.push({ path: url.pathname, method: req.method(), body });
    if (req.method() === 'GET') return r.fulfill(options.failedRead ? json({ error: 'Could not read records.' }, 403) : json(report(url.searchParams.get('demo') === '1')));
    if (url.pathname.endsWith('/preview')) return r.fulfill(json({ ok: true, fingerprint: 'preview-1', names: body.names, dropped: [{ name: 'proxy.external.example', why: 'Outside your own domains' }], list: { name: 'Bloxsmith protected names', new: true }, policy: { id: body.policy_id, name: body.demo ? 'Sample policy' : 'Office', before: BEFORE, after: AFTER }, warnings: [WARNING, 'This rule overrides Office allow.', 'corp.example is on an internal-domain bypass list.', 'A list entry may also block names beneath it.'] }));
    if (url.pathname.endsWith('/apply')) {
      if (options.stale) return r.fulfill(json({ ok: false, outcome: 'refused', error: 'The preview is out of date. Preview again.' }, 409));
      if (body.demo) demoApplied = true; else applied = true;
      return r.fulfill(options.partial
        ? json({ ok: false, outcome: 'partial', error: 'The list was made but the policy could not be saved.', test_lookup: 'not tested' }, 502)
        : json({ ok: true, outcome: 'verified', test_lookup: body.demo ? 'blocked' : 'not tested' }));
    }
    if (url.pathname.endsWith('/undo')) {
      if (body.dry) return r.fulfill(json({ ok: true, fingerprint: 'undo-1', changes: ['Remove the rule from Office.', 'Remove Bloxsmith protected names.'] }));
      if (body.demo) demoApplied = false; else applied = false;
      return r.fulfill(json({ ok: true, outcome: 'undone', changes: ['Rule removed.', 'List removed.'] }));
    }
    if (url.pathname.endsWith('/demo')) {
      planted = body.action === 'plant';
      if (body.action === 'reset') demoApplied = false;
      return r.fulfill(json({ ok: true }));
    }
    return r.abort('failed');
  });
  await page.goto('/#protected-names');
  await expect(page.locator('.pn-screen h1')).toHaveText('Protected names');
  if (!options.failedRead) await expect(page.locator('.pn-groups')).toBeVisible();
  return calls;
}

async function preview(page: Page) {
  await page.getByRole('combobox', { name: 'Policy', exact: true }).selectOption('7');
  await page.getByRole('button', { name: /^Preview \d+ changes$/ }).click();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
}

test('check 34: download and print show found, changed, still open and unreadable names; no NIOS control', async ({ page }) => {
  const calls = await world(page, { applied: true });
  const root = page.locator('.pn-page');
  await expect(root.getByRole('button', { name: /NIOS/i })).toHaveCount(0);
  await expect(root.getByRole('combobox', { name: 'Policy', exact: true })).toHaveValue('');
  await expect(root.locator('[data-tile="open"]')).toContainText('Could not check');
  await expect(root.locator('[data-tile="blocked"]')).toContainText('Not tested');
  await expect(root.getByRole('row').filter({ hasText: 'wpad.branch.example' }).first()).toContainText('Could not check');
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  const downloading = page.waitForEvent('download');
  await root.getByRole('button', { name: 'Download list' }).click();
  const download = await downloading;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('"Found","Who has it","State","Suggested action","Changed","Still open"');
  expect(csv).toMatch(/wpad.branch.example.*Could not check/);
  expect(csv).toMatch(/isatap.corp.example.*List recorded for policy Office; not tested/);
  await page.evaluate(() => { (window as any).__printed = 0; window.print = () => { (window as any).__printed++; }; });
  await root.getByRole('button', { name: 'Print report' }).click();
  expect(await page.evaluate(() => (window as any).__printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  const print = page.locator('.pn-print');
  await expect(print).toBeVisible();
  for (const name of ['Found', 'Changed', 'Still open']) await expect(print.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(print).toContainText('Could not check');
  await expect(print).toContainText('isatap.corp.example');
  await expect(print).toContainText('not tested');
  await expect(root.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
});

test('checks 20 and 34: preview shows warnings and both rule orders; apply reads back and undo has its own preview', async ({ page }) => {
  const calls = await world(page);
  await preview(page);
  const panel = page.getByRole('region', { name: 'Preview changes' });
  await expect(panel).toContainText(WARNING);
  await expect(panel).toContainText('overrides Office allow');
  await expect(panel).toContainText('internal-domain bypass');
  await expect(panel).toContainText('not blocked');
  await expect(panel.getByRole('list', { name: 'Rules before' }).getByRole('listitem')).toHaveText(['Office allow: allow', 'Base threats: block']);
  await expect(panel.getByRole('list', { name: 'Rules after' }).getByRole('listitem')).toHaveText(['Bloxsmith protected names: block', 'Office allow: allow', 'Base threats: block']);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Settings read back and match.' })).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/apply'))?.body).toEqual({ demo: false, names: ['wpad.corp.example', 'isatap.corp.example'], policy_id: 7, fingerprint: 'preview-1' });
  await expect.poll(() => calls.at(-1)?.method).toBe('GET');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Preview undo' })).toContainText('Remove the rule from Office.');
  expect(calls.at(-1)?.body).toEqual({ demo: false, dry: true, fingerprint: '' });
  await page.getByRole('button', { name: 'Undo these changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  expect(calls.filter((c) => c.path.endsWith('/undo')).at(-1)?.body).toEqual({ demo: false, dry: false, fingerprint: 'undo-1' });
});

test('checks 13–16 (page): editing a selection removes the preview; a stale reply never looks applied', async ({ page }) => {
  const calls = await world(page, { stale: true });
  await preview(page);
  await page.getByRole('checkbox', { name: 'Select isatap.corp.example in Office', exact: true }).uncheck();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  await preview(page);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The preview is out of date.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  expect(calls.filter((c) => c.path.endsWith('/apply'))).toHaveLength(1);
});

test('check 23 (page): a partial apply says what happened and keeps Undo available', async ({ page }) => {
  await world(page, { partial: true });
  await preview(page);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The list was made but the policy could not be saved.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await expect(page.getByText('Settings read back and match.', { exact: true })).toHaveCount(0);
});

test('checks 31–33 (page): demo plants, checks, previews, applies, proves and cleans only through the sample API', async ({ page }) => {
  const calls = await world(page);
  await page.getByRole('checkbox', { name: 'Use sample data' }).check();
  await page.getByRole('button', { name: 'Plant a rogue device' }).click();
  await expect(page.locator('.pn-groups')).toContainText('Sample device, 192.0.2.7');
  await page.getByRole('button', { name: 'Run the check', exact: true }).click();
  await expect(page.locator('[data-tile="in_use"]')).toContainText('1');
  await page.getByRole('combobox', { name: 'Policy', exact: true }).selectOption('7');
  await page.getByRole('button', { name: 'Block it', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sample lookup: blocked.' })).toBeVisible();
  await page.getByRole('button', { name: 'Prove it', exact: true }).click();
  await expect(page.locator('[data-tile="blocked"]')).toContainText('1');
  await page.getByRole('button', { name: 'Clean up', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sample objects removed.' })).toBeVisible();
  await expect(page.locator('.pn-groups')).not.toContainText('Sample device, 192.0.2.7');
  const writes = calls.filter((c) => c.method === 'POST');
  expect(writes.map((c) => c.path)).toEqual(['/api/protected-names/demo', '/api/protected-names/preview', '/api/protected-names/apply', '/api/protected-names/demo']);
  expect(writes[0].body).toEqual({ action: 'plant' });
  expect(writes[1].body.demo).toBe(true);
  expect(writes[2].body.demo).toBe(true);
  expect(writes[3].body).toEqual({ action: 'reset' });
});

test('check 24 (page): a read-only account can preview but cannot apply or undo', async ({ page }) => {
  await world(page, { readonly: true, applied: true });
  await page.getByRole('combobox', { name: 'Policy', exact: true }).selectOption('7');
  await page.getByRole('button', { name: /^Preview \d+ changes$/ }).click();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('checks 2 and 34 (page): a failed report never renders zero findings or enables writes and exports', async ({ page }) => {
  const calls = await world(page, { failedRead: true });
  await expect(page.getByRole('alert').filter({ hasText: 'Could not check.' })).toBeVisible();
  await expect(page.locator('[data-tile="open"]')).toContainText('Could not check');
  await expect(page.getByRole('button', { name: 'Download list' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print report' })).toBeDisabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.pn-print')).toContainText('Could not check. No current findings are available.');
  await expect(page.locator('.pn-print')).not.toContainText('No open findings');
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

for (const width of [1280, 390]) {
  test(`check 35 support: page fits ${width}px and keeps preview beside or below the tables`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await world(page);
    await preview(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const groups = await page.locator('.pn-groups').boundingBox();
    const panel = await page.getByRole('region', { name: 'Preview changes' }).boundingBox();
    if (width > 800) expect(panel!.x).toBeGreaterThan(groups!.x + groups!.width);
    else {
      expect(panel!.y).toBeGreaterThan(groups!.y);
      const firstTile = await page.locator('[data-tile="in_use"]').boundingBox();
      const nextTile = await page.locator('[data-tile="open"]').boundingBox();
      expect(nextTile!.y).toBeGreaterThan(firstTile!.y);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`protected-names-${width}.png`), fullPage: true });
  });
}
