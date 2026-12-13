import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';
import { expectStep, nextStep, wizard } from './wizard-helpers';
import type { Page } from '@playwright/test';

const ACCOUNT = 'setup-test/-';
const STATUS = {
  vaultMode: true, exists: true, unlocked: true, ready: true, active: ACCOUNT,
  tenants: [{ id: ACCOUNT, label: 'Setup account' }],
  llm: { base_url: '', hasKey: false, model: '' }, inContainer: false,
};

async function openAI(page: Page, inContainer = false) {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: { ...STATUS, inContainer } }));
  await page.addInitScript(({ account }) => {
    localStorage.setItem(`bloxsmith:wizard:${encodeURIComponent(account)}:get-started`, JSON.stringify({ setupStep: 4 }));
  }, { account: ACCOUNT });
  await page.goto('/#overview?step=4');
  await expect(page.locator('main h1')).toHaveText('Overview');
  await expect(wizard(page)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('bx:open-setup')));
  const item = page.locator('[data-setup-item="ai"]');
  await item.getByRole('button', { name: 'Set up', exact: true }).click();
  return item;
}

test('Get started has five steps; a tested key and optional AI lead to Overview', async ({ page }) => {
  await installBaselineWorld(page);
  await page.setViewportSize({ width: 390, height: 844 });
  let exists = false;
  let ready = false;
  const writes: { path: string; body: unknown }[] = [];
  const keys: string[] = [];
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: {
    ...STATUS, exists, unlocked: exists, ready, active: ready ? ACCOUNT : '', tenants: ready ? STATUS.tenants : [],
  } }));
  await page.route('**/api/vault/init', (r) => {
    writes.push({ path: '/init', body: r.request().postDataJSON() });
    exists = true;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/vault/test-key', (r) => {
    keys.push(r.request().postDataJSON().key);
    return r.fulfill({ json: { ok: true, name: 'Setup account' } });
  });
  await page.route('**/api/vault/tenant', (r) => {
    writes.push({ path: '/tenant', body: r.request().postDataJSON() });
    ready = true;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, tenant: ACCOUNT, label: 'Setup account', writable: false } }));
  let aiSaved = 0;
  await page.route('**/api/vault/llm', (r) => { aiSaved++; return r.fulfill({ json: { ok: true } }); });
  // Inspect every attempted browser write, including one that might later be
  // removed. The real passphrase/key requests are checked separately below.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __wizardStorageWrites: seen });
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) { seen.push(`${key}=${value}`); set.call(this, key, value); };
  });
  await page.goto('/');
  const box = wizard(page);
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const bounds = (await box.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  };
  await expectStep(box, 1, 'Choose a passphrase');
  await fits();
  await expect(box.getByRole('heading', { name: 'Choose a passphrase' })).toBeFocused();
  await expect(box.getByText('Bloxsmith locks your keys on this computer with a passphrase. You type it each time you open the app. If you forget it there is no recovery.')).toBeVisible();
  const next = box.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription(/use at least 12 characters/i);
  await page.locator('#vs-pass').fill('sample passphrase 42');
  await page.locator('#vs-confirm').fill('different passphrase');
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription(/type the same passphrase again/i);
  await page.locator('#vs-confirm').fill('sample passphrase 42');
  await page.locator('#vs-confirm').press('Enter');
  await expectStep(box, 2, 'Paste your Infoblox key');
  await fits();
  await expect(page).toHaveURL(/#overview\?step=2$/);
  await expect(next).toBeDisabled();
  await page.locator('#vat-key').fill('Token sample-infoblox-key-42');
  expect(keys).toEqual([]);
  await page.locator('#vat-key').press('Enter');
  await expectStep(box, 3, 'Look only, or allow changes');
  await fits();
  await expect(box.getByRole('switch', { name: 'Allow changes' })).toHaveAttribute('aria-checked', 'false');
  await nextStep(box, 4, 'AI answers');
  await fits();
  await page.locator('#setup-ai-key').fill('sample-ai-token-42');
  await box.getByRole('button', { name: 'Skip for now' }).click();
  await expectStep(box, 5, 'Done');
  await expect(box.getByRole('heading', { name: 'Done', exact: true })).toBeFocused();
  expect(aiSaved).toBe(0);
  expect(keys).toEqual(['Token sample-infoblox-key-42']);
  expect(writes).toEqual([
    { path: '/init', body: { passphrase: 'sample passphrase 42' } },
    { path: '/tenant', body: { key: 'Token sample-infoblox-key-42', label: '' } },
  ]);
  const browser = await page.evaluate(() => ({
    writes: (window as unknown as { __wizardStorageWrites: string[] }).__wizardStorageWrites,
    stored: [JSON.stringify(localStorage), JSON.stringify(sessionStorage)], url: location.href,
  }));
  for (const secret of ['sample passphrase 42', 'sample-infoblox-key-42', 'sample-ai-token-42']) {
    expect(JSON.stringify(browser)).not.toContain(secret);
    expect(browser.url).not.toContain(encodeURIComponent(secret));
  }
  await fits();
  await box.getByRole('button', { name: 'Open Overview' }).click();
  await expect(page.locator('main h1')).toHaveText('Overview');
  await expect(page.getByRole('dialog', { name: 'Finish setting up' })).toHaveCount(0);
  await page.reload();
  await expect(wizard(page)).toHaveCount(0);
});

