import { test, expect } from './fixtures'
import { FIXED_NOW, installBaselineWorld } from './page-fixtures'

// Overview on a busy account: hundreds of automatic changes and many serious
// security events. People's changes keep their own lines, the automatic ones
// fold into one, and the security events are one problem line.
test.use({ viewport: { width: 1440, height: 900 } })

// The page's clock is frozen at FIXED_NOW, so every time is counted back from it.
const ago = (min: number) => new Date(FIXED_NOW.getTime() - min * 60000).toISOString()
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('automatic changes fold into one line, and security events into one problem', async ({ page }) => {
  await installBaselineWorld(page)
  await page.addInitScript(() => localStorage.setItem('theme', 'light'))
  const auto = Array.from({ length: 46 }, (_, i) => ({
    id: 'a' + i, ts: ago(5 + i * 4), action: i % 3 ? 'UPDATE' : 'BATCH', resource: i % 3 ? 'addressservice' : 'subnetservice',
    resource_id: id(i), resource_name: '', result: 'success', user: 'provider_id.baselinejob', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin',
  }))
  const people = [
    { id: 'p1', ts: ago(12), action: 'UPDATE', resource: 'auth_zone', resource_id: id(900), resource_name: 'corp.example.', result: 'success', user: 'pat@example.com', who_kind: 'person', who_role: 'user' },
    { id: 'p2', ts: ago(70), action: 'CREATE', resource: 'dnsrecord', resource_id: id(901), resource_name: 'www.corp.example.', result: 'success', user: 'sam@example.com', who_kind: 'person', who_role: 'user' },
    { id: 'p3', ts: ago(150), action: 'DELETE', resource: 'subnetservice', resource_id: id(902), resource_name: '', result: 'failed: denied', user: 'pat@example.com', who_kind: 'person', who_role: 'user' },
  ]
  await page.route(/\/api\/csp-audit(\?|$)/, (r) => r.fulfill({ json: { status: 'ok', truncated: false, count: 49, rows: [...auto, ...people] } }))
  const ev = (q: string, severity: string, min: number) => ({ event_time: ago(min), qname: q, severity, policy_action: 'BLOCK', threat_indicator: q, feed_name: 'baseline-feed' })
  const events = [ev('bad.baseline.example', 'HIGH', 30), ev('bad.baseline.example', 'HIGH', 40), ev('worse.baseline.example', 'CRITICAL', 50),
    ev('odd.baseline.example', 'HIGH', 60), ev('more.baseline.example', 'HIGH', 70), ev('last.baseline.example', 'HIGH', 80)]
  await page.route('**/api/hub/security*', (r) => r.fulfill({ json: { availability: 'ok', blocked: 6, logged: 0, total: 6, counts: { critical: 1, high: 5, medium: 0, low: 0 }, events, complete: true } }))
  await page.goto('/#overview')
  await page.locator('summary', { hasText: /^Details/ }).click()

  const lines = page.locator('.ov-change')
  await expect(lines).toHaveCount(4)
  await expect(lines.nth(0)).toContainText('Cloud discovery changed IP addresses and networks')
  await expect(lines.nth(0)).toContainText('46 changes since')
  await expect(page.locator('.ov-recent')).not.toContainText('provider_id')
  await expect(page.locator('.ov-recent')).not.toContainText('00000000-')
  await expect(lines.nth(1)).toContainText('Changed DNS zone · corp.example.')
  await expect(lines.nth(1).locator('a[href^="#history?who="]')).toHaveText('pat@example.com')
  await expect(lines.nth(3)).toContainText('Deleted Network')
  await expect(lines.nth(3)).toContainText('Failed')

  const sec = page.locator('[data-problem="security"]')
  await expect(sec).toHaveCount(1)
  await sec.locator('th button').click()
  await expect(sec).toContainText('6 critical or high security events')
  for (const name of ['bad.baseline.example', 'worse.baseline.example', 'odd.baseline.example', 'and 2 more']) await expect(sec).toContainText(name)
  await expect(sec.locator('a[href="#security?severity=high"]').first()).toHaveAttribute('href', '#security?severity=high')
  await expect(page.locator('[data-problem^="event-"]')).toHaveCount(0)
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPoverview-after=' + (await page.screenshot()).toString('base64'))
})

const AUDIT = [
  { id: 'a1', ts: ago(5), action: 'UPDATE', resource: 'auth_zone', resource_id: 'dns/auth_zone/' + id(1), resource_name: id(2), result: 'success', user: 'provider_id.baselinejob', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin' },
  { id: 'a2', ts: ago(6), action: 'UPDATE', resource: 'auth_zone', resource_id: 'dns/auth_zone/' + id(3), resource_name: '', result: '', user: 'provider_id.baselinejob', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin' },
  { id: 'a3', ts: ago(7), action: 'GET', resource: 'auth_zone', resource_id: '', resource_name: '', result: 'failed: denied', user: 'provider_id.baselinejob', who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin' },
  { id: 'p1', ts: ago(8), action: 'UPDATE', resource: 'auth_zone', resource_id: id(4), resource_name: 'corp.example.', result: 'success', user: 'test.engineer@example.com', who_kind: 'person', who_role: 'user' },
]

test('a person called test.… keeps their own line, and the folded line counts only changes and never claims Worked unseen', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route(/\/api\/csp-audit(\?|$)/, (r) => r.fulfill({ json: { status: 'ok', truncated: false, count: AUDIT.length, rows: AUDIT } }))
  await page.goto('/#overview')
  await page.locator('summary', { hasText: /^Details/ }).click()
  const lines = page.locator('.ov-change')
  await expect(lines).toHaveCount(2)
  const folded = page.locator('.ov-change[data-automatic]')
  // The read that failed is not a change: two changes, one with no result.
  await expect(folded).toContainText('2 changes since')
  await expect(folded).toContainText('Unknown')
  await expect(folded).not.toContainText(/Worked|failed/)
  await expect(lines.filter({ hasText: 'test.engineer@example.com' })).toHaveCount(1)
  await expect(page.locator('.ov-recent')).not.toContainText('00000000-')
})

test('History never shows a bare id as the item, nor an automatic job\'s account id, and its name filters by what is shown', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route(/\/api\/csp-audit(\?|$)/, (r) => r.fulfill({ json: { status: 'ok', truncated: false, count: AUDIT.length, rows: AUDIT } }))
  await page.goto('/#history')
  const table = page.locator('main')
  await table.locator('[data-changes-group="auth_zone"] h2 button').click()
  const job = table.getByRole('button', { name: 'Cloud discovery (automatic)' }).first()
  await expect(job).toBeVisible()
  await expect(table).not.toContainText('00000000-')
  const titles = await table.locator('th[scope="row"]').evaluateAll((els) => els.map((el) => el.getAttribute('title') || ''))
  expect(titles.join(' ')).not.toContain('provider_id')
  await job.click()
  const find = page.getByRole('searchbox', { name: 'Find a change' })
  await expect(find).toHaveValue('Cloud discovery (automatic)')
  await expect(table.getByRole('button', { name: 'test.engineer@example.com' })).toHaveCount(0)
  await expect(table.getByRole('button', { name: 'Cloud discovery (automatic)' })).toHaveCount(3)
})
