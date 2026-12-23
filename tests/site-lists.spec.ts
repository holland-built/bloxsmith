import { pickOption } from './pick-option';
import { goToWizardStep, checkWizard, expectStep, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { expectBoundedScroll } from './scroll-box-helpers';

// Site lists (owner, 2026-11-12): sites from the top sites, a CSV or pasted
// text go into a custom list, and the list into a policy with any action, at
// any place. Top sites compares InfoRank with this network's busiest websites,
// and a never-add list is left out (owner, 2026-11-13).

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
test.beforeEach(async ({ page }) => {
  // Apply tests own their permission state, just as they own the write replies.
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 'site-lists-test/-', label: 'Site lists test', writable: true, require_ref: false })));
});
const TARGETS = {
  ok: true,
  lists: [{ id: 5, name: 'vip', item_count: 3, policies: ['Office'] }],
  policies: [{ id: 7, name: 'Office', rules: [
    { type: 'named_feed', data: 'Base', action: 'action_block' },
    { type: 'custom_list', data: 'vip', action: 'action_allow' },
  ] }],
  redirects: ['company-page'],
};
const PLAN = {
  ok: true, dry_run: true, fingerprint: 'fp-1',
  list: { name: 'top-sites', new: true, will_add: 2, already_there: 0, also_used_by: [] },
  policy: { id: 7, name: 'Office', adds_rule: true, existing_rule: 0,
    after: [
      { type: 'named_feed', data: 'Base', action: 'action_block' },
      { type: 'custom_list', data: 'top-sites', action: 'action_allow' },
      { type: 'custom_list', data: 'vip', action: 'action_allow' },
    ] },
  sample: ['google.com', 'zoom.us'],
};

async function open(page: import('@playwright/test').Page, sent: Record<string, any>[], never: string[] = []) {
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: never })));
  await page.route('**/api/lists/apply', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    return b.dry
      ? r.fulfill(json(PLAN))
      : r.fulfill(json({ ...PLAN, dry_run: undefined, ok: true, outcome: 'verified', steps: { list: { added: 2 }, policy: { position: 2 } } }));
  });
  await page.goto('/#lists');
  await expect(page.getByRole('heading', { level: 1, name: 'Block or allow websites' })).toBeVisible();
}

test('pasted sites go into a new list, placed where asked, with the action asked', async ({ page }) => {
  const sent: Record<string, any>[] = [];
  await open(page, sent);
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('Google.com\nzoom.us, not-a-site');
  await expect(page.getByText('1 line is not a website and will be left out: not-a-site')).toBeVisible();
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('top-sites');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  const action = page.getByRole('combobox', { name: 'What the policy does with these websites' });
  await expect(action.locator('option')).toHaveText(['Block', 'Allow', 'Log only', 'Redirect', 'Block without logging', 'Redirect without logging']);
  await pickOption(action, 'action_allow');
  await pickOption(page.getByRole('combobox', { name: /Where the rule goes/ }), { label: 'After rule 1: Base (named feed), Block' });

  await checkWizard(page);
  await expect(page.locator('[data-write-line="list"]')).toHaveText('Make the list top-sites with 2 websites');
  await expect(page.locator('[data-write-line="rule"]')).toHaveText('Add a rule to Office: Allow for top-sitesRule 2 of 3.');
  await expect(page.getByRole('listitem').filter({ hasText: 'top-sites, Allow (new)' })).toBeVisible();
  expect(sent.at(-1)).toMatchObject({ dry: true, domains: ['google.com', 'zoom.us'], list: { name: 'top-sites' }, policy_id: 7, action: 'action_allow', position: 1 });

  await page.getByRole('button', { name: 'Make these 2 changes' }).click();
  await expectStep(wizard(page), 5, 'Done');
  await expect(page.getByText('Done. top-sites gained 2 websites, and Office now uses it (rule 2).')).toBeVisible();
  expect(sent.at(-1)).toMatchObject({ dry: false, fingerprint: 'fp-1', domains: ['google.com', 'zoom.us'], list: { name: 'top-sites' }, policy_id: 7, action: 'action_allow', position: 1 });
});

