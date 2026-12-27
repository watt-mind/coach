import { beforeEach, describe, expect, it, vi } from 'vitest'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findMany: async () => [], findUnique: async () => null },
    coachingRelationship: { findFirst: vi.fn(), findMany: vi.fn() },
    plannedWorkout: {
      count: vi.fn(),
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async () => [])
    },
    event: { findMany: vi.fn(async () => []) },
    activityRecommendation: { findMany: vi.fn() },
    wellness: { groupBy: vi.fn(async () => []), findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../../server/utils/training-stress', () => ({
  addDays: (date: Date, days: number) => new Date(date.getTime() + days * 24 * 60 * 60 * 1000),
  getCurrentFitnessSummary: vi.fn(async () => ({
    ctl: 50,
    atl: 45,
    tsb: 5,
    formStatus: { status: 'Fresh', color: 'green', description: 'Ready' },
    lastUpdated: new Date('2026-06-10T00:00:00.000Z')
  })),
  correctWellnessLoads: vi.fn(async (_id: string, wellness: any[]) => wellness),
  applySummaryDay: vi.fn((wellness: any[]) => wellness),
  loadRowsForUsers: vi.fn(
    async (ids: string[]) => new Map(ids.map((id) => [id, { wellness: [] }]))
  ),
  WORKOUT_LOAD_SELECT: {}
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { getCurrentZones: vi.fn(async () => null) }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getDefault: vi.fn(async () => null) }
}))

