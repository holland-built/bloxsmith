import { mkdirSync, readFileSync } from 'node:fs';
import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { checkWizard, expectStep, goToWizardStep, wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

// New look, step 10b: the long website list on #lists. The numbers in the
// names are the checks in mockups/new-look/checks-10b.md. Made-up data only.
const ACCOUNT = 't/-';
const POLICIES = [{ id: 7, name: 'Office', rules: [
  { type: 'named_feed', data: 'Base', action: 'action_block' },
  { type: 'custom_list', data: 'vip', action: 'action_redirect', redirect_name: 'notice-page' },
] }];
type Body = Record<string, any>;
type Answer = { status?: number; json: unknown };

const planFor = (b: Body, more: Body = {}) => ({
  ok: true, dry_run: true, fingerprint: 'fp-1', account: ACCOUNT,
  list: { name: b.list.name ?? 'vip', new: !b.list.id, will_add: b.domains.length, already_there: 0, already_sites: null, used_by: [], also_used_by: null, ...more.list },
  policy: { id: 7, name: 'Office', adds_rule: true, existing_rule: 0, after: [
    ...POLICIES[0].rules.slice(0, b.position), { type: 'custom_list', data: b.list.name ?? 'vip', action: b.action, ...(b.redirect_name ? { redirect_name: b.redirect_name } : {}) }, ...POLICIES[0].rules.slice(b.position),
  ], ...more.policy },
  sample: b.domains.slice(0, 50), ...more.top,
});

async function world(page: Page, opts: { target?: object; plan?: (b: Body) => Body; run?: (b: Body, n: number) => Answer | Promise<Answer>; never?: string[]; proposals?: unknown[] } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable: true, ...opts.target } }));
  await page.route('**/api/lists/targets', (r) => r.fulfill({ json: { ok: true, lists: [{ id: 5, name: 'vip', item_count: 3, policies: ['Office'] }], policies: POLICIES, redirects: ['notice-page'] } }));
  await page.route('**/api/lists/never-add', (r) => r.fulfill({ json: { ok: true, sites: opts.never ?? [], tenant: ACCOUNT } }));
  await page.route('**/api/lists/items*', (r) => r.fulfill({ json: { ok: true, id: 5, name: 'vip', items: ['a.example'], policies: ['Office'] } }));
  await page.route('**/api/lists/proposals', (r) => r.fulfill({ json: { ok: true, proposals: opts.proposals ?? [] } }));
  const sent: Body[] = [], refs: (string | undefined)[] = [];
  await page.route('**/api/lists/apply', async (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    refs.push(r.request().headers()['x-change-ref']);
    if (b.dry) return r.fulfill({ json: planFor(b, opts.plan?.(b)) });
    const a = await opts.run?.(b, sent.filter((x) => !x.dry).length);
    return r.fulfill(a ?? { json: { ...planFor(b), dry_run: undefined, outcome: 'verified', steps: { list: { added: b.domains.length }, policy: { position: b.position + 1 } } } });
  });
  return { sent, refs, live: () => sent.filter((b) => !b.dry) };
}
const pasteBox = (page: Page) => page.getByRole('textbox', { name: 'One website per line, or separated by commas' });
const apply = (page: Page) => wizard(page).getByRole('button', { name: /^Make (this change|these \d+ changes)$/ });
const foot = (page: Page, name: string) => wizard(page).locator('.wizard-nav').getByRole('button', { name, exact: true });
/** Walks to the review with the visible controls. `list` is an existing list's id. */
async function fill(page: Page, sites: string, { list = '', action = '', page: to = '', position = '' } = {}) {
  await page.goto('/#lists');
  await pasteBox(page).fill(sites);
  await goToWizardStep(page, 2);
  if (list) {
    await page.getByRole('radio', { name: 'Add to a list I have' }).check();
    await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), list);
  } else await page.getByRole('textbox', { name: 'New list name' }).fill('picked');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  if (action) await pickOption(page.getByRole('combobox', { name: 'What the policy does with these websites' }), action);
  if (to) await pickOption(page.getByRole('combobox', { name: 'Block page' }), to);
  if (position) await pickOption(page.getByRole('combobox', { name: /Where the rule goes/ }), position);
}
async function review(page: Page, sites: string, opts = {}) {
  await fill(page, sites, opts);
  await checkWizard(page);
  await expect(page.locator('[data-write-preview]')).toBeVisible();
}

