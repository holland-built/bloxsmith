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
  const zones = ['branch.example.', data.zones[1].fqdn, 'dev.example.', 'lab.example.', 'mail.example.', 'office.example.', 'test.example.', 'west.example.'].map((fqdn,i) => ({
    ...data.zones[i === 1 ? 1 : 0], fqdn, records: 0,
    // Keep the zone identity attached to the baseline TTL finding.
    ...(i === 1 ? {} : { id:'dns/auth_zone/'+i, view: i === 2 ? 'external' : 'internal' }),
  }))
  await page.route('**/api/data*', r => r.fulfill({json:{...data,zones}}))
  await page.goto('/#overview')
  await page.locator('summary', { hasText: /^Details/ }).click()
  // The baseline's five changes are all by an automated account, so they fold into one line.
  await expect(page.locator('.ov-change')).toHaveCount(1)
  await expect(page.locator('.ov-change[data-automatic]')).toContainText('5 changes since')
  // The side menu's amber count is the heading's count. The named security
  // event sits inside the one security line, not a line of its own. The
  // baseline's failing device sync is one of them; its high setup problem is
  // the offline host already listed, so it is not counted twice.
  await expect(page.locator('.ov-status')).toContainText('7 problems')
  await expect(page.locator('.calm-side [data-menu-count]')).toHaveText('7')
  await expect(page.locator('#calm-time')).toContainText('Updated')
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPoverview='+(await page.screenshot()).toString('base64'))
  await page.getByRole('navigation',{name:'Parts'}).getByText('DNS',{exact:true}).click()
  await expect(page.locator('.quick-zones thead')).not.toContainText(/Served by|Last change|Records/)
  await page.getByLabel('Filter zones').fill('branch.example')
  await page.getByRole('button', { name: /branch\.example.*internal/ }).click()
  await page.locator('.group-details').getByRole('button', { name: 'Add record' }).click()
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
  await page.getByLabel('Filter zones').fill('corp.example')
  await page.getByRole('button', { name: /corp\.example.*external/ }).click()
  await page.locator('.group-details').getByRole('button', { name: 'Add record' }).click()
  await expect(page.locator('.inline-change h3')).toHaveText('New record in corp.example (external)')
  await page.goto('/#network')
  await page.getByLabel('Filter networks').fill('10.10')
  const twins = page.locator('.quick-nets tr[data-list-row]')
  await expect(twins).toHaveCount(2)
  for (const twin of await twins.all()) {
    await twin.click()
    await expect(page.locator('.group-details').getByRole('button',{name:'Reserve an IP'})).toBeDisabled()
    await expect(page.locator('.group-details')).toContainText('This network is in more than one IP space. Open the network to see which one')
  }
})

for (const overlaps of [
  {status:'error', groups:[]},
  {status:'ok', blocks:2, subnets:0, spaces:2, groups:[{range:'10.0.0.0/8', spaces:2, members:['a','b'].map(id => ({
    id, name:id, prefixes:['10.0.0.0/8'], ranges:[{prefix:'10.0.0.0/8', kind:'address_block', id:'block/'+id}],
  }))}]},
])  test('An incomplete list says the IP space is not known, and the network page names it, with overlap status ' + overlaps.status, async ({ page }) => {
  await installBaselineWorld(page)
  const data = dataPayload()
  const subnet = data.subnets[2]
  await page.route('**/api/data*', r => r.fulfill({json:{...data, subnets:[subnet]}}))
  await page.route('**/api/ipam/overlaps*', r => r.fulfill({json:overlaps}))
  await page.route('**/api/item/network?*', r => r.fulfill({json:{availability:'ok', total:1, rows:[
    {id:'ipam/subnet/twin', address:'10.30.0.0', cidr:24, space:'ipam/ip_space/wrong',space_name:'Other'},
    {id:subnet.id, address:'10.30.0.0', cidr:24, space:'ipam/ip_space/office',space_name:'Office'},
  // As the server does: the list's link names one network by its id.
  ].filter(row => row.id === new URL(r.request().url()).searchParams.get('id'))}}))
  const checked = page.waitForResponse('**/api/ipam/overlaps*')
  await page.goto('/#network')
  await checked
  const reserve = page.locator('.group-details').getByRole('button',{name:'Reserve an IP'})
  const menu = page.locator('.quick-nets tr[data-list-row]').first()
  // Only a range seen in two spaces blocks Reserve; the request names this network by its id.
  await menu.click()
  await expect(reserve).toBeEnabled()
  await reserve.click()
  await expect(page.locator('.inline-change h3')).toHaveText('Reserve next free in 10.30.0.0/24 (IP space not known)')
  await page.getByRole('button',{name:'Cancel'}).click()
  // The network's own page names it, as a link.
  await page.locator('.group-details a[data-item-link=network]').click()
  await expect(page.locator('[data-item-details]').getByRole('link',{name:'Office',exact:true})).toBeVisible()
})

