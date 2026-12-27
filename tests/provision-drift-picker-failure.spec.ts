import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { openTask, installBaselineWorld, recordItem } from './page-fixtures';
import { startJob } from './wizard-helpers';
import type { Page, Route } from '@playwright/test';

// These checks need every page available and a writable, synthetic account.
test.beforeEach(async ({ page }) => { await installBaselineWorld(page); });

// Delete maps an upstream 404 to
// {ok:true, already_gone:true} and a real 200/204 to {ok:true,
// already_gone:false}, deliberately, so a real deletion and a no-op cannot be
// confused in the audit log. Editor.jsx and SelfService.jsx both threw that away
// and said "deleted." either way — telling an operator they deleted a record a
// colleague had already removed. Both arms are asserted, and the wording must
// differ.

const FETCH_ERROR = /could not load (IP spaces|address blocks)\./i;

const SPACE = { id: 'space1', name: 'Default' };
type Json = Record<string, unknown> | unknown[];

/** Stub one endpoint with either a payload or an upstream failure status. */
function stub(page: Page, glob: string, body: Json | number) {
  return page.route(glob, (route: Route) =>
    typeof body === 'number'
      ? route.fulfill({ status: body, json: { error: 'upstream failed' } })
      : route.fulfill({ json: body }),
  );
}

const SPACES = '**/api/ipam/spaces*';
const BLOCKS = '**/api/ipam/blocks*';
test.describe('Reserve an IP — failed read vs genuine empty', () => {
  const spaces = '**/api/desk/spaces*';
  const noSpaces = 'You have no IP spaces yet. Create one in Infoblox first, then come back.';

  test('a failed /api/desk/spaces read shows a fetch-error, not "no IP spaces"', async ({ page }) => {
    await stub(page, spaces, 502);
    await stub(page, BLOCKS, { blocks: [] });

    const request = await startJob(page, 'ip');
    await expect(request.getByText(FETCH_ERROR)).toBeVisible();
    await expect(request.getByText('Could not load IP spaces. upstream failed.')).toBeVisible();
    await expect(request.getByText(noSpaces, { exact: true })).toHaveCount(0);
    await expect(request.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  });

  test('a genuinely empty /api/desk/spaces read still shows "no IP spaces"', async ({ page }) => {
    await stub(page, spaces, { spaces: [] });
    await stub(page, BLOCKS, { blocks: [] });

    const request = await startJob(page, 'ip');
    await expect(request.getByText(noSpaces, { exact: true })).toBeVisible();
    await expect(request.getByText(FETCH_ERROR)).toHaveCount(0);
    await expect(request.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  });

});

/** Since 2026-11-13 deletes go through Made with Bloxsmith: a check, then the
 *  delete. The check passes; the delete answers with `body`. */
function stubDelete(page: Page, body: Json) {
  return page.route('**/api/made/delete', (route: Route) => {
    const b = route.request().postDataJSON();
    return b.dry
      ? route.fulfill({ json: { ok: true, dry_run: true, label: b.kind === 'dns_zone' ? 'lab.example.com.' : b.id, item: recordItem({ name_in_zone: 'www', type: 'A', dns_rdata: '192.0.2.10' }), made: false, changed: false, gone: false, blocked: '', confirm: 'c' } })
      : route.fulfill({ json: body });
  });
}

test.describe('Editor delete — already_gone must not read as "deleted"', () => {
  async function armAndDelete(page: Page) {
    await page.goto('/#editor?type=dns_zone&id=zone-1');
    const btn = page.getByRole('button', { name: 'Delete DNS zone' });
    await btn.click();
    await page.getByRole('button', { name: 'Permanently delete' }).click();
  }

  test('already_gone:false says the zone was deleted', async ({ page }) => {
    await stubDelete(page, { ok: true, already_gone: false });
    await armAndDelete(page);

    await expect(page.getByText('DNS zone deleted.', { exact: true })).toBeVisible();
    await expect(page.getByText(/already gone/i)).toHaveCount(0);
  });

  test('already_gone:true says it was already gone, not that we deleted it', async ({ page }) => {
    await stubDelete(page, { ok: true, already_gone: true });
    await armAndDelete(page);

    await expect(page.getByText(/DNS zone was already gone — nothing was deleted\./)).toBeVisible();
    await expect(page.getByText('DNS zone deleted.', { exact: true })).toHaveCount(0);
  });
});

test.describe('SelfService delete — already_gone must not read as "deleted"', () => {
  const ZONE = { id: 'zone1', fqdn: 'example.com' };
  const RECORD = { id: 'rec-a', type: 'A', name_in_zone: 'www', ttl: 300, dns_rdata: '192.0.2.10', comment: '' };

  async function armAndDelete(page: Page, alreadyGone: boolean) {
    await stub(page, '**/api/dns/zones*', { zones: [ZONE] });
    await stub(page, SPACES, { spaces: [SPACE] });
    await stub(page, '**/api/ipam/subnets*', { subnets: [] });
    await page.route('**/api/dns/records**', (route: Route) => route.fulfill({ json: { records: [RECORD] } }));
    await stubDelete(page, { ok: true, already_gone: alreadyGone });

    await page.goto('/#selfservice');
    const manage = await openTask(page, 'records');
    await pickOption(manage.locator('select'), ZONE.id);
    // A record's Delete is inside its Edit.
    await manage.getByRole('button', { name: 'Edit or delete', exact: true }).click();
    await manage.getByRole('button', { name: 'Delete' }).click();
    await manage.getByRole('button', { name: 'Confirm delete' }).click();
    return manage;
  }

  test('already_gone:false says the record was deleted', async ({ page }) => {
    const manage = await armAndDelete(page, false);
    await expect(manage.getByText('DNS record deleted.', { exact: true })).toBeVisible();
    await expect(manage.getByText(/already gone/i)).toHaveCount(0);
  });

  test('already_gone:true says it was already gone, not that we deleted it', async ({ page }) => {
    const manage = await armAndDelete(page, true);
    await expect(manage.getByText(/DNS record was already gone — nothing was deleted\./)).toBeVisible();
    await expect(manage.getByText('DNS record deleted.', { exact: true })).toHaveCount(0);
  });
});
