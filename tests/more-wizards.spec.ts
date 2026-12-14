import { expectStep, goToWizardStep, wizard } from './wizard-helpers';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

const settings = {
  pve: 'root@10.0.0.2', pveName: 'pve1', pveIp: '10.0.0.2', pool: 'local-zfs', bridge: 'vmbr9',
  subnet: '10.99.0.0/24', gateway: '10.99.0.1', image: '/tmp/server.qcow2', owner: 'demo',
  ram: 4096, cores: 3, disk: '64G', hasJoinToken: false,
};
const sse = (data: object) => ({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify(data)}\n\n` });

test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

test('demo validates each step, keeps the code out of browser storage, and checks before building', async ({ page }) => {
  const saves: Record<string, unknown>[] = [], runs: string[] = [];
  let ready = false;
  await page.route('**/api/demo/status', r => r.fulfill({ json: { settings, problems: ['Add a sign-up code'], runs: [], steps: [] } }));
  await page.route('**/api/vault/demo', r => { saves.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await page.route('**/api/provision/demo/stream?*', r => {
    const dry = new URL(r.request().url()).searchParams.get('dry'); runs.push(dry!);
    return r.fulfill(sse(dry === '1' ? { done: true, ready, checks: [{ ok: ready, says: 'The host answers', fix: 'Check the saved sign-in key.' }] } : { done: true }));
  });
  await page.goto('/#demo');
  const box = wizard(page);
  await expectStep(box, 1, 'Your Proxmox host');
  await expect(box.locator('input')).toHaveCount(4);
  const address = page.getByLabel('Proxmox computer address', { exact: true });
  await address.fill('999.0.0.2');
  await expect(address).toHaveAttribute('aria-invalid', 'true');
  await expect(address).toHaveAccessibleDescription('Enter an address such as 10.0.0.2.');
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(box.getByRole('button', { name: 'Preview', exact: true })).toHaveAccessibleDescription(/finish step 1: Your Proxmox host/);
  expect(saves).toEqual([]);
  await address.fill('10.0.0.2');
  await goToWizardStep(page, 2);
  await expect(box.locator('input')).toHaveCount(3);
  await goToWizardStep(page, 3);
  await expect(box.locator('input')).toHaveCount(5);
  await page.getByLabel('Server sign-up code from the Infoblox Portal').fill('SECRET-JOIN-ONLY-IN-MEMORY');
  await goToWizardStep(page, 4);
  expect(saves).toHaveLength(1);
  expect(saves[0].joinToken).toBe('SECRET-JOIN-ONLY-IN-MEMORY');
  const browserState = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, address: location.href }));
  expect(browserState).not.toContain('SECRET-JOIN-ONLY-IN-MEMORY');
  // Like every other job, opening the check previews, and the footer holds the one button.
  await expectStep(box, 4, 'Check what will be made');
  await expect(box.getByText('Check the saved sign-in key.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
  expect(runs).toEqual(['1']);
  ready = true;
  await box.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(box.getByRole('button', { name: 'Build it', exact: true })).toBeEnabled();
  await expectStep(box, 4, 'Check what will be made');
  expect(runs).toEqual(['1', '1']);
  await box.getByRole('button', { name: 'Build it', exact: true }).click();
  await expect(box.getByText('The demo server is built. See Runs below for its address.')).toBeVisible();
  expect(runs).toEqual(['1', '1', '0']);
  await expectStep(box, 5, 'Built');
});

test('a failed demo build keeps its progress and log while fresh checks lead to a retry', async ({ page }) => {
  let previews = 0, builds = 0;
  let finishFirstBuild!: () => void;
  const firstBuild = new Promise<void>(resolve => { finishFirstBuild = resolve; });
  await page.route('**/api/demo/status', r => r.fulfill({ json: {
    settings: { ...settings, hasJoinToken: true }, runs: [], steps: [{ ID: 'network', Says: 'Make the network' }],
  } }));
  await page.route('**/api/vault/demo', r => r.fulfill({ json: { ok: true } }));
  await page.route('**/api/provision/demo/stream?*', async r => {
    if (new URL(r.request().url()).searchParams.get('dry') === '1') {
      previews++;
      const ready = previews !== 2;
      return r.fulfill(sse({ done: true, ready, checks: [{ ok: ready, says: 'The host answers', fix: 'Check the saved sign-in key.' }] }));
    }
    builds++;
    if (builds > 1) return r.fulfill(sse({ done: true }));
    await firstBuild;
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body:
      sse({ event: { step: 'network', state: 'fail', note: 'The network did not finish.' } }).body + sse({ error: 'The host stopped answering.' }).body,
    });
  });
  try {
    await page.goto('/#demo');
    const box = wizard(page);
    await goToWizardStep(page, 4);
    await box.getByRole('button', { name: 'Build it', exact: true }).click();
    await expect(box.getByRole('status')).toHaveText('Building the demo server…');
    await expect(box.getByText('Checking what will be made…', { exact: true })).toHaveCount(0);
    finishFirstBuild();
    await expect(box.getByRole('alert')).toHaveText('The host stopped answering.');
    await expectStep(box, 4, 'Check what will be made');
    await expect(box.getByText('Failed', { exact: true })).toBeVisible();
    await expect(box.getByText('network: The network did not finish.', { exact: true })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Build it', exact: true })).toHaveCount(0);
    await box.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(box.getByText('Check the saved sign-in key.', { exact: true })).toBeVisible();
    await expectStep(box, 4, 'Check what will be made');
    await expect(box.getByText('network: The network did not finish.', { exact: true })).toBeVisible();
    await box.getByRole('button', { name: 'Preview', exact: true }).click();
    await box.getByRole('button', { name: 'Build it', exact: true }).click();
    await expect(box.getByText('The demo server is built. See Runs below for its address.', { exact: true })).toBeVisible();
    expect({ previews, builds }).toEqual({ previews: 3, builds: 2 });
  } finally { finishFirstBuild(); }
});

test('Editor finds a name, checks only the changed field, and finishes after Apply', async ({ page }) => {
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [{ id: 'host/7', label: 'web7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'old' } }] } }));
  await page.route('**/api/edit/host/*', r => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    const body = r.request().postDataJSON(); writes.push(body);
    return r.fulfill({ json: body.dry ? { ok: true, would_update: { comment: body.comment } } : { ok: true, message: 'Host updated.' } });
  });
  await page.goto('/#automate?job=edit');
  const box = wizard(page);
  await expectStep(box, 1, 'What kind of thing');
  await expect(box.locator('button.pick')).toHaveCount(6);
  await box.getByRole('button', { name: 'Host', exact: true }).click();
  await goToWizardStep(page, 2);
  await expect(page.getByLabel('Item ID', { exact: true })).toBeHidden();
  await expect(box.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByPlaceholder('Find by name or comment').fill('web');
  await page.getByRole('button', { name: 'web7', exact: true }).click();
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('new');
  await goToWizardStep(page, 4);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ comment: 'new', dry: true });
  await box.getByRole('button', { name: 'Make this change', exact: true }).click();
  await expectStep(box, 5, 'Done');
  await expect(box.getByText('Host updated.', { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({ comment: 'new', dry: false });
});

test('Enter an ID is an explicit lookup, not permission to change an unchecked item', async ({ page }) => {
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [] } }));
  await page.goto('/#automate?job=edit&type=host');
  await goToWizardStep(page, 2);
  await page.getByText('Enter an ID', { exact: true }).click();
  await page.getByLabel('Item ID', { exact: true }).fill('host/missing');
  await page.getByRole('button', { name: 'Find this item', exact: true }).click();
  await expect(page.getByText(/That item could not be found/)).toBeVisible();
  await expect(wizard(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete Host', exact: true })).toHaveCount(0);
});

for (const status of [401, 502]) {
  test(`ID lookup failure ${status} explains the failed read instead of claiming the item is missing`, async ({ page }) => {
    await page.route('**/api/edit/host/find*', r => r.fulfill({ status, json: { error: 'Service refused the read' } }));
    await page.goto('/#automate?job=edit&type=host');
    await goToWizardStep(page, 2);
    await page.getByText('Enter an ID', { exact: true }).click();
    await page.getByLabel('Item ID', { exact: true }).fill('host/7');
    await page.getByRole('button', { name: 'Find this item', exact: true }).click();
    await expect(wizard(page).getByText("Couldn't load it: Service refused the read", { exact: true })).toBeVisible();
    await expect(wizard(page).getByText(/could not be found/)).toHaveCount(0);
    await expect(wizard(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  });
}

test('a failed Editor preview shows its error once and offers Preview again', async ({ page }) => {
  await page.route('**/api/edit/host/*', r => r.request().method() === 'PATCH'
    ? r.fulfill({ status: 502, json: { error: 'The preview could not be checked.' } }) : r.fallback());
  await page.goto('/#automate?job=edit&type=host&id=host%2F7');
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('new');
  await goToWizardStep(page, 4);
  const box = wizard(page);
  await expect(box.getByRole('alert')).toHaveCount(1);
  await expect(box.getByRole('alert')).toHaveText('The preview could not be checked.');
  await expect(box.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled();
});

test('a site-only Tags link can use the default IP space without choosing a block', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/retag/block', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, dry_run: true } }); });
  await page.goto('/#automate?job=edit&type=tags&site=branch');
  await goToWizardStep(page, 4);
  await expect.poll(() => sent).toEqual([{ site: 'branch', dry: true }]);
});

test('another job’s address step cannot preview the kept Editor or lose its answers', async ({ page }) => {
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/edit/host/find*', r => r.fulfill({ json: { items: [{ id: 'host/7', label: 'web7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'old' } }] } }));
  await page.route('**/api/edit/host/*', r => {
    if (r.request().method() !== 'PATCH') return r.fallback();
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true, would_update: { comment: 'keep this answer' } } });
  });
  await page.goto('/#automate?job=edit&type=host');
  await goToWizardStep(page, 2);
  await page.getByPlaceholder('Find by name or comment').fill('web');
  await page.getByRole('button', { name: 'web7', exact: true }).click();
  await goToWizardStep(page, 3);
  await page.getByRole('textbox', { name: 'Comment (optional)', exact: true }).fill('keep this answer');

  await page.evaluate(() => { window.location.hash = '#automate?job=ip&step=4'; });
  await expect(wizard(page)).toHaveAttribute('data-wizard', 'job-ip');
  await page.evaluate(() => { window.location.hash = '#automate?job=edit&step=3'; });
  await expectStep(wizard(page), 3, 'Change it');
  await expect(page.getByRole('textbox', { name: 'Comment (optional)', exact: true })).toHaveValue('keep this answer');
  expect(writes).toEqual([]);
});

for (const width of [320, 1440]) {
  for (const route of ['demo', 'lists', 'automate?job=edit']) {
    test(`${route} keeps one full-width wizard without sideways scrolling at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/#${route}`);
      const box = wizard(page);
      await expect(box).toBeVisible();
      const bounds = (await box.boundingBox())!;
      // The picked layout fills the page: steps beside the question when wide, above it when narrow.
      const side = (await box.getByRole('list', { name: 'Steps', exact: true }).boundingBox())!;
      const question = (await box.locator('.wizard-question').boundingBox())!;
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      if (width === 1440) {
        expect(bounds.width).toBeGreaterThan(route === 'demo' ? 900 : 1080); // the Demo server page is narrower
        expect(side.x + side.width).toBeLessThanOrEqual(question.x);
      } else expect(side.y + side.height).toBeLessThanOrEqual(question.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await expect(box.getByRole('list', { name: 'Steps', exact: true }).locator(':scope > li')).toHaveCount(5);
    });
  }
}
