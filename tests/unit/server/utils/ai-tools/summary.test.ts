import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { summaryTools } from '../../../../../server/utils/ai-tools/summary'
import { NOT_NOTE_WHERE } from '../../../../../server/utils/planned-sessions'

const db = vi.hoisted(() => ({
  wellness: [] as any[],
  workouts: [] as any[],
  planned: [] as any[],
  plannedWhere: null as any
}))

vi.mock('../../../../../server/utils/db', () => {
  const before = (row: any, { date }: any) =>
    !date || ((!date.lt || row.date < date.lt) && (!date.gte || row.date >= date.gte))
  const table = (rows: () => any[]) => {
    const findMany = async ({ where }: any) =>
      rows()
        .filter((row) => before(row, where))
        .sort((a, b) => b.date - a.date)
    return { findMany, findFirst: async (args: any) => (await findMany(args))[0] ?? null }
  }
  return {
    prisma: {
      user: { findUnique: vi.fn() },
      plannedWorkout: {
        findMany: async ({ where }: any) => {
          db.plannedWhere = where
          return db.planned
        }
      },
      workout: table(() => db.workouts),
      wellness: table(() => db.wellness)
    }
  }
})
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: async (_userId: string, { where }: any) =>
      db.workouts.filter((row) => row.date < where.date.lt).slice(-1)
  }
}))
vi.mock('../../../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: { findToday: async () => null }
}))
vi.mock('../../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: { list: async () => [] }
}))

const summary = (date?: string) =>
  summaryTools('user-1', 'America/Los_Angeles').get_daily_summary.execute!(
    { date },
    {
      toolCallId: '1',
      messages: [],
      context: {}
    }
  ) as Promise<any>

describe('get_daily_summary training load', () => {
  beforeEach(() => {
    Object.assign(db, { wellness: [], workouts: [], planned: [] })
    vi.useFakeTimers({ now: new Date('2026-12-24T20:00:00.000Z') })
  })
  afterEach(() => vi.useRealTimers())

  it('decays the loads over the rest days up to today and up to a past day', async () => {
    db.wellness.push({ date: new Date('2026-12-17'), ctl: 50, atl: 80 })
    // 18:00 on December 16 in Los Angeles.
    db.workouts.push({
      id: 'w1',
      title: 'Ride',
      date: new Date('2026-12-17T02:00:00.000Z'),
      tss: 100,
      ctl: 49,
      atl: 75
    })

    const today = await summary()
    expect(today.training_load).toMatchObject({ ctl: 42.2, atl: 27.2, tsb: 15 })
    expect(today.training_load.as_of_workout.date).toBe('2026-12-16')

    // One rest day: 50 * 41/42 and 80 * 6/7
    expect((await summary('2026-12-18')).training_load).toMatchObject({ ctl: 48.8, atl: 68.6 })
    expect((await summary('2026-12-25')).training_load.ctl).toBeNull()
  })

  it('counts both recorded and manually completed sessions', async () => {
    db.planned.push(
      { completed: true, completionStatus: 'PENDING', completedWorkouts: [] },
      { completed: false, completionStatus: 'PENDING', completedWorkouts: [{ id: 'run' }] }
    )
    expect((await summary()).planned_workouts).toMatchObject(
      Array(2).fill({ completed: true, completion_status: 'COMPLETED' })
    )
  })
  it('lists sessions by the clock, without the notes of the calendar (CW-1565)', async () => {
    db.planned.push({ id: 'evening', startTime: '18:00' }, { id: 'morning', startTime: '7:30' })
    const { planned_workouts } = await summary()
    expect(planned_workouts.map(({ id }: any) => id)).toEqual(['morning', 'evening'])
    expect(db.plannedWhere).toMatchObject(NOT_NOTE_WHERE)
  })

  it('says which sessions were skipped', async () => {
    db.planned.push({ id: 'p1', completed: false, completionStatus: 'SKIPPED' })
    expect((await summary()).planned_workouts).toMatchObject([
      { id: 'p1', completed: false, completion_status: 'SKIPPED' }
    ])
  })

  it('has no loads when nothing is recorded', async () => {
    for (const date of [undefined, '2026-12-18']) {
      expect((await summary(date)).training_load).toEqual({
        ctl: null,
        atl: null,
        tsb: null,
        as_of_workout: null
      })
    }
  })

  it('keeps a withdrawn night out of the daily summary', async () => {
    db.wellness.push({ date: new Date('2026-12-24'), sleepHours: 0, sleepSecs: 0 })
    expect((await summary()).wellness.sleepHours).toBeNull()
  })

  it('derives wellness sleepHours from sleepSecs when sleepHours is null', async () => {
    db.wellness.push({
      date: new Date('2026-12-24T00:00:00.000Z'),
      recoveryScore: 81,
      hrv: 64,
      restingHr: 49,
      sleepHours: null,
      sleepSecs: 27000,
      sleepScore: 85,
      readiness: 80,
      fatigue: null,
      soreness: null,
      stress: null,
      mood: null
    })

    const today = await summary()
    expect(today.wellness.sleepHours).toBe(7.5)
    expect(today.wellness.sleepSecs).toBeUndefined()
  })

  it('computes recent_activity_window for the exact local date even in UTC+14 timezones', async () => {
    const res = (await summaryTools('user-1', 'Pacific/Kiritimati').get_daily_summary.execute!(
      { date: '2026-04-15' },
      { toolCallId: '1', messages: [], context: {} }
    )) as any

    // 2026-04-15 00:00:00+14:00 = 2026-04-14T10:00:00.000Z
    // 2026-04-15 23:59:59.999+14:00 = 2026-04-15T09:59:59.999Z
    expect(res.date).toBe('2026-04-15')
    expect(res.recent_activity_window).toEqual({
      start: '2026-04-14T10:00:00.000Z',
      end: '2026-04-15T09:59:59.999Z'
    })
  })

  it('omits unpermitted sections and lists them in not_permitted for scoped MCP callers', async () => {
    db.wellness.push({ date: new Date('2026-12-24T00:00:00.000Z'), recoveryScore: 81 })
    const res = (await summaryTools('user-1', 'America/Los_Angeles', {
      scopes: new Set(['profile:read', 'health:read']),
      enabledPhases: new Set(['read'])
    }).get_daily_summary.execute!(
      { date: '2026-12-24' },
      { toolCallId: '1', messages: [], context: {} }
    )) as any

    expect(res.wellness).toBeTruthy()
    expect(res.planned_workouts).toBeUndefined()
    expect(res.activity_recommendation).toBeUndefined()
    expect(res.pending_profile_recommendations).toBeUndefined()
    expect(res.training_load).toBeUndefined()
    expect(res.not_permitted).toEqual([
      'planned_workouts',
      'activity_recommendation',
      'pending_profile_recommendations',
      'training_load'
    ])
  })
})