test('the top sites compare InfoRank with this network, and the owner picks which go in', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/lists/inforank*', (r) => {
    asked.push(r.request().url());
    return r.fulfill(json({ ok: true, date: '2026-11-12T17:34:56Z', total: 50000, domains: ['gstatic.com', 'apple.com', 'akamai.net'] }));
  });
  await page.route('**/api/lists/busiest*', (r) => {
    asked.push(r.request().url());
    return r.fulfill(json({ ok: true, domains: ['apple.com', 'netflix.com', 'gstatic.com'], queries: [9, 8, 7], total: 40, names: 300, estimate: false, days: 7 }));
  });
  const sent: Record<string, any>[] = [];
  await open(page, sent);
  await page.getByRole('radio', { name: /^Top websites/ }).check();
  await page.getByRole('spinbutton', { name: 'How many, from the top' }).fill('3');
  await page.getByRole('button', { name: 'Get both lists' }).click();
  const cmp = page.locator('[data-top-compare]');
  await expect(cmp).toContainText('InfoRank: the 3 most popular websites on the internet, list of 2026-11-12.');
  await expect(cmp).toContainText('Your network: the 3 websites looked up most in the last 7 days.');
  await expect(cmp.getByText('On both lists: 2')).toBeVisible();
  await expect(cmp.getByText('Only on InfoRank: 1')).toBeVisible();
  await expect(cmp.getByText('Only on your network: 1')).toBeVisible();
  expect(asked.some((u) => u.includes('inforank?top=3'))).toBe(true);
  expect(asked.some((u) => u.includes('busiest?top=3'))).toBe(true);

  // None is preset: the page waits for the pick.
  await expect(page.getByRole('combobox', { name: 'Which of the top 3 go in' })).toHaveValue('');
  await expect(page.getByText(/websites? ready\./)).toHaveCount(0);
  await pickOption(page.getByRole('combobox', { name: 'Which of the top 3 go in' }), 'both');
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('top-sites');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].domains).toEqual(['gstatic.com', 'apple.com']);
});

test('when one list cannot be read, the other still works', async ({ page }) => {
  await page.route('**/api/lists/inforank*', (r) => r.fulfill(json({ ok: false, error: 'InfoRank list: http 403' }, 502)));
  await page.route('**/api/lists/busiest*', (r) => r.fulfill(json({ ok: true, domains: ['apple.com'], queries: [9], total: 1, names: 10000, estimate: true, days: 7 })));
  await open(page, []);
  await page.getByRole('radio', { name: /^Top websites/ }).check();
  await page.getByRole('button', { name: 'Get both lists' }).click();
  const cmp = page.locator('[data-top-compare]');
  await expect(cmp).toContainText('Could not get the InfoRank list: InfoRank list: http 403');
  await expect(cmp).toContainText('an estimate because Infoblox sent only the 10,000 busiest names');
  await expect(page.getByRole('combobox', { name: /Which of the top/ }).locator('option')).toHaveText(['Pick which go in…', "Your network's busiest websites"]);
  await pickOption(page.getByRole('combobox', { name: /Which of the top/ }), 'network');
  await expect(page.getByText('1 website ready.')).toBeVisible();
});

test('sites on the never-add list are left out, and saving it sends the cleaned list', async ({ page }) => {
  const sent: Record<string, any>[] = [];
  await open(page, sent, ['google.com']);
  let saved: any = null;
  await page.route('**/api/lists/never-add', (r) => {
    if (r.request().method() !== 'POST') return r.fulfill(json({ ok: true, sites: ['google.com'] }));
    saved = r.request().postDataJSON();
    return r.fulfill(json({ ok: true, sites: saved.sites }));
  });
  await page.reload();
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('www.google.com zoom.us');
  await expect(page.getByText('1 website on the never-add list will be left out: www.google.com')).toBeVisible();
  await expect(page.getByText('1 website ready.')).toBeVisible();
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('top-sites');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].domains).toEqual(['www.google.com', 'zoom.us']);

  await goToWizardStep(page, 1);
  const box = page.getByRole('textbox', { name: /Websites never to add/ });
  await expect(box).toHaveValue('google.com');
  await box.fill('Google.com\nexample.org');
  await page.getByRole('button', { name: 'Save never-add list' }).click();
  await expect(page.getByText('Saved: 2 websites never to add.')).toBeVisible();
  expect(saved).toEqual({ sites: ['google.com', 'example.org'] });
});

