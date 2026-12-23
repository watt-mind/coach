import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn() },
    plannedWorkout: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn()
    },
    syncQueue: { updateMany: vi.fn() },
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
  queueSyncOperation: vi.fn(),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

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

  it('still regenerates the other day when one fails', async () => {
    const { metabolicService } = await import('../../../../server/utils/services/metabolicService')
    vi.mocked(metabolicService.calculateFuelingPlanForDate).mockRejectedValueOnce(new Error('x'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await update({ date: '2026-07-14' }, tuesday)).toHaveLength(2)
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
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

describe('queueMovedPlannedWorkouts', () => {
  const date = new Date('2026-07-14T00:00:00.000Z')
  const setup = async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../server/utils/db')
    const { queueSyncOperation } = await import('../../../../server/utils/intervals-sync')
    const { dispatchTask } = await import('../../../../server/utils/task-dispatcher')
    const { queueMovedPlannedWorkouts } =
      await import('../../../../server/utils/planned-workout-service')
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'w1', externalId: '101', date, title: 'One', structureRevision: 3 },
      { id: 'w2', externalId: '102', date, title: 'Two', structureRevision: 0 }
    ] as any)
    return { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts }
  }

  it('replaces older queued updates and starts the queue', async () => {
    const { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts } = await setup()

    await queueMovedPlannedWorkouts('user-1', ['w1', 'w2'])

    expect(vi.mocked(prisma.syncQueue.updateMany).mock.calls[0]![0]).toMatchObject({
      where: { entityId: { in: ['w1', 'w2'] }, operation: 'UPDATE', status: 'PENDING' },
      data: { status: 'SUPERSEDED' }
    })
    expect(queueSyncOperation).toHaveBeenCalledTimes(2)
    expect(vi.mocked(queueSyncOperation).mock.calls[0]![0]).toMatchObject({
      entityId: 'w1',
      operation: 'UPDATE',
      structureRevision: 3,
      payload: { externalId: '101', date, title: 'One' }
    })
    expect(dispatchTask).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it('marks a workout that cannot be queued and continues with the others', async () => {
    const { prisma, queueSyncOperation, dispatchTask, queueMovedPlannedWorkouts } = await setup()
    vi.mocked(queueSyncOperation).mockRejectedValueOnce(new Error('x'))
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('dispatch down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(queueMovedPlannedWorkouts('user-1', ['w1', 'w2'])).resolves.toBeUndefined()

    expect(prisma.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: expect.objectContaining({ syncStatus: 'FAILED' })
    })
    expect(queueSyncOperation).toHaveBeenCalledTimes(2)
    logged.mockRestore()
  })
})
