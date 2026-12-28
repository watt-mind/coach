import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { prisma, repo, dispatchTask, listActiveTaskRuns, checkQuota, clearPlan, startRemovals } =
  vi.hoisted(() => ({
    prisma: {
      plannedWorkout: { findMany: vi.fn(), updateMany: vi.fn() },
      llmUsage: { findFirst: vi.fn(), count: vi.fn(async () => 0) },
      trainingBlock: { findMany: vi.fn(async (): Promise<any[]> => []) },
      weeklyTrainingPlan: { findFirst: vi.fn() },
      trainingPlan: { findMany: vi.fn(async () => [{ id: 'old-plan' }]) },
      $queryRaw: vi.fn(),
      $transaction: vi.fn()
    },
    repo: {
      getById: vi.fn(),
      list: vi.fn(),
      archiveAllExcept: vi.fn(),
      revertToDraft: vi.fn(),
      resumeActivation: vi.fn(),
      activateDraft: vi.fn()
    },
    dispatchTask: vi.fn(),
    listActiveTaskRuns: vi.fn(),
    checkQuota: vi.fn(),
    clearPlan: vi.fn(),
    startRemovals: vi.fn()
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
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask,
  listActiveTaskRuns
}))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  clearFuturePlanWorkouts: clearPlan,
  processQueuedRemovals: startRemovals
}))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const { findPlannedWorkoutDates, refreshStoredFuelingPlans } = vi.hoisted(() => ({
  findPlannedWorkoutDates: vi.fn(),
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
}))

const activate = (await import('../../../../../server/api/plans/[id]/activate.post')).default as any

const startDate = new Date('2026-01-05T00:00:00Z')
const activatedAt = new Date('2026-01-02T10:00:00Z')

const blockJobs = [
  { blockId: 'block-1', jobId: 'run' },
  { blockId: 'block-2', jobId: 'run' }
]