test('1, 7: each action previews without a write, then sends the same request once', async ({ page }) => {
  const { sent } = await world(page);
  for (const [action, label] of [
    ['action_block', 'Block'], ['action_allow', 'Allow'], ['action_log', 'Log only'],
    ['action_redirect', 'Redirect'], ['action_block_nolog', 'Block without logging'], ['action_redirect_nolog', 'Redirect without logging'],
  ]) await test.step(label, async () => {
    sent.length = 0;
    const to = action.startsWith('action_redirect') ? 'notice-page' : '';
    await review(page, 'one.example\ntwo.example', { action, page: to, position: '1' });
    const want = { domains: ['one.example', 'two.example'], list: { name: 'picked' }, policy_id: 7, action, ...(to ? { redirect_name: to } : {}), position: 1, risky_ok: [], unchecked_ok: false };
    expect(sent).toEqual([{ ...want, dry: true }]);
    // The policy's own rules stand in their order around the new one.
    await expect(page.locator('ol').filter({ hasText: '(new)' }).locator('li')).toHaveText(['Base (named feed), Block', `picked, ${label}${to ? ' to notice-page' : ''} (new)`, 'vip, Redirect to notice-page']);
    await apply(page).dblclick();
    await expectStep(wizard(page), 5, 'Done');
    expect(sent).toEqual([{ ...want, dry: true }, { ...want, dry: false, fingerprint: 'fp-1', account: ACCOUNT }]);
    // The next action starts on a page opened afresh.
    await page.goto('about:blank');
  });
});

test('2: the review says who else the list reaches, that only this policy does, or that it is not known', async ({ page }) => {
  let list: Body = { used_by: null };
  await world(page, { plan: () => ({ list }) });
  await review(page, 'one.example', { list: '5' });
  const box = page.locator('[data-write-preview]');
  await expect(box).toContainText('Which policies: not known. Infoblox did not say which policies use vip');
  for (const [next, words] of [
    [{ used_by: ['Office', 'Lab'], also_used_by: ['Lab'] }, 'vip is also used by Lab. The new websites take effect there too.'],
    [{ used_by: ['Office'] }, 'Only Office uses vip.'],
    [{ used_by: [] }, 'No policy uses vip yet.'],
  ] as [Body, string][]) {
    list = next;
    await foot(page, 'Back').click();
    await checkWizard(page);
    await expect(box).toContainText(words);
    await expect(box).not.toContainText('not known');
  }
});

test('3: risky and unchecked sites start unticked, stay out, and their counts stay on screen when ticked', async ({ page }) => {
  const { sent } = await world(page, { plan: (b) => ({ top: { threats: { checked: 3, unchecked: 2, reason: 'no answer', left_out: 3, risky: [{ domain: 'bad.example', class: 'Scam', level: 90, added: b.risky_ok.includes('bad.example') }] } } }) });
  await review(page, 'bad.example one.example two.example');
  const threats = page.getByRole('group', { name: 'Threat check' });
  const ticks = threats.getByRole('checkbox');
  await expect(ticks).toHaveCount(2);
  for (const t of await ticks.all()) await expect(t).not.toBeChecked();
  expect(sent[0]).toMatchObject({ risky_ok: [], unchecked_ok: false });
  await ticks.first().check();
  await expect(apply(page)).toHaveCount(0);
  for (const words of ["1 website is on Infoblox's threat lists", '2 websites could not be checked']) await expect(threats).toContainText(words);
  await checkWizard(page);
  await expect(apply(page)).toBeVisible();
  for (const words of ["1 website is on Infoblox's threat lists", '2 websites could not be checked']) await expect(threats).toContainText(words);
  expect(sent[1]).toMatchObject({ dry: true, risky_ok: ['bad.example'], unchecked_ok: false });
});

