import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../../server/utils/db'
import { metabolicService } from '../../../../../../server/utils/services/metabolicService'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'w1')

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC', weight: 70, ftp: 250 }))
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findFirst: vi.fn() },
    sportSettings: { findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ currentCarbMax: 60 }))
}))
vi.mock('../../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))

const ride = {
  id: 'w1',
  type: 'Ride',
  title: 'Ride',
  date: new Date('2026-07-22T00:00:00Z'),
  startTime: '08:00',
  durationSec: 7200,
  workIntensity: 0.75
}
const getFueling = async () =>
  ((await import('../../../../../../server/api/workouts/planned/[id]/fueling.get')).default as any)(
    {}
  )

describe('GET /api/workouts/planned/:id/fueling', () => {
  const dayPlan = vi.spyOn(metabolicService, 'calculateFuelingPlanForDate')

  beforeEach(() => {
    dayPlan.mockReset()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(ride as any)
  })

  it('returns the targets of this workout from the plan of its day', async () => {
    dayPlan.mockResolvedValue({
      plan: {
        windows: [
          { type: 'PRE_WORKOUT', targetCarbs: 33, plannedWorkoutIds: ['w1', 'w2'] },
          { type: 'INTRA_WORKOUT', targetCarbs: 44, plannedWorkoutId: 'w1' },
          { type: 'INTRA_WORKOUT', targetCarbs: 55, plannedWorkoutId: 'w2' }
        ],
        dailyTotals: { fuelState: 3 }
      }
    } as any)

    const { fuelingPlan } = await getFueling()

    expect(dayPlan).toHaveBeenCalledWith('user-1', ride.date, { persist: false })
    expect(fuelingPlan.windows.map((window: any) => window.targetCarbs)).toEqual([33, 44])
    expect(fuelingPlan.dailyTotals.fuelState).toBe(3)
  })

  it('takes the notes from the same windows as the targets', async () => {
    // The ride is Train Low, but its shared pre window follows the session before it
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue({
      ...ride,
      fuelingStrategy: 'TRAIN_LOW'
    } as any)
    dayPlan.mockResolvedValue({
      plan: {
        windows: [
          { type: 'PRE_WORKOUT', targetCarbs: 80, plannedWorkoutIds: ['w0', 'w1'] },
          { type: 'POST_WORKOUT', plannedWorkoutIds: ['w0', 'w1'], notes: ['More protein'] }
        ],
        notes: ['About another session']
      }
    } as any)

    expect((await getFueling()).fuelingPlan.notes).toEqual(['More protein'])
  })

  it('calculates a workout that its day does not count on its own', async () => {
    const dailyTotals = { fuelState: 1, carbs: 196, calories: 3418 }
    dayPlan.mockResolvedValue({ plan: { windows: [{ type: 'DAILY_BASE' }], dailyTotals } } as any)
    const { fuelingPlan } = await getFueling()
    expect(fuelingPlan.windows.some((window: any) => window.type === 'INTRA_WORKOUT')).toBe(true)
    expect(fuelingPlan.dailyTotals).toEqual(dailyTotals)
  })

  it.each([{ completionStatus: 'SKIPPED' }, { type: 'Rest' }, { category: 'Note' }])(
    'has no fueling for %o',
    async (change) => {
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue({ ...ride, ...change } as any)
      expect((await getFueling()).fuelingPlan).toBeNull()
    }
  )
})
