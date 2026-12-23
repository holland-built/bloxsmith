import { test, expect } from './fixtures'
import { dataPayload, installBaselineWorld } from './page-fixtures'

test.use({ viewport: {width:1440,height:900} })
test('Desktop dashboard and inline record preview', async ({ page }) => {
  await installBaselineWorld(page)
  await page.addInitScript(() => localStorage.setItem('theme','light'))
  await page.route('**/api/dns/records', route => route.fulfill({json:{ok:true,account:'baseline-tenant/-',record:route.request().postDataJSON()}}))
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  const data = dataPayload()
  // Only what normZones sends: no servers or change times, and records 0.
  const zones = ['branch.example.', 'corp.example.', 'dev.example.', 'lab.example.', 'mail.example.', 'office.example.', 'test.example.', 'west.example.'].map((fqdn,i) => ({
    ...data.zones[i === 1 ? 1 : 0], fqdn, id:'dns/auth_zone/'+i, view: i === 2 ? 'external' : 'internal', records: 0,
  }))
  await page.route('**/api/data*', r => r.fulfill({json:{...data,zones}}))
  await page.goto('/#overview')
  await expect(page.locator('.ov-change')).toHaveCount(5)
  // The side menu's amber count is the heading's count.
  await expect(page.locator('.ov-status')).toContainText('6 things need you')
  await expect(page.locator('.calm-side [data-menu-count]')).toHaveText('6')
  await expect(page.locator('#calm-time')).toContainText('Updated')
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPoverview='+(await page.screenshot()).toString('base64'))
  await page.getByRole('navigation',{name:'Parts'}).getByText('DNS',{exact:true}).click()
  await expect(page.locator('.quick-zones thead')).not.toContainText(/Served by|Last change|Records/)
  await page.locator('.quick-zones button').first().click()
  const panel = page.locator('.inline-change')
  await expect(panel.locator('h3')).toHaveText('New record in branch.example')
  await expect(panel.locator('.zone-owner')).toContainText('.branch.example')
  await panel.getByRole('textbox', {name:'Name',exact:true}).fill('www')
  await panel.getByLabel('Value').fill('192.0.2.10')
  await expect(panel.getByRole('button',{name:'Create'})).toBeEnabled()
  await panel.getByRole('textbox', {name:'Name', exact:true}).focus()
  await expect(page.locator('#calm-time')).toContainText('Updated')
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPdns='+(await page.screenshot()).toString('base64'))
})

test('The panel title names the view or IP space when the same name is in two', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  const data = dataPayload()
  const zones = ['internal', 'external'].map((view, i) => ({ ...data.zones[0], fqdn: 'corp.example.', id: 'dns/auth_zone/v' + i, view, records: 0 }))
  const subnets = [data.subnets[0], { ...data.subnets[0], id: 'ipam/subnet/twin' }]
  await page.route('**/api/data*', r => r.fulfill({json:{...data, zones, subnets}}))
  await page.goto('/#dns')
  await page.locator('.quick-zones button').first().click()
  await expect(page.locator('.inline-change h3')).toHaveText('New record in corp.example (external)')
  await page.goto('/#network')
  await page.getByRole('button',{name:'Reserve next free'}).first().click()
  await expect(page.locator('.inline-change h3')).toHaveText('Reserve next free in 10.10.0.0/24 (IP space not known)')
})

test('Server inventory opens the selected server', async ({ page }) => {
  await installBaselineWorld(page)
  await page.goto('/#infra?status=offline')
  await page.locator('[data-panel-id="infra-host-inventory"]').getByRole('link', {name:'baseline-host-c'}).first().click()
  await expect(page).toHaveURL(/#dossier\?kind=server&q=baseline-host-c/)
})

test('Look-only accounts cannot start either inline change', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route('**/api/vault/write-target*', r => r.fulfill({json:{known:true,writable:false,tenant:'sample/-'}}))
  await page.goto('/#dns')
  await expect(page.locator('.quick-zones button').first()).toBeDisabled()
  await page.goto('/#network')
  await expect(page.getByRole('button',{name:'Reserve next free'}).first()).toBeDisabled()
})
