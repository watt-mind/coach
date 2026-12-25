import { expect, it, vi } from 'vitest'

import { coachingRepository } from '../../../../../server/utils/repositories/coachingRepository'

const raw = [{ date: new Date('2026-12-23'), ctl: 5, atl: 4 }]
const corrected = [{ date: new Date('2026-12-23'), ctl: 50, atl: 40 }]

vi.mock('../../../../../server/utils/db', () => {
  const athlete = { id: 'athlete-1', wellness: [{ date: new Date('2026-12-23'), ctl: 5, atl: 4 }] }
  return {
    prisma: {
      coachingRelationship: {
        findMany: async () => [{ athlete }],
        findFirst: async () => ({ athlete })
      },
      plannedWorkout: { count: async () => 0 },
      wellness: { findMany: async () => athlete.wellness }
    }
  }
})
vi.mock('../../../../../server/utils/training-stress', () => ({
  getCurrentFitnessSummary: async () => ({ ctl: 50, atl: 40, tsb: 10, formStatus: {} }),
  correctWellnessLoads: vi.fn(async () => corrected)
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { getCurrentZones: async () => null }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getDefault: async () => null }
}))

it("gives coaches the athlete's corrected fitness trend", async () => {
  const { correctWellnessLoads } = await import('../../../../../server/utils/training-stress')

  const [listed] = await coachingRepository.getAthletesForCoach('coach-1')
  const detail = await coachingRepository.getEnrichedAthleteForCoach('coach-1', 'athlete-1')

  expect(correctWellnessLoads).toHaveBeenCalledWith('athlete-1', raw)
  expect(listed!.athlete.stats.wellnessHistory).toEqual(corrected)
  expect(detail!.wellness).toEqual(corrected)
})