/** The never-add list as `get` answers it; POST echoes what was sent. */
async function neverRoute(page: import('@playwright/test').Page, get: () => ReturnType<typeof json> | Promise<ReturnType<typeof json>>, beforePost?: Promise<void>) {
  // Finish the first page's read before counting reads on the reloaded page.
  await expect(page.getByRole('textbox', { name: /Websites never to add/ })).toBeEnabled();
  await page.route('**/api/lists/never-add', async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill(await get());
    await beforePost;
    return r.fulfill(json({ ok: true, sites: r.request().postDataJSON().sites }));
  });
  await page.reload();
  return {
    box: page.getByRole('textbox', { name: /Websites never to add/ }),
    save: page.getByRole('button', { name: 'Save never-add list' }),
  };
}
// A 400 is final, so the page offers Try again at once instead of retrying.
const unread = () => json({ ok: false, error: 'could not read the never-add list' }, 400);

test('the never-add box and Save wait for the saved list', async ({ page }) => {
  await open(page, []);
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const { box, save } = await neverRoute(page, async () => { await held; return json({ ok: true, sites: ['google.com'] }); });
  await expect(box).toBeDisabled();
  await expect(save).toBeDisabled();
  release();
  await expect(box).toBeEnabled();
  await expect(box).toHaveValue('google.com');
});

test('a failed first read of the never-add list keeps the box shut and offers Try again', async ({ page }) => {
  await open(page, []);
  let up = false;
  const { box, save } = await neverRoute(page, () => (up ? json({ ok: true, sites: ['google.com'] }) : unread()));
  await expect(page.getByText('Could not load the never-add list.')).toBeVisible();
  await expect(box).toBeDisabled();
  await expect(save).toBeDisabled();
  up = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(box).toBeEnabled();
  await expect(box).toHaveValue('google.com');
});

test('a refresh that fails after Save keeps what was typed while it was saving', async ({ page }) => {
  await open(page, []);
  let gets = 0;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const { box, save } = await neverRoute(page, () => (++gets === 1 ? json({ ok: true, sites: ['google.com'] }) : unread()), held);
  await expect(box).toHaveValue('google.com');
  await box.fill('google.com\nexample.org');
  await save.click();
  await box.fill('google.com\nexample.org\nexample.net');
  release();
  await expect(page.getByText('Saved: 2 websites never to add.')).toBeVisible();
  await expect(page.getByText('Could not load the never-add list.')).toBeVisible();
  await expect(box).toBeEnabled();
  await expect(box).toHaveValue('google.com\nexample.org\nexample.net');
});

test('after a save whose refresh fails, the box shows the saved sites, not the old ones', async ({ page }) => {
  await open(page, []);
  let gets = 0;
  const { box, save } = await neverRoute(page, () => (++gets === 1 ? json({ ok: true, sites: ['google.com'] }) : unread()));
  await expect(box).toHaveValue('google.com');
  await box.fill('google.com\nexample.org');
  await save.click();
  await expect(page.getByText('Could not load the never-add list.')).toBeVisible();
  await expect(box).toHaveValue('google.com\nexample.org');
});

test('Save sends the account the sites were typed for, and a refusal is shown', async ({ page }) => {
  await open(page, []);
  const sent: Record<string, any>[] = [];
  let tenant = 'acct-a';
  const refusal = "You switched accounts, so nothing was changed. Reload this page to see this account's list.";
  await page.route('**/api/lists/never-add', (r) => {
    if (r.request().method() !== 'POST') return r.fulfill(json({ ok: true, sites: [`${tenant}.example.com`], tenant }));
    const b = r.request().postDataJSON();
    sent.push(b);
    return r.fulfill(b.tenant === tenant ? json({ ok: true, sites: b.sites }) : json({ ok: false, outcome: 'not-sent', error: refusal }, 409));
  });
  await page.reload();
  await goToWizardStep(page, 1);
  const box = page.getByRole('textbox', { name: /Websites never to add/ });
  const save = page.getByRole('button', { name: 'Save never-add list' });
  await expect(box).toHaveValue('acct-a.example.com');
  await box.fill('acct-a.example.com\nexample.org');
  await save.click();
  await expect(page.getByText('Saved: 2 websites never to add.')).toBeVisible();
  expect(sent.at(-1)).toEqual({ sites: ['acct-a.example.com', 'example.org'], tenant: 'acct-a' });

  // Typed for A, then another browser tab switches to B and this page reads B.
  await box.fill('typed-for-a.example.com');
  tenant = 'acct-b';
  const reread = page.waitForResponse((r) => r.url().includes('/api/lists/never-add') && r.request().method() === 'GET');
  await page.getByRole('button', { name: /Refresh now/ }).click();
  await reread;
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: refusal })).toBeVisible();
  expect(sent.at(-1)?.tenant).toBe('acct-a');
  await expect(box).toHaveValue('typed-for-a.example.com');
});