test('4: repeats, bad lines, never-add sites and sites already there are counted and open to their names', async ({ page }) => {
  await world(page, { never: ['keep.example'], plan: () => ({ list: { will_add: 1, already_there: 1, already_sites: ['one.example'], used_by: ['Office'] }, top: { never_add_left_out: 1 } }) });
  await page.goto('/#lists');
  await pasteBox(page).fill('one.example\nONE.example\ntwo.example\nnot-a-site\nwww.keep.example');
  const counted = page.locator('[data-counted]');
  await expect(counted.locator('summary')).toHaveText([
    '1 line is not a website and will be left out: not-a-site', '1 repeat counted once: one.example', '1 website on the never-add list will be left out: www.keep.example',
  ]);
  for (const row of await counted.all()) {
    await expect(row.locator('p')).toBeHidden();
    await row.locator('summary').click();
    await expect(row.locator('p')).toBeVisible();
  }
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).check();
  await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), '5');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  const box = page.locator('[data-write-preview]');
  await box.getByText('1 website already in vip').click();
  await expect(box.locator('[data-counted] p', { hasText: /^one\.example$/ })).toBeVisible();
  await box.getByText('1 website on the never-add list is left out.').click();
  await expect(box.locator('[data-counted] p', { hasText: /^www\.keep\.example$/ })).toBeVisible();
});

test('5: look-only previews and cannot apply; a refusal keeps its reason and claims nothing', async ({ page }) => {
  let writable = false;
  const { live } = await world(page, { run: () => ({ status: 502, json: { ok: false, outcome: 'refused', refused: true, error: 'Infoblox refused the new list (HTTP 403). Nothing was changed' } }) });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Baseline Tenant', writable } }));
  await review(page, 'one.example');
  await expect(foot(page, 'Preview only, changes are off')).toBeDisabled();
  await expect(apply(page)).toHaveCount(0);
  writable = true;
  await page.evaluate(() => window.dispatchEvent(new Event('bx:write-target')));
  await foot(page, 'Preview').click();
  await apply(page).click();
  await expect(wizard(page)).toContainText('Infoblox refused the new list (HTTP 403). Nothing was changed');
  await expect(page.locator('[data-partial]')).toHaveCount(0);
  await expectStep(wizard(page), 4, 'Check');
  expect(live()).toHaveLength(1);
});

test('5: a change reference is asked for beside the button and sent', async ({ page }) => {
  const { refs, live } = await world(page, { target: { require_ref: true } });
  await review(page, 'one.example');
  await expect(apply(page)).toBeDisabled();
  await wizard(page).getByLabel('Change reference', { exact: true }).fill('CHG0012345');
  await apply(page).click();
  await expectStep(wizard(page), 5, 'Done');
  expect(live()).toHaveLength(1);
  expect(refs.at(-1)).toBe('CHG0012345');
});

test('6: it starts with paste, the other ways in are one click away, and no top list is preset', async ({ page }) => {
  await world(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (/inforank|busiest/.test(r.url())) asked.push(r.url()); });
  await page.route('**/api/lists/inforank*', (r) => r.fulfill({ json: { ok: true, date: '2026-12-01', domains: ['popular.example', 'both.example'] } }));
  await page.route('**/api/lists/busiest*', (r) => r.fulfill({ json: { ok: true, domains: ['both.example', 'office.example'], days: 7 } }));
  await page.goto('/#lists');
  await expect(page.getByRole('radio', { name: 'Paste them in' })).toBeChecked();
  await expect(pasteBox(page)).toBeVisible();
  await expect(page.locator('input[name="sl-source"]')).toHaveCount(3);
  // The step's title says it once; the choices keep the name for a screen reader.
  await expect(wizard(page).getByText('Where the websites come from', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Where the websites come from' }).getByRole('radio')).toHaveCount(3);
  await page.getByRole('radio', { name: 'A CSV file' }).click();
  await expect(page.getByLabel('CSV file: one website per row, in the first column')).toBeVisible();
  expect(asked).toEqual([]);
  await page.getByRole('radio', { name: /^Top websites/ }).click();
  await page.getByRole('button', { name: 'Get both lists' }).click();
  const which = page.getByRole('combobox', { name: /Which of the top/ });
  await expect(which).toHaveValue('');
  await expect(foot(page, 'Next')).toBeDisabled();
  await expect(wizard(page)).toContainText('pick which of the top websites go in');
  await pickOption(which, 'both');
  await expect(page.getByText('1 website ready.')).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(/\bsites?\b/i);
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).click();
  await expect(page.getByRole('combobox', { name: 'List', exact: true })).toBeVisible();
});

