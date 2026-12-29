import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { prisma, repo } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    goal: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    event: { create: vi.fn(), update: vi.fn() },
    integration: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  },
  repo: { getActive: vi.fn(), getById: vi.fn() }
}))
vi.stubGlobal('prisma', prisma)

vi.mock('../../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: repo
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: null })) }
}))

const ownEvents = { where: { userId: 'user-1' } }
const api = '../../../../../server/api'

describe("goal reads include only the goal owner's events", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    repo.getActive.mockResolvedValue(null)
    repo.getById.mockResolvedValue({ id: 'plan-1', blocks: [] })
  })

  it('keeps a missing profile a 404', async () => {
    prisma.user.findUnique.mockResolvedValue(null)
    await expect(
      ((await import(`${api}/goals/index.get`)) as any).default({})
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('GET /api/goals', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', goals: [], dashboardSettings: null })

    await ((await import(`${api}/goals/index.get`)) as any).default({})

    const { bodyMetricResolver } =
      await import('../../../../../server/utils/services/bodyMetricResolver')
    expect(bodyMetricResolver.resolveEffectiveWeight).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ dashboardSettings: null })
    )
    expect(prisma.user.findUnique.mock.calls[0]![0].select.goals.include.events).toEqual(ownEvents)
  })

  it('PATCH /api/goals/:id reads and edits own events only', async () => {
    // The filtered read returns no event, so the details go into a new one.
    prisma.goal.findUnique.mockResolvedValue({ id: 'goal-1', userId: 'user-1', events: [] })
    prisma.goal.findMany.mockResolvedValue([])
    prisma.event.create.mockResolvedValue({ id: 'new-event' })

    await ((await import(`${api}/goals/[id].patch`)) as any).default({
      context: { params: { id: 'goal-1' } },
      body: { eventData: { title: 'Race', date: '2026-05-01' } }
    })

    expect(prisma.goal.findUnique.mock.calls[0]![0].include.events).toEqual(ownEvents)
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(prisma.event.create.mock.calls[0]![0].data.userId).toBe('user-1')
  })

  it.each([
    ['active plan', () => import(`${api}/plans/active.get`), repo.getActive, 1],
    ['plan by id', () => import(`${api}/plans/[id]/index.get`), repo.getById, 2]
  ] as const)('%s', async (_name, load, read, optionsIndex) => {
    await ((await load()) as any).default({}).catch(() => {})

    expect(read.mock.calls[0]![optionsIndex].include.goal.include.events).toEqual(ownEvents)
  })
})
