import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const { getById, checkQuota, dispatchTask, listActiveTaskRuns, prisma } = vi.hoisted(() => ({
  prisma: {
    trainingBlock: { findMany: vi.fn() },
    plannedWorkout: { count: vi.fn(async () => 0) },
    llmUsage: { findFirst: vi.fn(), count: vi.fn(async () => 0) },
    weeklyTrainingPlan: { findFirst: vi.fn() }
  },
  getById: vi.fn(),
  checkQuota: vi.fn(),
  listActiveTaskRuns: vi.fn(async () => [] as any[]),
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))

vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: { getById }
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask, listActiveTaskRuns }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

const generate = (await import('../../../../../server/api/plans/generate-block.post'))
  .default as any

const created = new Date('2026-06-01T10:00:00Z')

describe('POST /api/plans/generate-block (CW-1170)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prisma.trainingBlock.findMany.mockResolvedValue([
      { id: 'block-1', weeks: [{ id: 'week-1' }] },
      { id: 'block-2', weeks: [{ id: 'week-2' }] }
    ])
    prisma.llmUsage.findFirst.mockResolvedValue(null)
    prisma.weeklyTrainingPlan.findFirst.mockResolvedValue(null)
  })

  it.each(['ABANDONED', 'ARCHIVED'])(
    'refuses a plan that is %s, using no quota',
    async (status) => {
      getById.mockResolvedValue({ id: 'block-1', plan: { userId: 'user-1', status, blocks: [] } })
      await expect(generate({ body: { blockId: 'block-1' } })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(checkQuota).not.toHaveBeenCalled()
      expect(dispatchTask).not.toHaveBeenCalled()
    }
  )

  it('passes on the own workouts to keep, and refuses those of others (CW-1428)', async () => {
    getById.mockResolvedValue({
      id: 'block-1',
      createdAt: created,
      weeks: [],
      plan: { userId: 'user-1', status: 'ACTIVE', blocks: [] }
    })
    const body = { blockId: 'block-1', anchorWorkoutIds: ['w1'], leftOutWorkoutIds: ['w2'] }
    prisma.plannedWorkout.count.mockResolvedValueOnce(1)
    await expect(generate({ body })).rejects.toMatchObject({ statusCode: 400 })
    expect(dispatchTask).not.toHaveBeenCalled()

    await generate({ body })
    expect(dispatchTask).toHaveBeenCalledWith(
      'generate-training-block',
      expect.objectContaining({ anchorWorkoutIds: ['w1'], leftOutWorkoutIds: ['w2'] }),
      expect.anything()
    )
  })

  it.each([{ status: 'DRAFT' }, { status: 'ACTIVE', isTemplate: true }])(
    'refuses a plan that is not on the calendar: %o',
    async (plan) => {
      getById.mockResolvedValue({
        id: 'block-1',
        weeks: [],
        plan: { userId: 'user-1', blocks: [], ...plan }
      })
      await expect(generate({ body: { blockId: 'block-1' } })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(checkQuota).not.toHaveBeenCalled()
      expect(dispatchTask).not.toHaveBeenCalled()
    }
  )

  it.each(['ACTIVE', 'COMPLETED'])('generates for a plan that is %s', async (status) => {
    getById.mockResolvedValue({
      id: 'block-1',
      createdAt: created,
      weeks: [],
      plan: { userId: 'user-1', status, blocks: [] }
    })
    await expect(generate({ body: { blockId: 'block-1' } })).resolves.toMatchObject({
      success: true
    })
    expect(checkQuota).toHaveBeenCalled()
  })

  const later = new Date('2026-06-01T11:00:00Z')
  it.each<[string, boolean, object, Date | null, boolean]>([
    ['is free after its activation job failed', true, {}, later, false],
    ['is free when the activation was paid by a preview', true, {}, null, true],
    ['counts once the block was generated', false, { explanation: 'Base' }, later, false],
    ['counts for a block added after the activation', false, { createdAt: later }, created, false],
    ['counts when the activation took nothing', false, {}, null, false]
  ])('%s', async (_name, isFree, values, firstGeneration, hasPreview) => {
    const { explanation = null, createdAt = created } = values as any
    getById.mockResolvedValue({
      id: 'block-1',
      trainingPlanId: 'plan-1',
      createdAt,
      weeks: [{ explanation }],
      plan: { userId: 'user-1', status: 'ACTIVE', blocks: [{ id: 'block-1' }] }
    })
    if (firstGeneration) prisma.llmUsage.findFirst.mockResolvedValue({ createdAt: firstGeneration })
    if (hasPreview) prisma.weeklyTrainingPlan.findFirst.mockResolvedValue({ id: 'preview' })

    await expect(generate({ body: { blockId: 'block-1' } })).resolves.toMatchObject({
      success: true
    })
    expect(checkQuota).toHaveBeenCalledTimes(isFree ? 0 : 1)
    expect((dispatchTask.mock.calls[0] as any)[1].countsTowardQuota).toBe(
      isFree ? false : undefined
    )
  })

  it('returns the job that a block already has', async () => {
    getById.mockResolvedValue({
      id: 'block-1',
      weeks: [],
      plan: { userId: 'user-1', status: 'ACTIVE', blocks: [] }
    })
    listActiveTaskRuns.mockResolvedValueOnce([
      { id: 'run-other', tags: ['training-block:block-2'] },
      { id: 'run-own', tags: ['training-block:block-1'] }
    ])
    await expect(generate({ body: { blockId: 'block-1' } })).resolves.toEqual({
      success: true,
      jobId: 'run-own'
    })
    expect(checkQuota).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each([
    ['the first block of an activation', 'block-1', null, 1],
    ['a later block', 'block-0', null, undefined],
    ['a first block that was generated before', 'block-1', 'Base', undefined]
  ])('asks for the steps of week 1 as the activation did: %s', async (_name, first, text, week) => {
    getById.mockResolvedValue({
      id: 'block-1',
      createdAt: created,
      weeks: [{ explanation: text }],
      plan: { userId: 'user-1', status: 'ACTIVE', blocks: [{ id: first }] }
    })
    await generate({ body: { blockId: 'block-1' } })
    const payload = (dispatchTask.mock.calls[0] as any)[1]
    expect(payload.triggerStructureForWeekNumber).toBe(week)
    // Nothing was generated yet, so the block shares one unit with the others.
    expect(payload.sharesUnitSince).toBe(text ? undefined : created.toISOString())
  })
})