describe('plan activation generation quota', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-01-02T10:01:00Z'), toFake: ['Date'] })
    vi.clearAllMocks()
    repo.getById.mockResolvedValue({
      id: 'plan-1',
      status: 'DRAFT',
      startDate,
      blocks: [
        { id: 'block-1', weeks: [{ id: 'week-1' }, { id: 'week-2' }] },
        { id: 'block-2', weeks: [{ id: 'week-3' }] }
      ]
    })
    repo.activateDraft.mockResolvedValue(activatedAt)
    repo.revertToDraft.mockResolvedValue(true)
    repo.resumeActivation.mockResolvedValue(true)
    clearPlan.mockResolvedValue({ deletedWorkouts: 3, queuedRemovals: 2 })
    repo.list.mockResolvedValue([{ id: 'plan-1' }, { id: 'old-plan', isTemplate: false }])
    prisma.$transaction.mockImplementation(async (run: any) => run(prisma))
    prisma.plannedWorkout.findMany.mockResolvedValue([{ id: 'w1', trainingWeekId: 'week-1' }])
    checkQuota.mockResolvedValue({})
    dispatchTask.mockResolvedValue({ id: 'run' })
    listActiveTaskRuns.mockResolvedValue([])
  })

  it('gives the draft its own instructions back when the first block cannot be queued', async () => {
    repo.getById.mockResolvedValue({
      id: 'plan-1',
      status: 'DRAFT',
      startDate,
      customInstructions: 'Easy Fridays',
      blocks: [{ id: 'block-1', weeks: [{ id: 'week-1' }] }]
    })
    dispatchTask.mockRejectedValue(new Error('Queue is down'))

    await expect(activate({ body: { customInstructions: 'More hills' } })).rejects.toThrow(
      'Queue is down'
    )

    expect(repo.revertToDraft.mock.lastCall!.at(-1)).toBe('Easy Fridays')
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
    expect(clearPlan).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('saves the instructions of the last wizard step before the jobs start (CW-1413)', async () => {
    const customInstructions = 'No training on Wednesdays'
    await activate({ body: { customInstructions } })
    expect(repo.activateDraft).toHaveBeenCalledWith('plan-1', 'user-1', { customInstructions })
    expect(repo.activateDraft.mock.invocationCallOrder[0]).toBeLessThan(
      dispatchTask.mock.invocationCallOrder[0]!
    )
  })

  it('leaves stored instructions alone when none are sent (CW-1413)', async () => {
    await activate({ body: {} })
    expect(repo.activateDraft).toHaveBeenCalledWith('plan-1', 'user-1', {})
  })

  it('refreshes the fueling of the days that the replaced plan leaves (CW-1430)', async () => {
    const dates = [new Date('2026-01-07')]
    findPlannedWorkoutDates.mockResolvedValue(dates)

    await activate({ body: {} })

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', dates, 'PlanActivate')
    const [cleared] = clearPlan.mock.invocationCallOrder
    expect(findPlannedWorkoutDates.mock.invocationCallOrder[0]).toBeLessThan(cleared!)
    expect(refreshStoredFuelingPlans.mock.invocationCallOrder[0]).toBeGreaterThan(cleared!)
  })

  it('keeps the replaced sessions on the days that a block still has to fill (CW-1516)', async () => {
    prisma.trainingBlock.findMany.mockResolvedValueOnce([
      { startDate, durationWeeks: 2, weeks: [] },
      { startDate: new Date('2026-01-19'), durationWeeks: 1, weeks: [{ id: 'generated' }] },
      { startDate: new Date('2026-01-26'), durationWeeks: 1, weeks: [] }
    ])

    await activate({ body: {} })

    expect(clearPlan.mock.calls.map(([, , plan, from, to]) => [plan, from, to])).toEqual([
      ['old-plan', new Date('2026-01-19'), new Date('2026-01-25')],
      ['old-plan', new Date('2026-02-02'), undefined]
    ])
  })

  it('refuses a plan that would already be over (CW-1516)', async () => {
    const plan = (durationWeeks: number) => ({
      id: 'plan-1',
      status: 'DRAFT',
      startDate: new Date('2025-12-22'),
      blocks: [{ id: 'block-1', durationWeeks, weeks: [{ id: 'week-1' }] }]
    })
    repo.getById.mockResolvedValue(plan(1))
    await expect(activate({ body: {} })).rejects.toMatchObject({ statusCode: 400 })
    expect(repo.activateDraft).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()

    repo.getById.mockResolvedValue(plan(2))
    await expect(activate({ body: {} })).resolves.toMatchObject({ success: true })
  })

  it('names the job of every block, in their order', async () => {
    dispatchTask.mockResolvedValueOnce({ id: 'run-1' }).mockResolvedValueOnce({ id: 'run-2' })

    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run-1',
      jobIds: ['run-1', 'run-2'],
      blockJobs: [
        { blockId: 'block-1', jobId: 'run-1' },
        { blockId: 'block-2', jobId: 'run-2' }
      ],
      failedBlockIds: []
    })
  })

  it('counts one unit for an activation, on its first block', async () => {
    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run',
      jobIds: ['run', 'run'],
      blockJobs,
      failedBlockIds: []
    })

    expect(dispatchTask.mock.calls.map((call) => call[1].countsTowardQuota)).toEqual([true, false])
    expect(clearPlan).toHaveBeenCalledExactlyOnceWith(
      prisma,
      'user-1',
      'old-plan',
      expect.any(Date)
    )
    expect(startRemovals).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('activates a draft whose preview used up the allowance, without counting again (CW-1216)', async () => {
    prisma.llmUsage.findFirst.mockImplementation(async ({ where }: any) =>
      where.counted && where.success && where.entityId.in.includes('week-1') ? { id: 'use' } : null
    )
    checkQuota.mockRejectedValue(Object.assign(new Error('Quota exceeded'), { statusCode: 429 }))

    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run',
      jobIds: ['run', 'run'],
      blockJobs,
      failedBlockIds: []
    })
    expect(dispatchTask.mock.calls.map((call) => call[1].countsTowardQuota)).toEqual([false, false])
  })

  describe('with another start date than the draft (CW-1450)', () => {
    const block = (id: string, start: string) => ({
      id,
      startDate: new Date(start),
      durationWeeks: 1,
      weeks: []
    })
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2026-01-13T12:00:00Z'), toFake: ['Date'] })
      repo.getById.mockResolvedValue({
        id: 'plan-1',
        status: 'DRAFT',
        startDate,
        blocks: [block('block-1', '2026-01-05'), block('block-2', '2026-01-12')]
      })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('moves the blocks along and starts with the first one that is then open', async () => {
      await activate({ body: { startDate: '2026-01-19' } })

      expect(repo.activateDraft).toHaveBeenCalledWith('plan-1', 'user-1', {
        startDate: new Date('2026-01-19'),
        shiftDays: 14
      })
      expect(
        dispatchTask.mock.calls.map(([, payload]) => payload.triggerStructureForWeekNumber)
      ).toEqual([1, undefined])
    })

    it('moves nothing when the start stays the same', async () => {
      await activate({ body: { startDate: startDate.toISOString() } })

      expect(repo.activateDraft).toHaveBeenCalledWith('plan-1', 'user-1', { startDate })
    })

    it('moves them back when nothing could be queued', async () => {
      dispatchTask.mockRejectedValue(new Error('queue down'))

      await expect(activate({ body: { startDate: '2026-01-19' } })).rejects.toThrow('queue down')

      expect(repo.revertToDraft).toHaveBeenCalledWith(
        'plan-1',
        'user-1',
        startDate,
        14,
        activatedAt
      )
    })
  })

  it('puts the replaced instructions back when nothing could be queued', async () => {
    repo.getById.mockResolvedValue({
      ...(await repo.getById()),
      customInstructions: 'No Mondays'
    })
    dispatchTask.mockRejectedValue(new Error('queue down'))

    await expect(activate({ body: { customInstructions: 'Only swim' } })).rejects.toThrow()

    expect(repo.revertToDraft).toHaveBeenLastCalledWith(
      'plan-1',
      'user-1',
      startDate,
      0,
      activatedAt,
      'No Mondays'
    )
  })

  it.each([
    ['the listed sessions, so that one added meanwhile is kept', ['w2'], { in: ['w2'] }],
    ['an empty list: nothing was left out', [], { in: [] }],
    ['every unchosen one for a client that names none', undefined, undefined]
  ])('counts as left out %s (CW-1525)', async (_name, leftOutWorkoutIds, among) => {
    await activate({ body: { anchorWorkoutIds: ['w1'], leftOutWorkoutIds } })

    const lookup = prisma.plannedWorkout.findMany.mock.calls
      .map(([args]: any) => args.where)
      .find((where: any) => where.managedBy === 'USER')
    expect(lookup.id).toEqual({ notIn: ['w1'], ...among })
  })

  it('leaves the draft and the current plan when nothing could be queued', async () => {
    dispatchTask.mockRejectedValue(new Error('queue down'))

    await expect(activate({ body: { anchorWorkoutIds: ['w1'] } })).rejects.toThrow('queue down')

    expect(repo.revertToDraft).toHaveBeenLastCalledWith(
      'plan-1',
      'user-1',
      startDate,
      0,
      activatedAt
    )
    expect(prisma.plannedWorkout.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'w1', userId: 'user-1' },
      data: { trainingWeekId: 'week-1' }
    })
    expect(clearPlan).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
  })

  it('leaves the anchors to a request that has resumed the activation meanwhile (CW-1479)', async () => {
    dispatchTask.mockRejectedValue(new Error('queue down'))
    repo.revertToDraft.mockResolvedValue(false)

    await expect(activate({ body: { anchorWorkoutIds: ['w1'] } })).rejects.toThrow('queue down')

    expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledOnce()
    expect(prisma.plannedWorkout.updateMany.mock.calls[0]![0].data).toEqual({
      trainingWeekId: null
    })
  })

  it('completes the activation when only a later block cannot be queued', async () => {
    dispatchTask.mockResolvedValueOnce({ id: 'run' }).mockRejectedValueOnce(new Error('queue down'))

    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run',
      jobIds: ['run'],
      blockJobs: [{ blockId: 'block-1', jobId: 'run' }],
      failedBlockIds: ['block-2']
    })
    expect(repo.archiveAllExcept).toHaveBeenCalled()
  })

  it('takes over an activation that another request has just made', async () => {
    const stored = {
      id: 'plan-1',
      startDate,
      blocks: [
        {
          id: 'block-1',
          trainingPlanId: 'plan-1',
          startDate,
          durationWeeks: 1,
          createdAt: activatedAt,
          weeks: [{ id: 'week-1', explanation: null, workouts: [] }]
        }
      ]
    }
    repo.activateDraft.mockResolvedValue(null)
    repo.getById
      .mockResolvedValueOnce({ ...stored, status: 'DRAFT' })
      .mockResolvedValue({ ...stored, status: 'ACTIVE' })
    prisma.trainingBlock.findMany.mockResolvedValue(stored.blocks)
    prisma.llmUsage.findFirst.mockResolvedValue(null)
    prisma.weeklyTrainingPlan.findFirst.mockResolvedValue(null)
    listActiveTaskRuns.mockResolvedValue([{ id: 'running', tags: ['training-block:block-1'] }])

    await expect(activate({ body: {} })).resolves.toMatchObject({
      blockJobs: [{ blockId: 'block-1', jobId: 'running' }]
    })
    // From here on the other request can no longer turn the plan back into a draft.
    expect(repo.resumeActivation).toHaveBeenCalledWith('plan-1', 'user-1')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('archives the old plan and reports success when its workouts cannot be removed', async () => {
    clearPlan.mockRejectedValueOnce(new Error('database busy'))

    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run',
      jobIds: ['run', 'run'],
      blockJobs,
      failedBlockIds: []
    })

    expect(dispatchTask).toHaveBeenCalledTimes(2)
    expect(repo.archiveAllExcept).toHaveBeenCalledWith('user-1', 'plan-1', prisma)
  })

  it('archives nothing when another activation has archived this plan meanwhile', async () => {
    repo.list.mockResolvedValue([{ id: 'other-draft', isTemplate: false }])

    await expect(activate({ body: {} })).resolves.toEqual({
      success: true,
      jobId: 'run',
      jobIds: ['run', 'run'],
      blockJobs,
      failedBlockIds: []
    })
    expect(prisma.$queryRaw).toHaveBeenCalledOnce()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    expect(clearPlan).not.toHaveBeenCalled()
  })

  it('clears the replaced plan from the stored start of the draft on (CW-1462)', async () => {
    vi.useFakeTimers({ now: new Date('2025-12-10T12:00:00Z'), toFake: ['Date'] })
    await activate({ body: {} }).finally(() => vi.useRealTimers())

    expect(clearPlan).toHaveBeenCalledExactlyOnceWith(prisma, 'user-1', 'old-plan', startDate)
  })

  describe('sent again after it stopped halfway (CW-1462)', () => {
    const createdAt = new Date('2026-01-01T10:00:00Z')
    const block = (id: string, week: object = {}) => ({
      id,
      trainingPlanId: 'plan-1',
      startDate,
      durationWeeks: 1,
      createdAt,
      weeks: [{ id: `week-${id}`, explanation: null, workouts: [], ...week }]
    })
    const stored = (...blocks: object[]) => {
      repo.getById.mockResolvedValue({ id: 'plan-1', status: 'ACTIVE', startDate, blocks })
      prisma.trainingBlock.findMany.mockResolvedValue(blocks)
    }
    beforeEach(() => {
      prisma.llmUsage.findFirst.mockResolvedValue(null)
      prisma.weeklyTrainingPlan.findFirst.mockResolvedValue(null)
    })

    it('queues the blocks and archives the previous plan', async () => {
      stored(block('block-1'), block('block-2'))

      await expect(activate({ body: {} })).resolves.toMatchObject({ blockJobs })

      expect(repo.activateDraft).not.toHaveBeenCalled()
      expect(
        dispatchTask.mock.calls.map(([, { blockId, sharesUnitSince }]) => [
          blockId,
          sharesUnitSince
        ])
      ).toEqual([
        ['block-1', createdAt.toISOString()],
        ['block-2', createdAt.toISOString()]
      ])
      expect(repo.archiveAllExcept).toHaveBeenCalledWith('user-1', 'plan-1', prisma)
      expect(clearPlan).toHaveBeenCalledOnce()
    })

    it('leaves out generated blocks and joins a job that is under way', async () => {
      stored(block('done', { explanation: 'Base week' }), block('block-1'), block('block-2'))
      prisma.llmUsage.findFirst.mockResolvedValue({ createdAt: new Date('2026-01-01T11:00:00Z') })
      listActiveTaskRuns.mockResolvedValue([{ id: 'running', tags: ['training-block:block-1'] }])

      await expect(activate({ body: {} })).resolves.toMatchObject({
        blockJobs: [
          { blockId: 'block-1', jobId: 'running' },
          { blockId: 'block-2', jobId: 'run' }
        ]
      })
      expect(dispatchTask).toHaveBeenCalledOnce()
      expect(dispatchTask.mock.calls[0]![1]).toMatchObject({ countsTowardQuota: false })
    })

    it('generates nothing for a plan copied from a template', async () => {
      stored(block('block-1', { workouts: [{ managedBy: 'COACH_WATTS' }] }), block('block-2'))

      await expect(activate({ body: {} })).resolves.toMatchObject({ success: true })
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it('takes the activation over before it queues anything (CW-1479)', async () => {
      stored(block('block-1'))
      await activate({ body: {} })
      expect(repo.resumeActivation.mock.invocationCallOrder[0]).toBeLessThan(
        dispatchTask.mock.invocationCallOrder[0]!
      )
    })

    it('queues and archives nothing when the plan is a draft again (CW-1479)', async () => {
      stored(block('block-1'))
      repo.resumeActivation.mockResolvedValue(false)

      await expect(activate({ body: {} })).rejects.toMatchObject({ statusCode: 409 })
      expect(dispatchTask).not.toHaveBeenCalled()
      expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    })

    it('stays active when nothing could be queued', async () => {
      stored(block('block-1'))
      dispatchTask.mockRejectedValue(new Error('queue down'))

      await expect(activate({ body: {} })).rejects.toThrow('queue down')
      expect(repo.revertToDraft).not.toHaveBeenCalled()
      expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    })
  })

  it.each(['ABANDONED', 'ARCHIVED'])('refuses a plan that is %s', async (status) => {
    const ended = { id: 'plan-1', status, startDate, blocks: [] }
    repo.getById.mockResolvedValueOnce(ended)
    await expect(activate({ body: {} })).rejects.toMatchObject({ statusCode: 409 })

    // Or that ends while it is being activated
    repo.activateDraft.mockResolvedValue(null)
    repo.getById.mockResolvedValueOnce({ ...ended, status: 'DRAFT' }).mockResolvedValueOnce(ended)
    await expect(activate({ body: {} })).rejects.toMatchObject({ statusCode: 409 })
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})
