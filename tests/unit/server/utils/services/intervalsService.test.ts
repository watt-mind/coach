import { UnrecoverableError } from 'bullmq'
import {
  calculateWorkoutStress,
  recalculateStressAfterDate
} from '../../../../../server/utils/calculate-workout-stress'
import {
  isDerivedTSS,
  normalizeTSS,
  recalculateDerivedTSS
} from '../../../../../server/utils/normalize-tss'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import {
  normalizeIntervalsWorkout,
  normalizeIntervalsPlannedWorkout,
  fetchIntervalsActivity,
  fetchIntervalsWorkouts,
  fetchIntervalsPlannedWorkouts,
  fetchIntervalsActivityStreams,
  fetchIntervalsAthleteProfile,
  computeElevationGainFromAltitudeStream,
  buildIntervalsWorkoutUpdate
} from '../../../../../server/utils/intervals'
import { athleteMetricsService } from '../../../../../server/utils/athleteMetricsService'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { workoutStreamRepository } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { DEFAULT_HR_ZONES, DEFAULT_POWER_ZONES } from '../../../../../server/utils/training-metrics'
import { deduplicateWorkoutsTask } from '../../../../../trigger/deduplicate-workouts'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../../../server/utils/trigger-workout-deduplication'
import { IntervalsService } from '../../../../../server/utils/services/intervalsService'

import { publishActivityEvent } from '../../../../../server/utils/activity-realtime'
import { enqueueIntervalsStreamSync } from '../../../../../server/utils/intervals-stream-queue'

vi.mock('../../../../../server/utils/activity-realtime', () => ({
  publishActivityEvent: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    webhookLog: { findUnique: vi.fn(), findMany: vi.fn() },
    userNotification: { deleteMany: vi.fn() },
    plannedWorkout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      upsert: vi.fn()
    },
    user: { findUnique: vi.fn(), update: vi.fn() },
    workout: {
      findUnique: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn()
    },
    planAdherence: { deleteMany: vi.fn() },
    syncQueue: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    workoutStream: { upsert: vi.fn() },
    event: {
      deleteMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(async () => [])
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma)),
    goal: { findMany: vi.fn(async () => []), update: vi.fn() },
    trainingPlan: { findMany: vi.fn(async () => []) }
  }
}))

vi.mock('../../../../../server/utils/intervals', () => ({
  fetchIntervalsAthleteProfile: vi.fn(),
  fetchIntervalsWorkouts: vi.fn(),
  fetchIntervalsActivity: vi.fn(),
  fetchIntervalsWellness: vi.fn(),
  fetchIntervalsPlannedWorkouts: vi.fn(),
  normalizeIntervalsWorkout: vi.fn((activity: any, userId: string) => ({
    userId,
    externalId: String(activity.id),
    source: 'intervals',
    date: new Date(activity.start_date || activity.start_date_local || '2026-01-01T00:00:00Z'),
    title: activity.name || 'Workout',
    type: activity.type || 'Other',
    durationSec: activity.moving_time || 0
  })),
  buildIntervalsWorkoutUpdate: vi.fn((..._args: any[]) => ({ update: 'only what was sent' })),
  normalizeIntervalsWellness: vi.fn(),
  normalizeIntervalsPlannedWorkout: vi.fn(),
  normalizeIntervalsCalendarNote: vi.fn(),
  fetchIntervalsActivityStreams: vi.fn(),
  fetchIntervalsAthlete: vi.fn(),
  hasInvalidIntervalsElevationMetadata: vi.fn().mockReturnValue(false),
  computeElevationGainFromAltitudeStream: vi.fn().mockReturnValue(null)
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    upsert: vi.fn(),
    getByExternalId: vi.fn(),
    markAnalysisOutdated: vi.fn(),
    updateFromImport: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn().mockResolvedValue({ paceZones: [{ min: 0, max: 1 }] }),
    getDefault: vi.fn().mockResolvedValue(null)
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: {
    upsert: vi.fn(),
    findByWorkoutId: vi.fn(),
    findWattsByWorkoutIds: vi.fn(async () => new Map())
  }
}))

vi.mock('../../../../../server/utils/repositories/calendarNoteRepository', () => ({
  calendarNoteRepository: {
    upsert: vi.fn(),
    deleteExternal: vi.fn(),
    findDeletedExternalIds: vi.fn(async () => new Set())
  }
}))

vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn().mockResolvedValue({ tss: null }),
  isDerivedTSS: vi.fn(async () => false),
  recalculateDerivedTSS: vi.fn()
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(),
  recalculateStressAfterDate: vi.fn(),
  scheduleStressRecalculation: vi.fn()
}))

vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  formatStoredDay: (d: Date) => d.toISOString().slice(0, 10),
  getEndOfDayUTC: vi.fn((_: string, d: Date) => d),
  getStartOfDayUTC: vi.fn(
    (_: string, d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  )
}))

vi.mock('../../../../../server/utils/services/wellness-analysis', () => ({
  triggerReadinessCheckIfNeeded: vi.fn()
}))

vi.mock('../../../../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn().mockResolvedValue(true)
}))