const SITES = ['one.example', 'two.example', 'three.example'];
const stopped = (more: Body, list: Body, name = 'picked'): Answer => ({ status: 502, json: {
  ok: false, outcome: 'partial', to_add: SITES, list: { name, new: true, id: 42, will_add: 3 }, policy: { name: 'Office', adds_rule: true }, steps: { list }, ...more,
} });

test('8: a run Infoblox stopped lists what landed and what did not, and the next one sends only to the list it made', async ({ page }) => {
  const error = 'Infoblox stopped taking domains (HTTP 403) after about 1 of 3. The policy was not changed. Preview again to add the rest';
  const { sent, live } = await world(page, {
    run: (_b, n) => (n === 1 ? stopped({ refused: true, error }, { ok: false, status: 403, added_before_failure: 1 }) : undefined as never),
    plan: (b) => (b.list.id ? { list: { name: 'picked', will_add: 2, already_there: 1, already_sites: ['one.example'], used_by: [] } } : {}),
  });
  await review(page, SITES.join('\n'));
  await apply(page).click();
  const done = page.locator('[data-partial]');
  await expect(wizard(page)).toContainText(error);
  await expect(done.locator('summary')).toHaveText(['Added to picked: 1 website', 'Not added: 2 websites']);
  await done.getByText('Not added: 2 websites').click();
  await expect(done.getByText('two.example, three.example')).toBeVisible();
  await expect(done).toContainText('The rule was not added to Office.');
  expect(live()).toHaveLength(1);
  await foot(page, 'Preview').click();
  await expect(page.locator('[data-write-line="list"]')).toContainText('Add 2 websites to picked');
  expect(sent.at(-1)).toMatchObject({ dry: true, list: { id: 42 } });
  await apply(page).click();
  await expectStep(wizard(page), 5, 'Done');
  expect(live().map((b) => b.list)).toEqual([{ name: 'picked' }, { id: 42 }]);
});

test('8: a run that got no clear answer calls the rest not confirmed, and a rule that failed is named', async ({ page }) => {
  let answer = stopped({ error: 'Infoblox stopped taking domains (no answer) after about 1 of 3.' }, { ok: false, status: 0, added_before_failure: 1 });
  await world(page, { run: () => answer });
  await review(page, SITES.join('\n'));
  await apply(page).click();
  const done = page.locator('[data-partial]');
  await expect(done.locator('summary')).toHaveText(['Added to picked: 1 website', 'Not confirmed: 2 websites']);
  await expect(done).not.toContainText('Not added');
  answer = stopped({ outcome: 'unknown', error: 'the list is done, but the policy was not confirmed (HTTP 503). Check the policy in Infoblox before trying again',
    steps: { list: { ok: true, added: 3, missing: 0 }, policy: { ok: false, status: 503 } } }, {});
  await foot(page, 'Preview').click();
  await apply(page).click();
  await expect(done.locator('summary')).toHaveText(['Added to picked: 3 websites']);
  await expect(done).toContainText('The rule in Office is not confirmed.');
});

test('8: when the list cannot be read back nothing is counted as added, and a rule never tried was not added', async ({ page }) => {
  await world(page, { run: () => ({ status: 409, json: stopped({ error: 'the list is done, but the policy changed while the list was being filled, so it was left alone. Preview again to add the rule',
    steps: { list: { ok: false, id: 42, added: 0, missing: 3 }, policy: { ok: false } } }, {}).json }) });
  await review(page, SITES.join('\n'));
  await apply(page).click();
  const done = page.locator('[data-partial]');
  await expect(done).toContainText('Not confirmed: 3 websites');
  await expect(done).toContainText('The rule was not added to Office.');
  await expect(done).not.toContainText('Added to picked');
  await expect(done).not.toContainText('is not confirmed');
});