test('AI provider presets and Test still send the chosen address and model', async ({ page }) => {
  const box = await openAI(page);
  let sent: unknown;
  await page.route('**/api/vault/llm-test', (r) => {
    sent = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true, model: 'gemini-3.5-flash-lite' } });
  });
  await box.getByRole('button', { name: 'Gemini' }).click();
  await expect(page.locator('#setup-ai-base')).toHaveValue('https://generativelanguage.googleapis.com/v1beta/openai');
  await expect(page.locator('#setup-ai-model')).toHaveValue('gemini-3.5-flash-lite');
  await expect(box.getByRole('button', { name: 'Save AI provider' })).toBeDisabled();
  await page.locator('#setup-ai-key').fill('k');
  await box.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(box.getByRole('status').filter({ hasText: /\S/ })).toContainText('It answered');
  expect(sent).toEqual({ key: 'k', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', effort: '' });
});

test('Ollama points at the host when Get started runs in a container', async ({ page }) => {
  const box = await openAI(page, true);
  await box.getByRole('button', { name: /Ollama/ }).click();
  await expect(page.locator('#setup-ai-base')).toHaveValue('http://host.docker.internal:11434/v1');
});

test('saving AI from Finish setting up refreshes its saved state without blocking the app', async ({ page }) => {
  const box = await openAI(page);
  let saved = false;
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: { ...STATUS, llm: { ...STATUS.llm, hasKey: saved } } }));
  await page.route('**/api/vault/llm', (r) => { saved = true; return r.fulfill({ json: { ok: true } }); });
  await page.locator('#setup-ai-key').fill('sample-key');
  await box.getByRole('button', { name: 'Save AI provider' }).click();
  await expect.poll(() => saved).toBe(true);
  await expect(page.locator('#setup-ai-key')).toHaveValue('');
  await expect(box.locator('[data-setup-state]')).toHaveText('✓ AI connection saved');
  await page.getByRole('dialog', { name: 'Finish setting up' }).getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.locator('main h1')).toHaveText('Overview');
});

for (const setupStep of [3, 4, 5]) {
  test(`a working connection opens the app after setup was closed at step ${setupStep}`, async ({ page }) => {
    await installBaselineWorld(page);
    await page.route('**/api/vault/status', (r) => r.fulfill({ json: STATUS }));
    await page.addInitScript(({ account, step }) => {
      localStorage.setItem(`bloxsmith:wizard:${encodeURIComponent(account)}:get-started`, JSON.stringify({ setupStep: step }));
    }, { account: ACCOUNT, step: setupStep });
    await page.goto(`/#overview?step=${setupStep}`);
    await expect(page.locator('main h1')).toHaveText('Overview');
    await expect(wizard(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Connections', exact: true }).click();
    await page.getByRole('button', { name: 'Setup checklist', exact: true }).click();
    const checklist = page.getByRole('dialog', { name: 'Finish setting up' });
    await expect(checklist.getByRole('heading', { name: 'Look only, or allow changes' })).toBeVisible();
    await expect(checklist.getByRole('heading', { name: 'AI answers' })).toBeVisible();
  });
}

for (const file of ['GetStarted', 'Wizard']) test(`setup whose ${file} file cannot be fetched says so, and Reload carries on`, async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status', (r) => r.fulfill({ json: { ...STATUS, exists: false, unlocked: false, ready: false, active: '', tenants: [] } }));
  let down = true;
  await page.route(`**/assets/${file}-*.js`, (r) => (down ? r.abort('failed') : r.continue()));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('Setup could not load.');
  down = false;
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  await expectStep(wizard(page), 1, 'Choose a passphrase');
});