describe('coachingRepository.getEnrichedAthleteForCoach overdue planned count', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2026-06-10T02:00:00.000Z'), toFake: ['Date'] })
    vi.mocked((prisma as any).coachingRelationship.findFirst).mockResolvedValue({
      athlete: {
        id: 'athlete-1',
        name: 'Alex',
        email: 'alex@example.com',
        image: null,
        timezone: 'America/New_York',
        wellness: [],
        plannedWorkouts: [],
        events: [],
        workouts: []
      }
    })
    vi.mocked((prisma as any).plannedWorkout.count).mockResolvedValue(0)
    vi.mocked((prisma as any).activityRecommendation.findMany).mockResolvedValue([])
  })

  it('filters future wellness before selecting the last thirty readings', async () => {
    await coachingRepository.getEnrichedAthleteForCoach('coach', 'athlete-1')
    expect(prisma.wellness.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'athlete-1', date: { lte: new Date('2026-06-09') } },
        take: 30,
        orderBy: { date: 'desc' }
      })
    )
  })
  it('keeps tomorrow out of coach readiness on both screens', async () => {
    const db = prisma as any
    const today = new Date('2026-06-09')
    const tomorrow = new Date('2026-06-10')
    const athlete = {
      id: 'west',
      timezone: 'America/New_York',
      wellness: [
        { date: tomorrow, hrv: 20 },
        { date: today, hrv: 62 }
      ]
    }
    db.coachingRelationship.findMany.mockResolvedValueOnce([{ athlete }])
    db.coachingRelationship.findFirst.mockResolvedValueOnce({ athlete })
    const latest = async ({ where }: any) => [
      { userId: 'west', _max: { date: where.OR?.[0].date.lte ?? tomorrow } }
    ]
    db.wellness.groupBy.mockImplementationOnce(latest)
    const row = async ({ where }: any) => [
      { userId: 'west', date: where.OR[0].date, readiness: +where.OR[0].date === +today ? 8 : 2 }
    ]
    db.wellness.findMany
      .mockImplementationOnce(row)
      .mockImplementationOnce(async ({ where, take }: any) =>
        athlete.wellness.filter((w) => w.date <= where.date.lte).slice(0, take)
      )
      .mockImplementationOnce(row)
    const [listed] = await coachingRepository.getAthletesForCoach('coach')
    const detail = await coachingRepository.getEnrichedAthleteForCoach('coach', 'west')
    expect(listed!.athlete.readinessSummary).toMatchObject({ date: today, score: 80 })
    expect(detail!.readinessSummary).toMatchObject({ date: today, score: 80, hrv: 62 })
  })

  it('limits advice to local today and yesterday on both coach screens', async () => {
    const db = prisma as any
    db.coachingRelationship.findMany.mockResolvedValueOnce([
      { athlete: { id: 'athlete-1', timezone: 'America/New_York' } }
    ])
    const advice = [
      { userId: 'athlete-1', date: new Date('2026-06-10') },
      { userId: 'athlete-1', date: new Date('2026-06-08') }
    ]
    const latest = async ({ where }: any) => {
      const { gte, lte } = where.OR?.[0].date ?? where.date
      return advice.filter(({ date }) => date >= gte && (!lte || date <= lte)).slice(0, 1)
    }
    db.activityRecommendation.findMany.mockImplementation(latest)
    const [listed] = await coachingRepository.getAthletesForCoach('coach')
    const detail = await coachingRepository.getEnrichedAthleteForCoach('coach', 'athlete-1')
    expect(listed!.athlete.recommendations).toEqual([advice[1]])
    expect(detail!.recommendations).toEqual([advice[1]])
  })

  it('uses each local day for the next session, event and seven inclusive dates', async () => {
    const db = prisma as any
    db.coachingRelationship.findMany.mockResolvedValue([
      { athlete: { id: 'west', timezone: 'America/New_York' } },
      { athlete: { id: 'east', timezone: 'Asia/Tokyo' } }
    ])
    const athletes = await coachingRepository.getAthletesForCoach('coach')
    expect(athletes[0]!.athlete).toMatchObject({ timezone: 'America/New_York' })
    for (const [id, day, start] of [
      ['west', '2026-06-09', '2026-06-03'],
      ['east', '2026-06-10', '2026-06-04']
    ] as const) {
      const userId = { in: [id] }
      const gte = new Date(day)
      expect(db.plannedWorkout.findMany.mock.calls[0][0].where.OR).toContainEqual({
        userId,
        date: { gte }
      })
      expect(db.event.findMany.mock.calls[0][0].where.OR).toContainEqual({
        userId,
        OR: [{ date: { gte } }, { endDate: { gte } }]
      })
      expect(db.plannedWorkout.groupBy.mock.calls[0][0].where.OR).toContainEqual({
        userId,
        date: { gte: new Date(start), lte: gte }
      })
    }
  })

  it('starts detail sessions and events today even before midnight in New York', async () => {
    await coachingRepository.getEnrichedAthleteForCoach('coach-1', 'athlete-1')
    const db = prisma as any
    const gte = new Date('2026-06-09')
    expect(db.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'athlete-1',
          date: { gte },
          AND: expect.arrayContaining([{ OR: [{ completed: false }, { completed: null }] }]),
          completionStatus: { not: 'SKIPPED' }
        }),
        take: 5
      })
    )
    expect(db.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'athlete-1', OR: [{ date: { gte } }, { endDate: { gte } }] },
        take: 3
      })
    )
    expect(db.plannedWorkout.count.mock.calls[0][0].where.date).toEqual({
      gte: new Date('2026-06-03'),
      lte: gte
    })
  })

  it('excludes template plan workouts and skipped sessions from overduePlannedCount using athlete local date', async () => {
    await coachingRepository.getEnrichedAthleteForCoach('coach-1', 'athlete-1')

    const countCalls = vi.mocked((prisma as any).plannedWorkout.count).mock.calls
    expect(countCalls).toHaveLength(4)

    // 2026-06-10T02:00:00Z is still 2026-06-09 in America/New_York
    const overdueWhere = countCalls[2]![0].where
    expect(overdueWhere).toMatchObject({
      userId: 'athlete-1',
      date: { lt: new Date('2026-06-09T00:00:00.000Z') },
      AND: expect.arrayContaining([{ OR: [{ completed: false }, { completed: null }] }]),
      completionStatus: { not: 'SKIPPED' },
      NOT: {
        trainingWeek: {
          block: {
            plan: {
              isTemplate: true
            }
          }
        }
      }
    })
  })
})
