import { describe, expect, it, vi } from 'vitest'
import { runIngestStravaActivity } from '../../../trigger/ingest-strava-activity'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../server/utils/trigger-workout-deduplication'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  task: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(async () => ({ id: 'i1', settings: {} })) },
    workout: { findFirst: vi.fn(async () => null) }
  }
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: () => true
}))
vi.mock('../../../server/utils/strava', () => ({
  fetchStravaActivityDetails: vi.fn(async () => ({
    start_date: '2026-06-01T06:00:00Z',
    moving_time: 3600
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
})
