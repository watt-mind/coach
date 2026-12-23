import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { prisma, repo, dispatchTask, checkQuota } = vi.hoisted(() => ({
  prisma: { plannedWorkout: { findMany: vi.fn(), updateMany: vi.fn() } },
  repo: {
    getById: vi.fn(),
    list: vi.fn(),
    cleanupWorkouts: vi.fn(),
    archiveAllExcept: vi.fn(),
    update: vi.fn(),
    activateDraft: vi.fn()
  },
  dispatchTask: vi.fn(),
  checkQuota: vi.fn()
}))
vi.stubGlobal('prisma', prisma)

vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: repo
}))
vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { assertOwned: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const activate = (await import('../../../../../server/api/plans/[id]/activate.post')).default as any

const startDate = new Date('2026-01-05T00:00:00Z')

describe('plan activation generation quota', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    repo.getById.mockResolvedValue({
      id: 'plan-1',
      status: 'DRAFT',
      startDate,
      blocks: [{ id: 'block-1' }, { id: 'block-2' }]
    })
    repo.activateDraft.mockResolvedValue(true)
    repo.cleanupWorkouts.mockResolvedValue({ count: 0 })
    repo.list.mockResolvedValue([{ id: 'old-plan', isTemplate: false }])
    prisma.plannedWorkout.findMany.mockResolvedValue([{ id: 'w1', trainingWeekId: 'week-1' }])
    checkQuota.mockResolvedValue({})
    dispatchTask.mockResolvedValue({ id: 'run' })
  })

  it('refuses an exhausted allowance before changing anything', async () => {
    checkQuota.mockRejectedValue(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429, data: { limit: 1 } })
    )

    await expect(activate({ body: {} })).rejects.toMatchObject({
      statusCode: 429,
      data: { limit: 1 }
    })

    expect(checkQuota).toHaveBeenCalledWith('user-1', 'weekly_plan_generation')
    expect(repo.activateDraft).not.toHaveBeenCalled()
    expect(repo.cleanupWorkouts).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('counts one unit for an activation, on its first block', async () => {
    await expect(activate({ body: {} })).resolves.toEqual({ success: true })

    expect(dispatchTask.mock.calls.map((call) => call[1].countsTowardQuota)).toEqual([true, false])
    expect(repo.cleanupWorkouts).toHaveBeenCalled()
  })

  it('leaves the draft and the current plan when nothing could be queued', async () => {
    dispatchTask.mockRejectedValue(new Error('queue down'))

    await expect(activate({ body: { anchorWorkoutIds: ['w1'] } })).rejects.toThrow('queue down')

    expect(repo.update).toHaveBeenLastCalledWith('plan-1', 'user-1', {
      status: 'DRAFT',
      startDate
    })
    expect(prisma.plannedWorkout.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'w1', userId: 'user-1' },
      data: { trainingWeekId: 'week-1' }
    })
    expect(repo.cleanupWorkouts).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
  })

  it('completes the activation when only a later block cannot be queued', async () => {
    dispatchTask.mockResolvedValueOnce({ id: 'run' }).mockRejectedValueOnce(new Error('queue down'))

    await expect(activate({ body: {} })).resolves.toEqual({ success: true })
    expect(repo.archiveAllExcept).toHaveBeenCalled()
  })

  it('queues nothing for the second of two simultaneous requests', async () => {
    repo.activateDraft.mockResolvedValue(false)

    await expect(activate({ body: {} })).resolves.toMatchObject({ success: true })
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
  })

  it('queues every block when the old plan cannot be archived, and archives it on retry', async () => {
    repo.cleanupWorkouts.mockRejectedValueOnce(new Error('database busy'))

    await expect(activate({ body: {} })).rejects.toThrow('database busy')
    expect(dispatchTask).toHaveBeenCalledTimes(2)

    repo.getById.mockResolvedValue({ id: 'plan-1', status: 'ACTIVE', startDate, blocks: [] })
    await expect(activate({ body: {} })).resolves.toMatchObject({ success: true })
    expect(repo.cleanupWorkouts).toHaveBeenLastCalledWith('user-1', 'old-plan', startDate)
    expect(repo.archiveAllExcept).toHaveBeenCalledWith('user-1', 'plan-1')
    expect(dispatchTask).toHaveBeenCalledTimes(2)
  })
})
