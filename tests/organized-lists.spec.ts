import { test, expect } from './fixtures'
import { HOST_TRIAGE, installFixtures } from './page-fixtures'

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
      const healthy = list.getByRole('button',{name:/Active.*9,999/})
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
    test('all device types are reachable without paging', async ({page}) => {
      await installFixtures(page,'assets')
      await page.route('**/api/csp/asset-filters*',r=>r.fulfill({json:{availability:'ok',total:10000,
        types:[{label:'Laptop',count:9999},{label:'Unclassified',count:1}]}}))
      await page.route('**/api/csp/assets?*',r=>r.fulfill({json:{availability:'ok',total:10000,has_more:true,
        rows:[{cqid:'test',name:'sample',type:'Laptop',managed:true}]}}))
      await page.goto('/#assets')
      const types = page.getByRole('group',{name:'All devices by type'})
      await expect(types.getByRole('button').first()).toContainText('Type unknown')
      await expect(types).toContainText('9,999')
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1)
      await types.getByRole('button').first().press('Enter')
      await expect(page).toHaveURL(/type=Unclassified/)
      await page.goBack()
      await expect(types).toBeVisible()
    })
  })
}
