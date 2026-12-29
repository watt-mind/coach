import { beforeEach, describe, expect, it, vi } from 'vitest'

const { tx, prisma, rebuildPBs, clearBackfillMarker, recalculate } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    workout: { findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
    personalBest: {
      findMany: vi.fn(async () => [{ type: 'RUN_5K' }]),
      deleteMany: vi.fn(async (_args: unknown) => ({ count: 1 }))
    },
    plannedWorkout: { updateMany: vi.fn() },
    userNotification: { deleteMany: vi.fn() },
    metricHistory: { findMany: vi.fn(async () => []) }
  }
  return {
    tx,
    prisma: {
      fitFile: { deleteMany: vi.fn(async (_args: unknown) => ({ count: 0 })) },
      user: { update: vi.fn() },
      $transaction: async (run: (client: typeof tx) => unknown) => run(tx)
    },
    rebuildPBs: vi.fn(),
    clearBackfillMarker: vi.fn(),
    recalculate: vi.fn()
  }
})
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user' } })
}))
vi.mock('../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { rebuildPBs, clearBackfillMarker }
}))
vi.mock('../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: recalculate
}))

const notManual = { source: { not: 'manual' } }

describe('wiping synced activities', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubGlobal('defineRouteMeta', vi.fn())
    vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
    tx.workout.findMany.mockResolvedValue([{ plannedWorkoutId: 'p1' }, { plannedWorkoutId: 'p2' }])
    tx.workout.findFirst.mockResolvedValue({ date: new Date('2026-01-02') })
    tx.workout.deleteMany.mockResolvedValue({ count: 3 })
    const { default: handler } =
      await import('../../../../server/api/profile/synced-activities.delete')

    await expect((handler as any)({})).resolves.toMatchObject({ counts: { workouts: 3 } })
  })

  it('resets the planned workouts that no activity completes any more', () => {
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user',
        id: { in: ['p1', 'p2'] },
        OR: [{ completedManually: null }, { completedManually: false }],
        completedWorkouts: { none: { isDuplicate: false } }
      },
      data: { completed: false, completionStatus: 'PENDING' }
    })
  })

  it('keeps entered workouts with their files and records', () => {
    expect(tx.workout.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user', ...notManual } })
    const ofImports = {
      where: { userId: 'user', OR: [{ workoutId: null }, { workout: notManual }] }
    }
    expect(prisma.fitFile.deleteMany).toHaveBeenCalledWith(ofImports)
  })

  it('removes the records in the same step, once a detection can no longer store one', () => {
    expect(tx.personalBest.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user', workoutId: null }
    })
    expect(tx.workout.deleteMany.mock.invocationCallOrder[0]!).toBeLessThan(
      tx.personalBest.findMany.mock.invocationCallOrder[0]!
    )
    expect(clearBackfillMarker).toHaveBeenCalledWith('user', tx)
  })

  it('works out records and training load from the workouts that are left', () => {
    expect(tx.workout.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user', isDuplicate: true, duplicateOf: null },
      data: { isDuplicate: false }
    })
    expect(rebuildPBs).toHaveBeenCalledWith('user', ['RUN_5K'])
    expect(recalculate).toHaveBeenCalledWith('user', new Date('2026-01-02'))
  })
})