test('Addresses is one table, fullest first, with Reserve in each network', async ({ page }) => {
  await installBaselineWorld(page)
  await page.addInitScript(() => localStorage.setItem('theme','light'))
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  await page.goto('/#network')
  await expect(page.locator('.calm-top h1')).toHaveText('Addresses')
  await expect(page.locator('.net-bar')).toContainText('3 networks in')
  await expect(page.locator('.quick-nets tr[data-list-row] td:first-child')).toContainText(['10.30.0.0/24', '10.20.0.0/24'])
  await expect(page.locator('.quick-nets tr[data-list-row]').first().locator('[data-state]')).toHaveAttribute('data-state', 'crit')
  await page.locator('.quick-nets tr[data-list-row]').first().click()
  await expect(page.locator('.group-details')).toContainText('5 addresses')
  await expect(page.locator('.group-details a[data-item-link=network]')).toHaveAttribute('href', /#dossier\?kind=network&q=10\.30\.0\.0%2F24/)
  // No tiles, no Arrange panels and no side panel on the first screen.
  for (const below of ['.kpi-strip', '[data-layout-arrange]', '.ev-detail']) await expect(page.locator(below).first()).not.toBeInViewport()
  await expect(page.getByRole('link', {name:/Show unused networks/})).toBeVisible()
  await page.locator('.group-details').getByRole('button',{name:'Reserve an IP'}).click()
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
  await page.getByRole('button',{name:'Cancel'}).click()
  await expect(page.locator('#calm-time')).toContainText('Updated')
  await page.evaluate(() => document.fonts.ready)
  if (process.env.EXPORT_MOCK_SCREENS) console.log('SNAPaddresses='+(await page.screenshot()).toString('base64'))
})

test.describe('in the short view', () => {
  test('Addresses has no tiles, no Arrange panels and no side panel, and one list of networks', async ({ page }) => {
    await installBaselineWorld(page)
    await page.goto('/#network')
    await expect(page.locator('.quick-nets tr[data-list-row]')).toHaveCount(2)
    await expect(page.locator('.kpi-strip, [data-layout-arrange]')).toHaveCount(0)
    await expect(page.locator('.ev-detail')).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveText([/^Networks/, /^Leases/, /^IP spaces/])
    await page.getByRole('link', {name:/Show unused networks/}).click()
    await expect(page.getByRole('tab', {name:/^Networks/})).toHaveAttribute('aria-selected', 'true')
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
  await page.locator('.quick-zones .group-details').getByRole('button', { name: 'Add record' }).click()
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
  await page.locator('[data-panel-id="infra-host-inventory"]').getByRole('link', {name:'baseline-nios-x-east'}).first().click()
  await expect(page).toHaveURL(/#dossier\?kind=server&q=baseline-nios-x-east/)
})

test('Look-only accounts cannot start either inline change', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route('**/api/vault/write-target*', r => r.fulfill({json:{known:true,writable:false,tenant:'sample/-'}}))
  await page.goto('/#dns')
  await expect(page.locator('.quick-zones .group-details').getByRole('button', { name: 'Add record' })).toBeDisabled()
  await page.goto('/#network')
  await page.locator('.quick-nets tr[data-list-row]').first().click()
  await expect(page.locator('.group-details').getByRole('button',{name:'Reserve an IP'})).toBeDisabled()
})

for (const where of ['network', 'dns']) test(`A ${where} refresh that fails after a good preview stops the open form too`, async ({ page }) => {
  await page.clock.install()
  await installBaselineWorld(page)
  await page.route('**/api/vault/write-target*', r => r.fulfill({json:{known:true,writable:true,tenant:'baseline-tenant/-'}}))
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  let previews = 0
  await page.route('**/api/selfservice/allocate', r => { previews++; return r.fulfill({json:{ok:true,account:'baseline-tenant/-',addresses:[{address:'10.30.0.250'}]}}) })
  await page.route('**/api/dns/records', r => { previews++; return r.fulfill({json:{ok:true,account:'baseline-tenant/-',record:r.request().postDataJSON()}}) })
  let fail = false
  const data = dataPayload()
  await page.route('**/api/data*', r => fail ? r.fulfill({status:500, json:{}}) : r.fulfill({json:data}))
  await page.goto('/#' + where)
  const panel = page.locator('.inline-change')
  let send
  if (where === 'network') {
    await page.locator('.quick-nets tr[data-list-row]').first().click()
    await page.locator('.group-details').getByRole('button',{name:'Reserve an IP'}).click()
    await expect(panel).toContainText('10.30.0.250 offered')
    send = panel.getByRole('button',{name:'Reserve',exact:true})
  } else {
    await page.locator('.quick-zones .group-details').getByRole('button', { name: 'Add record' }).click()
    await panel.getByRole('textbox', {name:'Name',exact:true}).fill('www')
    await panel.getByLabel('Value').fill('192.0.2.10')
    send = panel.getByRole('button',{name:'Create'})
  }
  await expect(send).toBeEnabled()
  fail = true
  await page.clock.runFor(31_000)
  await expect(send).toBeDisabled()
  await expect(panel.getByRole('status')).toContainText(where === 'network' ? 'Could not refresh networks' : 'Could not refresh zones')
  // A good read again lets it go ahead, but only after a fresh check: the old one is dropped.
  const before = previews
  fail = false
  await page.clock.runFor(31_000)
  await expect(send).toBeEnabled()
  expect(previews).toBeGreaterThan(before)
})

test('Tiny networks with free addresses can be shown, each with Reserve in its details', async ({ page }) => {
  await installBaselineWorld(page)
  await page.route('**/api/vault/write-target*', r => r.fulfill({json:{known:true,writable:true,tenant:'baseline-tenant/-'}}))
  await page.route('**/api/mcp/write-status*', route => route.fulfill({json:{mcp:true}}))
  const data = dataPayload()
  const tiny = { id:'ipam/subnet/baseline-tiny', addr:'10.40.0.0', cidr:29, name:'baseline-net-tiny', site:'other-site', total:8, used:4, util:50 }
  await page.route('**/api/data*', r => r.fulfill({json:{...data, subnets:[...data.subnets, tiny], _totals:{...data._totals, subnets:4}}}))
  await page.goto('/#network')
  await page.getByLabel('Filter networks').fill('10.')
  const firsts = page.locator('.quick-nets tr[data-list-row] td:first-child strong')
  await expect(page.locator('.quick-nets tfoot')).toContainText('1 tiny network ·')
  await page.getByRole('button', { name: '10.40.0.0/16' }).click()
  await page.locator('.quick-nets tbody').getByRole('button', { name: '1 tiny' }).click()
  await expect.poll(async () => new Set(await firsts.allTextContents()).size).toBe(4)
  await expect(page.locator('.net-bar > span').first()).toHaveText(/^4 networks/)
  const row = page.locator('.quick-nets tr[data-list-row]', {hasText:'10.40.0.0/29'})
  await row.click()
  await expect(page.locator('.group-details')).toContainText('4 addresses')
  await expect(page.locator('.group-details').getByRole('button',{name:'Reserve an IP'})).toBeEnabled()
})

test.describe('old links in the short view', () => {
  test('#network?site=…&subnet=… filters the one list, without moving the page', async ({ page }) => {
    await installBaselineWorld(page)
    await page.goto('/#network?site=baseline-site&subnet=10.20')
    await expect(page.locator('.quick-nets tr[data-list-row] td:first-child')).toContainText(['10.20.0.0/24'])
    await expect(page.getByLabel('Filter networks')).toHaveValue('10.20')
    await expect(page.locator('.quick-nets')).toContainText('Site: baseline-site')
    await expect(page.getByRole('tab', {name:/^Networks/})).toHaveAttribute('aria-selected', 'true')
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    await page.goto('/#network?subnet=10.10')
    await expect(page.locator('.quick-nets tr[data-list-row] td:first-child')).toContainText(['10.10.0.0/24'])
  })
})
