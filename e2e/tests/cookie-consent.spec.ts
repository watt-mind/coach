import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

test('Google Analytics loads only after the visitor accepts, and stops when they reject', async ({
  page,
  context
}) => {
  const googleRequests: string[] = []
  await context.route(/googletagmanager|google-analytics/, (route) => {
    googleRequests.push(route.request().url())
    return route.fulfill({ contentType: 'text/javascript', body: '' })
  })
  const banner = page.getByRole('region', { name: 'Cookies' })
  const reject = banner.getByRole('button', { name: 'Reject' })
  const answer = async () =>
    (await context.cookies()).find((cookie) => cookie.name === 'cw_cookie_consent')?.value

  await page.goto('/pricing', { waitUntil: 'networkidle' })
  await expect(banner).toBeVisible()
  expect(googleRequests).toEqual([])

  await banner.getByRole('button', { name: 'Accept' }).click()
  await expect(banner).toBeHidden()
  await expect.poll(() => googleRequests.length).toBeGreaterThan(0)
  expect(await answer()).toBe('all')

  await page.reload({ waitUntil: 'networkidle' })
  await expect(banner).toBeHidden()

  await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
  await expect(banner).toBeFocused()
  await Promise.all([page.waitForEvent('load'), reject.click()])
  expect(await answer()).toBe('essential')

  googleRequests.length = 0
  await page.goto('/', { waitUntil: 'networkidle' })
  await expect(banner).toBeHidden()
  expect(googleRequests).toEqual([])
})

test('a rejection in one tab stops the statistics in the other', async ({ page, context }) => {
  await context.route(/googletagmanager|google-analytics/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  )
  const other = await context.newPage()
  await page.goto('/pricing', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await other.goto('/pricing', { waitUntil: 'networkidle' })
  await expect(other.locator('script[data-gtag]')).toHaveCount(1)

  await page.getByRole('contentinfo').getByRole('button', { name: 'Cookie settings' }).click()
  await page.getByRole('button', { name: 'Reject', exact: true }).click()

  await expect(other.locator('script[data-gtag]')).toHaveCount(0)
  await expect(page.locator('script[data-gtag]')).toHaveCount(0)
})
