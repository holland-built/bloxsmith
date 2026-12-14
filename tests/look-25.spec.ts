import { pickOption } from './pick-option';
import { EGRESS_OK_KEY, test, expect } from './fixtures';
import type { Page, Route } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';
import { resizeTo } from './layout-helpers';

// Step 25: Ask AI, Help, Settings and Check risky names get the new look's
// headings, the shared list and everyday words. Nothing they do changes.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const SECTIONS = ['Connections', 'Pages', "What it's for", 'Allow changes', 'Integrations', 'Appearance', 'Updates', 'Security'];
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const go = (page: Page, name: string) => sheet(page).getByRole('navigation').getByRole('button', { name, exact: true }).click();
const pane = (page: Page, name: string) => sheet(page).locator(`section[aria-label="${name}"]`);

const place = (id: string, over = {}) => ({ id, platform: 'nios', grid: 'Boston', view: 'Internal', zone: 'corp.example', type: 'A', value: '10.1.2.3', ...over });
const entry = (name: string, row: number, risk: string, status: string, places: unknown[] = []) => ({ name, rows: [row], risk, usedBy: `Devices look up ${name} by themselves`, mitigation: 'A + B + E', policy: { status: 'unchecked' }, records: { status, places } });
const NAMES = {
  ok: true, checked_at: '2026-01-01T12:00:00Z', distinct_names: 6, zones_checked: 1466, errors: [], grids: ['Boston'],
  wildcards: [place('w1', { zone: 'lab.example' })],
  names: [
    entry('wpad', 2, 'Critical', 'found', [place('r1'), place('r2', { platform: 'uddi', grid: '', view: 'default' })]),
    entry('isatap', 3, 'Critical', 'none'),
    entry('proxy', 4, 'High', 'found', Array.from({ length: 60 }, (_, i) => place(`p${i}`, { zone: `z${i}.example` }))),
    entry('ldap', 5, 'Medium', 'unchecked'),
    entry('mail', 6, 'Low', 'none'),
    entry('CAA records', 7, 'High', 'not_checked'),
  ],
};
const DHCP = { ok: true, errors: [], names: { wpad: [{ where: 'DHCP subnet 10.1.5.0/24', code: 252, value: 'http://10.1.2.3/wpad.dat', platform: 'uddi', grid: '' }] } };

