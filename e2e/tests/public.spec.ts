import { expect, test } from '@playwright/test'

test.describe('public pages', () => {
  test('landing page renders', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveTitle(/AI endurance coach/i)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  })

  test('landing page has an address in each language', async ({ page }) => {
    await page.goto('/de', { waitUntil: 'domcontentloaded' })

    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/de$/)
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1)
  })

  test('pricing page renders', async ({ page }) => {
    await page.goto('/pricing', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveTitle(/Pricing/i)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  })

  test('changelog lists the releases without signing in', async ({ page }) => {
    await page.goto('/changelog', { waitUntil: 'domcontentloaded' })

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Changelog')
    await expect(page.locator('article#v0\\.5\\.25').getByRole('listitem').first()).toBeVisible()
  })

  test('login page redirects unauthenticated dashboard access', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Welcome/i)
  })

  test('privacy and terms policy pages render', async ({ page }) => {
    await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/privacy/)

    await page.goto('/terms', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/terms/)
  })
})