test('a CSV file is read from its first column', async ({ page }) => {
  await open(page, []);
  await page.getByRole('radio', { name: 'A CSV file' }).check();
  await page.getByLabel('CSV file: one website per row, in the first column').setInputFiles({
    name: 'sites.csv', mimeType: 'text/csv', buffer: Buffer.from('domain,rank\nexample.com,1\nexample.org,2\nbad row,3\n'),
  });
  await expect(page.getByText('2 websites from sites.csv.')).toBeVisible();
  await expect(page.getByText('1 line is not a website and will be left out: bad row')).toBeVisible();
});

test('Redirect asks which block page', async ({ page }) => {
  await open(page, []);
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('example.com');
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('test-sites');
  await goToWizardStep(page, 3);
  await expect(page.getByRole('combobox', { name: 'Block page' })).toHaveCount(0);
  await pickOption(page.getByRole('combobox', { name: 'What the policy does with these websites' }), 'action_redirect');
  await expect(page.getByRole('combobox', { name: 'Block page' }).locator('option')).toHaveText(['Infoblox block page', 'company-page']);
});

test('the preview warns when other policies use the list', async ({ page }) => {
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: [] })));
  await page.route('**/api/lists/apply', (r) => r.fulfill(json({ ...PLAN,
    list: { name: 'vip', new: false, will_add: 1, already_there: 1, already_sites: ['a.com'], used_by: ['Office', 'Lab'], also_used_by: ['Lab'] },
    policy: { ...PLAN.policy, adds_rule: false, existing_rule: 2, after: TARGETS.policies[0].rules } })));
  await page.goto('/#lists');
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('a.com b.com');
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).check();
  await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), '5');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);
  await expect(page.locator('[data-write-line="list"]')).toHaveText('Add 1 website to vip1 website already there is left as it is.');
  await expect(page.getByText('Office already uses vip (rule 2), so the policy does not change.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make this change' })).toBeVisible();
  await expect(page.getByText('vip is also used by Lab. The new websites take effect there too.')).toBeVisible();
});

test('a site on a threat list is shown, left out, and goes in only when ticked and previewed again', async ({ page }) => {
  const sent: Record<string, any>[] = [];
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: [] })));
  await page.route('**/api/lists/apply', (r) => {
    const b = r.request().postDataJSON();
    sent.push(b);
    const ok = (b.risky_ok ?? []).includes('bad.example');
    return r.fulfill(json({ ...PLAN, fingerprint: ok ? 'fp-2' : 'fp-1',
      list: { ...PLAN.list, will_add: ok ? 2 : 1 },
      threats: { checked: 2, risky: [{ domain: 'bad.example', class: 'MalwareC2', level: 100, added: ok }], unchecked: 1, reason: 'Infoblox did not answer the threat lookup (http 503)', left_out: ok ? 1 : 2 } }));
  });
  await page.goto('/#lists');
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('zoom.us bad.example other.example');
  await goToWizardStep(page, 2);
  await page.getByRole('textbox', { name: 'New list name' }).fill('top-sites');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await checkWizard(page);

  const threats = page.getByRole('group', { name: 'Threat check' });
  await expect(threats).toContainText("1 website is on Infoblox's threat lists, so it is left out unless you tick it:");
  await expect(threats).toContainText('bad.example: MalwareC2, threat level 100. Add anyway');
  await expect(threats).toContainText('1 website could not be checked (Infoblox did not answer the threat lookup (http 503)), so it is left out.');
  expect(sent[0]).toMatchObject({ risky_ok: [], unchecked_ok: false });

  await threats.getByRole('checkbox', { name: /bad\.example/ }).check();
  await expect(page.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ })).toHaveCount(0);
  await checkWizard(page);
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ dry: true, risky_ok: ['bad.example'] });
  await page.getByRole('button', { name: /^Make (this change|these \d+ changes)$/ }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({ dry: false, risky_ok: ['bad.example'], fingerprint: 'fp-2' });
});