async function world(page: Page, { noKey = false } = {}) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (r) => json(r, {
    active: 'sales', exists: true, ready: true, unlocked: true, vaultMode: true, hasGroq: false, hasAxur: true, hasKentik: true,
    llm: { base_url: 'https://api.groq.com/openai/v1', hasKey: !noKey, model: 'sample-model' }, llmSendsTo: 'api.groq.com', llmHasKey: !noKey,
    tenants: [{ id: 'lab', label: 'Example Lab' }, { id: 'sales', label: 'Example Sales' }], version: 'v3.81.1', writeAllowed: [],
  }));
  await page.route('**/api/accounts*', (r) => json(r, { accounts: [{ id: 'a1', name: 'Example Sales' }, { id: 'a2', name: 'Example Lab' }], active: 'a1' }));
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: 'sales/-', label: 'Example Sales', writable: false }));
  await page.route('**/api/protected-names/comparison**', (r) => json(r, r.request().url().includes('/dhcp') ? DHCP : NAMES));
}
async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await expect(sheet(page)).toBeVisible();
  // The keyboard moves into the sheet as it opens; Escape is the sheet's own from then on.
  await expect.poll(() => sheet(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
}
const names = (page: Page) => page.getByRole('region', { name: 'Risky names on this account' });
const row = (page: Page, name: string) => names(page).locator(`.ev-row[data-ev-row="${name}"]`);
const order = (page: Page) => names(page).locator('.ev-row').evaluateAll((rows) => rows.map((el) => (el as HTMLElement).dataset.evRow));
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const shoot = async (page: Page, name: string) => { if (process.env.LOOK25_SHOTS) await page.screenshot({ path: `${process.env.LOOK25_SHOTS}/${name}.png` }); };

// Text under 4.5:1 against the colour really behind it.
const faint = (page: Page, scope: string) => page.evaluate((selector) => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const px = (v: string) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
  const lum = (p: number[]) => { const [r, g, b] = p.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const out: string[] = [];
  let read = 0;
  for (const el of document.querySelectorAll<HTMLElement>(`${selector} *`)) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.offsetHeight || el.closest('.sr-only, :disabled') || getComputedStyle(el).clipPath !== 'none') continue;
    let up: HTMLElement | null = el; let bg = [0, 0, 0, 0];
    while (up && (bg = px(getComputedStyle(up).backgroundColor))[3] < 255) up = up.parentElement;
    const [a, b] = [lum(px(getComputedStyle(el).color)), lum(bg)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    read++;
    if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${el.textContent!.trim().slice(0, 40)}`);
  }
  return read > 3 ? out : [`only ${read} texts were read`];
}, scope);

test('1: every setting is found by its name, under a heading that says what the section is for', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await openSettings(page);
  const s = sheet(page);
  const button = (name: string | RegExp) => expect(s.getByRole('button', { name, exact: true })).toBeVisible();
  for (const name of SECTIONS) {
    await go(page, name);
    const heading = pane(page, name).getByRole('heading', { level: 3, name, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS('font-size', '20px');
    await expect(pane(page, name).locator('h3 + p').first()).toHaveText(/\.$/);
  }
  await go(page, 'Connections');
  await expect(s.getByText('Saved connections. The filled dot is the one Bloxsmith reads now.')).toBeVisible();
  for (const name of ['Setup checklist', 'Change key for Example Lab', 'Remove Example Lab', 'Test active connection', '+ Add connection', 'Test MCP']) await button(name);
  await expect(s.getByRole('button', { name: /Example Lab$/ }).first()).toBeVisible();
  await expect(s.getByRole('combobox', { name: 'Active Infoblox account' })).toBeVisible();
  await button('Remove Example Lab');
  await s.getByRole('button', { name: 'Change key for Example Lab' }).click();
  await expect(s.getByLabel('New Infoblox API key')).toBeVisible();
  await button('Replace key');
  await s.getByRole('button', { name: 'Cancel' }).click();
  await s.getByRole('button', { name: '+ Add connection' }).click();
  for (const name of ['Infoblox API key', 'Name (optional)', 'Groq API key (optional)']) await expect(s.getByLabel(name, { exact: true })).toBeVisible();
  await button('Test');
  await go(page, 'Pages');
  for (const name of ['Product', 'Health check', 'Demo']) await expect(pane(page, 'Pages').getByRole('switch', { name }).or(pane(page, 'Pages').getByRole('checkbox', { name })).first()).toBeAttached();
  await go(page, "What it's for");
  for (const name of ['My real network', 'Demos and practice']) await expect(s.getByRole('radio', { name })).toBeAttached();
  await go(page, 'Allow changes');
  await expect(s.getByText('Changing this account')).toBeVisible();
  await expect(s.getByText('● Look only')).toBeVisible();
  await expect(s.getByText('Show the Grid health report')).toBeVisible();
  await s.getByRole('button', { name: 'Allow changes to this account…' }).click();
  await expect(s.getByText(/lets Bloxsmith delete real DNS zones, networks and address blocks in Example Sales\. Only do this on an account you own\./)).toBeVisible();
  await button('Yes, allow changes');
  await go(page, 'Integrations');
  for (const name of ['Axur API key', 'Kentik login email', 'Kentik API token', 'Provider address', 'Model', 'Effort', 'API key']) await expect(pane(page, 'Integrations').getByLabel(name, { exact: true })).toBeVisible();
  for (const name of ['Save Axur key', 'Remove Axur key', 'Save Kentik login', 'Remove Kentik login', 'Find models', 'Save AI provider']) await button(name);
  await go(page, 'Appearance');
  await button('What these controls do');
  for (const name of ['Light theme', 'Dark theme', 'Compact density']) await expect(s.getByRole('radio', { name })).toBeVisible();
  await go(page, 'Updates');
  await button('Check for updates');
  await go(page, 'Security');
  await expect(s.getByLabel('Dashboard token')).toBeVisible();
  await button('Lock vault now');
});

test('1: no line in Settings is smaller than 12.5px', async ({ page }) => {
  await world(page);
  await page.goto('/#overview');
  await openSettings(page);
  const small = () => sheet(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>('*')]
    .filter((e) => e.offsetHeight && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12.5)
    .map((e) => `${getComputedStyle(e).fontSize} ${e.textContent!.trim().slice(0, 40)}`));
  for (const name of SECTIONS) {
    await go(page, name);
    expect(await small(), name).toEqual([]);
  }
  await go(page, 'Connections');
  await sheet(page).getByRole('button', { name: '+ Add connection' }).click();
  expect(await small(), 'the add form').toEqual([]);
});

test('1: Allow changes uses the same words as the top bar, in both states', async ({ page }) => {
  await world(page);
  await page.route('**/api/vault/write-target*', (r) => json(r, { known: true, tenant: 'sales/-', label: 'Example Sales', writable: true }));
  await page.goto('/#overview');
  await expect(page.locator('header')).toContainText('Changes allowed');
  await openSettings(page);
  await go(page, 'Allow changes');
  await expect(pane(page, 'Allow changes')).toContainText('● Changes allowed');
  await expect(pane(page, 'Allow changes').getByRole('button', { name: 'Make look only' })).toBeVisible();
  await expect(sheet(page)).not.toContainText(/read-only|write access/i);
});

test('1: nothing in Settings is sent or turned on by looking at it', async ({ page }) => {
  await world(page);
  const writes: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.goto('/#overview');
  await openSettings(page);
  for (const name of SECTIONS) await go(page, name);
  expect(writes).toEqual([]);
});

test('2: Ask AI says what it sends, waits for consent, and then sends only the question', async ({ page }) => {
  await world(page);
  await page.addInitScript((key) => localStorage.removeItem(key), EGRESS_OK_KEY);
  const asked: unknown[] = [];
  await page.route('**/api/query', (r) => { asked.push(r.request().postDataJSON()); return json(r, { answer: 'ok' }); });
  await page.goto('/#ai');
  await expect(page.getByRole('heading', { level: 3, name: 'What do you want to know or do?' })).toBeVisible();
  for (const name of ['Do a job', 'Ask about your network']) await expect(page.getByRole('heading', { level: 4, name })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('such as hostnames, IP addresses, DNS names and audit entries, to Groq (api.groq.com). Nothing is sent until you ask.');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill('Which hosts are offline?');
  await box.press('Enter');
  await page.getByRole('button', { name: 'Which hosts are offline?' }).click();
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'Allow AI questions' }).click();
  await box.press('Enter');
  await expect.poll(() => asked.length).toBe(1);
  expect(Object.keys(asked[0] as object).sort()).toEqual(['account', 'context', 'question']);
});

test('2: with no AI key the page says where to add one, and a job still opens its form with Preview and sends nothing', async ({ page }) => {
  await world(page, { noKey: true });
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname); });
  await page.goto('/#ai');
  await expect(page.locator('[data-no-ai-key]')).toContainText('Add one in Settings, Integrations, AI provider.');
  await page.getByRole('group', { name: 'Do a job' }).getByRole('button').first().click();
  const form = page.locator('[data-chat-job]');
  await expect(form).toContainText('Nothing changes until you press the button the preview shows.');
  await expect(form.getByRole('button', { name: /^(Preview|Next)$/ }).first()).toBeVisible();
  expect(sent).toEqual([]);
});

test('2: a question that got no answer says so in plain words and can be asked again', async ({ page }) => {
  await world(page);
  await page.route('**/api/query', (r) => r.abort());
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill('Which hosts are offline?');
  await box.press('Enter');
  await expect(page.getByRole('log')).toContainText('Bloxsmith could not be reached, so there is no answer. Ask again in a moment.');
  await expect(page.getByRole('log').getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('3: Help on each screen opens its own section, in readable text, and Escape closes it', async ({ page }) => {
  await world(page);
  for (const [hash, name] of [['ai', 'Ask AI'], ['protected-names', 'Check risky names'], ['protected-demo', 'Practise with a risky name']]) {
    await page.goto(`/#${hash}`);
    await page.getByRole('button', { name: 'Help for this page' }).click();
    const help = page.getByRole('dialog', { name: `Help: ${name}` });
    await expect(help.getByRole('heading', { level: 2 })).toHaveCSS('font-size', '20px');
    await expect(help.locator('li').first()).toHaveCSS('font-size', '14px');
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
  }
});

