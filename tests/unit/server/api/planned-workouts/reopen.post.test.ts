import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { refreshStoredFuelingPlans } from '../../../../../server/utils/nutrition/refresh-stored-fueling'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const date = new Date('2026-07-22T00:00:00Z')

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma)),
    plannedWorkout: { findFirst: vi.fn(), updateMany: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { getById: vi.fn(async () => ({ id: 'w1', date })) }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

const reopen = async () => {
  const handler = (await import('../../../../../server/api/planned-workouts/[id]/reopen.post'))
    .default as any
  return handler({ context: { params: { id: 'w1' } } })
}

describe('POST /api/planned-workouts/:id/reopen', () => {
  beforeEach(() => vi.clearAllMocks())

  it('plans a workout again that is done without an activity', async () => {
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 })

    await expect(reopen()).resolves.toMatchObject({ success: true })
    expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'w1',
        userId: 'user-1',
        completed: true,
        completedWorkouts: { none: { isDuplicate: false } }
      },
      data: { completed: false, completedManually: null, completionStatus: 'PENDING' }
    })
    // Also for a day that is over: marking it as done had counted it there.
    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', [date], expect.any(String), {
      includePast: true
    })
  })

  it.each([
    [{ model: 'pro', wasSkippedBeforeDone: true }, { model: 'pro' }],
    [{ wasSkippedBeforeDone: true }, Prisma.DbNull]
  ])('skips a workout again that was skipped before', async (stored, lastGenerationContext) => {
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValueOnce({
      lastGenerationContext: stored
    } as any)
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 1 })
    await reopen()
    expect(vi.mocked(prisma.plannedWorkout.updateMany).mock.lastCall![0].data).toEqual({
      completed: false,
      completedManually: null,
      completionStatus: 'SKIPPED',
      lastGenerationContext
    })
  })

  it('refuses any other workout', async () => {
    vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 0 })
    await expect(reopen()).rejects.toMatchObject({ statusCode: 409 })
  })
})
