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
  await expect(sec).toContainText('6 critical or high security events')
  await expect(sec).toContainText('bad.baseline.example, worse.baseline.example, odd.baseline.example and 2 more')
  await expect(sec.locator('a')).toHaveAttribute('href', '#security?severity=high')
  await expect(page.locator('[data-problem^="event-"]')).toHaveCount(0)
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPoverview-after=' + (await page.screenshot()).toString('base64'))
})
