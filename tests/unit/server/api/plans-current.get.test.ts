import { describe, expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() => vi.fn(async (): Promise<any[]> => []))
const findTrainingPlan = vi.hoisted(() => vi.fn(async (): Promise<any> => null))
const findFirst = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  return vi.fn()
})

vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'u1' })
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    weeklyTrainingPlan: { findFirst },
    plannedWorkout: { findMany },
    trainingPlan: { findFirst: findTrainingPlan }
  }
}))
vi.mock('../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: async () => 'UTC'
}))

it('returns the week that covers today when it starts after Monday', async () => {
  // Thursday of a week that runs from Wednesday to Tuesday
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  const week = { id: 'wed', weekStartDate: new Date('2026-12-23T00:00:00Z') }
  findFirst.mockImplementation(async ({ where }: any) =>
    where.weekStartDate?.lte >= week.weekStartDate ? week : null
  )
  const { default: handler } = await import('../../../../server/api/plans/current.get')

  const result = await (handler as any)({})
  vi.useRealTimers()

  expect(result.plan).toMatchObject(week)
})

it('answers with the sessions and totals of the calendar (CW-1565)', async () => {
  const generated = {
    date: '2026-12-24',
    dayOfWeek: 4,
    workoutType: 'Ride',
    title: 'Endurance',
    durationMinutes: 90,
    targetTSS: 70,
    distanceMeters: 40000,
    intensity: 'easy',
    reasoningText: 'Base'
  }
  const kept = { ...generated, date: '2026-12-22', title: 'Kept', intensity: 'hard' }
  findFirst.mockResolvedValue({
    id: 'week',
    weekStartDate: new Date('2026-12-21T00:00:00Z'),
    weekEndDate: new Date('2026-12-27T00:00:00Z'),
    planJson: {
      weekSummary: 'Easy week',
      totalTSS: 140,
      days: [kept, generated],
      generatedWorkouts: { moved: '2026-12-24' }
    },
    totalTSS: 140,
    totalDuration: 10800,
    workoutCount: 2
  })
  findMany.mockResolvedValue([
    {
      id: 'kept',
      date: new Date('2026-12-22T00:00:00Z'),
      title: 'Kept',
      type: 'Ride',
      durationSec: 5400,
      distanceMeters: 45000,
      tss: 70
    },
    {
      id: 'moved',
      date: new Date('2026-12-25T00:00:00Z'),
      title: 'Endurance',
      type: 'Run',
      durationSec: 2730,
      tss: 35
    }
  ])
  const { default: handler } = await import('../../../../server/api/plans/current.get')
  const { plan } = await (handler as any)({})

  expect(plan).toMatchObject({
    id: 'week',
    totalTSS: 105,
    totalDuration: 8130,
    workoutCount: 2,
    targetTSS: 140,
    targetDuration: 10800,
    planJson: { weekSummary: 'Easy week', totalTSS: 105 }
  })
  expect(plan.planJson.days).toMatchObject([
    { workout_id: 'kept', intensity: 'hard', distanceMeters: 45000 },
    {
      date: '2026-12-25',
      dayOfWeek: 5,
      workoutType: 'Run',
      durationMinutes: 46,
      targetTSS: 35,
      reasoningText: 'Base'
    }
  ])
  expect(plan.planJson.days[1]).not.toHaveProperty('intensity')
})

describe('without a generated week for today', () => {
  const today = new Date('2026-12-24T12:00:00Z')
  const ended = {
    id: 'ended',
    weekStartDate: new Date('2026-12-14T00:00:00Z'),
    weekEndDate: new Date('2026-12-20T00:00:00Z')
  }
  const read = async (weeks: object[]) => {
    vi.useFakeTimers({ toFake: ['Date'], now: today })
    findFirst.mockImplementation(async ({ where }: any) => (where.weekEndDate.lt ? ended : null))
    findTrainingPlan.mockResolvedValue({
      id: 'plan',
      blocks: [{ startDate: new Date('2026-12-21T08:30:00Z'), durationWeeks: 4, weeks }]
    })
    findMany.mockResolvedValue([
      {
        id: 'ride',
        date: new Date('2026-12-24T00:00:00Z'),
        title: 'Endurance',
        type: 'Ride',
        durationSec: 3600,
        distanceMeters: null,
        tss: 50
      }
    ])
    const { default: handler } = await import('../../../../server/api/plans/current.get')
    const { plan } = await (handler as any)({})
    vi.useRealTimers()
    return plan
  }

  it('answers with the week of the multi-week plan in the same shape', async () => {
    const week = {
      id: 'training-week',
      startDate: new Date('2026-12-21T08:30:00Z'),
      endDate: new Date('2026-12-27T08:30:00Z'),
      volumeTargetMinutes: 300,
      tssTarget: 250
    }
    expect(await read([week])).toMatchObject({
      id: 'training-week',
      userId: 'u1',
      status: 'ACTIVE',
      weekStartDate: new Date('2026-12-21T00:00:00Z'),
      weekEndDate: new Date('2026-12-27T00:00:00Z'),
      totalTSS: 50,
      totalDuration: 3600,
      workoutCount: 1,
      targetTSS: 250,
      targetDuration: 18000,
      planJson: { totalTSS: 50, days: [{ workout_id: 'ride', distanceMeters: null }] }
    })
  })

  it('still answers with the last ended week when no plan covers today', async () => {
    expect(await read([])).toMatchObject({ id: 'ended' })
  })
})