test('9: a daily proposal keeps its additions and drops apart and has its own approval', async ({ page }) => {
  const { sent } = await world(page, { proposals: [{ list_id: 5, list_name: 'vip', proposal: { at: 't-1', add: ['new.example'], drop: ['old.example'], unchecked: 0 } }] });
  const approved: Body[] = [];
  await page.route('**/api/lists/proposal/apply', (r) => {
    const b = r.request().postDataJSON();
    approved.push(b);
    return r.fulfill({ json: { ok: true, ...(b.dry ? { dry_run: true, fingerprint: 'fp-9', account: ACCOUNT } : {}), add: { to_add: ['new.example'] }, drop: ['old.example'] } });
  });
  await page.goto('/#lists');
  const row = page.locator('[data-proposal="5"]');
  await expect(row.locator('summary')).toHaveText(['To add: 1', /^To drop.*: 1$/]);
  await row.getByRole('button', { name: 'Preview' }).click();
  await expect(row.locator('[data-write-line]')).toHaveText(['Add 1 website to vip', /^Drop 1 website from vip/]);
  expect(approved.map((b) => b.dry)).toEqual([true]);
  await row.getByRole('button', { name: 'Make these 2 changes' }).click();
  await expect(row).toContainText('Done. vip: 1 website added, 1 website dropped.');
  expect(approved.map((b) => b.dry)).toEqual([true, false]);
  expect(sent).toEqual([]);
});

test('10: a reload brings back this account’s answers, never another’s, and nothing once the job is done', async ({ page }) => {
  let tenant = ACCOUNT;
  const { live } = await world(page);
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant, label: tenant === ACCOUNT ? 'Baseline Tenant' : 'Other Tenant', writable: true } }));
  await fill(page, 'one.example', { action: 'action_allow', position: '1' });
  await page.reload();
  await expectStep(wizard(page), 3, 'Which policy');
  await expect(page.getByRole('combobox', { name: 'What the policy does with these websites' })).toHaveValue('action_allow');
  await expect(page.getByRole('combobox', { name: /Where the rule goes/ })).toHaveValue('1');
  await goToWizardStep(page, 1);
  await expect(pasteBox(page)).toHaveValue('one.example');
  tenant = 'other/-';
  await page.reload();
  await expect(wizard(page).locator('.wizard-account')).toContainText('Other Tenant');
  await expect(pasteBox(page)).toHaveValue('');
  tenant = ACCOUNT;
  await page.goto('/#lists?step=3');
  await page.reload();
  await expectStep(wizard(page), 3, 'Which policy');
  await checkWizard(page);
  await apply(page).click();
  await expectStep(wizard(page), 5, 'Done');
  await page.reload();
  await expectStep(wizard(page), 1, 'Where the websites come from');
  await expect(pasteBox(page)).toHaveValue('');
  expect(live()).toHaveLength(1);
});

test('10: pasted websites do not come back after a file took their place', async ({ page }) => {
  const { sent } = await world(page);
  await page.goto('/#lists');
  await pasteBox(page).fill('old.example');
  await page.getByRole('radio', { name: 'A CSV file' }).click();
  // Still there for a change of mind.
  await page.getByRole('radio', { name: 'Paste them in' }).click();
  await expect(pasteBox(page)).toHaveValue('old.example');
  await page.getByRole('radio', { name: 'A CSV file' }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from('new.example\n') });
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('picked');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  expect(sent.map((b) => b.domains)).toEqual([['new.example']]);
  await page.reload();
  await expectStep(wizard(page), 1, 'Where the websites come from');
  await expect(pasteBox(page)).toHaveValue('');
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(1);
});

