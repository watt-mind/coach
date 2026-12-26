import { beforeEach, describe, expect, it, vi } from 'vitest'
import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    coachingRelationship: { findFirst: vi.fn() },
    plannedWorkout: { count: vi.fn() },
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
  loadRowsForUsers: vi.fn(),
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
