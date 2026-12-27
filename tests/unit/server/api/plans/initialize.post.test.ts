import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  findGoal: vi.fn(),
  findDrafts: vi.fn(),
  findNewerPlan: vi.fn(),
  deletePlans: vi.fn(),
  generate: vi.fn(),
  createPlan: vi.fn(),
  assertQuota: vi.fn(),
  availability: vi.fn().mockResolvedValue([])
}))

vi.mock('../../../../../server/utils/db', () => {
  const prisma = {
    goal: { findUnique: h.findGoal },
    user: { findUnique: vi.fn().mockResolvedValue({}) },
    workout: { aggregate: vi.fn().mockResolvedValue({ _sum: {} }) },
    trainingPlan: { findFirst: h.findNewerPlan, deleteMany: h.deletePlans },
    trainingWeek: { findMany: vi.fn().mockResolvedValue([]) },
    plannedWorkout: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: h.findDrafts,
    $transaction: async (run: (tx: unknown) => unknown) => run(prisma)
  }
  return { prisma }
})
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: h.assertQuota }))
vi.mock('../../../../../server/utils/gemini', () => ({ generateStructuredAnalysis: h.generate }))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: { create: h.createPlan }
}))
vi.mock('../../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: { getFullSchedule: h.availability }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: (_timezone: string, date: Date) => new Date(date.toISOString().slice(0, 10))
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const handler = (await import('../../../../../server/api/plans/initialize.post')).default as any

const call = (startDate = '2027-01-04T00:00:00.000Z') =>
  handler({
    body: {
      goalId: 'goal-1',
      startDate,
      endDate: '2027-03-01T00:00:00.000Z'
    }
  })

const goalOf = (userId: string) => ({ id: 'goal-1', userId, title: 'Goal', events: [] })

describe('POST /api/plans/initialize goal ownership (CW-1146)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.findDrafts.mockResolvedValue([])
    h.generate.mockResolvedValue({ rationale: 'ok', blocks: [] })
    h.createPlan.mockResolvedValue({ id: 'plan-1' })
  })

  it.each([
    ['another user', goalOf('user-2')],
    ['nobody', null]
  ])('refuses a goal of %s before anything changes', async (_name, goal) => {
    h.findGoal.mockResolvedValue(goal)
    await expect(call()).rejects.toMatchObject({ statusCode: 404 })
    expect(h.findDrafts).not.toHaveBeenCalled()
    expect(h.generate).not.toHaveBeenCalled()
    expect(h.createPlan).not.toHaveBeenCalled()
  })

  it("creates a plan from the caller's own goal", async () => {
    h.findGoal.mockResolvedValue(goalOf('user-1'))
    await expect(call()).resolves.toMatchObject({ success: true, planId: 'plan-1' })
  })

  it('starts on a calendar day, and refuses a value that is none', async () => {
    h.findGoal.mockResolvedValue(goalOf('user-1'))
    await call('2027-01-05')
    expect(h.createPlan.mock.calls[0]![0].startDate).toEqual(new Date('2027-01-05T00:00:00Z'))
    await expect(call('2027-02-30')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('leaves the drafts alone when a later request has finished first', async () => {
    h.findGoal.mockResolvedValue(goalOf('user-1'))
    const plans: { createdAt: Date }[] = []
    h.createPlan.mockImplementation(async (plan: any) => {
      plans.push({ id: 'newer', ...plan })
      return { id: `plan-${plans.length}` }
    })
    h.findNewerPlan.mockImplementation(
      async ({ where }: any) => plans.find((plan) => plan.createdAt > where.createdAt.gt) ?? null
    )
    let finishFirst = (_value: unknown) => {}
    h.generate.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))

    const first = call()
    await vi.waitFor(() => expect(h.generate).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(call()).resolves.toMatchObject({ success: true })
    h.deletePlans.mockClear()
    finishFirst({ rationale: 'ok', blocks: [] })

    await expect(first).rejects.toMatchObject({
      statusCode: 409,
      data: { newerPlanId: 'newer', newerPlanStatus: 'DRAFT' }
    })
    expect(h.deletePlans).not.toHaveBeenCalled()
    expect(plans).toHaveLength(1)
    h.findNewerPlan.mockReset()
  })
})

