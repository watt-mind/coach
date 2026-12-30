import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { db, prepare, schedule, requireAccess } = vi.hoisted(() => ({
  prepare: vi.fn(),
  schedule: vi.fn(),
  db: {
    trainingPlan: { findFirst: vi.fn() },
    user: { findUnique: vi.fn(async () => ({ timezone: 'Asia/Tokyo' })) }
  },
  requireAccess: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async (id: string) => ({ ftp: id === 'coach-1' ? 250 : 200 })
  }
}))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))
vi.mock('../../../../../../server/utils/coaching-auth', () => ({
  requireCoachAccessToAthlete: requireAccess
}))
vi.mock('../../../../../../server/utils/planned-workout-service', () => ({
  preparePlannedWorkoutForUser: prepare,
  schedulePreparedPlannedWorkouts: schedule
}))

const handler = (await import('../../../../../../server/api/library/plans/[id]/apply.post'))
  .default as any

const apply = (startDate?: unknown) =>
  handler({ body: { startDate, athleteId: 'athlete-1', replaceFutureWorkouts: true } })

describe(`POST /api/library/plans/:id/apply start date (TZ=${process.env.TZ})`, () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2025-12-01T12:00:00Z'), toFake: ['Date'] })
    prepare.mockImplementation(async (_userId, data) => ({ data, publish: true }))
    schedule.mockResolvedValue({ deletedCount: 1, createdCount: 1 })
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [
        {
          order: 1,
          durationWeeks: 1,
          weeks: [{ weekNumber: 1, workouts: [{ dayIndex: 0, title: 'Ride' }] }]
        }
      ]
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('forwards a planned distance even without steps', async () => {
    const workouts = [{ dayIndex: 0, title: 'Run', type: 'Run', distanceMeters: 9500 }]
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts }] }]
    })
    await apply('2026-01-05')
    expect(prepare.mock.calls[0]![1].distanceMeters).toBe(9500)
  })

  it('tells which load the athlete gave a session without steps', async () => {
    const workouts = [
      { dayIndex: 0, type: 'Ride', tss: 55, rawJson: { coachWattsEnteredLoad: 55 } }
    ]
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts }] }]
    })
    await apply('2026-01-05')
    expect(prepare.mock.calls[0]![2]).toMatchObject({ enteredLoad: 55 })
  })

  it('recalculates the coach’s estimated load but keeps a chosen one', async () => {
    const workout = {
      dayIndex: 0,
      type: 'Ride',
      title: 'Threshold',
      tss: 64,
      workIntensity: 0.8,
      structuredWorkout: {
        steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }]
      }
    }
    const workouts = [workout, { ...workout, tss: 85 }]
    db.trainingPlan.findFirst.mockResolvedValue({
      userId: 'coach-1',
      blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts }] }]
    })

    await apply('2026-01-05')

    expect(prepare.mock.calls.map(([, , options]) => options.keepTss)).toEqual([false, true])
  })

  it.each([
    ['2026-01-01', '2026-01-01', '2026-01-05'],
    ['2026-07-01', '2026-07-01', '2026-07-06'],
    ['2026-01-01T12:00:00.000Z', '2026-01-01', '2026-01-05'],
    ['2026-01-01T00:30:00+02:00', '2025-12-31', '2026-01-05']
  ])('applies %s from %s', async (input, expected, monday) => {
    const day = `${expected}T00:00:00.000Z`

    await apply(input)

    expect(prepare).toHaveBeenCalledWith(
      'athlete-1',
      expect.objectContaining({ date: `${monday}T00:00:00.000Z` }),
      { isFromTemplate: true, publish: true, keepTss: true }
    )
    expect(schedule).toHaveBeenCalledExactlyOnceWith(
      'athlete-1',
      [expect.objectContaining({ publish: true })],
      { replaceFrom: new Date(day) }
    )
    expect(requireAccess).toHaveBeenCalledWith(expect.anything(), 'athlete-1', ['coaching:write'])
  })

  it.each([undefined, '', 'tomorrow', '2026-02-30', '2026-02-30T10:00:00Z', 20260101])(
    'rejects %j before changing anything',
    async (input) => {
      await expect(apply(input)).rejects.toMatchObject({ statusCode: 400 })

      expect(schedule).not.toHaveBeenCalled()
    }
  )

  it('puts every session on its weekday, within a week of the start (CW-1272)', async () => {
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [
        {
          order: 1,
          durationWeeks: 1,
          weeks: [
            {
              weekNumber: 1,
              workouts: [
                { dayIndex: 0, title: 'Monday', type: 'Ride' },
                { dayIndex: 3, title: 'Thursday', type: 'Ride' },
                { dayIndex: 6, title: 'Sunday', type: 'Rest', durationSec: 0 }
              ]
            }
          ]
        }
      ]
    })

    await apply('2026-01-01')

    expect(prepare.mock.calls.map(([, data, options]) => [data.date, options])).toEqual([
      ['2026-01-05T00:00:00.000Z', { isFromTemplate: true, publish: true, keepTss: true }],
      ['2026-01-01T00:00:00.000Z', { isFromTemplate: true, publish: true, keepTss: true }],
      ['2026-01-04T00:00:00.000Z', { isFromTemplate: true, publish: false, keepTss: true }]
    ])
  })

  it('keeps what was planned for past days when the plan starts in the past (CW-1425)', async () => {
    // Already January 8 for the athlete
    vi.setSystemTime(new Date('2026-01-07T16:00:00Z'))

    await apply('2026-01-01')

    expect(schedule.mock.calls[0]![2]).toEqual({ replaceFrom: new Date('2026-01-08') })
  })

  it('hands on the id that keeps a repeated request from applying it twice (CW-1508)', async () => {
    const activationId = '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11'
    await handler({ body: { startDate: '2026-01-01', athleteId: 'athlete-1', activationId } })

    expect(schedule.mock.calls[0]![2]).toEqual({ scheduleId: activationId })
  })

  it('refuses a template without workouts before clearing the calendar', async () => {
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts: [] }] }]
    })

    await expect(apply('2026-01-01')).rejects.toMatchObject({ statusCode: 422 })

    expect(schedule).not.toHaveBeenCalled()
  })

  it('leaves the calendar alone when a template workout is invalid (CW-1272)', async () => {
    prepare.mockRejectedValueOnce(new Error('Invalid structured workout'))

    await expect(apply('2026-01-01')).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('"Ride" in week 1')
    })

    expect(schedule).not.toHaveBeenCalled()
  })
})
