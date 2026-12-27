import { describe, expect, it, vi } from 'vitest'
import { runIngestStravaActivity } from '../../../trigger/ingest-strava-activity'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../server/utils/trigger-workout-deduplication'

const h = vi.hoisted(() => ({ similar: vi.fn(async (): Promise<any[]> => []) }))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ id: 'i1', settings: {} })) },
    workout: { findMany: h.similar }
  }
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: () => true
}))
vi.mock('../../../server/utils/strava', () => ({
  fetchStravaActivityDetails: vi.fn(async () => ({
    start_date: '2026-06-01T06:00:00Z',
    moving_time: 240,
    distance: 800,
    sport_type: 'Run'
  })),
  normalizeStravaActivity: vi.fn(() => ({ externalId: '7' }))
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(async () => ({ isNew: true, record: { id: 'w1', date: new Date() } }))
  }
}))
vi.mock('../../../server/utils/planned-workout-linking', () => ({
  linkWorkoutToMatchingPlannedWorkout: vi.fn(async () => ({ linked: false }))
}))
vi.mock('../../../trigger/utils/strava-stream-ingestion', () => ({
  ingestStravaStreamsForWorkout: vi.fn()
}))
vi.mock('../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn()
}))

describe('single Strava activity ingestion', () => {
  it('starts workout deduplication at the end', async () => {
    await expect(
      runIngestStravaActivity({ userId: 'user-1', activityId: 7 })
    ).resolves.toMatchObject({ success: true, workoutId: 'w1' })

    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith('user-1')
  })

  it.each([
    ['imports a run after an equally long walk', 'Walk', '05:56:00', false],
    ['skips a copy with another sport', 'Walk', '05:59:30', true],
    ['skips a copy of the same sport', 'TrailRun', '05:56:00', true],
    ['skips a copy without a clear sport', 'Workout', '05:56:00', true]
  ])('%s', async (_name, type, time, skipped) => {
    h.similar.mockResolvedValueOnce([
      {
        id: 'i1',
        source: 'intervals',
        type,
        durationSec: 240,
        date: new Date(`2026-06-01T${time}Z`)
      }
    ])
    const result = await runIngestStravaActivity({ userId: 'user-1', activityId: 7 })
    expect(Boolean((result as any).skipped)).toBe(skipped)
  })

  it.each([
    [650, false],
    [790, true]
  ])('compares a run of %i m right before one of 800 m', async (distanceMeters, skipped) => {
    h.similar.mockResolvedValueOnce([
      {
        id: 'i1',
        source: 'intervals',
        type: 'Run',
        durationSec: 240,
        distanceMeters,
        date: new Date('2026-06-01T05:55:00Z')
      }
    ])
    const result = await runIngestStravaActivity({ userId: 'user-1', activityId: 7 })
    expect(Boolean((result as any).skipped)).toBe(skipped)
  })
})
