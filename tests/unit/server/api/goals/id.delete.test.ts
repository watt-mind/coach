import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (options: any) =>
  Object.assign(new Error(options.statusMessage || options.message), options)
)
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => {
  const writes = () => ({ delete: vi.fn(), deleteMany: vi.fn(), update: vi.fn() })
  return {
    prisma: {
      goal: { findUnique: vi.fn(), ...writes() },
      user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
      trainingPlan: { ...writes(), updateMany: vi.fn() },
      $queryRaw: vi.fn(),
      $transaction: vi.fn(),
      trainingBlock: writes(),
      trainingWeek: writes(),
      plannedWorkout: writes()
    }
  }
})

const getHandler = async () => (await import('../../../../../server/api/goals/[id].delete')).default
const event = { context: { params: { id: 'goal-1' } } } as any
const draft = { status: 'DRAFT', isTemplate: false }
const DAY = 24 * 60 * 60 * 1000
const blocks = [{ startDate: new Date(Date.now() - DAY), durationWeeks: 1 }]
const active = { status: 'ACTIVE', isTemplate: false, blocks }
const ownedGoal = { id: 'goal-1', userId: 'user-1', trainingPlans: [] }

function expectNoWrites() {
  expect(prisma.trainingPlan.updateMany).not.toHaveBeenCalled()
  for (const model of [
    prisma.goal,
    prisma.trainingPlan,
    prisma.trainingBlock,
    prisma.trainingWeek,
    prisma.plannedWorkout
  ]) {
    expect(model.delete).not.toHaveBeenCalled()
    expect(model.deleteMany).not.toHaveBeenCalled()
    expect(model.update).not.toHaveBeenCalled()
  }
}

describe('DELETE /api/goals/:id plan protection', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (fn: any) => fn(prisma))
    vi.mocked(prisma.trainingPlan.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(ownedGoal as any)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each(['COMPLETED', 'ABANDONED', 'ARCHIVED', 'PAUSED', 'FUTURE_STATUS'])(
    'preserves a %s plan in the delete transaction',
    async (status) => {
      vi.mocked(prisma.goal.findUnique).mockResolvedValue({
        ...ownedGoal,
        trainingPlans: [{ status, isTemplate: false }]
      } as any)
      await expect((await getHandler())(event)).resolves.toEqual({ success: true })
      expect(prisma.$transaction).toHaveBeenCalledOnce()
      expect(prisma.trainingPlan.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: { goalId: 'goal-1', OR: [{ isTemplate: true }, { status: { not: 'DRAFT' } }] },
        data: { goalId: null }
      })
      expect(prisma.goal.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'goal-1' } })
      const detachOrder = vi.mocked(prisma.trainingPlan.updateMany).mock.invocationCallOrder[0]!
      const deleteOrder = vi.mocked(prisma.goal.delete).mock.invocationCallOrder[0]!
      expect(detachOrder).toBeLessThan(deleteOrder)
      expect(prisma.trainingPlan.delete).not.toHaveBeenCalled()
      expect(prisma.trainingPlan.deleteMany).not.toHaveBeenCalled()
    }
  )

  it('keeps non-template drafts attached for cascade deletion', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      trainingPlans: [draft, { ...draft, isTemplate: true }]
    } as any)
    await (
      await getHandler()
    )(event)
    expect(prisma.trainingPlan.updateMany).toHaveBeenCalledWith({
      where: { goalId: 'goal-1', OR: [{ isTemplate: true }, { status: { not: 'DRAFT' } }] },
      data: { goalId: null }
    })
    expect(prisma.goal.delete).toHaveBeenCalledOnce()
  })
  it('retries serialization conflicts and rechecks linked plans', async () => {
    vi.mocked(prisma.goal.delete).mockRejectedValueOnce({ code: 'P2034' })
    await expect((await getHandler())(event)).resolves.toEqual({ success: true })
    expect(prisma.$transaction).toHaveBeenCalledTimes(2)
    expect(prisma.goal.findUnique).toHaveBeenCalledTimes(2)
  })
  it.each(['ACTIVE'])('rejects a non-template %s plan without writes', async (status) => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      trainingPlans: [{ status, isTemplate: false, blocks }]
    } as any)
    const handler = await getHandler()
    await expect(handler(event)).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: expect.stringContaining('abandoned or archived')
    })
    expectNoWrites()
  })

  it('allows an active plan whose last week is over (CW-1562)', async () => {
    const over = [{ startDate: new Date(Date.now() - 10 * DAY), durationWeeks: 1 }]
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      trainingPlans: [{ ...active, blocks: over }]
    } as any)
    await expect((await getHandler())(event)).resolves.toEqual({ success: true })
  })

  it('checks every linked plan, including a protected plan after eligible plans', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      trainingPlans: [draft, { ...active, isTemplate: true }, active]
    } as any)
    await expect((await getHandler())(event)).rejects.toMatchObject({ statusCode: 400 })
    expectNoWrites()
  })

  it.each([
    { plans: [] },
    { plans: [draft] },
    { plans: [{ ...active, isTemplate: true }] },
    { plans: [draft, { status: 'COMPLETED', isTemplate: true }] }
  ])('allows eligible linked plans %j', async ({ plans }) => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      trainingPlans: plans
    } as any)
    await expect((await getHandler())(event)).resolves.toEqual({ success: true })
    expect(prisma.goal.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'goal-1' } })
  })

  it('requires authentication and goal:write before reading data', async () => {
    vi.mocked(requireAuth).mockRejectedValue(
      Object.assign(new Error('Unauthorized'), { statusCode: 401 })
    )
    await expect((await getHandler())(event)).rejects.toMatchObject({ statusCode: 401 })
    expect(requireAuth).toHaveBeenCalledWith(event, ['goal:write'])
    expect(prisma.goal.findUnique).not.toHaveBeenCalled()
    expectNoWrites()
  })

  it.each([null, { ...ownedGoal, userId: 'foreign-user', trainingPlans: [active] }])(
    'answers the same 404 for a missing goal and one of another user (%j)',
    async (goal) => {
      vi.mocked(prisma.goal.findUnique).mockResolvedValue(goal as any)
      await expect((await getHandler())(event)).rejects.toMatchObject({
        statusCode: 404,
        statusMessage: 'Goal not found'
      })
      expectNoWrites()
    }
  )

  it('rejects a missing goal ID without reading or writing data', async () => {
    await expect((await getHandler())({ context: {} } as any)).rejects.toMatchObject({
      statusCode: 400
    })
    expect(prisma.goal.findUnique).not.toHaveBeenCalled()
    expectNoWrites()
  })

  it('keeps unexpected database errors generic', async () => {
    vi.mocked(prisma.goal.delete).mockRejectedValue(new Error('database detail'))
    await expect((await getHandler())(event)).rejects.toMatchObject({
      statusCode: 500,
      statusMessage: 'Failed to delete goal'
    })
  })
})