test('11: 10,000 pasted lines stay usable and only a first part is drawn', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { sent } = await world(page);
  const lines = Array.from({ length: 10_000 }, (_, i) => `site-${i}.example`);
  await page.goto('/#lists');
  // A real paste: Playwright's fill() types line by line, 16 s for 3,000 lines even in a bare text box.
  await page.evaluate((text) => navigator.clipboard.writeText(text), [...lines, ...lines.slice(0, 5000)].join('\n'));
  await pasteBox(page).focus();
  const began = Date.now();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.getByText('10,000 websites ready.')).toBeVisible({ timeout: 20_000 });
  expect(Date.now() - began).toBeLessThan(5000);
  const again = page.locator('[data-counted]').filter({ hasText: '5,000 repeats counted once' });
  await again.locator('summary').click();
  await expect(again).toContainText('and 4,900 more');
  expect((await again.locator('p').innerText()).length).toBeLessThan(3000);
  // One more line answers within a second.
  const took = await pasteBox(page).evaluate(async (el: HTMLTextAreaElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const t = performance.now();
    set.call(el, `${el.value}\nlast.example`);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return performance.now() - t;
  });
  expect(took).toBeLessThan(1000);
  await expect(page.getByText('10,001 websites ready.')).toBeVisible();
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('picked');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  await expect(page.locator('[data-write-line="list"]')).toContainText('10,001 websites');
  expect(sent[0].domains).toHaveLength(10_001);
  expect(await page.locator('[data-wizard] *').count()).toBeLessThan(400);
});

test('12: the keyboard opens a count, and at 320 nothing scrolls sideways', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#lists');
  await pasteBox(page).fill(`${'a-very-long-part-'.repeat(3)}x.example\n${'no'.repeat(60)}`);
  const row = page.locator('[data-counted] summary').first();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-counted] p').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

// Pictures for the reviewer: LOOK_10_PICTURES=<folder>, LOOK_10_MOCKUP=<direction-1.html>.
const PICTURES = process.env.LOOK_10_PICTURES && `${process.env.LOOK_10_PICTURES}/10b`;
const MOCKUP = process.env.LOOK_10_MOCKUP;
if (PICTURES) {
  mkdirSync(PICTURES, { recursive: true });
  for (const theme of ['light', 'dark']) for (const [width, height] of [[1440, 900], [1000, 900], [390, 844]] as const) {
    test(`12: pictures at ${width}px in ${theme}`, async ({ page, context }) => {
      test.setTimeout(120_000);
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
      await page.setViewportSize({ width, height });
      let stop = true;
      await world(page, { never: ['keep.example'], plan: () => ({ list: { used_by: null } }),
        run: () => (stop ? stopped({ refused: true, error: 'Infoblox stopped taking domains (HTTP 403) after about 1 of 3. The policy was not changed. Preview again to add the rest' }, { ok: false, status: 403, added_before_failure: 1 }, 'vip') : undefined as never) });
      const shot = (name: string) => page.screenshot({ path: `${PICTURES}/${name}-${width}-${theme}-app.png`, fullPage: true });
      await page.goto('/#lists');
      await pasteBox(page).fill('one.example\none.example\ntwo.example\nthree.example\nnot-a-site\nwww.keep.example');
      await shot('1');
      await goToWizardStep(page, 2);
      await page.getByRole('radio', { name: 'Add to a list I have' }).check();
      await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), '5');
      await shot('2');
      await goToWizardStep(page, 3);
      await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
      await shot('3');
      await checkWizard(page);
      await expect(page.locator('[data-write-preview]')).toBeVisible();
      await shot('4');
      await apply(page).click();
      await expect(page.locator('[data-partial]')).toBeVisible();
      await shot('4-stopped');
      stop = false;
      await foot(page, 'Preview').click();
      await apply(page).click();
      await expectStep(wizard(page), 5, 'Done');
      await shot('5');
      if (!MOCKUP) return;
      const mock = await context.newPage();
      await mock.setViewportSize({ width, height });
      await mock.route('http://mockup.test/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(MOCKUP, 'utf8') }));
      for (const step of [1, 2, 3, 4, 5]) {
        await mock.goto(`http://mockup.test/?screen=wizard&job=block&step=${step}&mode=novice&theme=${theme}&access=write`);
        await mock.screenshot({ path: `${PICTURES}/${step}-${width}-${theme}-mockup.png`, fullPage: true });
      }
      await mock.close();
    });
  }
}
