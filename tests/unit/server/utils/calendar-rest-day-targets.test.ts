import { expect, it, vi } from 'vitest'
import { getCalendarDataForUser } from '../../../../server/utils/calendar-data'
import { metabolicService } from '../../../../server/utils/services/metabolicService'

const day = vi.hoisted(() => ({
  record: {} as any
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: async () => ({}) },
    dailyMetric: { findMany: async () => [] },
    plannedWorkout: { findMany: async () => [] }
  }
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: async () => [day.record] }
}))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/calendarNoteRepository', () => ({
  calendarNoteRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findManyByWorkoutIds: async () => new Set() }
}))
vi.mock('../../../../server/utils/cleared-legacy-metrics', () => ({
  withoutClearedMetrics: async () => []
}))
vi.mock('../../../../server/utils/services/bodyMeasurementService', () => ({
  applyMeasurementCorrections: async () => []
}))
vi.mock('../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 75 }) }
}))
vi.mock('../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: async () => ({})
}))
vi.mock('../../../../server/utils/nutrition/race-sessions', () => ({
  loadRaceSessions: async () => []
}))
vi.mock('../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getMetabolicStatesForRange: vi.fn().mockResolvedValue(new Map()),
    calculateFuelingPlansForRange: vi.fn()
  }
}))

it('estimates the targets of a rest day that has food but no plan, without storing them', async () => {
  const date = new Date('2026-03-08')
  day.record = { id: 'n1', date, calories: 300, carbs: 30, fuelingPlan: null, carbsGoal: null }
  vi.mocked(metabolicService.calculateFuelingPlansForRange).mockResolvedValue(
    new Map([
      [
        '2026-03-08',
        {
          success: true,
          skipped: false,
          plan: { dailyTotals: { calories: 2000, carbs: 240, protein: 120, fat: 70 } }
        }
      ]
    ])
  )

  const { nutritionByDate } = await getCalendarDataForUser('athlete', date, date, {
    includeGoals: false,
    includeThresholds: false,
    includePersonalBests: false
  })

  expect(nutritionByDate['2026-03-08']).toMatchObject({ carbsGoal: 240, carbs: 30 })
  expect(metabolicService.calculateFuelingPlansForRange).toHaveBeenCalledWith(
    'athlete',
    date,
    date,
    expect.objectContaining({ persist: false })
  )
})
