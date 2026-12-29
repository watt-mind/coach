import { expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() => vi.fn(async (): Promise<any[]> => []))
const findFirst = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  return vi.fn()
})

vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'u1' })
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { weeklyTrainingPlan: { findFirst }, plannedWorkout: { findMany } }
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
      tss: 70
    },
    {
      id: 'moved',
      date: new Date('2026-12-25T00:00:00Z'),
      title: 'Endurance',
      type: 'Run',
      durationSec: 2700,
      tss: 35
    }
  ])
  const { default: handler } = await import('../../../../server/api/plans/current.get')
  const { plan } = await (handler as any)({})

  expect(plan).toMatchObject({
    id: 'week',
    totalTSS: 105,
    totalDuration: 8100,
    workoutCount: 2,
    targetTSS: 140,
    targetDuration: 10800,
    planJson: { weekSummary: 'Easy week', totalTSS: 105 }
  })
  expect(plan.planJson.days).toMatchObject([
    { workout_id: 'kept', intensity: 'hard' },
    {
      date: '2026-12-25',
      dayOfWeek: 5,
      workoutType: 'Run',
      durationMinutes: 45,
      targetTSS: 35,
      reasoningText: 'Base'
    }
  ])
  expect(plan.planJson.days[1]).not.toHaveProperty('intensity')
})
