import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { coachingRepository } from '../../server/utils/repositories/coachingRepository'
import {
  addDays,
  correctWellnessLoads,
  getCurrentFitnessSummary,
  loadRowsForUsers
} from '../../server/utils/training-stress'

const coachId = 'list-coach'
// The rows are seeded around one day, so the clock must not pass midnight during the run.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T10:00:00Z') })
const today = new Date(new Date().setUTCHours(0, 0, 0, 0))
const daysAgo = (days: number, hour = 0) =>
  new Date(addDays(today, -days).getTime() + hour * 60 * 60 * 1000)

type Loads = { ctl: number; atl: number }
/** Athletes whose loads take different ways through the calculation. */
const athletes: {
  id: string
  timezone?: string
  /** Days ago with a workout, and what is stored with it. */
  workouts?: number[]
  workoutLoads?: Loads
  wellness?: number[]
  wellnessLoads?: Loads
}[] = [
  { id: 'list-nothing' },
  { id: 'list-recent-only', timezone: 'America/Los_Angeles', workouts: [0, 7, 149] },
  { id: 'list-own-loads', workouts: [1, 3, 8, 20], workoutLoads: { ctl: 40, atl: 50 } },
  { id: 'list-no-loads', timezone: 'America/Los_Angeles', workouts: [0, 2, 5, 100, 300] },
  {
    id: 'list-provider-today',
    timezone: 'Pacific/Auckland',
    workouts: [0, 1, 2, 3, 4, 6, 9],
    wellness: [0, 1, 2, 10, 29],
    wellnessLoads: { ctl: 60, atl: 80 }
  },
  {
    id: 'list-provider-too-low',
    workouts: Array.from({ length: 200 }, (_, day) => day),
    wellness: [1, 5, 12],
    wellnessLoads: { ctl: 5, atl: 4 }
  },
  { id: 'list-long-pause', workouts: [260, 280, 400], workoutLoads: { ctl: 30, atl: 5 } },
  { id: 'list-edge', wellness: [239, 240, 241], wellnessLoads: { ctl: 20, atl: 20 } }
]
const ids = athletes.map(({ id }) => id)

const plan = (id: string, days: number, category: string | null, completed = false) => ({
  userId: 'list-own-loads',
  externalId: id,
  title: id,
  date: daysAgo(days),
  category,
  completed
})

