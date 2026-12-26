import { test, expect } from './fixtures'
import { installBaselineWorld } from './page-fixtures'

// UX round 3, item 15, the owner's pick B 1: the page title sits in the top bar
// on every page, so History and the More pages match the five main pages, and
// the search box and the tabs land in the same place on each.
test.use({ viewport: { width: 1440, height: 900 } })

const PAGES = [
  ['dns', 'DNS', true], ['network', 'Addresses', true], ['history', 'History', true],
  ['assets', 'Devices', true], ['value', 'Monthly report', true], ['ai', 'Ask AI', false],
  ['protected-names', 'Risky names', true],
] as const

async function place(page, hash: string) {
  await page.goto('/#' + hash)
  await expect(page.locator('.calm-top h1')).toBeVisible()
  const search = await page.locator('.calm-top .search').boundingBox()
  const tabs = page.locator('main [role=tablist]').first()
  const tab = (await tabs.count()) ? await tabs.locator('[role=tab]').first().boundingBox() : null
  return { search, tab }
}

test('every page has its title in the top bar, and the search box and tabs in one place', async ({ page }) => {
  await installBaselineWorld(page)
  const dns = await place(page, 'dns')
  for (const [hash, title, tabbed] of PAGES) {
    const here = await place(page, hash)
    await expect(page.locator('.calm-top h1'), hash).toHaveText(title)
    // One title, up top: none left in the page.
    await expect(page.locator('main h1:not(.sr-only)'), hash).toHaveCount(0)
    expect(here.search, hash).toEqual(dns.search)
    if (tabbed) {
      expect(here.tab, hash).not.toBeNull()
      expect(Math.round(here.tab!.x), hash).toBe(Math.round(dns.tab!.x))
      expect(Math.round(here.tab!.y), hash).toBe(Math.round(dns.tab!.y))
    }
  }
})

test('History says when it was read beside the search, and Find a change sits at the end of its tabs', async ({ page }) => {
  await installBaselineWorld(page)
  await page.goto('/#history')
  await expect(page.locator('.calm-top #calm-time')).toContainText('Updated')
  const row = await page.locator('main .page-tabs-row').first().boundingBox()
  const find = await page.getByRole('searchbox', { name: 'Find a change' }).boundingBox()
  expect(find!.y).toBeGreaterThanOrEqual(row!.y - 2)
  expect(find!.y + find!.height).toBeLessThanOrEqual(row!.y + row!.height + 2)
  expect(Math.round(find!.x + find!.width)).toBeGreaterThan(Math.round(row!.x + row!.width) - 24)
})

test('Devices says when it was read beside the search, and its count is clear of the ⓘ button', async ({ page }) => {
  await installBaselineWorld(page)
  await page.goto('/#assets')
  await expect(page.locator('.calm-top #calm-time')).toContainText('Updated')
  const count = page.locator('[data-ev-count]').first()
  await expect(count).toBeVisible()
  const info = page.locator('[data-panel-id="assets-list"] [data-panel-help-toggle]').first()
  const [a, b] = await Promise.all([count.boundingBox(), info.boundingBox()])
  const apart = a!.x + a!.width <= b!.x || b!.x + b!.width <= a!.x || a!.y + a!.height <= b!.y || b!.y + b!.height <= a!.y
  expect(apart).toBe(true)
})

test('at 1024 wide too, the top-bar title starts where the page below it starts', async ({ page }) => {
  await installBaselineWorld(page)
  await page.setViewportSize({ width: 1024, height: 900 })
  for (const hash of ['dns', 'history', 'assets']) {
    await page.goto('/#' + hash)
    const h1 = page.locator('.calm-top h1')
    const first = page.locator('main [role=tablist]').first().locator('[role=tab]').first()
    await expect(h1, hash).toBeVisible()
    await expect(first, hash).toBeVisible()
    const [title, tab] = await Promise.all([h1.boundingBox(), first.boundingBox()])
    expect(Math.round(tab!.x), hash).toBe(Math.round(title!.x))
  }
})
