import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { repo, tx, getUserTimezone, clearPlan } = vi.hoisted(() => ({
  tx: { $queryRaw: vi.fn(), trainingPlan: { findMany: vi.fn() } },
  repo: {
    getById: vi.fn(),
    list: vi.fn(),
    archiveAllExcept: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  },
  getUserTimezone: vi.fn(),
  clearPlan: vi.fn(async () => ({ deletedWorkouts: 0, queuedRemovals: 0 }))
}))

vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: repo
}))
vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => ({})) }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  clearFuturePlanWorkouts: clearPlan,
  processQueuedRemovals: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: (fn: any) => fn(tx),
    user: { findUnique: async () => null },
    trainingAvailability: { findMany: async () => [] }
  }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone
}))

const { findPlannedWorkoutDates, refreshStoredFuelingPlans } = vi.hoisted(() => ({
  findPlannedWorkoutDates: vi.fn(async (): Promise<Date[]> => []),
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
}))

const handler = (await import('../../../../../server/api/plans/[id]/activate.post')).default as any

const template = {
  id: 'plan-1',
  isTemplate: true,
  status: 'DRAFT',
  name: 'Base',
  blocks: [
    {
      order: 1,
      durationWeeks: 1,
      weeks: [{ weekNumber: 1, workouts: [{ dayIndex: 0, title: 'Ride', type: 'Ride' }] }]
    }
  ]
}

async function activate(startDate?: unknown) {
  await handler({ body: { startDate } })
  return repo.create.mock.calls[0]![0]
}

describe(`POST /api/plans/:id/activate start date (TZ=${process.env.TZ})`, () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  beforeEach(() => {
    // Before every start date below, so the replaced plan is cleared from the new start.
    vi.useFakeTimers({ now: new Date('2025-12-01T12:00:00Z'), toFake: ['Date'] })
    vi.clearAllMocks()
    repo.getById.mockResolvedValue(template)
    repo.list.mockResolvedValue([{ id: 'new-plan' }, { id: 'old-plan', isTemplate: false }])
    repo.create.mockResolvedValue({ id: 'new-plan' })
    tx.trainingPlan.findMany.mockResolvedValue([{ id: 'old-plan' }])
    getUserTimezone.mockResolvedValue('Europe/Budapest')
  })

  it.each([
    ['2026-01-01', '2026-01-01'],
    ['2026-07-01', '2026-07-01'],
    ['2026-01-01T12:00:00.000Z', '2026-01-01'],
    // Stored calendar day
    ['2026-01-01T00:00:00.000Z', '2026-01-01'],
    // Midnight in Budapest, in winter and in summer
    ['2026-12-27T23:00:00.000Z', '2026-12-28'],
    ['2026-06-30T22:00:00.000Z', '2026-07-01'],
    ['2026-01-01T00:30:00+02:00', '2025-12-31'],
    ['2025-12-31T23:30:00-02:00', '2026-01-01']
  ])('persists %s as %s', async (input, expected) => {
    const day = new Date(`${expected}T00:00:00.000Z`)

    const plan = await activate(input)

    expect(plan.startDate).toEqual(day)
    expect(plan.blocks.create[0].weeks.create[0].startDate).toEqual(day)
    expect(clearPlan).toHaveBeenCalledWith(tx, 'user-1', 'old-plan', day)
  })

  it('clears the replaced plan from today when the new one starts in the past', async () => {
    vi.setSystemTime(new Date('2026-03-09T23:30:00Z'))

    await activate('2026-03-04')

    expect(clearPlan).toHaveBeenCalledWith(tx, 'user-1', 'old-plan', new Date('2026-03-10'))
  })

  it('also clears a plan that was replaced earlier, before its replacement started', async () => {
    const start = new Date('2026-01-01')
    tx.trainingPlan.findMany.mockResolvedValue([{ id: 'old-plan' }, { id: 'replaced-earlier' }])

    await activate('2026-01-01')

    const { where } = tx.trainingPlan.findMany.mock.calls[0]![0]
    expect(where).toMatchObject({
      userId: 'user-1',
      isTemplate: false,
      status: { in: ['ABANDONED', 'ARCHIVED'] }
    })
    expect(repo.archiveAllExcept.mock.invocationCallOrder[0]).toBeLessThan(
      tx.trainingPlan.findMany.mock.invocationCallOrder[0]!
    )
    expect(clearPlan).toHaveBeenCalledWith(tx, 'user-1', 'old-plan', start)
    expect(clearPlan).toHaveBeenCalledWith(tx, 'user-1', 'replaced-earlier', start)
  })

  it('refreshes the fueling of the days that lose and gain workouts (CW-1430, CW-1450)', async () => {
    const dates = [new Date('2026-01-07'), new Date('2026-01-08')]
    findPlannedWorkoutDates.mockResolvedValueOnce([dates[0]!]).mockResolvedValueOnce([dates[1]!])

    await activate('2026-01-01')

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', dates, 'PlanActivate')
    const [cleared] = clearPlan.mock.invocationCallOrder
    expect(findPlannedWorkoutDates.mock.invocationCallOrder[0]).toBeLessThan(cleared!)
    expect(refreshStoredFuelingPlans.mock.invocationCallOrder[0]).toBeGreaterThan(cleared!)
  })

  it('falls back to the user-local today when startDate is omitted', async () => {
    vi.setSystemTime(new Date('2026-03-09T23:30:00Z'))

    const plan = await activate()

    expect(plan.startDate).toEqual(new Date('2026-03-10T00:00:00.000Z'))
  })

  it.each([
    '',
    'tomorrow',
    '01/02/2026',
    '2026-02-30',
    '2026-02-30T10:00:00Z',
    '2026-13-01',
    '2026-01-01T99:00:00Z',
    20260101
  ])('rejects %j before changing anything', async (input) => {
    await expect(handler({ body: { startDate: input } })).rejects.toMatchObject({
      statusCode: 400
    })

    expect(clearPlan).not.toHaveBeenCalled()
    expect(repo.archiveAllExcept).not.toHaveBeenCalled()
    expect(repo.create).not.toHaveBeenCalled()
    expect(repo.update).not.toHaveBeenCalled()
  })
})