test('long site, threat and rule lists stop at a set height and scroll inside', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const many = (n: number, make: (i: number) => any) => Array.from({ length: n }, (_, i) => make(i));
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: [] })));
  await page.route('**/api/lists/items*', (r) => r.fulfill(json({ ok: true, id: 5, name: 'vip', items: many(150, (i) => `site-${i}.example`), policies: ['Office'] })));
  await page.route('**/api/lists/apply', (r) => r.fulfill(json({ ...PLAN,
    list: { name: 'vip', new: false, will_add: 1, already_there: 0, also_used_by: [] },
    policy: { ...PLAN.policy, adds_rule: false, existing_rule: 2, after: many(40, (i) => ({ type: 'named_feed', data: `Feed-${i}`, action: 'action_block' })) },
    threats: { checked: 40, risky: many(40, (i) => ({ domain: `bad-${i}.example`, class: 'MalwareC2', level: 100 })), unchecked: 0 } })));
  await page.goto('/#lists');
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('a.com');
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).check();
  await page.getByRole('combobox', { name: 'List', exact: true }).selectOption('5');

  const sites = page.locator('[data-list-sites] ul');
  await expect(sites.locator(':scope > li')).toHaveCount(100);
  await expectBoundedScroll(sites, sites.locator(':scope > li').last(), 420);

  await goToWizardStep(page, 3);
  await page.getByRole('combobox', { name: 'Policy', exact: true }).selectOption('7');
  await checkWizard(page);
  const risky = page.getByRole('group', { name: 'Threat check' }).locator('ul');
  await expectBoundedScroll(risky, risky.locator('li').last(), 320);
  const rules = page.locator('ol').filter({ hasText: 'Feed-39' });
  await expectBoundedScroll(rules, rules.locator('li').last(), 320);
});

test('a single site can be taken out of a list, after one check', async ({ page }) => {
  const live: Record<string, any>[] = [];
  let items = ['a.com', 'b.com'];
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 'tenant-a/-', label: 'T', writable: true })));
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: [] })));
  await page.route('**/api/lists/items*', (r) => r.fulfill(json({ ok: true, id: 5, name: 'vip', items, policies: ['Office'] })));
  await page.route('**/api/made/delete', (r) => {
    const b = r.request().postDataJSON();
    if (b.dry) return r.fulfill(json({ ok: true, dry_run: true, kind: b.kind, id: b.id, label: 'a.com, in list vip, used by Office', made: true, made_why: 'list', made_on: '2026-11-13T10:00:00Z', gone: false, blocked: '', confirm: 'c-1' }));
    live.push(b);
    items = ['b.com'];
    return r.fulfill(json({ ok: true }));
  });
  await page.goto('/#lists');
  await page.getByRole('radio', { name: 'Paste them in' }).check();
  await page.getByRole('textbox', { name: 'One website per line, or separated by commas' }).fill('example.com');
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).check();
  await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), '5');

  const sites = page.locator('[data-list-sites]');
  await expect(sites.getByRole('heading', { name: 'Websites in vip' })).toBeVisible();
  await expect(sites).toContainText('2 websites. Delete takes one website out of the list; it asks first. The change takes effect in Office.');
  const row = sites.locator('[data-delete-check="5/a.com"]');
  await row.getByRole('button', { name: 'Delete a.com' }).click();
  await expect(row).toContainText(/In a list Bloxsmith made on .+\. Safe to delete\./);
  expect(live).toHaveLength(0);
  await row.getByRole('button', { name: 'Delete it' }).click();
  await expect.poll(() => live.length).toBe(1);
  expect(live[0]).toEqual({ kind: 'list_item', id: '5/a.com', dry: false, confirm: 'c-1' });
  await expect(sites.locator('li')).toHaveCount(1);
});