describe("a coach's list of athletes", () => {
  const clean = () => prisma.user.deleteMany({ where: { id: { in: [coachId, ...ids] } } })

  beforeAll(async () => {
    await clean()
    await prisma.user.createMany({
      data: [
        { id: coachId, email: 'list-coach@example.test' },
        ...athletes.map(({ id, timezone }) => ({ id, timezone, email: `${id}@example.test` }))
      ]
    })
    await prisma.coachingRelationship.createMany({
      data: ids.map((athleteId) => ({ coachId, athleteId, status: 'ACTIVE' as const }))
    })
    for (const { id, workouts = [], workoutLoads, wellness = [], wellnessLoads } of athletes) {
      await prisma.workout.createMany({
        data: workouts.map((day) => ({
          userId: id,
          externalId: `${id}-${day}`,
          source: 'manual',
          title: 'Ride',
          type: 'Ride',
          date: daysAgo(day, 5),
          durationSec: 3600,
          tss: 60 + (day % 5) * 10,
          ...workoutLoads
        }))
      })
      await prisma.wellness.createMany({
        data: wellness.map((day) => ({
          userId: id,
          date: daysAgo(day),
          readiness: 7,
          ...wellnessLoads
        }))
      })
    }
    await prisma.plannedWorkout.createMany({
      data: [
        plan('done', 2, null, true),
        plan('missed', 1, 'Workout'),
        { ...plan('rested', 1, null), type: 'Ride', completionStatus: 'SKIPPED' },
        plan('race', 1, 'RACE_A'),
        plan('note', 1, 'Note'),
        { ...plan('rest', 1, null), type: 'Rest' },
        { ...plan('skipped', 0, null), type: 'Ride', completionStatus: 'SKIPPED' },
        { ...plan('open', 0, null), userId: 'list-recent-only' },
        plan('done-today', 0, 'WORKOUT', true),
        plan('next', -1, null),
        plan('later', -2, 'WORKOUT')
      ]
    })
    await prisma.event.createMany({
      data: [
        { userId: 'list-own-loads', title: 'Minor', date: daysAgo(-3), priority: 'B' },
        { userId: 'list-own-loads', title: 'Main', date: daysAgo(-9), priority: 'A' },
        { userId: 'list-own-loads', title: 'Past', date: daysAgo(9), priority: 'A' }
      ]
    })
    await prisma.activityRecommendation.createMany({
      data: [
        { day: 40, recommendation: 'proceed', status: 'COMPLETED', userId: 'list-no-loads' },
        { day: 1, recommendation: 'proceed', status: 'COMPLETED', userId: 'list-own-loads' },
        { day: 0, recommendation: 'rest', status: 'COMPLETED', userId: 'list-own-loads' },
        { day: 0, recommendation: 'modify', status: 'FAILED', userId: 'list-own-loads' }
      ].map(({ day, ...data }) => ({
        ...data,
        date: daysAgo(day),
        confidence: 1,
        reasoning: ''
      }))
    })
  })

  afterAll(async () => {
    await clean()
    vi.useRealTimers()
    await prisma.$disconnect()
  })

  it.each(athletes)('calculates $id from the shared rows as on its own', async ({ id }) => {
    const rows = (await loadRowsForUsers(ids)).get(id)!
    const wellness = await prisma.wellness.findMany({
      where: { userId: id, date: { gte: daysAgo(30) } },
      orderBy: { date: 'asc' },
      select: { date: true, ctl: true, atl: true }
    })

    for (const adjustForTodayUncompletedPlannedTSS of [true, false]) {
      const options = { adjustForTodayUncompletedPlannedTSS }
      expect(await getCurrentFitnessSummary(id, undefined, { ...options, rows })).toEqual(
        await getCurrentFitnessSummary(id, undefined, options)
      )
    }
    expect(await correctWellnessLoads(id, wellness, { rows })).toEqual(
      await correctWellnessLoads(id, wellness)
    )
  })

  it('shows the next session, the next main event, the advice and the adherence', async () => {
    const list = await coachingRepository.getAthletesForCoach(coachId)
    const athlete = (id: string) => list.find((entry) => entry.athlete.id === id)!.athlete

    expect(list).toHaveLength(ids.length)
    expect(athlete('list-own-loads')).toMatchObject({
      plannedWorkouts: [{ title: 'next' }],
      events: [{ title: 'Main' }],
      recommendations: [{ recommendation: 'rest' }],
      stats: { plannedCount: 3, completedCount: 2, adherence7d: 67, openTodayCount: 0 }
    })
    expect(athlete('list-recent-only').stats).toMatchObject({
      plannedCount: 0,
      completedCount: 0,
      openTodayCount: 1
    })
    expect(athlete('list-no-loads')).toMatchObject({
      plannedWorkouts: [],
      events: [],
      recommendations: [],
      stats: { plannedCount: 0, adherence7d: null }
    })
    expect(athlete('list-provider-today').readinessSummary).toMatchObject({
      score: 70,
      date: today
    })
  })

  it('leaves a skipped ride out of the coach’s weekly grid and adherence', async () => {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('prisma', prisma)
    vi.doMock('../../server/utils/auth-guard', () => ({
      requireAuth: async () => ({ id: coachId })
    }))
    try {
      const { default: overview } = await import('../../server/api/coaching/overview.get')
      const { athletes } = await overview({ context: {} } as any)
      const athlete = athletes.find(({ id }) => id === 'list-own-loads')!
      expect(athlete.compliance[1]!.planned.map(({ title }) => title)).toEqual(['missed'])
      expect(athlete.fullData.stats.adherence7d).toBe(67)
      const detail = await coachingRepository.getEnrichedAthleteForCoach(coachId, athlete.id)
      expect(detail?.stats.adherence7d).toBe(67)
      expect(detail?.stats.openTodayCount).toBe(0)
    } finally {
      vi.unstubAllGlobals()
      vi.doUnmock('../../server/utils/auth-guard')
    }
  })

  it('asks nothing for a single athlete whose recent loads are stored', async () => {
    const spies = [prisma.workout, prisma.wellness, prisma.plannedWorkout, prisma.user].flatMap(
      (model: any) =>
        ['findMany', 'findFirst', 'findUnique', 'count'].map((method) => vi.spyOn(model, method))
    )
    await coachingRepository.getAthletesForCoach(coachId)
    const askedFor = spies.flatMap((spy) =>
      spy.mock.calls.map(([args]: any) => args.where.userId ?? args.where.id)
    )
    spies.forEach((spy) => spy.mockRestore())

    expect(askedFor).toContainEqual({ in: ids })
    expect(askedFor).not.toContain('list-own-loads')
    expect(askedFor).not.toContain('list-recent-only')
    expect(askedFor).not.toContain('list-nothing')
  })
})