test('3: Help whose file never arrives says so and links to the same page on GitHub', async ({ page }) => {
  await world(page);
  await page.route(/\/assets\/TABS-[^/]*\.js/, (r) => r.abort());
  await page.goto('/#protected-names');
  await page.getByRole('button', { name: 'Help for this page' }).click();
  await expect(page.getByRole('dialog')).toContainText('Help could not be loaded.');
  await expect(page.getByRole('link', { name: 'Read it on GitHub' })).toHaveAttribute('href', /docs\/TABS\.md$/);
});

test('4: the risk, the two answers and not checked stay apart, in the shared list', async ({ page }) => {
  await world(page);
  await page.goto('/#protected-names');
  await expect(names(page).locator('.ev-row')).toHaveCount(4);
  // Worst first: the wildcard's Check comes after Critical and High.
  expect(await order(page)).toEqual(['wpad', 'proxy', '*', 'ldap']);
  // The rows look as they do on every other page: no box of their own, inside the list's edges.
  await expect(row(page, 'wpad')).toHaveCSS('border-top-width', '0px');
  expect(await names(page).locator('.ev-rows').evaluate((el) => { const a = el.getBoundingClientRect(), b = el.querySelector('.ev-row')!.getBoundingClientRect(); return Math.abs(a.left - b.left) + Math.abs(a.right - b.right); })).toBeLessThan(1);
  const facts = async (name: string) => (await row(page, name).locator('.pn-facts').innerText()).replace(/\s+/g, ' ').trim();
  expect(await facts('wpad')).toBe('Critical DNS records 2 records In DHCP Option 252 on 1 network');
  expect(await facts('ldap')).toBe('Medium DNS records Could not check In DHCP Not by DHCP');
  await expect(names(page)).toContainText('1 could not be checked');
  await expect(names(page)).toContainText('3 other names are hidden.');
  await names(page).getByLabel('Only names found').uncheck();
  await expect(names(page).locator('.ev-row')).toHaveCount(7);
  expect(await facts('isatap')).toBe('Critical DNS records Not found In DHCP Not by DHCP');
  expect(await facts('CAA records')).toBe('High DNS records Not checked by this screen In DHCP Not checked by this screen');
});