vi.mock('../../../../../trigger/deduplicate-workouts', () => ({
  deduplicateWorkoutsTask: {
    trigger: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../../../../../trigger/queues', () => ({
  userIngestionQueue: {
    trigger: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../../../../../server/utils/intervals-stream-queue', () => ({
  enqueueIntervalsStreamSync: vi.fn().mockResolvedValue(undefined)
}))

describe('IntervalsService ACTIVITY_UPDATED', () => {
  const userId = 'user-1'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      externalUserId: 'i1',
      ingestWorkouts: true,
      settings: null
    } as any)
    vi.mocked(fetchIntervalsActivity).mockRejectedValue(new Error('not available'))
    vi.mocked(deduplicateWorkoutsTask.trigger).mockResolvedValue(undefined as any)
  })

  it.each([
    ['disconnected', null],
    ['connected another account', { externalUserId: 'i2', ingestWorkouts: true, settings: null }]
  ])('stores nothing after the athlete %s (CW-1222)', async (_case, integration) => {
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as any)
    const result = await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', {
      athlete_id: 'i1',
      activity: { id: 'i123', name: 'Tempo Run', type: 'Run', start_date: '2026-01-21T19:11:43Z' }
    })
    expect(result.handled).toBe(false)
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })

  it('uses payload-first upsert when ACTIVITY_UPDATED includes full activity date', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      record: { id: 'w-rich' } as any,
      isNew: false
    })

    const syncSpy = vi.spyOn(IntervalsService, 'syncActivities').mockResolvedValue(0)
    const streamSpy = vi
      .spyOn(IntervalsService, 'syncActivityStream')
      .mockResolvedValue(null as any)

    const event = {
      activity: {
        id: 'i123',
        name: 'Tempo Run',
        type: 'Run',
        start_date: '2026-01-21T19:11:43Z',
        moving_time: 3600,
        stream_types: []
      }
    }

    const result = await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', event)

    expect(result.handled).toBe(true)
    expect(normalizeIntervalsWorkout).toHaveBeenCalledWith(event.activity, userId)
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(1)
    expect(syncSpy).not.toHaveBeenCalled()
    expect(streamSpy).not.toHaveBeenCalled()
    expect(deduplicateWorkoutsTask.trigger).not.toHaveBeenCalled()
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledTimes(1)
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith(userId)

    syncSpy.mockRestore()
    streamSpy.mockRestore()
  })

  it('changes only the values that were sent for a stored workout (CW-1222)', async () => {
    vi.mocked(workoutRepository.upsert).mockResolvedValue({ record: { id: 'w-1' } } as any)
    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', {
      activity: { id: 'i123', type: 'Run', start_date: '2026-01-21T19:11:43Z' }
    })
    const update = vi.mocked(workoutRepository.upsert).mock.calls[0]![4] as (stored: any) => any
    // Built from the workout as it is stored under the lock
    const stored = { id: 'w-1', tags: ['local:new'] }
    expect(update(stored)).toEqual({ update: 'only what was sent' })
    expect(vi.mocked(buildIntervalsWorkoutUpdate).mock.lastCall![2]).toBe(stored)
  })

  it('does not sync activity streams inline on webhook when stream_types are present', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue(null as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      record: { id: 'w-stream' } as any,
      isNew: true
    })

    const streamSpy = vi
      .spyOn(IntervalsService, 'syncActivityStream')
      .mockResolvedValue(null as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPLOADED', {
      activity: {
        id: 'i555',
        name: 'Long Ride',
        type: 'Ride',
        start_date: '2026-01-21T10:00:00Z',
        moving_time: 7200,
        stream_types: ['time', 'watts', 'heartrate']
      }
    })

    expect(workoutRepository.upsert).toHaveBeenCalledTimes(1)
    expect(streamSpy).not.toHaveBeenCalled()
    expect(enqueueIntervalsStreamSync).toHaveBeenCalledWith({
      userId,
      workoutId: 'w-stream',
      activityId: 'i555'
    })

    streamSpy.mockRestore()
  })

  it('fetches the details when a payload leaves out stream_types (CW-1222)', async () => {
    const activity = { id: 'i123', name: 'Tempo Run', start_date: '2026-01-21T19:11:43Z' }
    vi.mocked(fetchIntervalsActivity).mockResolvedValueOnce({
      ...activity,
      stream_types: ['time']
    } as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({ record: { id: 'w-1' } } as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPLOADED', { activity })

    expect(enqueueIntervalsStreamSync).toHaveBeenCalledWith({
      userId,
      workoutId: 'w-1',
      activityId: 'i123'
    })
  })

  it.each([
    ['a note', { type: 'Note' }, null],
    [
      'the empty copy of a Strava ride',
      { type: 'Ride', source: 'STRAVA', _note: 'STRAVA activities are not available via the API' },
      { id: 'strava-1' }
    ]
  ])('does not import %s from a webhook (CW-1368)', async (_, fields, strava) => {
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)
    const activity = {
      id: 'i123',
      start_date: '2026-01-21T19:11:43Z',
      stream_types: [],
      ...fields
    }
    vi.mocked(prisma.integration.findUnique).mockImplementation((({ where }: any) =>
      Promise.resolve(
        where.userId_provider?.provider === 'strava' ? strava : { id: 'i-1', ingestWorkouts: true }
      )) as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPLOADED', { activity })

    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })

  it('keeps the payload when the fetched activity has no usable date (CW-1222)', async () => {
    const activity = { id: 'i123', name: 'Tempo Run', start_date: '2026-01-21T19:11:43Z' }
    vi.mocked(fetchIntervalsActivity).mockResolvedValueOnce({ id: 'i123' } as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({ record: { id: 'w-1' } } as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPLOADED', { activity })

    expect(normalizeIntervalsWorkout).toHaveBeenCalledWith(activity, userId)
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(1)
  })

  /** What the last update writes to the workout as it is stored. */
  const delta = (stored: object): any =>
    vi.mocked(workoutRepository.updateFromImport).mock.lastCall![1](stored as any)

  it('applies delta update without sync when payload is thin but workout exists', async () => {
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue({
      id: 'w-thin',
      rawJson: { existing: true },
      tags: ['local-tag', 'icu:old']
    } as any)

    vi.mocked(normalizeTSS).mockResolvedValueOnce({ tss: 42 } as any)

    const syncSpy = vi.spyOn(IntervalsService, 'syncActivities').mockResolvedValue(0)

    const event = {
      activity: {
        id: 'i999',
        name: 'Indoor Cycling',
        description: 'Updated title only',
        tags: ['RECOVERY']
      }
    }

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', event)

    expect(workoutRepository.upsert).not.toHaveBeenCalled()
    expect(workoutRepository.updateFromImport).toHaveBeenCalledExactlyOnceWith(
      'w-thin',
      expect.any(Function)
    )
    expect(delta({ tags: ['local-tag'] })).toEqual(
      expect.objectContaining({
        title: 'Indoor Cycling',
        description: 'Updated title only',
        tags: ['icu:recovery', 'local-tag'],
        rawJson: expect.objectContaining({
          existing: true,
          id: 'i999'
        })
      })
    )
    expect(syncSpy).not.toHaveBeenCalled()
    expect(deduplicateWorkoutsTask.trigger).not.toHaveBeenCalled()
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledTimes(1)
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith(userId)

    syncSpy.mockRestore()
    expect(calculateWorkoutStress).toHaveBeenCalledWith('w-thin', userId)
  })

  it('keeps a tag that is added while a thin payload is processed', async () => {
    const existing = { id: 'w-thin', rawJson: {}, tags: ['local:old'] }
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue(existing as any)

    const event = { activity: { id: 'i999', tags: ['RACE'] } }
    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', event)

    const { tags } = delta({ tags: ['local:old', 'local:new'] })
    expect([...tags].sort()).toEqual(['icu:race', 'local:new', 'local:old'])
  })

  it('replaces the stored TSS when a thin payload only has a new load', async () => {
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue({
      id: 'w-load',
      tss: 50,
      rawJson: {},
      tags: []
    } as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', {
      activity: { id: 'i998', icu_training_load: 80 }
    })

    expect(delta({ tags: [] })).toEqual(expect.objectContaining({ trainingLoad: 80, tss: 80 }))
  })

  it('clears the stored load when a thin payload has an impossible one', async () => {
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue({
      id: 'w-load',
      tss: 400,
      rawJson: { moving_time: 3600 },
      tags: []
    } as any)

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', {
      activity: { id: 'i998', icu_training_load: 400, icu_ctl: -91_000_000 }
    })

    expect(delta({ tags: [] })).toEqual(
      expect.objectContaining({ trainingLoad: null, tss: null, ctl: null })
    )
  })

  const retry = { logId: 'old', queuedAt: Date.parse('2026-03-20T08:02:00Z') }
  const repeatedUpload = () =>
    IntervalsService.processWebhookEvent(
      userId,
      'ACTIVITY_UPLOADED',
      {
        athlete_id: 'i1',
        activity: { id: 'gone', start_date: '2026-03-19T10:00:00Z', stream_types: [] }
      },
      retry
    )

  it('does not recreate a deleted activity from a fully populated retry', async () => {
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      record: { id: 'w' },
      isNew: true
    } as any)
    vi.mocked(fetchIntervalsActivity).mockRejectedValue(
      Object.assign(new Error('gone'), { status: 404 })
    )
    const remove = vi.spyOn(IntervalsService, 'deleteActivity').mockResolvedValue(undefined)
    try {
      await repeatedUpload()
      expect(workoutRepository.upsert).not.toHaveBeenCalled()
      expect(remove).toHaveBeenCalledWith(userId, 'gone')
    } finally {
      remove.mockRestore()
    }
  })

  it('does not fall back to stale upload data if retry verification is unavailable', async () => {
    vi.mocked(fetchIntervalsActivity).mockRejectedValue(new Error('offline'))
    await expect(repeatedUpload()).rejects.toThrow('offline')
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })

  it('retries only the calendar entries that later processed deliveries did not delete', async () => {
    const createdAt = new Date('2026-03-20T08:00:00Z')
    vi.mocked(prisma.webhookLog.findUnique).mockResolvedValueOnce({ createdAt } as any)
    vi.mocked(prisma.webhookLog.findMany).mockResolvedValueOnce([
      { payload: { athlete_id: 'i1', deleted_events: [{ id: 12 }, '13'] } }
    ] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.upsert).mockResolvedValue({ id: 'pw' } as any)
    vi.mocked(normalizeIntervalsPlannedWorkout).mockImplementation(
      (plan: any) =>
        ({ externalId: String(plan.id), date: new Date('2026-03-19'), type: 'Ride', userId }) as any
    )
    await IntervalsService.processWebhookEvent(
      userId,
      'CALENDAR_UPDATED',
      {
        athlete_id: 'i1',
        events: [12, 13, 14].map((id) => ({
          id,
          type: 'Ride',
          category: 'WORKOUT',
          start_date_local: '2026-03-19T07:00:00'
        }))
      },
      retry
    )
    expect(vi.mocked(normalizeIntervalsPlannedWorkout).mock.calls.map(([plan]) => plan.id)).toEqual(
      [14]
    )
    expect(prisma.webhookLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          provider: 'intervals',
          eventType: 'CALENDAR_UPDATED',
          status: 'PROCESSED',
          createdAt: { gt: createdAt },
          payload: { path: ['athlete_id'], equals: 'i1' }
        })
      })
    )
  })

  it('retries a new undated activity after a failed detail request', async () => {
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue(null)
    vi.mocked(fetchIntervalsActivity).mockRejectedValueOnce(new Error('timeout'))
    await expect(
      IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPLOADED', {
        activity: { id: 'i503' }
      })
    ).rejects.toThrow('timeout')
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })

  it('skips full sync when payload is thin and workout does not exist locally', async () => {
    vi.mocked(fetchIntervalsActivity).mockRejectedValueOnce(
      Object.assign(new Error('gone'), { status: 404 })
    )
    vi.mocked(workoutRepository.getByExternalId).mockResolvedValue(null)

    const syncSpy = vi.spyOn(IntervalsService, 'syncActivities').mockResolvedValue(0)

    const event = {
      activity: {
        id: 'i404',
        name: 'Partial payload'
      }
    }

    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', event)

    expect(workoutRepository.upsert).not.toHaveBeenCalled()
    expect(workoutRepository.updateFromImport).not.toHaveBeenCalled()
    expect(syncSpy).not.toHaveBeenCalled()
    expect(deduplicateWorkoutsTask.trigger).not.toHaveBeenCalled()
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledTimes(1)
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith(userId)

    syncSpy.mockRestore()
  })
})

