import { it, expect, vi } from 'vitest'
import { nutritionTools } from '../../../../../server/utils/ai-tools/nutrition'
import { normalizeFoodItem } from '../../../../../server/utils/services/nutritionDatabaseService'
const { getForUser, timeline, lookup, search, plans } = vi.hoisted(() => ({
  getForUser: vi.fn(),
  timeline: vi.fn(),
  lookup: vi.fn(),
  search: vi.fn(),
  plans: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: async () => ({ weight: 70, ftp: 250 }) } }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser }
}))
vi.mock(
  '../../../../../server/utils/services/nutritionDatabaseService',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    nutritionDatabaseService: { lookupFoodBarcode: lookup, searchFoodDatabase: search }
  })
)
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 70 }) }
}))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: async () => ({ currentCarbMax: 90, sweatRate: 0.8 })
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    preloadMetabolicStateWindow: async () => ({}),
    getMetabolicStateForDate: async () => ({}),
    getDailyTimeline: timeline,
    getWaveRange: async () => ({ currentHydrationDebtMl: 350 }),
    calculateFuelingPlansForRange: plans
  }
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { getLivePlan: async () => null, getPlanForRange: async () => null }
}))
const tools = nutritionTools('runner', 'America/Denver', {} as any)
const date = '2026-03-08'
it('keeps missing energy and macros unknown over a water-only period', async () => {
  getForUser.mockResolvedValue([
    { date: new Date(date), waterMl: 500, calories: 0, carbs: 0, protein: 0, fat: 0 }
  ])
  const result = await tools.get_nutrition_log.execute!({ start_date: date }, {} as any)
  expect(result).toMatchObject({
    entries: [{ macros: { calories: null, carbs: null } }],
    totals: { calories: null, protein: null, carbs: null, fat: null, water_ml: 500 },
    averages: { calories: null, protein: null, carbs: null }
  })
})

it('does not report a 0% minimum at an undefined time without timeline samples', async () => {
  timeline.mockResolvedValue({
    points: [],
    dayWorkouts: [],
    dayNutrition: null,
    liveStatus: {
      percentage: 70,
      state: 1,
      breakdown: { replenishment: { value: 0 }, depletion: [] }
    }
  })
  const result = await tools.get_daily_fueling_status.execute!({ date }, {} as any)
  expect(result).toMatchObject({
    energy_timeline: { minimum_level: null, summary: null, critical_drop_periods: null }
  })
})
