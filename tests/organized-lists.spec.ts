import { test, expect } from './fixtures'
import { HOST_TRIAGE, installBaselineWorld, installFixtures } from './page-fixtures'

for (const width of [390, 1440]) for (const theme of ['light','dark']) {
  test.describe(`${width} ${theme}`, () => {
    test.beforeEach(async ({page}) => {
      await page.setViewportSize({width, height:900})
      await page.addInitScript(t => localStorage.setItem('theme',t), theme)
    })
    test('a late outage is above 9,999 healthy servers and groups survive reload', async ({page}) => {
      await installFixtures(page,'infra')
      const rows = Array.from({length:10000}, (_,i) => ({
        ...HOST_TRIAGE.rows[0], id:'infra/host/test-'+i, name:'test-host-'+i,
        ip:'', location:'', status:i === 9999 ? 'offline' : 'active', offline_since:null,
      }))
      await page.route('**/api/csp/host-triage*', r => r.fulfill({json:{...HOST_TRIAGE,rows,total:10000}}))
      await page.goto('/#infra')
      const list = page.locator('[data-server-list]')
      await expect(list.locator('[data-server-row]').first()).toContainText('test-host-9999')
      const healthy = list.getByRole('button',{name:/Active/})
      await expect(healthy).toHaveAttribute('aria-expanded','false')
      await healthy.press('Enter')
      await expect(healthy).toHaveAttribute('aria-expanded','true')
      await page.reload()
      await expect(healthy).toHaveAttribute('aria-expanded','true')
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1)
      await list.getByRole('textbox').fill('test-host-9001')
      await expect(list.locator('[data-server-row]')).toHaveCount(1)
    })
    test('history, log and search expose problems and remain keyboard accessible', async ({page}) => {
      await installBaselineWorld(page)
      const rows = Array.from({length:30}, (_, i) => ({
        id:'test-'+i, user:'operator', who_kind:'person', action:'UPDATE', resource:'record',
        resource_name:'sample-'+i+'.example', result:i === 29 ? 'failed' : 'success',
        ts:new Date(Date.now() - (i + 1)*1000).toISOString(),
      }))
      await page.route('**/api/csp-audit*',r=>r.fulfill({json:{rows,count:30,status:'ok',truncated:false}}))
      const entries = ['read','rbac_denied','update-error'].map((event,seq)=>({
        actor:'test', event, seq, ts:Math.floor(Date.now()/1000)-seq, detail:{},
      }))
      await page.route('**/api/audit/log*',r=>r.fulfill({json:{entries,total:3,chain_valid:true,append_failures:0}}))
      await page.route('**/api/data',r=>r.fulfill({json:{
        hosts:Array.from({length:50},(_,i)=>({name:'sample-host-'+i})),
        zones:[{fqdn:'sample.example'}],_totals:{hosts:10000},
      }}))
      await page.goto('/#history')
      const people = page.locator('[data-changes-people-list]')
      await people.getByRole('button',{name:/30 changes.*1 failed/}).press('Enter')
      await expect(people.locator('[data-flag="failed"]')).toHaveCount(1)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1)
      await page.goto('/#audit')
      const log = page.locator('[data-panel-id="audit-log"]')
      await expect(log.locator('.section-toggle').first()).toContainText('Needs a look')
      const failed = log.getByRole('button',{name:/Needs a look/})
      await failed.press('Space')
      await expect(failed).toHaveAttribute('aria-expanded','false')
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1)
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog',{name:'Command palette'})
      await palette.locator('input').fill('sample')
      await expect(palette.getByRole('group',{name:'Servers'})).toContainText('50 found')
      await expect(palette.getByRole('group',{name:'DNS zones'})).toContainText('sample.example')
      await expect(palette).toContainText('Searched pages, hosts, zones')
      await expect(palette).toContainText('More matches may exist')
      await palette.getByRole('option',{name:'Show 25 more servers'}).click()
      await expect(palette.getByRole('group',{name:'Servers'}).getByRole('option')).toHaveCount(38)
      await page.keyboard.press('Escape')
      await expect(palette).toBeHidden()
    })
    test('device groups count this page and unknown devices remain one click away', async ({page}) => {
      await installFixtures(page,'assets')
      await page.route('**/api/csp/asset-filters*',r=>r.fulfill({json:{availability:'ok',total:10000,
        types:[{label:'Laptop',count:9999},{label:'Unclassified',count:1}]}}))
      await page.route('**/api/csp/assets?*',r=>r.fulfill({json:{availability:'ok',total:10000,has_more:true,
        rows:[{cqid:'test',name:'sample',type:'Laptop',managed:true}]}}))
      await page.goto('/#assets')
      const list = page.locator('[data-panel-id="assets-list"]')
      await expect(list).toContainText('1 device on this page')
      await expect(list.locator('.list-band')).toHaveCount(1)
      await expect(list.locator('.band-count')).toHaveText('1')
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1)
      await page.locator('[data-asset-headline] a').press('Enter')
      await expect(page).toHaveURL(/type=Unclassified/)
      await page.goBack()
      await expect(list.locator('.band-count')).toHaveText('1')
    })
  })
}

test('server groups keep all 30 outages, sort controls and links', async ({page}) => {
  await installFixtures(page, 'infra')
  const rows = Array.from({length:30}, (_,i) => ({
    id:'infra/host/check-'+i, name:'check-'+String(i).padStart(2,'0'), status:'offline',
    location:'', version:'1', reasons:[], ip:'',
  }))
  await page.route('**/api/csp/host-triage*', r=>r.fulfill({json:{...HOST_TRIAGE, rows, total:30}}))
  await page.goto('/#infra')
  const list = page.locator('[data-server-list]')
  await expect(list.locator('.band-count')).toContainText('30')
  await list.getByRole('button',{name:'Show 25 more'}).press('Enter')
  await list.getByRole('button',{name:'Show 1 more'}).press('Enter')
  await expect(list.locator('[data-server-row]')).toHaveCount(30)
  await expect(list.getByRole('link',{name:'check-29'})).toHaveAttribute('href',/#dossier.*check-29/)
  await list.getByRole('button',{name:'Server',exact:true}).click()
  await expect(list.locator('th').first()).toHaveAttribute('aria-sort','ascending')
  await page.reload()
  await expect(list.locator('[data-server-row]')).toHaveCount(30)
  await expect(list.locator('th').first()).toHaveAttribute('aria-sort','ascending')
})

test('all 60 nightly entries remain reachable with the failure first', async ({page}) => {
  await installBaselineWorld(page)
  const entries = Array.from({length:61}, (_,seq)=>({
    actor:'overnight-update', event:'auto-update-result', ts:Math.floor(Date.now()/1000)-61+seq,
    seq, detail:{outcome:seq ? 'no-update' : 'failed', from:'v1.0.'+seq},
  }))
  await page.route('**/api/audit/log*',r=>r.fulfill({json:{entries,total:61,chain_valid:true,append_failures:0}}))
  await page.goto('/#audit')
  const log = page.locator('[data-panel-id="audit-log"]')
  await log.getByRole('button',{name:'60 nightly checks, nothing new'}).press('Enter')
  await log.getByRole('button',{name:'Show 25 more'}).press('Enter')
  await log.getByRole('button',{name:'Show 11 more'}).press('Enter')
  await expect(log.locator('tbody tr:has(td):not([data-group-more])')).toHaveCount(62)
  await expect(log.locator('tbody tr:has(td):not([data-group-more])').first()).toContainText('failed')
  await expect(log.locator('tbody tr:has(td):not([data-group-more])').filter({hasText:'no-update'})).toHaveCount(60)
})
