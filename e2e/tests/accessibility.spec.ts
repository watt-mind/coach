import { createRequire } from 'node:module'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/test-fixtures.ts'

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js')

const ATHLETE_PAGES = [
  '/dashboard',
  '/activities',
  '/workouts',
  '/workouts/planned/e2e-planned-today',
  '/plan',
  '/performance',
  '/fitness',
  '/nutrition',
  '/chat',
  '/library/workouts',
  '/profile/settings?tab=basic',
  '/profile/goals',
  '/settings/billing'
]
const COACH_PAGES = ['/coaching', '/coaching/athletes', '/coaching/calendar']

/** Serious problems axe finds against WCAG 2.2 A and AA, one line per element. */
async function problems(page: Page, path: string) {
  await page.goto(path)
  await expect(page.locator('#main-content')).toBeVisible()
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
  await page.addScriptTag({ path: axePath })
  return page.evaluate(async () => {
    const result = await (window as any).axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      // Reports a badge or avatar inside a button that has a full name of its own.
      rules: { 'label-content-name-mismatch': { enabled: false } }
    })
    return result.violations.flatMap((rule: any) =>
      rule.nodes.map((node: any) => `${rule.id}: ${node.target.join(' ')} ${node.html}`)
    )
  })
}

test.describe('Accessibility', () => {
  test.describe.configure({ mode: 'parallel' })
  test.use({ contextOptions: { reducedMotion: 'reduce' } })

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const path of ATHLETE_PAGES) {
      test(`${path} has no serious problems in ${colorScheme} mode`, async ({ authedPage }) => {
        await authedPage.addInitScript(
          (mode) => localStorage.setItem('nuxt-color-mode', mode),
          colorScheme
        )
        expect(await problems(authedPage, path)).toEqual([])
      })
    }
  }

  for (const path of COACH_PAGES) {
    test(`${path} has no serious problems`, async ({ adminPage }) => {
      expect(await problems(adminPage, path)).toEqual([])
    })
  }

  test('the first Tab offers to skip the menu', async ({ authedPage }) => {
    await authedPage.goto('/dashboard')
    await expect(authedPage.locator('#main-content')).toBeVisible()
    await authedPage.keyboard.press('Tab')
    const skipLink = authedPage.locator('.skip-link')
    await expect(skipLink).toBeFocused()
    await expect(skipLink).toBeInViewport()
    await authedPage.keyboard.press('Enter')
    await expect(authedPage.locator('#main-content')).toBeFocused()
  })
})
