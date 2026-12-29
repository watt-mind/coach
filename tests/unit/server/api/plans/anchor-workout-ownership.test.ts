import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { prisma, repo, dispatchTask } = vi.hoisted(() => ({
  prisma: {
    plannedWorkout: {
      count: vi.fn(),
      findMany: vi.fn(async (_args?: any): Promise<{ id: string }[]> => []),
      updateMany: vi.fn()
    },
    llmUsage: { findFirst: vi.fn() },
    trainingBlock: { findFirst: vi.fn() },
    trainingWeek: { findFirst: vi.fn() }
  },
  repo: {
    getById: vi.fn(),
    list: vi.fn(),
    archiveAllExcept: vi.fn(),
    update: vi.fn(),
    activateDraft: vi.fn(async () => true)
  },
  dispatchTask: vi.fn()
}))
vi.stubGlobal('prisma', prisma)

vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: repo
}))
vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const activate = (await import('../../../../../server/api/plans/[id]/activate.post')).default as any
const generateWeek = (await import('../../../../../server/api/plans/generate-ai-week.post'))
  .default as any

const routes = [
  ['activate', (anchorWorkoutIds: unknown) => activate({ body: { anchorWorkoutIds } })],
  [
    'generate-ai-week',
    (anchorWorkoutIds: unknown) =>
      generateWeek({ body: { blockId: 'b', weekId: 'w', anchorWorkoutIds } })
  ]
] as const

describe.each(routes)('anchor workout ownership: %s', (_name, call) => {
  beforeEach(() => {
    vi.clearAllMocks()
    repo.getById.mockResolvedValue({ id: 'plan-1', status: 'DRAFT', blocks: [] })
    repo.list.mockResolvedValue([])
    prisma.trainingBlock.findFirst.mockResolvedValue({
      id: 'b',
      plan: { id: 'plan-1', status: 'DRAFT', isTemplate: false }
    })
    prisma.trainingWeek.findFirst.mockResolvedValue({
      id: 'w',
      startDate: new Date('2026-03-16'),
      endDate: new Date('2026-03-22')
    })
    dispatchTask.mockResolvedValue({ id: 'run-1' })
  })

  it.each([[['mine', 'foreign']], ['mine'], [[1]]])('rejects %j before any change', async (ids) => {
    prisma.plannedWorkout.count.mockResolvedValue(1)

    await expect(call(ids)).rejects.toMatchObject({ statusCode: 400 })

    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    expect(repo.activateDraft).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('accepts own and already deleted workouts', async () => {
    prisma.plannedWorkout.count.mockResolvedValue(0)

    await expect(call(['mine', 'mine'])).resolves.toMatchObject({ success: true })

    expect(prisma.plannedWorkout.count).toHaveBeenCalledWith({
      where: { id: { in: ['mine'] }, userId: { not: 'user-1' } }
    })
  })
})

describe('plan activation unlink', () => {
  it('is limited to the plan owner, and to today and later', async () => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2026-10-13T08:00:00Z'), toFake: ['Date'] })
    repo.getById.mockResolvedValue({ id: 'plan-1', status: 'DRAFT', blocks: [] })
    repo.list.mockResolvedValue([])
    prisma.plannedWorkout.count.mockResolvedValue(0)

    await activate({ body: { anchorWorkoutIds: ['mine'] } })

    expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['mine'] },
        userId: 'user-1',
        date: { gte: new Date('2026-10-13T00:00:00Z') }
      },
      data: { trainingWeekId: null }
    })
    vi.useRealTimers()
  })
})

describe('plan activation anchors (CW-1272)', () => {
  it('are passed to the generation of every block', async () => {
    vi.clearAllMocks()
    repo.getById.mockResolvedValue({
      id: 'plan-1',
      status: 'DRAFT',
      blocks: [
        { id: 'block-1', weeks: [] },
        { id: 'block-2', weeks: [] }
      ]
    })
    repo.list.mockResolvedValue([])
    prisma.plannedWorkout.count.mockResolvedValue(0)

    await activate({ body: { anchorWorkoutIds: ['mine'] } })

    expect(dispatchTask.mock.calls.map(([, payload]) => payload)).toEqual([
      expect.objectContaining({ blockId: 'block-1', anchorWorkoutIds: ['mine'] }),
      expect.objectContaining({ blockId: 'block-2', anchorWorkoutIds: ['mine'] })
    ])
  })

  it('come with the own sessions that the athlete left out, if they chose any (CW-1519)', async () => {
    const generated = async (body: object) => {
      vi.clearAllMocks()
      const blocks = [{ id: 'block-1', weeks: [] }]
      repo.getById.mockResolvedValue({ id: 'plan-1', status: 'DRAFT', blocks })
      repo.list.mockResolvedValue([])
      prisma.plannedWorkout.count.mockResolvedValue(0)
      prisma.plannedWorkout.findMany.mockImplementation(async ({ where }: any) =>
        where.managedBy === 'USER' ? [{ id: 'left-out' }] : []
      )
      await activate({ body })
      return dispatchTask.mock.calls[0]![1]
    }
    expect(await generated({ anchorWorkoutIds: [] })).toMatchObject({
      leftOutWorkoutIds: ['left-out']
    })
    expect(await generated({})).not.toHaveProperty('leftOutWorkoutIds')
  })
})

it.each([
  ['DRAFT', true],
  ['ACTIVE', false]
])('asks for a week of a plan that is %s with preview: %s', async (status, preview) => {
  vi.clearAllMocks()
  prisma.plannedWorkout.count.mockResolvedValue(0)
  prisma.trainingBlock.findFirst.mockResolvedValue({
    id: 'b',
    plan: { id: 'plan-1', status, isTemplate: false }
  })
  prisma.trainingWeek.findFirst.mockResolvedValue({
    id: 'w',
    startDate: new Date('2026-03-16'),
    endDate: new Date('2026-03-22')
  })
  dispatchTask.mockResolvedValue({ id: 'run-1' })

  await generateWeek({ body: { blockId: 'b', weekId: 'w' } })

  expect(dispatchTask.mock.calls[0]![1]).toMatchObject({
    trainingWeekId: 'w',
    planId: 'plan-1',
    preview
  })
})
