import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

const raw = [{ date: new Date('2026-12-23'), ctl: 5, atl: 4 }]
const corrected = [
  { date: new Date('2026-12-23'), ctl: 50, atl: 40 },
  { date: new Date('2026-12-24'), ctl: 52, atl: 60 }
]
/** The last day as in the summary, without the training that is still planned. */
const shown = [corrected[0], { date: new Date('2026-12-24'), ctl: 49, atl: 34 }]

const { plannedWorkoutFindMany, plannedWorkoutCount } = vi.hoisted(() => ({
  plannedWorkoutFindMany: vi.fn(async () => []),
  plannedWorkoutCount: vi.fn(async () => 0)
}))

vi.mock('../../../../../server/utils/db', () => {
  const edited = [{ source: 'manual_edit', changes: { readiness: { old: null, new: 8 } } }]
  const athlete = { id: 'athlete-1', wellness: [{ date: new Date('2026-12-23'), ctl: 5, atl: 4 }] }
  return {
    prisma: {
      coachingRelationship: {
        findMany: async () => [{ athlete }],
        findFirst: async () => ({ athlete })
      },
      plannedWorkout: {
        count: plannedWorkoutCount,
        groupBy: async () => [],
        findMany: plannedWorkoutFindMany
      },
      event: { findMany: async () => [] },
      activityRecommendation: { findMany: async () => [] },
      workout: { findMany: async () => [] },
      wellness: {
        groupBy: async () => [{ userId: 'athlete-1', _max: { date: new Date('2026-12-23') } }],
        findMany: async ({ select, take }: any) =>
          take
            ? athlete.wellness
            : athlete.wellness.map((day) => ({
                userId: 'athlete-1',
                ...day,
                ...(select?.readiness ? { readiness: 8, history: edited } : {})
              }))
      }
    }
  }
})
vi.mock('../../../../../server/utils/training-stress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/training-stress')>()),
  getCurrentFitnessSummary: async () => ({
    ctl: 49,
    atl: 34,
    tsb: 15,
    day: new Date('2026-12-24'),
    formStatus: {}
  }),
  correctWellnessLoads: vi.fn(async () => corrected)
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { getCurrentZones: async () => null }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getDefault: async () => null }
}))

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z') })
})
afterEach(() => vi.useRealTimers())

it("gives coaches the athlete's corrected fitness trend", async () => {
  const { correctWellnessLoads } = await import('../../../../../server/utils/training-stress')

  const [listed] = await coachingRepository.getAthletesForCoach('coach-1')
  const detail = await coachingRepository.getEnrichedAthleteForCoach('coach-1', 'athlete-1')

  expect(correctWellnessLoads).toHaveBeenNthCalledWith(1, 'athlete-1', raw, expect.anything())
  expect(correctWellnessLoads).toHaveBeenNthCalledWith(2, 'athlete-1', raw)
  expect(listed!.athlete.stats.wellnessHistory).toEqual(shown)
  expect(detail!.wellness).toEqual(shown)
  // Entered as 8%, not 8 out of 10
  expect(listed!.athlete.readinessSummary).toMatchObject({ score: 8, status: 'Low' })
  expect(detail!.readinessSummary).toMatchObject({ score: 8, status: 'Low' })
})

it('treats NULL completed values as uncompleted in next-session and overdue queries', async () => {
  plannedWorkoutFindMany.mockClear()
  plannedWorkoutCount.mockClear()

  await coachingRepository.getAthletesForCoach('coach-1')
  await coachingRepository.getEnrichedAthleteForCoach('coach-1', 'athlete-1')

  expect(plannedWorkoutFindMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([{ OR: [{ completed: false }, { completed: null }] }])
      })
    })
  )
  expect((plannedWorkoutFindMany.mock.calls as any[][])[0]?.[0]?.where).not.toHaveProperty(
    'completed'
  )

  const overdueCountCall = (plannedWorkoutCount.mock.calls as any[][]).find(
    ([arg]) => arg?.where?.date?.lt instanceof Date
  )
  expect(overdueCountCall?.[0]?.where).toEqual(
    expect.objectContaining({
      AND: expect.arrayContaining([{ OR: [{ completed: false }, { completed: null }] }])
    })
  )
  expect(overdueCountCall?.[0]?.where).not.toHaveProperty('completed')
})