describe('IntervalsService syncActivities batch filtering', () => {
  const userId = 'user-1'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(null as any)
    vi.mocked(fetchIntervalsActivity).mockImplementation((async (
      _integration: unknown,
      id: string
    ) => ({
      id,
      start_date: '2026-04-27T17:41:56Z',
      name: 'Recovered Ride',
      type: 'Ride',
      moving_time: 3600,
      source: 'STRAVA'
    })) as any)
    vi.mocked(workoutRepository.upsert).mockResolvedValue({
      record: { id: 'w-sync' } as any,
      isNew: true
    })
  })

  it('ingests mirrored Strava activities from Intervals when Strava is disconnected and the workout is missing locally', async () => {
    vi.mocked(fetchIntervalsWorkouts).mockResolvedValue([
      {
        id: '18280178712',
        start_date: '2026-04-27T17:41:56Z',
        name: 'Recovered Ride',
        type: 'Ride',
        moving_time: 3600,
        source: 'STRAVA',
        _note: 'STRAVA activities are not available via the API'
      } as any
    ])

    const inserted = await IntervalsService._syncActivitiesBatch(
      userId,
      { id: 'int-1' } as any,
      new Date('2026-04-27T00:00:00Z'),
      new Date('2026-04-27T23:59:59Z')
    )

    expect(inserted).toBe(1)
    expect(normalizeIntervalsWorkout).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '18280178712',
        source: 'STRAVA'
      }),
      userId
    )
    expect(workoutRepository.upsert).toHaveBeenCalledTimes(1)
  })

  it('queues the streams again when reading them fails (CW-1222)', async () => {
    vi.mocked(fetchIntervalsWorkouts).mockResolvedValue([{ id: 'i1', type: 'Ride' } as any])
    vi.mocked(fetchIntervalsActivity).mockResolvedValueOnce({
      id: 'i1',
      start_date: '2026-04-27T17:41:56Z',
      stream_types: ['time']
    } as any)
    const streamSpy = vi
      .spyOn(IntervalsService, 'syncActivityStream')
      .mockRejectedValueOnce(new Error('timeout'))

    await IntervalsService._syncActivitiesBatch(userId, {}, new Date(), new Date())

    expect(enqueueIntervalsStreamSync).toHaveBeenCalledWith({
      userId,
      workoutId: 'w-sync',
      activityId: 'i1'
    })
    streamSpy.mockRestore()
  })

  it('skips mirrored Strava activities from Intervals when Strava is still connected', async () => {
    vi.mocked(fetchIntervalsWorkouts).mockResolvedValue([
      {
        id: '18280178712',
        start_date: '2026-04-27T17:41:56Z',
        name: 'Recovered Ride',
        type: 'Ride',
        moving_time: 3600,
        source: 'STRAVA',
        _note: 'STRAVA activities are not available via the API'
      } as any
    ])
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({ id: 'strava-1' } as any)

    const inserted = await IntervalsService._syncActivitiesBatch(
      userId,
      { id: 'int-1' } as any,
      new Date('2026-04-27T00:00:00Z'),
      new Date('2026-04-27T23:59:59Z')
    )

    expect(inserted).toBe(0)
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })

  it('skips mirrored Strava activities from Intervals when a local workout with the same external id already exists', async () => {
    vi.mocked(fetchIntervalsWorkouts).mockResolvedValue([
      {
        id: '18280178712',
        start_date: '2026-04-27T17:41:56Z',
        name: 'Recovered Ride',
        type: 'Ride',
        moving_time: 3600,
        source: 'STRAVA',
        _note: 'STRAVA activities are not available via the API'
      } as any
    ])
    vi.mocked(prisma.workout.findMany).mockResolvedValue([{ externalId: '18280178712' }] as any)

    const inserted = await IntervalsService._syncActivitiesBatch(
      userId,
      { id: 'int-1' } as any,
      new Date('2026-04-27T00:00:00Z'),
      new Date('2026-04-27T23:59:59Z')
    )

    expect(inserted).toBe(0)
    expect(workoutRepository.upsert).not.toHaveBeenCalled()
  })
})