describe('POST /api/plans/initialize plan length (CW-1272)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.findDrafts.mockResolvedValue([])
    h.generate.mockResolvedValue({ rationale: 'ok', blocks: [] })
    h.createPlan.mockResolvedValue({ id: 'plan-1' })
  })

  // 2027-01-04 to Friday 2027-03-05 is 61 days: 8 weeks and 5 days.
  const weeksOf = async (body: Record<string, unknown>, goal: Record<string, unknown> = {}) => {
    h.findGoal.mockResolvedValue({ ...goalOf('user-1'), ...goal })
    await handler({ body: { goalId: 'goal-1', startDate: '2027-01-04', ...body } })
    return h.createPlan.mock.calls[0]![0].blocks.create.reduce(
      (sum: number, block: any) => sum + block.weeks.create.length,
      0
    )
  }
  const eventDay = new Date('2027-03-03T00:00:00.000Z')

  it.each([
    ['the goal date', { eventDate: eventDay }],
    [
      'the last day of the event',
      {
        events: [{ date: new Date('2027-03-02T00:00:00Z'), endDate: eventDay, title: 'Stage race' }]
      }
    ]
  ])('covers %s of a plan that ends on it', async (_name, goal) => {
    // 59 days: rounding gave 8 weeks, which ends two days before the event.
    expect(await weeksOf({ endDate: '2027-03-03T23:59:59.000Z' }, goal)).toBe(9)
  })

  it('takes the number of weeks of a plan set by length', async () => {
    expect(await weeksOf({ endDate: '2027-03-01T23:59:59.000Z', durationWeeks: 8 })).toBe(8)
  })

  it.each([
    ['without a date', {}],
    ['with another date', { targetDate: new Date('2027-09-01T00:00:00Z') }]
  ])('takes a length alone for a goal %s (CW-1505)', async (_name, goal) => {
    expect(await weeksOf({ durationWeeks: 8 }, goal)).toBe(8)
    expect(h.createPlan.mock.calls[0]![0].targetDate).toEqual(new Date('2027-03-01T00:00:00Z'))
  })

  it('keeps the number of weeks when an older app sends only the end', async () => {
    expect(await weeksOf({ endDate: '2027-03-01T23:59:59.000Z' })).toBe(8)
  })

  it('changes nothing and uses no quota for a plan that is too short', async () => {
    const goal = { targetDate: new Date('2027-01-24T00:00:00Z') }

    await expect(weeksOf({}, goal)).rejects.toMatchObject({ statusCode: 400 })

    expect(h.assertQuota).not.toHaveBeenCalled()
    expect(h.generate).not.toHaveBeenCalled()
    expect(h.findDrafts).not.toHaveBeenCalled()
  })

  it('accepts an event in the fourth week and refuses one in the third', async () => {
    const goal = (date: string) => ({ targetDate: new Date(date) })
    expect(await weeksOf({}, goal('2027-01-25T00:00:00Z'))).toBe(4)
    await expect(weeksOf({}, goal('2027-01-24T00:00:00Z'))).rejects.toMatchObject({
      statusCode: 400
    })
  })
})

describe('POST /api/plans/initialize week targets (CW-1516)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2027-01-20T12:00:00Z'), toFake: ['Date'] })
    h.findDrafts.mockResolvedValue([])
    h.findGoal.mockResolvedValue(goalOf('user-1'))
    h.generate.mockResolvedValue({ rationale: 'ok', blocks: [] })
    h.createPlan.mockResolvedValue({ id: 'plan-1' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const volumesFrom = async (startDate: string) => {
    h.createPlan.mockClear()
    await handler({ body: { goalId: 'goal-1', startDate, durationWeeks: 10, volumeHours: 12 } })
    const plan = h.createPlan.mock.calls[0]![0]
    expect(plan.weeklyVolumeMinutes).toBe(720)
    return plan.blocks.create
      .flatMap((block: any) => block.weeks.create)
      .filter((week: any) => !week.isRecovery)
      .map((week: any) => week.volumeTargetMinutes)
  }

  it('starts the ramp in the first week that is not over', async () => {
    const [first, second] = await volumesFrom('2027-01-18')
    expect(second).toBeGreaterThan(first)
    // The weeks of 4 and 11 January are over.
    expect((await volumesFrom('2027-01-04')).slice(0, 4)).toEqual([first, first, first, second])
  })
})

describe('POST /api/plans/initialize prompt (CW-1428)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.findDrafts.mockResolvedValue([])
    h.generate.mockResolvedValue({ rationale: 'ok', blocks: [] })
    h.createPlan.mockResolvedValue({ id: 'plan-1' })
  })
  const promptFor = async (goal: object, body: object = {}) => {
    h.findGoal.mockResolvedValue({ ...goalOf('user-1'), ...goal })
    await handler({
      body: {
        goalId: 'goal-1',
        startDate: '2027-01-04',
        endDate: '2027-03-01T00:00:00.000Z',
        ...body
      }
    })
    return h.generate.mock.lastCall![0] as string
  }

  it('names the kind, number and unit of the goal, and the limit of the available days', async () => {
    h.availability.mockResolvedValueOnce([1, 2, 3, 4].map((dayOfWeek) => ({ dayOfWeek })))
    const prompt = await promptFor({ type: 'CONSISTENCY', metric: 'Workouts', targetValue: 5 })
    expect(prompt).toContain('Goal Type: CONSISTENCY')
    expect(prompt).toContain('Weekly commitment: 5 workouts')
    expect(prompt).toContain('only 3 days a week')
  })

  it('does not invent an age', async () => {
    const prompt = await promptFor({})
    expect(prompt).toContain('an athlete of unknown age')
    expect(prompt).not.toContain('30-year-old')
  })

  it.each([
    ['EVENT', '- Goal: 2027-03-01'],
    ['CONSISTENCY', 'No specific events linked']
  ])(
    'names a race day without a record for no goal but an event goal: %s (CW-1516)',
    async (type, text) => {
      const targetDate = new Date('2027-03-01T00:00:00Z')
      expect(await promptFor({ type, targetDate })).toContain(text)
    }
  )

  it.each([
    [2, '1:1'],
    [3, '2:1'],
    [4, '3:1'],
    [5, '4:1']
  ])('describes rhythm %i as %s', async (recoveryRhythm, ratio) => {
    expect(await promptFor({}, { recoveryRhythm })).toContain(
      `Recovery Rhythm Preference: ${ratio} (`
    )
  })
})
