import { test, expect } from '../fixtures/test-fixtures.ts'
import { ActivitiesPage } from '../pages/ActivitiesPage.ts'
import { NutritionPage } from '../pages/NutritionPage.ts'

test.describe('Activities & Fitness / Health Tracking', () => {
  test('renders activities page with seeded workouts list', async ({ authedPage }) => {
    const activities = new ActivitiesPage(authedPage)
    await activities.goto()

    await expect(authedPage).toHaveURL(/\/activities/)
    await expect(authedPage).toHaveTitle(/Calendar/i)

    // Verify activities page or seeded workout content is rendered
    await expect(authedPage.getByText(/E2E|Activities|Workouts|Ride|Run/i).first()).toBeVisible()
  })

  test('loads the details of a workout and the athlete profile', async ({ authedPage }) => {
    const listRes = await authedPage.request.get('/api/workouts?limit=1')
    expect(listRes.status()).toBe(200)
    const [workout] = await listRes.json()
    expect(workout?.id).toBeTruthy()

    for (const path of [`/api/workouts/${workout.id}`, '/api/scores/athlete-profile']) {
      const res = await authedPage.request.get(path)
      expect(res.status(), path).toBe(200)
    }
  })

  test('renders fitness & health tracking page', async ({ authedPage }) => {
    await authedPage.goto('/fitness', { waitUntil: 'domcontentloaded' })

    await expect(authedPage).toHaveURL(/\/fitness/)
    await expect(authedPage).toHaveTitle(/Fitness|Health/i)
  })

  test('renders nutrition tracking page and handles date navigation', async ({ authedPage }) => {
    const nutrition = new NutritionPage(authedPage)
    await nutrition.goto()

    await expect(authedPage).toHaveURL(/\/nutrition/)
    await expect(authedPage).toHaveTitle(/Nutrition|Metabolic/i)

    // Test specific date navigation
    await nutrition.goto('2026-07-25')
    await expect(authedPage).toHaveURL(/\/nutrition\/2026-07-25/)
  })
})