describe('IntervalsService CALENDAR_UPDATED', () => {
  const userId = 'user-1'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      ingestWorkouts: true,
      settings: null
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
  })

  it('recalculates training load after deleting a counted activity', async () => {
    const date = new Date('2026-03-02')
    ;(prisma as any).$transaction = vi.fn(async (run: any) => run(prisma))
    ;(prisma as any).$queryRaw = vi.fn(async () => [])
    ;(prisma as any).personalBest = { findMany: vi.fn(async () => []) }
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(recalculateStressAfterDate).mockClear()
    const remove = (isDuplicate: boolean) => {
      const stored = { id: 'w1', date, isDuplicate } as any
      // Read again once the transaction has the lock
      vi.mocked(prisma.workout.findFirst)
        .mockResolvedValueOnce(stored)
        .mockResolvedValueOnce(stored)
      vi.mocked(prisma.workout.delete).mockResolvedValueOnce({ id: 'w1' } as any)
      return IntervalsService.processWebhookEvent(userId, 'ACTIVITY_DELETED', { id: 'i1' })
    }

    await remove(true)
    expect(recalculateStressAfterDate).not.toHaveBeenCalled()

    await remove(false)
    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([[userId, date]])
  })

  it('deletes planned workouts when deleted_events contains object payloads', async () => {
    const deleteSpy = vi
      .spyOn(IntervalsService, 'deletePlannedWorkouts')
      .mockResolvedValue(undefined as any)

    await IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
      deleted_events: [{ id: 102317301 }, { id: '102184251' }],
      events: []
    })

    expect(deleteSpy).toHaveBeenCalledWith(userId, ['102317301', '102184251'])

    deleteSpy.mockRestore()
  })

  it('deletes nothing that the athlete does not synchronize', async () => {
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      ingestWorkouts: false,
      settings: { importPlannedWorkouts: false }
    } as any)
    const deletions = [
      vi.spyOn(IntervalsService, 'deletePlannedWorkouts').mockResolvedValue(undefined as any),
      vi.spyOn(IntervalsService, 'deleteActivity').mockResolvedValue(undefined as any)
    ]

    await IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
      deleted_events: [{ id: 102317301 }]
    })
    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_DELETED', { id: 'i1' })

    for (const deletion of deletions) {
      expect(deletion).not.toHaveBeenCalled()
      deletion.mockRestore()
    }
  })

  it('does not refresh Intervals sport settings during calendar webhook import', async () => {
    const syncProfileSpy = vi.spyOn(IntervalsService, 'syncProfile').mockResolvedValue({} as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.upsert).mockResolvedValue({ id: 'pw-1' } as any)
    vi.mocked(normalizeIntervalsPlannedWorkout).mockReturnValue({
      externalId: '12345',
      title: 'Endurance',
      date: new Date('2026-07-13T08:00:00Z'),
      type: 'Ride',
      userId
    } as any)

    await IntervalsService.processWebhookEvent(userId, 'CALENDAR_UPDATED', {
      events: [
        {
          id: 12345,
          name: 'Endurance',
          type: 'Ride',
          category: 'WORKOUT',
          start_date_local: '2026-07-13T08:00:00'
        }
      ]
    })

    expect(syncProfileSpy).not.toHaveBeenCalled()
    syncProfileSpy.mockRestore()
  })
})

describe('IntervalsService syncActivities deduplication', () => {
  const userId = 'user-1'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchIntervalsWorkouts).mockResolvedValue([])
    vi.mocked(prisma.integration.findUnique).mockImplementation((async (args: any) => {
      if (args?.where?.userId_provider?.provider === 'intervals') {
        return {
          id: 'int-1',
          ingestWorkouts: true
        } as any
      }
      return null
    }) as any)
  })

  it('triggers deduplication after activity sync even when no new workouts were ingested', async () => {
    await IntervalsService.syncActivities(
      userId,
      new Date('2026-07-10T00:00:00Z'),
      new Date('2026-07-10T23:59:59Z')
    )

    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledTimes(1)
    expect(triggerWorkoutDeduplicationIfEnabled).toHaveBeenCalledWith(userId)
  })

  it('does not trigger deduplication when ingestWorkouts is disabled', async () => {
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      id: 'int-1',
      ingestWorkouts: false
    } as any)

    await IntervalsService.syncActivities(
      userId,
      new Date('2026-07-10T00:00:00Z'),
      new Date('2026-07-10T23:59:59Z')
    )

    expect(triggerWorkoutDeduplicationIfEnabled).not.toHaveBeenCalled()
  })
})

