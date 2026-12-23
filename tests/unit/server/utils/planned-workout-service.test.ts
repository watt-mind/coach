import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn() },
    plannedWorkout: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    $transaction: vi.fn()
  }
}))

vi.mock('../../../../server/utils/intervals', () => ({
  createIntervalsPlannedWorkout: vi.fn(),
  deleteIntervalsPlannedWorkout: vi.fn(),
  normalizeIntervalsSportType: vi.fn((value: string) => value),
  isIntervalsEventId: vi.fn(() => false),
  cleanIntervalsDescription: vi.fn((value: string) => value)
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    create: vi.fn(),
    getById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    calculateFuelingPlanForDate: vi.fn()
  }
}))

vi.mock('../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))

vi.mock('../../../../server/utils/workout-converter', () => ({
  WorkoutConverter: {
    toIntervalsICU: vi.fn()
  }
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

describe('normalizePlannedWorkoutDate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('preserves the literal calendar day from ISO timestamps with offsets', async () => {
    const { normalizePlannedWorkoutDate } =
      await import('../../../../server/utils/planned-workout-service')

    expect(normalizePlannedWorkoutDate('2026-07-16T00:00:00+02:00').toISOString()).toBe(
      '2026-07-16T00:00:00.000Z'
    )
  })

  it('keeps plain date strings at UTC midnight', async () => {
    const { normalizePlannedWorkoutDate } =
      await import('../../../../server/utils/planned-workout-service')

    expect(normalizePlannedWorkoutDate('2026-07-19').toISOString()).toBe('2026-07-19T00:00:00.000Z')
  })
})

describe('updatePlannedWorkoutForUser fueling', () => {
  const monday = new Date('2026-07-13T00:00:00.000Z')
  const tuesday = new Date('2026-07-14T00:00:00.000Z')

  async function update(body: Record<string, unknown>, date = monday, tracking = true) {
    const { plannedWorkoutRepository } =
      await import('../../../../server/utils/repositories/plannedWorkoutRepository')
    const { isNutritionTrackingEnabled } =
      await import('../../../../server/utils/nutrition/feature')
    const { metabolicService } = await import('../../../../server/utils/services/metabolicService')
    const { updatePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const { syncPlannedWorkoutToIntervals } =
      await import('../../../../server/utils/intervals-sync')
    vi.mocked(syncPlannedWorkoutToIntervals).mockResolvedValue({ synced: false } as any)
    const workout = { id: 'w1', date: monday, externalId: 'x', syncStatus: 'LOCAL_ONLY' }
    vi.mocked(plannedWorkoutRepository.getById).mockResolvedValue(workout as any)
    vi.mocked(plannedWorkoutRepository.update).mockResolvedValue({ ...workout, date } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(tracking)

    await updatePlannedWorkoutForUser('user-1', 'w1', body)

    return vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('regenerates both days when a workout moves', async () => {
    expect(await update({ date: '2026-07-14' }, tuesday)).toEqual([
      ['user-1', tuesday, { persist: true }],
      ['user-1', monday, { persist: true }]
    ])
  })

  it('regenerates once when the day is unchanged', async () => {
    expect(await update({ date: '2026-07-13' })).toEqual([['user-1', monday, { persist: true }]])
  })

  it('does not regenerate with nutrition tracking off', async () => {
    expect(await update({ date: '2026-07-14' }, tuesday, false)).toEqual([])
  })
})

describe('movePlannedWorkoutForUser fueling', () => {
  it('regenerates the source and target days after a calendar move', async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../server/utils/db')
    const { isNutritionTrackingEnabled } =
      await import('../../../../server/utils/nutrition/feature')
    const { metabolicService } = await import('../../../../server/utils/services/metabolicService')
    const { movePlannedWorkoutForUser } =
      await import('../../../../server/utils/planned-workout-service')
    const monday = new Date('2026-07-13T00:00:00.000Z')
    const tuesday = new Date('2026-07-14T00:00:00.000Z')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'w1',
      userId: 'user-1',
      date: monday
    } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)

    await movePlannedWorkoutForUser('user-1', 'w1', '2026-07-14T00:00:00.000Z')

    expect(vi.mocked(metabolicService.calculateFuelingPlanForDate).mock.calls).toEqual([
      ['user-1', tuesday, { persist: true }],
      ['user-1', monday, { persist: true }]
    ])
  })
})