test('a daily proposal is turned on from the form, then previewed and approved', async ({ page }) => {
  const watched: Record<string, any>[] = [];
  const applied: Record<string, any>[] = [];
  let on = false;
  await page.route('**/api/vault/write-target*', (r) => r.fulfill(json({ known: true, tenant: 'tenant-a/-', label: 'T', writable: true })));
  await page.route('**/api/lists/targets', (r) => r.fulfill(json(TARGETS)));
  await page.route('**/api/lists/never-add', (r) => r.fulfill(json({ ok: true, sites: [] })));
  await page.route('**/api/lists/items*', (r) => r.fulfill(json({ ok: true, id: 5, name: 'vip', items: ['a.com'], policies: ['Office'] })));
  await page.route('**/api/lists/inforank*', (r) => r.fulfill(json({ ok: true, date: '2026-11-12', domains: ['apple.com', 'gstatic.com'] })));
  await page.route('**/api/lists/busiest*', (r) => r.fulfill(json({ ok: true, domains: ['apple.com'], queries: [9], total: 9, names: 1, estimate: false, days: 7 })));
  await page.route('**/api/lists/watch', (r) => { watched.push(r.request().postDataJSON()); on = true; return r.fulfill(json({ ok: true, on: true })); });
  await page.route('**/api/lists/watches', (r) => r.fulfill(json({ ok: true, watches: on ? { 5: { list_id: 5, list_name: 'vip', use: 'inforank', top: 2, policy_id: 7, action: 'action_allow' } } : {} })));
  await page.route('**/api/lists/proposals', (r) => r.fulfill(json({ ok: true, proposals: on ? [{ list_id: 5, list_name: 'vip',
    proposal: { at: 't-1', add: ['apple.com', 'gstatic.com'], drop: ['old.com'], risky: [{ domain: 'bad.com', class: 'Scam', level: 100 }], unchecked: 0 } }] : [] })));
  await page.route('**/api/lists/proposal/apply', (r) => {
    const b = r.request().postDataJSON();
    applied.push(b);
    return r.fulfill(json(b.dry
      ? { ok: true, dry_run: true, fingerprint: 'fp-9', drop: ['old.com'] }
      : { ok: true, add: { to_add: ['apple.com', 'gstatic.com'] }, drop: ['old.com'] }));
  });
  await page.goto('/#lists');

  const daily = page.locator('[data-daily]');
  await expect(daily.getByRole('button', { name: 'Propose changes every day' })).toBeDisabled();
  await expect(daily).toContainText('To turn this on, pick Top websites, pick a list under Add to a list I have (make a new list first), pick a policy.');

  await page.getByRole('radio', { name: /^Top websites/ }).check();
  await expect(daily).toContainText('To turn this on, press Get both lists, pick a list under Add to a list I have (make a new list first), pick a policy.');

  await page.getByRole('spinbutton', { name: 'How many, from the top' }).fill('2');
  await page.getByRole('button', { name: 'Get both lists' }).click();
  await expect(daily).toContainText('To turn this on, pick which of the top websites go in,');
  await pickOption(page.getByRole('combobox', { name: 'Which of the top 2 go in' }), 'inforank');
  await goToWizardStep(page, 2);
  await page.getByRole('radio', { name: 'Add to a list I have' }).check();
  await pickOption(page.getByRole('combobox', { name: 'List', exact: true }), '5');
  await goToWizardStep(page, 3);
  await pickOption(page.getByRole('combobox', { name: 'Policy', exact: true }), '7');
  await pickOption(page.getByRole('combobox', { name: 'What the policy does with these websites' }), 'action_allow');
  await daily.getByRole('button', { name: 'Propose changes to vip every day' }).click();
  await expect.poll(() => watched.length).toBe(1);
  expect(watched[0]).toEqual({ list_id: 5, list_name: 'vip', use: 'inforank', top: 2, policy_id: 7, action: 'action_allow' });

  await expect(daily).toContainText('vip: the top 2 of the most popular websites, every day');
  const prop = daily.locator('[data-proposal="5"]');
  await expect(prop).toContainText('vip: 2 websites to add, 1 website to drop');
  await expect(prop).toContainText('1 website left out by the threat check: bad.com (Scam)');
  await prop.getByRole('button', { name: 'Preview' }).click();
  await expect(prop.locator('[data-write-line]')).toHaveText(['Add 2 websites to vip', /^Drop 1 website from vip/]);
  await prop.getByRole('button', { name: 'Make these 2 changes' }).click();
  await expect(prop).toContainText('Done. vip: 2 websites added, 1 website dropped.');
  expect(applied).toEqual([{ list_id: 5, at: 't-1', dry: true }, { list_id: 5, at: 't-1', fingerprint: 'fp-9', dry: false }]);
});