test('4: picking a name shows where it is used; Search reaches hidden names; the DNS system narrows the list', async ({ page }) => {
  await world(page);
  const reads: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/protected-names')) reads.push(r.method()); });
  await page.goto('/#protected-names');
  await row(page, 'proxy').click();
  const detail = names(page).getByRole('region', { name: 'proxy details' });
  await expect(detail.locator('tbody tr')).toHaveCount(50);
  await detail.getByRole('button', { name: 'Show all 60' }).click();
  await expect(detail.locator('tbody tr')).toHaveCount(60);
  await expect(detail).toContainText('Codes from the source list: A + B + E');
  await row(page, 'wpad').focus();
  await page.keyboard.press('Enter');
  const wpad = names(page).getByRole('region', { name: 'wpad details' });
  await expect(wpad.getByRole('heading', { name: 'wpad' })).toBeFocused();
  for (const words of ['NIOS Grid Boston, view Internal', 'http://10.1.2.3/wpad.dat', 'Fix:']) await expect(wpad).toContainText(words);
  await names(page).getByLabel('Search names').fill('isatap');
  await expect(names(page).locator('.ev-row')).toHaveCount(1);
  await expect(row(page, 'isatap')).toContainText('Not found');
  await names(page).getByLabel('Search names').fill('nothing-like-this');
  await expect(names(page)).toContainText('No match in the 6 loaded.');
  await names(page).getByRole('button', { name: 'Clear' }).click();
  await expect(names(page).locator('.ev-row')).toHaveCount(4);
  await pickOption(names(page).getByLabel('DNS system'), 'uddi');
  await expect(row(page, 'proxy')).toHaveCount(0);
  await expect(row(page, 'wpad')).toContainText('1 record');
  expect(reads).toEqual(['GET', 'GET']);
  expect(page.url()).toMatch(/#protected-names$/);
});

test('4: with nothing found the search box stays, also while the last letter is deleted', async ({ page }) => {
  await world(page);
  const clean = { ...NAMES, wildcards: [], names: [entry('isatap', 3, 'Critical', 'none'), entry('mail', 6, 'Low', 'none')] };
  await page.route('**/api/protected-names/comparison**', (r) => json(r, r.request().url().includes('/dhcp') ? { ok: true, errors: [], names: {} } : clean));
  await page.goto('/#protected-names');
  await expect(names(page)).toContainText('No names found.');
  const box = names(page).getByLabel('Search names');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.type('is');
  await expect(row(page, 'isatap')).toBeVisible();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(names(page)).toContainText('No names found.');
  await expect(box).toBeFocused();
  await page.keyboard.type('mail');
  await expect(row(page, 'mail')).toBeVisible();
});

test('4: a late DHCP answer with a worse name does not swap the open details', async ({ page }) => {
  await world(page);
  let release = () => {};
  const late = new Promise<void>((resolve) => { release = resolve; });
  const dns = { ...NAMES, wildcards: [], names: [entry('wpad', 2, 'Critical', 'none'), entry('ldap', 5, 'Medium', 'found', [place('r1')])] };
  await page.route('**/api/protected-names/comparison**', async (r) => {
    if (!r.request().url().includes('/dhcp')) return json(r, dns);
    await late;
    return json(r, DHCP);
  });
  await page.goto('/#protected-names');
  await expect(names(page).getByRole('region', { name: 'ldap details' })).toBeVisible();
  expect(await order(page)).toEqual(['ldap']);
  release();
  await expect(row(page, 'wpad')).toBeVisible();
  expect(await order(page)).toEqual(['wpad', 'ldap']);
  await expect(names(page).getByRole('region', { name: 'ldap details' })).toBeVisible();
  await expect(row(page, 'ldap')).toHaveAttribute('aria-current', 'true');
});

test('5: every key box in Settings is masked and never shows what is saved', async ({ page }) => {
  await world(page);
  await page.addInitScript(() => localStorage.setItem('dashToken', 'made-up-token'));
  await page.goto('/#overview');
  await openSettings(page);
  await go(page, 'Integrations');
  for (const name of ['Axur API key', 'Kentik API token', 'API key']) {
    const box = pane(page, 'Integrations').getByLabel(name, { exact: true });
    await expect(box).toHaveAttribute('type', 'password');
    await expect(box).toHaveValue('');
    await box.fill('made-up-secret');
  }
  await go(page, 'Connections');
  await sheet(page).getByRole('button', { name: '+ Add connection' }).click();
  for (const name of ['Infoblox API key', 'Groq API key (optional)']) {
    await expect(sheet(page).getByLabel(name, { exact: true })).toHaveAttribute('type', 'password');
    await sheet(page).getByLabel(name, { exact: true }).fill('made-up-secret');
  }
  await go(page, 'Security');
  await expect(sheet(page).getByLabel('Dashboard token')).toHaveAttribute('type', 'password');
  for (const name of SECTIONS) { await go(page, name); expect(await page.locator('body').innerText()).not.toMatch(/made-up-(secret|token)/); }
});

test('6: Settings opens from any page and gives back the page, the place and what was typed', async ({ page }) => {
  await world(page);
  for (const hash of ['#network', '#dns', '#changes', '#made', '#value']) {
    await page.goto(`/${hash}`);
    await openSettings(page);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    expect(new URL(page.url()).hash.split('?')[0]).toBe(hash);
  }
  await page.goto('/#ai');
  const box = page.getByRole('textbox', { name: 'Ask a question or describe a job' });
  await box.fill('A question half typed');
  await openSettings(page);
  await go(page, 'Updates');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(box).toHaveValue('A question half typed');
  await page.goto('/#protected-names');
  await names(page).getByLabel('Search names').fill('mail');
  await openSettings(page);
  await page.keyboard.press('Escape');
  await expect(names(page).getByLabel('Search names')).toHaveValue('mail');
  await expect(row(page, 'mail')).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`8: ${theme}: readable text and no sideways scroll on the four screens, wide and on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await world(page);
    const both = async (scope: string, picture?: string) => {
      for (const width of [390, 1440]) {
        await resizeTo(page, width, 900);
        await noSideways(page);
        expect(await faint(page, scope), `${picture ?? scope} at ${width}`).toEqual([]);
        if (picture) await shoot(page, `${picture}-${width}-${theme}`);
      }
    };
    await page.goto('/#ai');
    await expect(page.getByRole('heading', { name: 'What do you want to know or do?' })).toBeVisible();
    await both('.ai-chat', 'ask-ai');
    await page.goto('/#protected-names');
    await expect(names(page)).toContainText('1 configured in DHCP');
    await names(page).locator('.ev').scrollIntoViewIfNeeded();
    await both('.pn-page', 'risky-names');
    await resizeTo(page, 390, 900);
    await row(page, 'wpad').click();
    await expect(names(page).getByRole('button', { name: 'Back to the list' })).toBeVisible();
    await noSideways(page);
    await shoot(page, `risky-name-open-390-${theme}`);
    await page.goBack();
    await expect(row(page, 'wpad')).toBeVisible();
    await resizeTo(page, 1440, 900);
    await openSettings(page);
    for (const section of SECTIONS) {
      await go(page, section);
      await both('[role="dialog"]', ['Connections', 'Integrations', 'Allow changes'].includes(section) ? `settings-${section.toLowerCase().replace(' ', '-')}` : undefined);
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Help for this page' }).click();
    await expect(page.getByRole('dialog', { name: 'Help: Check risky names' })).toBeVisible();
    expect(await faint(page, '[role="dialog"]')).toEqual([]);
    await shoot(page, `help-1440-${theme}`);
  });
}

test('8: at 200% zoom on a 1440 screen nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await world(page);
  for (const hash of ['#ai', '#protected-names']) {
    await page.goto(`/${hash}`);
    await expect(page.locator('main h1').first()).toBeVisible();
    await noSideways(page);
  }
  await openSettings(page);
  await go(page, 'Security');
  await sheet(page).getByRole('button', { name: 'Lock vault now' }).scrollIntoViewIfNeeded();
  await expect(sheet(page).getByRole('button', { name: 'Lock vault now' })).toBeInViewport();
});
