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
  // The baseline's five changes are all by an automated account, so they fold into one line.
  await expect(page.locator('.ov-change')).toHaveCount(1)
  await expect(page.locator('.ov-change[data-automatic]')).toContainText('5 changes since')
  // The side menu's amber count is the heading's count. The named security
  // event sits inside the one security line, not a line of its own.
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

test('Shared zones name the view and shared networks require a known IP space', async ({ page }) => {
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
  const reserve = page.getByRole('button',{name:'Reserve next free'})
  await expect(reserve).toHaveCount(2)
  for (const button of await reserve.all()) await expect(button).toBeDisabled()
  await expect(page.getByText('This network is in more than one IP space. Check the IP space before reserving.')).toHaveCount(2)
})

for (const overlaps of [
  {status:'error', groups:[]},
  {status:'ok', blocks:2, subnets:0, spaces:2, groups:[{range:'10.0.0.0/8', spaces:2, members:['a','b'].map(id => ({
    id, name:id, prefixes:['10.0.0.0/8'], ranges:[{prefix:'10.0.0.0/8', kind:'address_block', id:'block/'+id}],
  }))}]},
])  test('An incomplete list says the IP space is not known, and Show names it, with overlap status ' + overlaps.status, async ({ page }) => {
  await installBaselineWorld(page)
  const data = dataPayload()
  const subnet = data.subnets[2]
  await page.route('**/api/data*', r => r.fulfill({json:{...data, subnets:[subnet]}}))
  await page.route('**/api/ipam/overlaps*', r => r.fulfill({json:overlaps}))
  await page.route('**/api/item/network?*', r => r.fulfill({json:{availability:'ok', rows:[
    {id:'ipam/subnet/twin', space:'ipam/ip_space/wrong',space_name:'Other'},
    {id:subnet.id, space:'ipam/ip_space/office',space_name:'Office'},
  ]}}))
  const checked = page.waitForResponse('**/api/ipam/overlaps*')
  await page.goto('/#network')
  await checked
  const reserve = page.getByRole('button',{name:'Reserve next free'})
  // Only a range seen in two spaces blocks Reserve; the request names this network by its id.
  await expect(reserve).toBeEnabled()
  await reserve.click()
  await expect(page.locator('.inline-change h3')).toHaveText('Reserve next free in 10.30.0.0/24 (IP space not known)')
  await page.getByRole('button',{name:'Cancel'}).click()
  await page.locator(`[data-ev-row="${subnet.id}"]`).click()
  await page.getByRole('button',{name:'Show',exact:true}).click()
  await reserve.click()
  await expect(page.locator('.inline-change h3')).toHaveText('Reserve next free in 10.30.0.0/24 (Office)')
})

test('Addresses is one table, fullest first, with Reserve next free on each row', async ({ page }) => {
  await installBaselineWorld(page)
  await page.addInitScript(() => localStorage.setItem('theme','light'))
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  await page.goto('/#network')
  await expect(page.locator('.calm-top h1')).toHaveText('Addresses')
  await expect(page.locator('.net-bar')).toContainText('3 networks · 1 nearly full')
  await expect(page.locator('.quick-nets tbody tr td:first-child')).toHaveText(['10.30.0.0/24', '10.20.0.0/24', '10.10.0.0/24'])
  await expect(page.locator('.quick-nets tbody tr').first().locator('[data-state]')).toHaveAttribute('data-state', 'crit')
  await expect(page.locator('.quick-nets tbody tr').first()).toContainText('5 free')
  await expect(page.locator('.quick-nets a', {hasText:'10.30.0.0/24'})).toHaveAttribute('href', /#dossier\?kind=network&q=10\.30\.0\.0%2F24/)
  // No tiles, no Arrange panels and no side panel on the first screen.
  for (const below of ['.kpi-strip', '[data-layout-arrange]', '.ev-detail']) await expect(page.locator(below).first()).not.toBeInViewport()
  await expect(page.getByRole('link', {name:/Show unused networks/})).toBeVisible()
  await page.getByRole('button',{name:'Reserve next free'}).first().click()
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
  await page.getByRole('button',{name:'Cancel'}).click()
  await expect(page.locator('#calm-time')).toContainText('Updated')
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPaddresses='+(await page.screenshot()).toString('base64'))
})

test.describe('in the short view', () => {
  test.use({ view: 'novice' })
  test('Addresses has no tiles, no Arrange panels and no side panel, and the full list opens from its link', async ({ page }) => {
    await installBaselineWorld(page)
    await page.goto('/#network')
    await expect(page.locator('.quick-nets tbody tr')).toHaveCount(3)
    await expect(page.locator('.kpi-strip, [data-layout-arrange]')).toHaveCount(0)
    // The full list and its side panel are behind Every network until it is pressed.
    await expect(page.locator('.ev-detail')).toBeHidden()
    await page.getByRole('link', {name:/Show unused networks/}).click()
    await expect(page.getByRole('button', {name:'Every network'})).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('[data-panel-id="network-exhaustion"]')).toBeVisible()
  })
})

test('Create waits for a successful duplicate check after retry', async ({ page }) => {
  await installBaselineWorld(page)
  let checks = 0
  await page.route('**/api/dns/records', route => {
    const record = route.request().postDataJSON()
    expect(record.dry).toBe(true)
    return route.fulfill({json:{ok:true, account:'baseline-tenant/-', record, duplicate_check: ++checks === 1 ? 'unavailable' : undefined}})
  })
  await page.goto('/#dns')
  await page.locator('.quick-zones button').first().click()
  const panel = page.locator('.inline-change')
  await panel.getByRole('textbox', {name:'Name',exact:true}).fill('www')
  await panel.getByLabel('Value').fill('192.0.2.10')
  const create = panel.getByRole('button',{name:'Create'})
  await expect(panel).toContainText('Could not check for duplicates.')
  await expect(create).toBeDisabled()
  await panel.getByRole('button',{name:'Try again'}).click()
  await expect(create).toBeEnabled()
  expect(checks).toBe(2)
  await expect(panel.getByRole('status')).toBeFocused()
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
