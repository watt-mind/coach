import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { runIngestStrava } from '../../../../../server/utils/services/stravaService'

const h = vi.hoisted(() => ({ similar: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: vi.fn(async () => ({ id: 'i1', settings: {} })),
      update: vi.fn()
    },
    workout: {
      findMany: vi.fn(async ({ where }: any) => (where.source === 'intervals' ? h.similar() : []))
    }
  }
}))
vi.mock('../../../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: () => true
}))
vi.mock('../../../../../server/utils/strava', () => {
  const run = {
    id: 7,
    start_date: '2026-06-01T08:04:00Z',
    moving_time: 240,
    type: 'Run',
    sport_type: 'Run'
  }
  return {
    fetchStravaActivities: vi.fn(async () => [run]),
    fetchStravaActivityDetails: vi.fn(async () => run),
    normalizeStravaActivity: vi.fn(() => ({ externalId: '7' }))
  }
})
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getByExternalId: vi.fn(async () => null),
    upsert: vi.fn(async () => ({ isNew: true, record: { id: 'w1' } }))
  }
}))
vi.mock('../../../../../server/utils/planned-workout-linking', () => ({
  linkWorkoutToMatchingPlannedWorkout: vi.fn()
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({}))
vi.mock('../../../../../trigger/utils/strava-stream-ingestion', () => ({
  ingestStravaStreamsForWorkout: vi.fn()
}))

const walk = {
  id: 'walk',
  type: 'Walk',
  durationSec: 240,
  date: new Date('2026-06-01T08:00:00Z')
}

describe('Strava sync next to Intervals.icu activities', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['imports a run after an equally long walk', [walk], 1],
    [
      'skips a copy next to the walk',
      [walk, { ...walk, type: 'Run', date: new Date('2026-06-01T08:04:02Z') }],
      0
    ]
  ])('%s', async (_name, similar, imported) => {
    h.similar.mockReturnValue(similar)
    await runIngestStrava({ userId: 'user-1', startDate: '2026-06-01', endDate: '2026-06-02' })
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(imported)
  })
})
