import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import type { Route } from '@playwright/test';
import { installBaselineWorld } from './page-fixtures';

// The full menu.
test.use({ view: 'advanced' });

// Settings > Integrations > AI provider: Ask AI's address, model and key.
// The "Claude" provider button fills Claude's OpenAI-style address; Test and Save send what
// was typed, and the key is never prefilled.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await installBaselineWorld(page);
  await page.route('**/api/vault/status*', (route) => json(route, {
    active: 'sales', exists: true, ready: true, unlocked: true, vaultMode: true, hasGroq: true, hasAxur: false,
    llm: { base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', hasKey: true, model: 'gemini-x', effort: 'low' },
    tenants: [{ id: 'sales', label: 'Example Sales' }], version: 'v3.104.0', writeAllowed: [],
  }));
});

test('the Claude button, Test, then Save send the typed provider, model and key', async ({ page }) => {
  const sent: Record<string, any> = {};
  await page.route('**/api/vault/llm-test', async (route) => { sent.test = route.request().postDataJSON(); return json(route, { ok: true, model: 'claude-sonnet-5-5' }); });
  await page.route('**/api/vault/llm', async (route) => { sent.save = route.request().postDataJSON(); return json(route, { ok: true }); });

  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();

  // What is stored shows; the key never does.
  await expect(sheet.getByLabel('Provider address')).toHaveValue('https://generativelanguage.googleapis.com/v1beta/openai');
  await expect(sheet.getByLabel('Model')).toHaveValue('gemini-x');
  await expect(sheet.getByLabel('API key', { exact: true })).toHaveValue('');
  // A key is saved, so Save works without typing it again.
  await expect(sheet.getByRole('button', { name: 'Save AI provider' })).toBeEnabled();

  await sheet.getByRole('button', { name: 'Claude', exact: true }).click();
  await expect(sheet.getByLabel('Provider address')).toHaveValue('https://api.anthropic.com/v1');
  await expect(sheet.getByLabel('Model')).toHaveValue('claude-sonnet-5-5');
  await sheet.getByLabel('API key', { exact: true }).fill('test-key-not-real');

  await sheet.getByRole('button', { name: 'Test' }).click();
  // The stored effort (Low) goes along, and Claude's note says it has no effect there.
  await expect(sheet.getByText('It answered (model claude-sonnet-5-5). Claude ignores the effort setting. Save to use it.')).toBeVisible();
  expect(sent.test).toEqual({ key: 'test-key-not-real', base_url: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', effort: 'low' });

  await sheet.getByRole('button', { name: 'Save AI provider' }).click();
  await expect(sheet.getByText('Saved. Ask AI uses it from the next question.')).toBeVisible();
  expect(sent.save).toEqual({ key: 'test-key-not-real', base_url: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', effort: 'low' });
  await expect(sheet.getByLabel('API key', { exact: true })).toHaveValue('');
});

test('a failed test says what to check', async ({ page }) => {
  await page.route('**/api/vault/llm-test', (route) => json(route, { ok: false, error: 'LLM test failed' }));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  await sheet.getByLabel('API key', { exact: true }).fill('bad');
  await sheet.getByRole('button', { name: 'Test' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('No answer. Check the key, the address and the model name.');
});

test('Find models lists the models the provider offers, and the chosen effort is tested and saved', async ({ page }) => {
  const sent: Record<string, any> = {};
  await page.route('**/api/vault/llm-models', async (route) => { sent.list = route.request().postDataJSON(); return json(route, { ok: true, models: ['gemini-a', 'gemini-b'] }); });
  await page.route('**/api/vault/llm-test', async (route) => { sent.test = route.request().postDataJSON(); return json(route, { ok: true, model: 'gemini-b' }); });
  await page.route('**/api/vault/llm', async (route) => { sent.save = route.request().postDataJSON(); return json(route, { ok: true }); });

  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();

  // The stored effort shows. A key is saved, so Find models works before one is typed.
  await expect(sheet.getByLabel('Effort')).toHaveValue('low');
  await expect(sheet.getByRole('button', { name: 'Find models' })).toBeEnabled();
  await sheet.getByLabel('API key', { exact: true }).fill('test-key-not-real');
  await sheet.getByRole('button', { name: 'Find models' }).click();
  expect(sent.list).toEqual({ key: 'test-key-not-real', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai' });
  await expect(sheet.getByText('Found 2 models. Pick one from the list.')).toBeVisible();

  await pickOption(sheet.getByLabel('Models this provider offers'), 'gemini-b');
  await expect(sheet.getByLabel('Model', { exact: true })).toHaveValue('gemini-b');
  await pickOption(sheet.getByLabel('Effort'), 'high');

  await sheet.getByRole('button', { name: 'Test' }).click();
  await expect(sheet.getByText('It answered (model gemini-b). Save to use it.')).toBeVisible();
  expect(sent.test).toEqual({ key: 'test-key-not-real', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-b', effort: 'high' });
  await sheet.getByRole('button', { name: 'Save AI provider' }).click();
  await expect(sheet.getByText('Saved. Ask AI uses it from the next question.')).toBeVisible();
  expect(sent.save).toEqual({ key: 'test-key-not-real', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-b', effort: 'high' });
});

test('a failed model list says to type the name instead', async ({ page }) => {
  await page.route('**/api/vault/llm-models', (route) => json(route, { ok: false, error: 'could not list models' }));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  await sheet.getByLabel('API key', { exact: true }).fill('bad');
  await sheet.getByRole('button', { name: 'Find models' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Could not get the list. Check the key and the address, or type the model name.');
});

test('with no key saved or typed, Find models stays off', async ({ page }) => {
  await page.route('**/api/vault/status*', (route) => json(route, {
    active: 'sales', exists: true, ready: true, unlocked: true, vaultMode: true, hasGroq: false, hasAxur: false,
    llm: { base_url: '', hasKey: false, model: '' },
    tenants: [{ id: 'sales', label: 'Example Sales' }], version: 'v3.104.0', writeAllowed: [],
  }));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  await expect(sheet.getByRole('button', { name: 'Find models' })).toBeDisabled();
  await expect(sheet.getByRole('button', { name: 'Save AI provider' })).toBeDisabled();
  await expect(sheet.getByRole('button', { name: 'Test' })).toBeDisabled();
  await sheet.getByLabel('API key', { exact: true }).fill('k');
  await expect(sheet.getByRole('button', { name: 'Find models' })).toBeEnabled();
});

test('with a key saved, changing the effort saves without typing the key again', async ({ page }) => {
  let saved: any = null;
  await page.route('**/api/vault/llm', async (route) => { saved = route.request().postDataJSON(); return json(route, { ok: true }); });
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  await pickOption(sheet.getByLabel('Effort'), 'medium');
  await sheet.getByRole('button', { name: 'Save AI provider' }).click();
  await expect(sheet.getByText('Saved. Ask AI uses it from the next question.')).toBeVisible();
  expect(saved).toEqual({ key: '', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-x', effort: 'medium' });
});

test('switching provider with the key box empty asks for that provider key', async ({ page }) => {
  await page.route('**/api/vault/llm', (route) => json(route, { ok: false, error: 'new address needs its key' }));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  await sheet.getByRole('button', { name: 'Claude', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save AI provider' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('This is a different provider than the saved one. Paste its API key to save.');
});

async function openProvider(page: import('@playwright/test').Page, llm: Record<string, unknown>) {
  await page.route('**/api/vault/status*', (route) => json(route, {
    active: 'sales', exists: true, ready: true, unlocked: true, vaultMode: true, hasGroq: true, hasAxur: false, llm,
    tenants: [{ id: 'sales', label: 'Example Sales' }], version: 'v3.104.0', writeAllowed: [],
  }));
  await page.goto('/#overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'Integrations', exact: true }).click();
  return sheet;
}
const OPENAI = 'https://api.openai.com/v1';
const STOPS = 'gpt-4o-mini stops working on January 14, 2027. Press OpenAI, then Save.';

test('the OpenAI button picks its model and effort None, over a saved High', async ({ page }) => {
  let saved: any = null;
  await page.route('**/api/vault/llm', async (route) => { saved = route.request().postDataJSON(); return json(route, { ok: true }); });
  const sheet = await openProvider(page, { base_url: OPENAI, hasKey: true, model: 'gpt-4o', effort: 'high' });
  await expect(sheet.getByLabel('Effort')).toHaveValue('high');
  await sheet.getByRole('button', { name: 'OpenAI', exact: true }).click();
  await expect(sheet.getByLabel('Provider address')).toHaveValue(OPENAI);
  await expect(sheet.getByLabel('Model', { exact: true })).toHaveValue('gpt-6-luna');
  await expect(sheet.getByLabel('Effort')).toHaveValue('none');
  await sheet.getByRole('button', { name: 'Save AI provider' }).click();
  await expect(sheet.getByText('Saved. Ask AI uses it from the next question.')).toBeVisible();
  expect(saved).toEqual({ key: '', base_url: OPENAI, model: 'gpt-6-luna', effort: 'none' });
});

test('the other provider buttons leave the effort as it was', async ({ page }) => {
  const sheet = await openProvider(page, { base_url: '', hasKey: true, model: '', effort: 'high' });
  await sheet.getByRole('button', { name: 'Gemini', exact: true }).click();
  await expect(sheet.getByLabel('Effort')).toHaveValue('high');
});

// Leaving OpenAI's preset puts back the effort from before it. None is there
// for OpenAI's model only; Groq refuses it for openai/gpt-oss-20b.
for (const { name, saved, pick, want, twice } of [
  { name: 'OpenAI then Groq', saved: { base_url: '', model: '', effort: '' }, want: '' },
  { name: 'saved High, OpenAI then Groq', saved: { base_url: '', model: '', effort: 'high' }, want: 'high' },
  { name: 'saved High, OpenAI twice then Groq', saved: { base_url: '', model: '', effort: 'high' }, want: 'high', twice: true },
  { name: 'OpenAI, the user picks Low, then Groq', saved: { base_url: '', model: '', effort: 'high' }, pick: 'low', want: 'low' },
  { name: 'OpenAI, the user picks None themselves, then Groq', saved: { base_url: '', model: '', effort: 'high' }, pick: 'none', want: 'none' },
  { name: 'OpenAI saved earlier, then Groq', saved: { base_url: OPENAI, model: 'gpt-6-luna', effort: 'none' }, want: '' },
] as { name: string; saved: Record<string, string>; pick?: string; want: string; twice?: boolean }[]) {
  test(`effort after ${name}`, async ({ page }) => {
    let sent: any = null;
    await page.route('**/api/vault/llm', async (route) => { sent = route.request().postDataJSON(); return json(route, { ok: true }); });
    const sheet = await openProvider(page, { ...saved, hasKey: true });
    if (saved.base_url !== OPENAI) await sheet.getByRole('button', { name: 'OpenAI', exact: true }).click();
    if (twice) await sheet.getByRole('button', { name: 'OpenAI', exact: true }).click();
    await expect(sheet.getByLabel('Effort')).toHaveValue('none');
    if (pick) {
      // Choosing the value already shown fires no change, so go by way of another.
      await pickOption(sheet.getByLabel('Effort'), 'medium');
      await pickOption(sheet.getByLabel('Effort'), pick);
    }
    await sheet.getByRole('button', { name: 'Groq (free, default)' }).click();
    await expect(sheet.getByLabel('Effort')).toHaveValue(want);
    await sheet.getByLabel('Model', { exact: true }).fill('openai/gpt-oss-20b');
    await sheet.getByRole('button', { name: 'Save AI provider' }).click();
    await expect.poll(() => sent?.effort).toBe(want);
  });
}

for (const model of ['gpt-4o-mini', 'gpt-4o-mini-2024-07-18']) {
  test(`a saved ${model} says when it stops working, until a new model is saved`, async ({ page }) => {
    await page.route('**/api/vault/llm', (route) => json(route, { ok: true }));
    const sheet = await openProvider(page, { base_url: OPENAI, hasKey: true, model, effort: '' });
    await expect(sheet.getByText(STOPS.replace('gpt-4o-mini', model))).toBeVisible();
    // Still there after pressing OpenAI: it says to Save too.
    await sheet.getByRole('button', { name: 'OpenAI', exact: true }).click();
    await expect(sheet.getByText(/stops working on January 14, 2027/)).toBeVisible();
    await sheet.getByRole('button', { name: 'Save AI provider' }).click();
    await expect(sheet.getByText('Saved. Ask AI uses it from the next question.')).toBeVisible();
    await expect(sheet.getByText(/stops working/)).toHaveCount(0);
  });
}

for (const [base_url, model] of [[OPENAI, 'gpt-6-luna'], ['https://gateway.example/v1', 'gpt-4o-mini']]) {
  test(`no such warning for ${model} at ${base_url}`, async ({ page }) => {
    const sheet = await openProvider(page, { base_url, hasKey: true, model, effort: '' });
    await expect(sheet.getByLabel('Model', { exact: true })).toHaveValue(model);
    await expect(sheet.getByText(/stops working/)).toHaveCount(0);
  });
}

test('a model that cannot do lookups fails Test with the reason', async ({ page }) => {
  const why = "The model answered but can't do lookups, so Ask AI would not work with it. Pick another model.";
  await page.route('**/api/vault/llm-test', (route) => json(route, { ok: false, error: why }));
  const sheet = await openProvider(page, { base_url: '', hasKey: true, model: 'talker', effort: '' });
  await sheet.getByRole('button', { name: 'Test' }).click();
  await expect(sheet.getByRole('alert')).toHaveText(why);
});
