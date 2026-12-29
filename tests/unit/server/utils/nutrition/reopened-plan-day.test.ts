import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshReopenedPlanDay } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findMany: vi.fn(async () => [{ date: new Date('2026-03-30T00:00:00Z') }]) }
  }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York'),
  getUserLocalDate: vi.fn((_zone: string, instant?: Date) =>
    instant ? new Date('2026-03-29T00:00:00Z') : new Date('2026-03-30T00:00:00Z')
  )
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => true)
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn(async () => [{ date: new Date('2026-03-30T00:00:00Z') }])
  }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { refreshPlannedDays: vi.fn() }
}))

describe('refreshReopenedPlanDay', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refreshes the planned day when the recording lies on another local day', async () => {
    await refreshReopenedPlanDay('user-1', 'plan-1', new Date('2026-03-30T00:30:00Z'), 'Test')

    expect(metabolicService.calculateFuelingPlanForDate).toHaveBeenCalledWith(
      'user-1',
      new Date('2026-03-30T00:00:00Z'),
      { persist: true }
    )
  })
})
