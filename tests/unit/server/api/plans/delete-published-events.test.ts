import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [] as any[],
  queued: vi.fn(),
  dispatch: vi.fn(),
  deletePlan: vi.fn(),
  findDrafts: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('getRouterParam', () => 'plan-1')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => {
  const tx = {
    $queryRaw: h.findDrafts,
    event: { findMany: async () => [] },
    trainingWeek: { findMany: async () => [{ id: 'week-1' }] },
    trainingPlan: { findFirst: vi.fn(), delete: h.deletePlan, deleteMany: h.deletePlan },
    integration: { findFirst: async () => ({ id: 'int-1' }) },
    syncQueue: { createMany: h.queued },
    plannedWorkout: {
      findMany: async ({ where }: any) =>
        h.rows.filter((row) => !where.id?.in || where.id.in.includes(row.id)),
      deleteMany: async ({ where }: any) => {
        h.rows = h.rows.filter((row) => !where.id.in.includes(row.id))
        return { count: where.id.in.length }
      }
    }
  }
  return {
    prisma: {
      ...tx,
      goal: {
        findUnique: async () => ({ id: 'goal-1', userId: 'user-1', title: 'Goal', events: [] })
      },
      user: { findUnique: async () => ({}) },
      trainingPlan: tx.trainingPlan,
      $transaction: async (run: any) => run(tx)
    }
  }
})
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: h.dispatch }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: {
    getById: async () => ({ id: 'plan-1', status: 'DRAFT' }),
    create: async () => ({ id: 'plan-2' })
  }
}))
vi.mock('../../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: { getFullSchedule: async () => [] }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: (_timezone: string, date: Date) => date
}))
vi.mock('../../../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: async () => ({ rationale: 'ok', blocks: [] })
}))
vi.mock('../../../../../server/utils/plans/recent-volume', () => ({
  getRampBaseMinutes: async () => 0
}))

const published = {
  id: 'w1',
  externalId: '111',
  managedBy: 'COACH_WATTS',
  publishTargets: [],
  completedWorkouts: []
}

describe('deleting draft plans', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.rows = [published]
    h.findDrafts.mockResolvedValue([{ id: 'plan-1' }])
  })

  const expectRemoval = () => {
    expect(h.rows).toEqual([])
    expect(h.queued.mock.calls[0]![0].data).toEqual([
      expect.objectContaining({ operation: 'DELETE', payload: { externalId: '111' } })
    ])
    expect(h.deletePlan).toHaveBeenCalled()
    expect(h.dispatch).toHaveBeenCalledWith('process-sync-queue', {})
  }

  it('removes the published events of a deleted plan', async () => {
    const handler = (await import('../../../../../server/api/plans/[id].delete')).default as any
    await handler({})
    expectRemoval()
  })

  it('keeps a draft that was activated since it was read (CW-1479)', async () => {
    // The lock of the user, and then no row that is still a draft
    h.findDrafts.mockResolvedValueOnce([{ id: 'user-1' }]).mockResolvedValueOnce([])
    const handler = (await import('../../../../../server/api/plans/[id].delete')).default as any

    await expect(handler({})).rejects.toMatchObject({ statusCode: 400 })
    expect(h.rows).toEqual([published])
    expect(h.deletePlan).not.toHaveBeenCalled()
  })

  it('removes the published events of replaced drafts', async () => {
    const handler = (await import('../../../../../server/api/plans/initialize.post')).default as any
    await handler({
      body: {
        goalId: 'goal-1',
        startDate: '2027-01-04T00:00:00.000Z',
        endDate: '2027-03-01T00:00:00.000Z'
      }
    })
    expectRemoval()
  })
})
