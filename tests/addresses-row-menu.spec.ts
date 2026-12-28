import { test, expect } from './fixtures'
import { dataPayload, installBaselineWorld } from './page-fixtures'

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

const rows = page => page.locator('.quick-nets tr[data-list-row]')
const details = page => page.locator('.quick-nets .group-details')
const reserve = page => details(page).getByRole('button', { name: 'Reserve an IP' })
const giveBack = page => details(page).getByRole('button', { name: 'Return an IP' })

test('the network opens in place with its own actions and addresses', async ({ page }) => {
  await world(page)
  await expect(rows(page)).toHaveCount(2)
  await expect(details(page).getByRole('heading', { name: '10.30.0.0/24' })).toBeVisible()
  await rows(page).nth(1).click()
  await expect(details(page).getByRole('link', { name: 'See its addresses' })).toBeVisible()
  await expect(giveBack(page)).toBeEnabled()
  await reserve(page).click()
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.20\.0\.0\/24/)
})

test('Return an IP opens under the selected row, and switching accounts clears it', async ({ page }) => {
  await world(page)
  await rows(page).nth(1).click()
  await giveBack(page).click()
  await expect(page.locator('.inline-change h3')).toHaveText(/^Return an IP to 10\.20\.0\.0\/24/)
  const field = page.getByPlaceholder('Full IP address')
  await field.fill('10.20.0.44')
  await page.evaluate(() => window.dispatchEvent(new Event('bx:tenant-changed')))
  await expect(page.locator('.inline-change')).toHaveCount(0)
  await expect(details(page).getByRole('heading', { name: '10.30.0.0/24' })).toBeVisible()
  await rows(page).nth(1).click()
  await giveBack(page).click()
  await expect(field).toHaveValue('')
})

test('Enter selects a network and Escape gives focus back to its button', async ({ page }) => {
  await world(page)
  const button = rows(page).first().getByRole('button')
  await button.press('Enter')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await button.press('Escape')
  await expect(button).toBeFocused()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.press('Space')
  await reserve(page).press('Enter')
  await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
})

test('an overlapping network keeps Reserve disabled with a reason and allows Return by id', async ({ page }) => {
  await world(page, (data) => [data.subnets[0], { ...data.subnets[0], id: 'ipam/subnet/twin' }])
  await page.getByLabel('Filter networks').fill('10.10')
  await expect(rows(page)).toHaveCount(2)
  await rows(page).first().click()
  await expect(page.locator('.quick-nets')).toContainText('Overlapping network')
  await expect(reserve(page)).toBeDisabled()
  await expect(details(page)).toContainText('This network is in more than one IP space. Open the network to see which one')
  await reserve(page).click({ force: true })
  await expect(page.locator('.inline-change')).toHaveCount(0)
  await expect(giveBack(page)).toBeEnabled()
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })
  test('a tap opens the network and picks Reserve', async ({ page }) => {
    await world(page)
    await rows(page).first().tap()
    await reserve(page).tap()
    await expect(page.locator('.inline-change h3')).toHaveText(/^Reserve next free in 10\.30\.0\.0\/24/)
  })
})