describe('IntervalsService syncActivityStream activity-specific zones', () => {
  const userId = 'user-1'
  const workoutId = 'w-zone'
  const activityId = 'i-zone'

  const runHrZones = [
    { name: 'Z1', min: 0, max: 100 },
    { name: 'Z2', min: 101, max: 200 }
  ]
  const runPowerZones = [
    { name: 'Z1', min: 0, max: 150 },
    { name: 'Z2', min: 151, max: 500 }
  ]

  function mockStreamPersistence() {
    vi.mocked(workoutStreamRepository.upsert).mockResolvedValue({ id: 'ws-1' } as any)
    vi.mocked(workoutStreamRepository.findByWorkoutId).mockResolvedValue({ id: 'ws-1' } as any)
  }

  function mockStreams(heartrate: number[], watts: number[]) {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    vi.mocked(fetchIntervalsActivityStreams).mockResolvedValue({
      time: { data: heartrate.map((_, i) => i) },
      heartrate: { data: heartrate },
      watts: { data: watts }
    } as any)
  }

  function mockStoredWorkoutType(type: string | null) {
    vi.mocked(prisma.workout.findUnique).mockImplementation((async (args: any) => {
      if (args?.select?.type && !args.select.elevationGain) return { type } as any
      return {
        averageWatts: 200,
        maxWatts: 400,
        normalizedPower: 210,
        elevationGain: 0
      } as any
    }) as any)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockStreamPersistence()
  })

  it.each(['integration', 'workout'])(
    'gives up without reading the streams when the %s is gone',
    async (gone) => {
      mockStreams([130], [100])
      mockStoredWorkoutType('Run')
      if (gone === 'integration') vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
      else vi.mocked(prisma.workout.findUnique).mockResolvedValue(null)

      await expect(
        IntervalsService.syncActivityStream(userId, workoutId, activityId)
      ).rejects.toBeInstanceOf(UnrecoverableError)
      expect(fetchIntervalsActivityStreams).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'uses the real resolver with a distinct default profile (specific=%s)',
    async (specific) => {
      mockStoredWorkoutType('Run')
      mockStreams([90, 150, 150], [100, 200, 200])
      const actual = await vi.importActual<
        typeof import('../../../../../server/utils/repositories/sportSettingsRepository')
      >('../../../../../server/utils/repositories/sportSettingsRepository')
      const defaultProfile = {
        isDefault: true,
        types: [],
        hrZones: [{ name: 'Default', min: 0, max: 500 }],
        powerZones: [{ name: 'Default', min: 0, max: 1000 }]
      }
      const profiles = [
        defaultProfile,
        ...(specific
          ? [
              {
                isDefault: false,
                types: ['Run'],
                ftp: 250,
                lthr: 170,
                hrZones: runHrZones,
                powerZones: runPowerZones
              }
            ]
          : [])
      ]
      const resolver = {
        ...actual.sportSettingsRepository,
        getByUserId: vi.fn().mockResolvedValue(profiles)
      }
      vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation((user, type) =>
        resolver.getForActivityType(user, type)
      )
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(defaultProfile as any)
      await IntervalsService.syncActivityStream(userId, workoutId, activityId)
      expect(resolver.getByUserId).toHaveBeenCalledWith(userId, undefined, undefined)
      const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
      expect(payload.hrZoneTimes).toEqual(specific ? [1, 2] : [3])
      // Those of cycling don't fit a run
      expect(payload.powerZoneTimes).toEqual(specific ? [1, 2] : null)
    }
  )

  it.each(['both', 'hr', 'power'])(
    'uses built-in defaults for empty user arrays (%s)',
    async (empty) => {
      mockStoredWorkoutType('Ride')
      mockStreams([130, 150], [100, 200])
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        hrZones: empty === 'power' ? runHrZones : [],
        powerZones: empty === 'hr' ? runPowerZones : []
      } as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ hrZones: [], powerZones: [] } as any)
      await IntervalsService.syncActivityStream(userId, workoutId, activityId)
      const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
      expect(payload.hrZoneTimes).toEqual(empty === 'power' ? [0, 2] : [0, 1, 1, 0, 0])
      expect(payload.powerZoneTimes).toEqual(empty === 'hr' ? [1, 1] : [1, 0, 1, 0, 0])
    }
  )

  it('weights power by recorded seconds and excludes a long pause from normalized power', async () => {
    mockStreams([], [])
    vi.mocked(fetchIntervalsActivityStreams).mockResolvedValueOnce({
      time: { data: [0, 30, 40, 640] },
      watts: { data: [100, 300, 200, 200] }
    } as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      type: 'Ride',
      normalizedPower: null,
      averageWatts: null,
      maxWatts: null
    } as any)
    vi.mocked(prisma.workout.update).mockResolvedValueOnce({ plannedWorkoutId: null } as any)
    await IntervalsService.syncActivityStream(userId, workoutId, activityId)
    // 30 seconds at 100 W, 10 at 300 W and the two isolated 200 W readings.
    const seconds = [...Array(30).fill(100), ...Array(10).fill(300), 200, 200]
    const means = seconds
      .slice(29)
      .map((_, i) => seconds.slice(i, i + 30).reduce((a, b) => a + b) / 30)
    const np = Math.round((means.reduce((sum, w) => sum + w ** 4, 0) / means.length) ** 0.25)
    expect(prisma.workout.update).toHaveBeenCalledWith({
      where: { id: workoutId },
      data: expect.objectContaining({ averageWatts: 152, maxWatts: 300, normalizedPower: np })
    })
  })

  it('stores the power of an indoor ride and fills an empty power summary from it', async () => {
    mockStreams([130, 150], [180, 220])
    vi.mocked(prisma.workout.findUnique).mockImplementation((async (args: any) =>
      args?.select?.type
        ? ({ type: 'VirtualRide' } as any)
        : ({
            averageWatts: null,
            maxWatts: null,
            normalizedPower: null,
            elevationGain: 0
          } as any)) as any)
    vi.mocked(prisma.workout.update).mockResolvedValueOnce({ plannedWorkoutId: null } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    expect(payload.watts).toEqual([180, 220])
    expect(prisma.workout.update).toHaveBeenCalledWith({
      where: { id: workoutId },
      data: expect.objectContaining({ averageWatts: 200, maxWatts: 220, normalizedPower: 200 })
    })
  })

  it.each([
    ['goes when the streams bring the first power', false, 1],
    ['stays when a sync emptied the power of stored streams', true, 0]
  ])('the comparison with the plan and the analysis %s', async (_name, hadPower, count) => {
    mockStreams([130, 150], [180, 220])
    const summary = { averageWatts: null, maxWatts: null, normalizedPower: null, elevationGain: 0 }
    vi.mocked(prisma.workout.findUnique).mockImplementation((async (args: any) =>
      args?.select?.type ? { type: 'Ride' } : summary) as any)
    vi.mocked(prisma.workout.update).mockImplementationOnce((async ({ data }: any) => ({
      id: workoutId,
      plannedWorkoutId: 'plan-1',
      ...data
    })) as any)
    vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValueOnce(
      new Map(hadPower ? [[workoutId, { watts: [180, 220], time: null }]] : [])
    )

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(count)
    expect(vi.mocked(workoutRepository.markAnalysisOutdated).mock.calls).toEqual(
      hadPower ? [] : [[workoutId, ['COMPLETED'], prisma]]
    )
  })

  describe('when a recording replaces another one', () => {
    const old = { averageWatts: 150, maxWatts: 150, normalizedPower: 150 }

    async function replaceRecording(summary: object, watts = 250) {
      mockStreams(Array(60).fill(130), Array(60).fill(watts))
      vi.mocked(prisma.workout.findUnique).mockResolvedValue({
        type: 'Ride',
        tss: 40,
        elevationGain: 0,
        ...summary
      } as any)
      vi.mocked(prisma.workout.update).mockImplementation((async ({ data }: any) => ({
        id: workoutId,
        date: new Date('2026-01-01T10:00:00Z'),
        plannedWorkoutId: 'plan-1',
        ...summary,
        ...data
      })) as any)
      vi.mocked(workoutStreamRepository.findWattsByWorkoutIds).mockResolvedValueOnce(
        new Map([[workoutId, { watts: Array(60).fill(150), time: null }]])
      )
      await IntervalsService.syncActivityStream(userId, workoutId, activityId)
    }

    it('replaces the power that came from the old one and what depends on it', async () => {
      vi.mocked(isDerivedTSS).mockResolvedValueOnce(true)
      await replaceRecording(old)

      expect(prisma.workout.update).toHaveBeenCalledWith({
        where: { id: workoutId },
        data: {
          averageWatts: 250,
          maxWatts: 250,
          normalizedPower: 250,
          intensity: null,
          tssEstimate: 40
        }
      })
      expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(1)
      expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledWith(
        workoutId,
        undefined,
        prisma
      )
      expect(workoutStreamRepository.upsert).toHaveBeenCalledBefore(
        vi.mocked(recalculateDerivedTSS)
      )
      expect(recalculateDerivedTSS).toHaveBeenCalledWith(workoutId, userId)
    })

    it('goes on when an earlier attempt saved the power but not the streams', async () => {
      vi.mocked(isDerivedTSS).mockResolvedValueOnce(true)
      vi.mocked(recalculateDerivedTSS).mockClear()
      await replaceRecording({ averageWatts: 250, maxWatts: 250, normalizedPower: 250 })
      expect(recalculateDerivedTSS).toHaveBeenCalledWith(workoutId, userId)
      expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(1)
      expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledWith(
        workoutId,
        undefined,
        prisma
      )
    })

    it('leaves nothing outdated that a repeated sync misses when it stops after the streams', async () => {
      vi.mocked(isDerivedTSS).mockResolvedValueOnce(true)
      vi.mocked(workoutStreamRepository.findByWorkoutId).mockRejectedValueOnce(new Error('stopped'))
      await expect(replaceRecording(old)).rejects.toThrow('stopped')

      expect(workoutStreamRepository.upsert).toHaveBeenCalledOnce()
      expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(1)
      expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledWith(
        workoutId,
        undefined,
        prisma
      )
      // The repeated sync replaces a load that is marked as an estimate
      const saved = vi.mocked(prisma.workout.update).mock.calls[0]![0].data as any
      expect(saved.tssEstimate).toBe(40)
    })

    it('sees the change also when a sync emptied the summary', async () => {
      await replaceRecording({ averageWatts: null, maxWatts: null, normalizedPower: null })
      expect(prisma.planAdherence.deleteMany).toHaveBeenCalledTimes(1)
      expect(recalculateDerivedTSS).not.toHaveBeenCalled()
    })

    it('keeps the power of the provider, and everything when nothing changed', async () => {
      await replaceRecording({ averageWatts: 245, maxWatts: 300, normalizedPower: 248 })
      await replaceRecording(old, 150)
      expect(prisma.workout.update).not.toHaveBeenCalled()
      expect(workoutRepository.markAnalysisOutdated).not.toHaveBeenCalled()
    })
  })

  it('stores the elevation gain before the streams are checked for records', async () => {
    mockStoredWorkoutType('Ride')
    mockStreams([130, 150], [100, 200])
    vi.mocked(computeElevationGainFromAltitudeStream).mockReturnValueOnce(100)
    vi.mocked(prisma.workout.update).mockResolvedValueOnce({ plannedWorkoutId: null } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    expect(prisma.workout.update).toHaveBeenCalledWith({
      where: { id: workoutId },
      data: { elevationGain: 100 }
    })
    expect(prisma.workout.update).toHaveBeenCalledBefore(vi.mocked(workoutStreamRepository.upsert))
  })

  it('leaves an elevation gain that was corrected after the workout was read', async () => {
    mockStreams([130, 150], [100, 200])
    const stored = { type: 'Ride', averageWatts: 200, maxWatts: 200, normalizedPower: 210 }
    vi.mocked(prisma.workout.findUnique).mockImplementation((async (args: any) =>
      // Only the read in the saving transaction sees the correction
      Object.keys(args.select ?? {}).join() === 'manuallyEditedFields'
        ? { manuallyEditedFields: ['elevationGain'] }
        : { ...stored, elevationGain: 0, manuallyEditedFields: [] }) as any)
    vi.mocked(computeElevationGainFromAltitudeStream).mockReturnValueOnce(100)
    vi.mocked(prisma.workout.update).mockResolvedValueOnce({ plannedWorkoutId: null } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    for (const [args] of vi.mocked(prisma.workout.update).mock.calls) {
      expect(args.data).not.toHaveProperty('elevationGain')
    }
    expect(prisma.workout.update).toHaveBeenCalled()
  })

  it.each([
    [{ tss: 36, tssEstimate: 36 }, 1],
    [{ tss: null, tssEstimate: null }, 1],
    [{ tss: 80, tssEstimate: 36 }, 0]
  ])('looks for a better load than an estimate: %o (CW-1392)', async (load, count) => {
    mockStreams([130, 150], [180, 220])
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      type: 'Ride',
      averageWatts: 200,
      maxWatts: 220,
      normalizedPower: 200,
      ...load
    } as any)
    vi.mocked(normalizeTSS).mockClear()

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    expect(normalizeTSS).toHaveBeenCalledTimes(count)
  })

  it('refreshes fitness after replacing a duration estimate with recorded power', async () => {
    mockStreams(Array(3600).fill(130), Array(3600).fill(200))
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      type: 'Ride',
      tss: 36,
      tssEstimate: 36,
      averageWatts: 200,
      maxWatts: 200,
      normalizedPower: 200
    } as any)
    vi.mocked(normalizeTSS).mockResolvedValueOnce({ tss: 100 } as any)
    await IntervalsService.syncActivityStream(userId, workoutId, activityId)
    expect(workoutStreamRepository.upsert).toHaveBeenCalledBefore(vi.mocked(normalizeTSS))
    expect(normalizeTSS).toHaveBeenCalledBefore(vi.mocked(calculateWorkoutStress))
    expect(calculateWorkoutStress).toHaveBeenCalledWith(workoutId, userId)
  })

  it('publishes a workout update once the streams are stored', async () => {
    mockStoredWorkoutType('Run')
    mockStreams([130, 150], [100, 200])

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    expect(publishActivityEvent).toHaveBeenCalledExactlyOnceWith(userId, {
      scope: 'activity',
      entityType: 'workout',
      entityId: workoutId,
      reason: 'updated'
    })
  })

  it('publishes nothing without streams or when storing them fails', async () => {
    mockStoredWorkoutType('Run')
    mockStreams([], [])
    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    mockStreams([130], [100])
    vi.mocked(workoutStreamRepository.upsert).mockRejectedValue(new Error('write failed'))
    await expect(
      IntervalsService.syncActivityStream(userId, workoutId, activityId)
    ).rejects.toThrow('write failed')

    expect(publishActivityEvent).not.toHaveBeenCalled()
  })

  it('uses activity-specific running zones instead of default zones', async () => {
    mockStoredWorkoutType('Run')
    mockStreams([90, 150, 150], [100, 200, 200])
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: runHrZones,
      powerZones: runPowerZones
    } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledWith(userId, 'Run')
    expect(workoutStreamRepository.upsert).toHaveBeenCalledTimes(1)
    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    expect(payload.hrZoneTimes).toEqual([1, 2])
    expect(payload.powerZoneTimes).toEqual([1, 2])
  })

  it('falls back to user-level then built-in zones when no sport profile exists', async () => {
    mockStoredWorkoutType('Ride')
    mockStreams([90, 150, 250], [100, 200])
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      hrZones: [
        { name: 'Z1', min: 0, max: 100 },
        { name: 'Z2', min: 101, max: 200 },
        { name: 'Z3', min: 201, max: 300 }
      ],
      powerZones: [
        { name: 'Z1', min: 0, max: 150 },
        { name: 'Z2', min: 151, max: 500 }
      ]
    } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    expect(payload.hrZoneTimes).toEqual([1, 1, 1])
    expect(payload.powerZoneTimes).toEqual([1, 1])
  })

  it('falls back per-zone-array when the profile zones are missing or empty', async () => {
    mockStoredWorkoutType('Ride')
    mockStreams([50, 150], [100, 200, 200])
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: [],
      powerZones: runPowerZones
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      hrZones: [
        { name: 'Z1', min: 0, max: 100 },
        { name: 'Z2', min: 101, max: 500 }
      ],
      powerZones: []
    } as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    // Empty profile HR zones fall back to the user-level HR zones.
    expect(payload.hrZoneTimes).toEqual([1, 1])
    // Non-empty profile power zones are preserved (profile wins over empty user zones).
    expect(payload.powerZoneTimes).toEqual([1, 2])
  })

  it('stores no power zones for a power channel of zeros alone', async () => {
    mockStoredWorkoutType('Ride')
    mockStreams([130, 150], [0, 0])
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    expect(payload.powerZoneTimes).toBeNull()
  })

  it('falls back to built-in zones when profile and user zones are both missing', async () => {
    mockStoredWorkoutType('Ride')
    mockStreams([130, 150], [100])
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(null as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null as any)

    await IntervalsService.syncActivityStream(userId, workoutId, activityId)

    const payload = vi.mocked(workoutStreamRepository.upsert).mock.calls[0]?.[1] as any
    expect(payload.hrZoneTimes).toHaveLength(DEFAULT_HR_ZONES.length)
    expect(payload.powerZoneTimes).toHaveLength(DEFAULT_POWER_ZONES.length)
    // 130/150 land in DEFAULT Z2 (121-145 is Z2; 146-160 is Z3).
    expect(payload.hrZoneTimes).toEqual([0, 1, 1, 0, 0])
    expect(payload.powerZoneTimes).toEqual([1, 0, 0, 0, 0])
  })
})

