import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markExcludedMeal } from '../../../../../server/utils/nutrition/dietary-constraints'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'

const { findSettings, findPlans, findRecommendation } = vi.hoisted(() => ({
  findSettings: vi.fn(),
  findPlans: vi.fn(),
  findRecommendation: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'rec-1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-a' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    userNutritionSettings: { findUnique: findSettings },
    nutritionPlan: { findMany: findPlans },
    nutritionRecommendation: { findUnique: findRecommendation }
  }
}))

const satay = { title: 'Satay bowl', ingredients: [{ item: 'Peanut sauce' }] }
const rice = { title: 'Rice bowl', ingredients: [{ item: 'White rice' }] }

describe('saved meals against current allergies', () => {
  beforeEach(() => {
    findSettings.mockResolvedValue({ foodAllergies: ['PEANUTS'] })
  })

  it('marks a meal that no longer fits and clears an out-of-date mark', () => {
    expect(markExcludedMeal(satay, ['PEANUTS'])).toEqual({ ...satay, namesExcludedFood: true })
    expect(markExcludedMeal({ ...satay, namesExcludedFood: true }, [])).toEqual(satay)
    expect(markExcludedMeal(rice, ['PEANUTS'])).toBe(rice)
    expect(markExcludedMeal(null, ['PEANUTS'])).toBeNull()
  })

  it('marks saved plan meals when the plan is read, keeping every meal', async () => {
    findPlans.mockResolvedValue([
      {
        id: 'plan-1',
        meals: [satay, rice].map((mealJson, i) => ({
          id: `meal-${i}`,
          windowType: `DAILY_BASE:${i}`,
          date: new Date('2027-01-04'),
          scheduledAt: new Date(`2027-01-04T1${i}:00:00Z`),
          updatedAt: new Date('2027-01-01'),
          mealJson
        }))
      }
    ])

    const plan = await nutritionPlanService.getPlanForRange(
      'user-a',
      new Date('2027-01-04'),
      new Date('2027-01-05')
    )

    expect(plan!.meals.map((meal: any) => meal.mealJson)).toEqual([
      { ...satay, namesExcludedFood: true },
      rice
    ])
  })

  it('marks stored recommendation options when they are read', async () => {
    findRecommendation.mockResolvedValue({
      id: 'rec-1',
      userId: 'user-a',
      resultJson: { source: 'catalog', options: [satay, rice], recommendations: [satay, rice] }
    })
    const { default: handler } =
      await import('../../../../../server/api/nutrition/recommendations/[id].get')

    const { recommendation } = await (handler as any)({})

    const marked = [{ ...satay, namesExcludedFood: true }, rice]
    expect(recommendation.resultJson).toEqual({
      source: 'catalog',
      options: marked,
      recommendations: marked
    })
  })
})
