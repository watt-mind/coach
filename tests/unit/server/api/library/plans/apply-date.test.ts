import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NOT_COMPLETED } from '../../../../../../server/utils/plan-logic'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'plan-1')

const { db, createWorkout, deleteWorkout, requireAccess, assertCreatable } = vi.hoisted(() => ({
  assertCreatable: vi.fn(),
  db: {
    trainingPlan: { findFirst: vi.fn() },
    plannedWorkout: { findMany: vi.fn(), count: vi.fn() }
  },
  createWorkout: vi.fn(),
  deleteWorkout: vi.fn(),
  requireAccess: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))
vi.mock('../../../../../../server/utils/coaching-auth', () => ({
  requireCoachAccessToAthlete: requireAccess
}))
vi.mock('../../../../../../server/utils/planned-workout-service', () => ({
  assertPlannedWorkoutCanBeCreated: assertCreatable,
  createPlannedWorkoutForUser: createWorkout,
  deletePlannedWorkoutForUser: deleteWorkout
}))

const handler = (await import('../../../../../../server/api/library/plans/[id]/apply.post'))
  .default as any

const apply = (startDate?: unknown) =>
  handler({ body: { startDate, athleteId: 'athlete-1', replaceFutureWorkouts: true } })

describe(`POST /api/library/plans/:id/apply start date (TZ=${process.env.TZ})`, () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [
        {
          order: 1,
          durationWeeks: 1,
          weeks: [{ weekNumber: 1, workouts: [{ dayIndex: 0, title: 'Ride' }] }]
        }
      ]
    })
    db.plannedWorkout.findMany.mockResolvedValue([{ id: 'future-1' }])
    db.plannedWorkout.count.mockResolvedValue(1)
  })

  it.each([
    ['2026-01-01', '2026-01-01', '2026-01-05'],
    ['2026-07-01', '2026-07-01', '2026-07-06'],
    ['2026-01-01T12:00:00.000Z', '2026-01-01', '2026-01-05'],
    ['2026-01-01T00:30:00+02:00', '2025-12-31', '2026-01-05']
  ])('applies %s from %s', async (input, expected, monday) => {
    const day = `${expected}T00:00:00.000Z`

    await apply(input)

    expect(db.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'athlete-1', date: { gte: new Date(day) }, ...NOT_COMPLETED }
      })
    )
    expect(deleteWorkout).toHaveBeenCalledWith('athlete-1', 'future-1')
    expect(createWorkout).toHaveBeenCalledWith(
      'athlete-1',
      expect.objectContaining({ date: `${monday}T00:00:00.000Z` }),
      { publish: true, keepTss: true }
    )
    expect(requireAccess).toHaveBeenCalledWith(expect.anything(), 'athlete-1', ['coaching:write'])
  })

  it.each([undefined, '', 'tomorrow', '2026-02-30', '2026-02-30T10:00:00Z', 20260101])(
    'rejects %j before changing anything',
    async (input) => {
      await expect(apply(input)).rejects.toMatchObject({ statusCode: 400 })

      expect(db.plannedWorkout.findMany).not.toHaveBeenCalled()
      expect(deleteWorkout).not.toHaveBeenCalled()
      expect(createWorkout).not.toHaveBeenCalled()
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

    expect(createWorkout.mock.calls.map(([, data, options]) => [data.date, options])).toEqual([
      ['2026-01-05T00:00:00.000Z', { publish: true, keepTss: true }],
      ['2026-01-01T00:00:00.000Z', { publish: true, keepTss: true }],
      ['2026-01-04T00:00:00.000Z', { publish: false, keepTss: true }]
    ])
  })

  it('keeps a workout completed while the others are replaced', async () => {
    db.plannedWorkout.count.mockResolvedValue(0)

    await apply('2026-01-01')

    expect(deleteWorkout).not.toHaveBeenCalled()
    expect(createWorkout).toHaveBeenCalledOnce()
  })

  it('refuses a template without workouts before clearing the calendar', async () => {
    db.trainingPlan.findFirst.mockResolvedValue({
      blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts: [] }] }]
    })

    await expect(apply('2026-01-01')).rejects.toMatchObject({ statusCode: 422 })

    expect(deleteWorkout).not.toHaveBeenCalled()
  })

  it('leaves the calendar alone when a template workout is invalid (CW-1272)', async () => {
    assertCreatable.mockRejectedValueOnce(new Error('Invalid structured workout'))

    await expect(apply('2026-01-01')).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('"Ride" in week 1')
    })

    expect(deleteWorkout).not.toHaveBeenCalled()
    expect(createWorkout).not.toHaveBeenCalled()
  })
})