describe('a race changed into a regular workout on Intervals (CW-840)', () => {
  type StoredEvent = Record<string, any>
  let events: StoredEvent[]
  const race = (fields: StoredEvent = {}): StoredEvent => ({
    userId: 'user-1',
    source: 'intervals',
    externalId: '12345',
    priority: 'A',
    syncStatus: 'SYNCED',
    ...fields
  })
  const matches = (row: StoredEvent, where: StoredEvent): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key === 'OR') return value.some((option: StoredEvent) => matches(row, option))
      if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
      if (value && typeof value === 'object' && 'in' in value) return value.in.includes(row[key])
      return row[key] === value
    })

  const item = (category: string) => ({
    id: 12345,
    name: 'Sunday ride',
    type: 'Ride',
    category,
    start_date_local: '2026-07-13T08:00:00'
  })
  const imports: [string, (category: string) => Promise<unknown>][] = [
    [
      'full sync',
      (category) => {
        vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue([item(category)] as any)
        return IntervalsService.syncPlannedWorkouts(
          'user-1',
          new Date('2026-07-01'),
          new Date('2026-07-31')
        )
      }
    ],
    [
      'CALENDAR_UPDATED',
      (category) =>
        IntervalsService.processWebhookEvent('user-1', 'CALENDAR_UPDATED', {
          events: [item(category)]
        })
    ]
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    events = []
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({ id: 'i-1', settings: null } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.upsert).mockResolvedValue({ id: 'pw-1' } as any)
    vi.mocked(normalizeIntervalsPlannedWorkout).mockReturnValue({
      externalId: '12345',
      title: 'Sunday ride',
      date: new Date('2026-07-13T00:00:00Z'),
      type: 'Ride',
      userId: 'user-1'
    } as any)
    ;(prisma as any).calendarNote = { findMany: vi.fn(async () => []) }
    ;(prisma as any).event = {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async ({ where }: any) => {
        events = events.filter((row) => !matches(row, where))
      }),
      upsert: vi.fn(async ({ where, update, create }: any) => {
        const row = events.find((e) => matches(e, where.userId_source_externalId))
        // Like Prisma, an undefined field is not written
        const sent = Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined))
        if (row) Object.assign(row, sent)
        else events.push(create)
      })
    }
  })

  it.each(imports)('%s stores a race on its calendar day (CW-1368)', async (_, run) => {
    await run('RACE_A')

    expect(events[0]).toMatchObject({
      date: new Date('2026-07-13T00:00:00Z'),
      startTime: '08:00'
    })
  })

  it.each(imports)('%s preserves the finish time down to the second', async (_, run) => {
    vi.mocked(normalizeIntervalsPlannedWorkout).mockReturnValue({
      externalId: '12345',
      title: 'Sunday ride',
      date: new Date('2026-07-13'),
      type: 'Ride',
      userId: 'user-1',
      durationSec: 4825
    } as any)

    await run('RACE_A')

    expect(Math.round(events[0]!.expectedDuration * 3600)).toBe(4825)
  })

  it.each(imports)('%s keeps what Intervals.icu does not send about a race', async (_, run) => {
    events = [race({ distance: 21.1, location: 'Town', isVirtual: true, isPublic: true })]

    await run('RACE_A')

    expect(events[0]).toMatchObject({
      distance: 21.1,
      location: 'Town',
      isVirtual: true,
      isPublic: true
    })
  })

  it.each(imports)('%s does not restore a workout deleted here (CW-1222)', async (_, run) => {
    vi.mocked(prisma.syncQueue.findMany).mockResolvedValueOnce([
      { payload: { externalId: '12345' } }
    ] as any)
    await run('WORKOUT')
    expect(prisma.plannedWorkout.upsert).not.toHaveBeenCalled()

    await run('WORKOUT')
    expect(prisma.plannedWorkout.upsert).toHaveBeenCalledTimes(1)
  })

  it.each(imports)('%s removes only the matching race and keeps the workout', async (_, run) => {
    const others = [
      race({ userId: 'user-2' }),
      race({ source: 'strava' }),
      race({ source: null, externalId: null }),
      race({ externalId: '999' })
    ]
    events = [race(), ...others]

    await run('WORKOUT')
    await run('WORKOUT')

    expect(events).toEqual(others)
    expect(prisma.plannedWorkout.upsert).toHaveBeenCalledTimes(2)
    expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
  })

  it.each(imports)('%s moves the deadline taken from a race that is gone', async (_, run) => {
    const goal = (dates: string[]) => ({
      id: 'goal',
      targetDate: new Date('2026-10-10'),
      eventDate: null,
      events: dates.map((date) => ({ id: date, date: new Date(date), endDate: null }))
    })
    vi.mocked(prisma.goal.findMany)
      .mockResolvedValueOnce([goal(['2026-09-05', '2026-10-10'])] as any)
      .mockResolvedValueOnce([goal(['2026-09-05'])] as any)

    await run('WORKOUT')

    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal' },
      data: { targetDate: new Date('2026-09-05') }
    })
  })

  it.each(imports)('%s keeps events that Coach Watts itself sends as a workout', async (_, run) => {
    // No priority is published as WORKOUT; a pending edit has not reached Intervals yet.
    events = [race({ priority: null }), race({ syncStatus: 'PENDING' })]
    await run('WORKOUT')
    expect(events).toHaveLength(2)
  })

  it.each(imports)('%s keeps a race that changes priority', async (_, run) => {
    events = [race()]
    for (const [category, priority] of [
      ['RACE_B', 'B'],
      ['RACE_C', 'C'],
      ['EVENT', null],
      ['RACE_A', 'A']
    ]) {
      await run(category!)
      expect(events).toEqual([expect.objectContaining({ externalId: '12345', priority })])
    }
  })
})

