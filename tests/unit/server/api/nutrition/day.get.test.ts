import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../server/api/nutrition/[id].get'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('getRouterParam', () => '2026-07-21')
  vi.stubGlobal('getQuery', () => ({}))
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { llmUsage: { findFirst: vi.fn(async () => null) } }
}))
vi.mock('../../../../../server/utils/nutrition/excluded-meals', () => ({
  loadMealMarker: vi.fn(async () => (meal: any) => meal)
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate: vi.fn(), getById: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    preloadMetabolicStateWindow: async () => ({ nutritionByDate: new Map() }),
    getMetabolicStateForDate: async () => ({ startingGlycogen: 80, startingFluid: 0 }),
    getDailyTimeline: async () => ({ points: [], liveStatus: {}, journeyEvents: [] }),
    calculateFuelingPlanForDate: async () => ({
      plan: { windows: [], dailyTotals: { calories: 2500, carbs: 300, protein: 112, fat: 70 } }
    })
  }
}))

const breakfast = {
  type: 'DAILY_BASE',
  windowKey: 'DAILY_BASE:breakfast',
  slotName: 'Breakfast',
  startTime: '2026-07-21T08:00:00.000Z',
  endTime: '2026-07-21T09:00:00.000Z'
}

const goalsOf = async (isManualLock: boolean) => {
  vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
    id: 'n1',
    date: new Date('2026-07-21T00:00:00Z'),
    fuelingPlan: null,
    isManualLock,
    caloriesGoal: 3000,
    carbsGoal: 400,
    proteinGoal: null,
    fatGoal: 60
  } as any)
  const day = await (handler as any)({})
  return [day.caloriesGoal, day.carbsGoal, day.proteinGoal, day.fatGoal]
}

describe('nutrition day without stored windows (CW-1391)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps targets set by hand and estimates the others', async () => {
    expect(await goalsOf(true)).toEqual([3000, 400, 112, 60])
    expect(await goalsOf(false)).toEqual([2500, 300, 112, 70])
  })

  it.each([null, { windows: [] }])(
    'estimates the windows for a stored plan of %j',
    async (plan) => {
      vi.spyOn(metabolicService, 'calculateFuelingPlanForDate').mockResolvedValueOnce({
        plan: { windows: [breakfast], dailyTotals: { calories: 2500, carbs: 300 } }
      } as any)
      vi.spyOn(nutritionPlanService, 'findPlanForDate').mockResolvedValueOnce({
        meals: [
          {
            id: 'm1',
            windowType: breakfast.windowKey,
            status: 'PLANNED',
            mealJson: { title: 'Oats' }
          }
        ]
      } as any)
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        id: 'n1',
        date: new Date('2026-07-21T00:00:00Z'),
        fuelingPlan: plan
      } as any)

      const day = await (handler as any)({})

      expect(day.fuelingPlan.windows).toMatchObject([
        { slotName: 'Breakfast', lockedMealId: 'm1', lockedMeal: { title: 'Oats' } }
      ])
    }
  )
})
