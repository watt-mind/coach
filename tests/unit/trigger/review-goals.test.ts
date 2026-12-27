import { beforeEach, describe, expect, it, vi } from 'vitest'

const { goalFindMany, dispatchTask } = vi.hoisted(() => ({
  goalFindMany: vi.fn(),
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))

vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    calendarNote: { findMany: vi.fn(async () => []) },
    goal: { findMany: goalFindMany },
    user: { findUnique: vi.fn(async () => ({})) },
    report: { findFirst: vi.fn(), findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: vi.fn() }))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({}))
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {}
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-a' } }))
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

const pastGoal = { eventDate: null, targetDate: new Date('2020-01-01') }
const currentGoal = { eventDate: null, targetDate: null }

const review = async () => {
  const { default: handler } = await import('../../../server/api/goals/review.post')
  return (handler as any)({})
}

describe('goal review with past-dated goals', () => {
  beforeEach(() => {
    dispatchTask.mockClear()
  })

  it('is rejected by the API before a run starts', async () => {
    goalFindMany.mockResolvedValue([pastGoal])

    await expect(review()).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('No current goal to review')
    })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('counts only current goals', async () => {
    goalFindMany.mockResolvedValue([pastGoal, currentGoal])

    await expect(review()).resolves.toMatchObject({ message: 'Reviewing your 1 active goal' })
  })

  it('ends the task without throwing', async () => {
    goalFindMany.mockResolvedValue([pastGoal])
    const { reviewGoalsTask } = await import('../../../trigger/review-goals')

    await expect((reviewGoalsTask as any).run({ userId: 'user-a' })).resolves.toEqual({
      success: false,
      reason: 'NO_ACTIVE_GOALS'
    })
  })
})