describe('IntervalsService syncProfile', () => {
  it('syncs only the values Intervals.icu has, and not as an edit of the athlete', async () => {
    const update = vi.spyOn(athleteMetricsService, 'updateMetrics').mockResolvedValue({} as any)
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({ id: 'i-1', settings: null } as any)
    vi.mocked(fetchIntervalsAthleteProfile).mockResolvedValue({
      weight: 81,
      maxHR: null,
      lthr: null,
      ftp: null,
      sportSettings: []
    } as any)

    await IntervalsService.syncProfile('user-1')

    expect(update).toHaveBeenCalledWith(
      'user-1',
      { weight: 81, maxHr: undefined, lthr: undefined, ftp: undefined },
      { weightUpdateSource: 'sync' }
    )
    update.mockRestore()
  })
})

it('has the fueling targets follow the imported sport settings (CW-1517)', async () => {
  const update = vi.spyOn(athleteMetricsService, 'updateMetrics').mockResolvedValue({} as any)
  const follow = vi
    .spyOn(athleteMetricsService, 'withFuelingFollowingIndoorFtp')
    .mockImplementation((_userId, write) => write())
  const upsertSettings = vi.fn(async () => [])
  Object.assign(sportSettingsRepository, { upsertSettings })
  const sportSettings = [{ externalId: 'ride', indoorFtp: 250 }]
  vi.mocked(prisma.integration.findUnique).mockResolvedValue({ id: 'i-1', settings: null } as any)
  vi.mocked(fetchIntervalsAthleteProfile).mockResolvedValue({ sportSettings } as any)

  await IntervalsService.syncProfile('user-1')

  expect(follow).toHaveBeenCalledWith('user-1', expect.any(Function))
  expect(upsertSettings).toHaveBeenCalledWith('user-1', sportSettings)
  update.mockRestore()
  follow.mockRestore()
})

