import { test, expect } from './fixtures'
import { dataPayload, installBaselineWorld } from './page-fixtures'

// UX round 3, item 10, the owner's pick A 1: one ••• menu per network row in
// place of the Reserve next free and Return an IP links.
test.use({ viewport: { width: 1440, height: 900 } })

async function world(page, subnets?) {
  await installBaselineWorld(page)
  await page.route('**/api/vault/write-target*', (r) => r.fulfill({ json: { known: true, writable: true, tenant: 'baseline-tenant/-' } }))
  await page.route('**/api/mcp/write-status*', (r) => r.fulfill({ json: { mcp: true } }))
  await page.route('**/api/selfservice/allocate', (r) => r.fulfill({ json: { ok: true, account: 'baseline-tenant/-', addresses: [{ address: '10.30.0.250' }] } }))
  if (subnets) {
    const data = dataPayload()
    await page.route('**/api/data*', (r) => r.fulfill({ json: { ...data, subnets: subnets(data) } }))
  }
  await page.goto('/#network')
}

test('each network row has one ••• menu, and no Reserve or Return link of its own', async ({ page }) => {
  await world(page)
  const table = page.locator('.quick-nets table')
  await expect(table.locator('thead th').last()).toHaveText('Actions')
  const rows = table.locator('tbody tr')
  await expect(rows).toHaveCount(3)
  for (const row of await rows.all()) {
    await expect(row.getByRole('button', { name: /^Actions for 10\.\d+\.0\.0\/24$/ })).toHaveCount(1)
    await expect(row.getByText(/Reserve next free|Return an IP/)).toHaveCount(0)
  }
  // The menu opens under its button, right edges lined up, with its three jobs.
  const button = rows.nth(1).getByRole('button', { name: /^Actions for/ })
  await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveText(['Reserve next free', 'Return an IP', 'Show IP space'])
  const [b, m] = await Promise.all([button.boundingBox(), menu.boundingBox()])
  expect(m!.y).toBeGreaterThanOrEqual(b!.y + b!.height)
  expect(Math.abs(m!.x + m!.width - (b!.x + b!.width))).toBeLessThan(16)
  await menu.getByRole('menuitem', { name: 'Reserve next free' }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.20\.0\.0\/24/)
})

test('Return an IP opens the Return an IP job for that network', async ({ page }) => {
  await world(page)
  const row = page.locator('.quick-nets tbody tr').nth(1)
  await row.getByRole('button', { name: /^Actions for/ }).click()
  await page.getByRole('menuitem', { name: 'Return an IP' }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page).toHaveURL(/#automate\?job=giveback&/)
  const hash = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  expect(hash.get('subnet')).toBe('ipam/subnet/baseline-2')
  expect(hash.get('network')).toBe('10.20.0.0/24')
  await expect(page.locator('.quick-nets')).toHaveCount(0)
  await expect(page.locator('[data-automate-job="giveback"]')).toBeVisible()
})

test('the menu works from the keyboard: Enter opens it, the arrows move, Escape closes it', async ({ page }) => {
  await world(page)
  const button = page.locator('.quick-nets tbody tr').first().getByRole('button', { name: /^Actions for/ })
  await button.focus()
  await page.keyboard.press('Enter')
  const reserve = page.getByRole('menuitem', { name: 'Reserve next free' })
  await expect(reserve).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Return an IP' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  // The down arrow opens it too, and Enter picks.
  await page.keyboard.press('ArrowDown')
  await expect(reserve).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
})

test('a press outside closes the menu', async ({ page }) => {
  await world(page)
  await page.locator('.quick-nets tbody tr').first().getByRole('button', { name: /^Actions for/ }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.locator('.net-bar span').click()
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('a network in more than one IP space keeps Reserve greyed in its menu, with the reason', async ({ page }) => {
  await world(page, (data) => [data.subnets[0], { ...data.subnets[0], id: 'ipam/subnet/twin' }])
  const rows = page.locator('.quick-nets tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Overlapping network')
  await rows.first().getByRole('button', { name: /^Actions for/ }).click()
  const reserve = page.getByRole('menuitem', { name: /Reserve next free/ })
  await expect(reserve).toHaveAttribute('aria-disabled', 'true')
  await expect(reserve).toContainText('This network is in more than one IP space. Check the IP space before reserving')
  await reserve.click({ force: true })
  await expect(page.locator('.inline-change')).toHaveCount(0)
  // Return an IP names the network by its own id, so it stays.
  await expect(page.getByRole('menuitem', { name: 'Return an IP' })).not.toHaveAttribute('aria-disabled', 'true')
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })
  test('a tap opens the menu and picks from it', async ({ page }) => {
    await world(page)
    const button = page.locator('.quick-nets tbody tr').first().getByRole('button', { name: /^Actions for/ })
    await button.tap()
    await page.getByRole('menuitem', { name: 'Reserve next free' }).tap()
    await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
  })
})
