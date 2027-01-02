import { expect, test, type Page } from '@playwright/test'
import { loginAs } from '../helpers/auth.ts'
import { createE2ePrisma } from '../helpers/db.ts'

const EMAIL = 'e2e-developer@coachwatts.test'

// A click that lands before the page is interactive is lost, so look at the result.
async function tick(page: Page, name: RegExp) {
  const box = page.getByRole('checkbox', { name })
  await expect(async () => {
    if (!(await box.isChecked())) await box.click()
    await expect(box).toBeChecked({ timeout: 1000 })
  }).toPass()
}

test('a developer signs up without the health consent and can become an athlete', async ({
  page
}) => {
  const { prisma, pool } = createE2ePrisma(process.env.DATABASE_URL!)
  const readUser = () => prisma.user.findUniqueOrThrow({ where: { email: EMAIL } })

  try {
    await prisma.user.deleteMany({ where: { email: EMAIL } })
    await prisma.user.create({ data: { email: EMAIL, name: 'E2E Developer', uiLanguage: 'en' } })
    await loginAs(page, EMAIL)

    await page.goto('/developer')
    await expect(page).toHaveURL(/\/onboarding\?redirect=/)
    await page.getByRole('link', { name: /Set up a developer account/ }).click()
    await expect(page).toHaveURL(/\/onboarding\/developer/)

    await expect(page.locator('button[type="submit"]')).toBeDisabled()
    await tick(page, /Accept legal terms/)
    await expect(page.locator('button[type="submit"]')).toBeDisabled()
    await tick(page, /only use test data/)
    await page.getByRole('button', { name: 'Create developer account' }).click()

    await expect(page).toHaveURL(/\/developer$/)
    await expect(page.getByText('Developer account: test data only')).toBeVisible()
    expect(await readUser()).toMatchObject({
      termsAcceptedAt: expect.any(Date),
      developerStatementAcceptedAt: expect.any(Date),
      healthConsentAcceptedAt: null
    })

    const app = await page.request.post('/api/developer/apps', {
      data: { name: 'E2E Developer App', redirectUris: ['https://example.com/callback'] }
    })
    expect(app.ok(), await app.text()).toBeTruthy()

    const connect = await page.request.post('/api/integrations/intervals', { data: {} })
    expect(connect.status()).toBe(403)

    await page.goto('/settings/apps')
    await expect(page.getByText('Developer account: test data only')).toBeVisible()
    await expect(page.getByText('Intervals.icu')).toHaveCount(0)

    await page.getByRole('link', { name: 'Switch to an athlete account' }).click()
    await expect(page).toHaveURL(/\/onboarding$/)
    await tick(page, /Accept legal terms/)
    await expect(page.locator('button[type="submit"]')).toBeDisabled()
    await tick(page, /health data processing/)
    await page.getByRole('button', { name: 'Accept and continue' }).click()
    await expect(page).not.toHaveURL(/\/onboarding/)
    expect((await readUser()).healthConsentAcceptedAt).toBeTruthy()
  } finally {
    await prisma.user.deleteMany({ where: { email: EMAIL } })
    await prisma.$disconnect()
    await pool.end()
  }
})