describe('IntervalsService import with missing sport zones', () => {
  const zones = [{ name: 'Z1', min: 0, max: 3 }]
  const run = { source: 'intervals', externalId: 'run', types: ['Run'], thresholdPace: 3.5 }
  const provider = {
    ftp: 230,
    sportSettings: [
      { source: 'intervals', externalId: 'ride', types: ['Ride'], ftp: 230, powerZones: zones },
      { ...run, maxHr: 180, paceZones: zones }
    ]
  }

  async function importPlannedRun(stored: any[], types = ['Run'], more: any[] = []) {
    vi.clearAllMocks()
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({ settings: null } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(fetchIntervalsAthleteProfile).mockResolvedValue({
      ...provider,
      sportSettings: [...provider.sportSettings, ...more]
    } as any)
    vi.mocked(fetchIntervalsPlannedWorkouts).mockResolvedValue(
      types.map((type, i) => ({ id: i + 1, name: 'Easy', type, category: 'WORKOUT' })) as any
    )
    vi.mocked(normalizeIntervalsPlannedWorkout).mockReturnValue({ externalId: '1' } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(stored[0] ?? null)
    Object.assign(sportSettingsRepository, {
      getByUserId: vi.fn(async () => stored),
      upsertSettings: vi.fn(async () => [])
    })
    await IntervalsService.syncPlannedWorkouts('user-1', new Date(), new Date()).catch(() => {})
    return vi.mocked(sportSettingsRepository.upsertSettings).mock.calls
  }

  it('fills in a missing indoor FTP (CW-1501)', async () => {
    const indoor = { source: 'intervals', externalId: 'indoor', types: ['VirtualRide'], ftp: 230 }
    const calls = await importPlannedRun(
      [{ id: 'sv', ...indoor }],
      ['VirtualRide'],
      [{ ...indoor, indoorFtp: 200 }]
    )
    expect(calls).toEqual([['user-1', [{ id: 'sv', indoorFtp: 200 }]]])
  })

  it('stores only the sport that is missing', async () => {
    const update = vi.spyOn(athleteMetricsService, 'updateMetrics').mockResolvedValue({} as any)
    const calls = await importPlannedRun([])
    expect(calls).toEqual([['user-1', [{ ...run, maxHr: 180, paceZones: zones }]]])
    expect(update).not.toHaveBeenCalled()
    update.mockRestore()
  })

  it('fills only what the stored profile lacks', async () => {
    const calls = await importPlannedRun([{ ...run, id: 's1', maxHr: 190, paceZones: [] }])
    expect(calls).toEqual([['user-1', [{ id: 's1', paceZones: zones }]]])
  })

  it('leaves out zones that belong to another threshold', async () => {
    const calls = await importPlannedRun([
      { ...run, id: 's1', maxHr: 190, thresholdPace: 4, paceZones: [] }
    ])
    expect(calls).toEqual([])
  })

  it('leaves zones empty that the athlete emptied', async () => {
    const cleared = { clearedZones: { paceZones: { thresholdPace: 3.5 } } }
    const calls = await importPlannedRun([
      { ...run, id: 's1', maxHr: 190, paceZones: [], zoneConfiguration: cleared }
    ])
    expect(calls).toEqual([])
  })

  it('takes the profile of the very type, and asks for it once', async () => {
    const track = { source: 'intervals', externalId: 'v', types: ['VirtualRun'], paceZones: zones }
    const calls = await importPlannedRun([], ['VirtualRun', 'VirtualRun'], [track])
    expect(calls).toEqual([['user-1', [track]]])
    expect(fetchIntervalsAthleteProfile).toHaveBeenCalledTimes(1)
  })
})
