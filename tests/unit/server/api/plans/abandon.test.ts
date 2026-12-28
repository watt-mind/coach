import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const h = vi.hoisted(() => ({
  status: 'ACTIVE',
  dispatchTask: vi.fn(),
  queued: vi.fn(),
  detach: vi.fn(),
  activeWeeks: vi.fn(async (): Promise<any[]> => []),
  endWeeks: vi.fn(),
  deleteWorkouts: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => {
  const tx = {
    $queryRaw: async () => [],
    trainingPlan: {
      findFirst: async () => null,
      updateMany: async ({ where, data }: any) => {
        if (where.status && where.status !== h.status) return { count: 0 }
        h.status = data.status
        return { count: 1 }
      }
    },
    event: { findMany: async () => [] },
    trainingWeek: { findMany: async () => [{ id: 'week-1' }] },
    integration: { findFirst: async () => ({ id: 'integration-1', settings: {} }) },
    plannedWorkout: {
      count: async () => 1,
      updateMany: h.detach,
      deleteMany: h.deleteWorkouts,
      findMany: async ({ where }: any) =>
        where.id
          ? []
          : [
              {
                id: 'w1',
                externalId: '101',
                managedBy: 'COACH_WATTS',
                publishTargets: [],
                completedWorkouts: []
              }
            ]
    },
    weeklyTrainingPlan: { findMany: h.activeWeeks, updateMany: h.endWeeks },
    syncQueue: { createMany: h.queued }
  }
  return { prisma: { $transaction: async (run: any) => run(tx) } }
})
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  // The status was read before a concurrent activation committed.
  trainingPlanRepository: { getById: async () => ({ id: 'plan-1', status: 'DRAFT' }) }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: h.dispatchTask }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: () => new Date('2026-01-05T00:00:00Z')
}))

const abandon = (await import('../../../../../server/api/plans/[id]/abandon.post')).default as any

describe('POST /api/plans/:id/abandon', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.status = 'ACTIVE'
  })

  it('abandons an active plan and queues the removal of its Intervals.icu events', async () => {
    await expect(abandon({})).resolves.toMatchObject({ success: true, deletedWorkouts: 1 })

    expect(h.status).toBe('ABANDONED')
    const from = { gte: new Date('2026-01-05T00:00:00Z') }
    expect(h.detach.mock.calls[0]![0].where).toMatchObject({ managedBy: 'USER', date: from })
    expect(h.deleteWorkouts.mock.calls[0]![0].where).toMatchObject({ date: from })
    expect(h.queued.mock.calls[0]![0].data).toEqual([
      expect.objectContaining({ operation: 'DELETE', payload: { externalId: '101' } })
    ])
    expect(h.dispatchTask).toHaveBeenCalledExactlyOnceWith('process-sync-queue', {})
  })

  it('ends the weeks generated for the plan from today on, and no others', async () => {
    await abandon({})

    expect(h.endWeeks).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: 'user-1',
        status: 'ACTIVE',
        weekEndDate: { gte: new Date('2026-01-05T00:00:00Z') },
        planJson: { path: ['trainingPlanId'], equals: 'plan-1' }
      },
      data: { status: 'ARCHIVED' }
    })
  })

  it.each(['ACTIVE', 'ARCHIVED'])('leaves an %s plan alone for draftOnly', async (status) => {
    h.status = status

    await expect(abandon({ body: { draftOnly: true } })).resolves.toMatchObject({
      success: true,
      deletedWorkouts: 0
    })

    expect(h.status).toBe(status)
    expect(h.deleteWorkouts).not.toHaveBeenCalled()
    expect(h.dispatchTask).not.toHaveBeenCalled()
  })

  it('abandons a draft for draftOnly', async () => {
    h.status = 'DRAFT'
    await abandon({ body: { draftOnly: true } })
    expect(h.status).toBe('ABANDONED')
  })
})
