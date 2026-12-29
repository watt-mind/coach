import { describe, expect, it, vi } from 'vitest'
import { runIngestStravaActivity } from '../../../trigger/ingest-strava-activity'
import { fetchStravaActivityDetails } from '../../../server/utils/strava'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../server/utils/trigger-workout-deduplication'

const h = vi.hoisted(() => ({
  similar: vi.fn(async (): Promise<any[]> => []),
  stored: vi.fn(async (): Promise<any> => null),
  upsert: vi.fn(async () => ({ isNew: true, record: { id: 'w1', date: new Date() } })),
  tracking: vi.fn(async () => false),
  calculate: vi.fn(),
  refreshDays: vi.fn()
}))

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
    getByExternalId: h.stored,
    upsert: h.upsert
  }
}))
vi.mock('../../../server/utils/planned-workout-linking', () => ({
  linkWorkoutToMatchingPlannedWorkout: vi.fn(async () => ({ linked: false }))
}))
vi.mock('../../../trigger/utils/strava-stream-ingestion', () => ({
  ingestStravaStreamsForWorkout: vi.fn()
}))
vi.mock('../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: h.tracking
}))
vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshCompletedDays: h.refreshDays
}))
vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: h.calculate, recloseDays: vi.fn() }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn()
}))

describe('single Strava activity ingestion', () => {
  it.each([
    ['moved to another day', '2026-05-30T06:00:00Z', 1],
    ['saved with the same date', '2026-06-01T06:00:00Z', 0]
  ])('refreshes the earlier day of an activity %s', async (_name, date, calls) => {
    h.refreshDays.mockClear()
    h.tracking.mockResolvedValueOnce(true)
    h.stored.mockResolvedValueOnce({ id: 'w1', date: new Date(date) })
    h.upsert.mockResolvedValueOnce({
      isNew: false,
      record: { id: 'w1', date: new Date('2026-06-01T06:00:00Z') }
    })
    await runIngestStravaActivity({ userId: 'user-1', activityId: 7, isUpdate: true })

    const newDay = new Date('2026-06-01T00:00:00Z')
    expect(h.calculate).toHaveBeenLastCalledWith('user-1', newDay, { persist: true })
    expect(h.refreshDays).toHaveBeenCalledTimes(calls)
    if (calls) {
      expect(h.refreshDays).toHaveBeenCalledWith(
        'user-1',
        [new Date(date)],
        'IngestStravaActivity',
        newDay
      )
    }
  })

  it('skips an activity that Strava no longer has', async () => {
    h.upsert.mockClear()
    vi.mocked(fetchStravaActivityDetails).mockResolvedValueOnce(null)

    await expect(runIngestStravaActivity({ userId: 'user-1', activityId: 7 })).resolves.toEqual({
      success: true,
      skipped: true,
      reason: 'activity_not_found'
    })
    expect(h.upsert).not.toHaveBeenCalled()
  })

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
