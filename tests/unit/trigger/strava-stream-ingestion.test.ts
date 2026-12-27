import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useActivityRealtime } from '../../../app/composables/useActivityRealtime'
import { ingestStravaStreamsForWorkout } from '../../../trigger/utils/strava-stream-ingestion'

const { upsert, exists, fetchStreams, sendToUser, subscribers } = vi.hoisted(() => ({
  upsert: vi.fn(),
  exists: vi.fn(),
  fetchStreams: vi.fn(),
  sendToUser: vi.fn(),
  subscribers: new Set<(message: any) => void>()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById: vi.fn(async () => ({ type: 'Ride' })) }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(async () => ({
      hrZones: [{ min: 0, max: 180 }],
      powerZones: [
        { min: 0, max: 160 },
        { min: 161, max: 300 }
      ]
    }))
  }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { upsert, existsByWorkoutId: exists }
}))
vi.mock('../../../server/utils/strava', () => ({ fetchStravaActivityStreams: fetchStreams }))
vi.mock('../../../server/utils/ws-state', () => ({ sendToUser }))
vi.mock('#app/nuxt', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRuntimeConfig: () => ({ public: { realtimeBusEnabled: true } })
}))
vi.mock('../../../app/composables/useUserRuns', () => ({
  useRealtimeEvents: () => ({
    onEvent: (callback: (message: any) => void) => subscribers.add(callback),
    onReconnect: () => {}
  })
}))

const payload = {
  userId: 'user-1',
  workoutId: 'workout-1',
  activityId: 7,
  integration: {},
  skipStressRecalc: true
}

describe('Strava stream ingestion refresh events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    subscribers.clear()
    upsert.mockResolvedValue({ id: 'stream-1' })
    fetchStreams.mockResolvedValue({ time: { data: [0, 1] } })
    sendToUser.mockImplementation(async (_userId: string, message: any) =>
      subscribers.forEach((callback) => callback(message))
    )
  })

  it('clears previous pace and zone data when the replacement lacks those streams', async () => {
    await ingestStravaStreamsForWorkout(payload)
    expect(upsert.mock.calls[0]![1]).toMatchObject({
      hrZoneTimes: Prisma.DbNull,
      powerZoneTimes: Prisma.DbNull,
      paceZones: Prisma.DbNull,
      avgPacePerKm: null,
      paceVariability: null,
      lapSplits: Prisma.DbNull,
      pacingStrategy: Prisma.DbNull,
      surges: Prisma.DbNull
    })
  })

  it('stores sport-specific totals with the Strava recording', async () => {
    fetchStreams.mockResolvedValueOnce({
      time: { data: [0, 2, 4] },
      heartrate: { data: [0, 125, 155] },
      watts: { data: [100, 210, 220] }
    })
    await ingestStravaStreamsForWorkout(payload)
    expect(upsert).toHaveBeenCalledWith(
      payload.workoutId,
      expect.objectContaining({ hrZoneTimes: [4], powerZoneTimes: [2, 4] })
    )
  })
  it('refreshes a subscribed page after the streams are stored', async () => {
    vi.useFakeTimers()
    const refresh = vi.fn()
    useActivityRealtime(refresh)

    await ingestStravaStreamsForWorkout(payload)
    await vi.advanceTimersByTimeAsync(400)

    expect(sendToUser).toHaveBeenCalledWith('user-1', {
      type: 'domain_event',
      channel: 'activity',
      event: expect.objectContaining({
        scope: 'activity',
        entityType: 'workout',
        entityId: 'workout-1',
        reason: 'updated'
      })
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('stores the pace over the time on the move', async () => {
    fetchStreams.mockResolvedValue({
      time: { data: [0, 1500, 2100, 3600] },
      distance: { data: [0, 5000, 5000, 10000] },
      velocity_smooth: { data: [3.3, 3.3, 0, 3.3] },
      moving: { data: [true, true, false, true] }
    })

    await ingestStravaStreamsForWorkout(payload)

    expect(upsert.mock.calls[0]![1]).toMatchObject({ avgPacePerKm: 5 })
  })

  it.each([
    ['a 404', () => fetchStreams.mockRejectedValue(new Error('Strava Streams API error: 404'))],
    ['an empty answer', () => fetchStreams.mockResolvedValue({})]
  ])('keeps a stored recording after %s', async (_name, answer) => {
    answer()
    exists.mockResolvedValue(true)

    await ingestStravaStreamsForWorkout(payload)

    expect(upsert).not.toHaveBeenCalled()
  })

  it('marks a workout that has no recording', async () => {
    fetchStreams.mockRejectedValue(new Error('Strava Streams API error: 404'))
    exists.mockResolvedValue(false)

    await ingestStravaStreamsForWorkout(payload)

    expect(upsert).toHaveBeenCalledWith('workout-1', expect.objectContaining({ time: [] }))
  })

  it('publishes nothing when storing the streams fails', async () => {
    upsert.mockRejectedValue(new Error('write failed'))

    await expect(ingestStravaStreamsForWorkout(payload)).rejects.toThrow('write failed')
    expect(sendToUser).not.toHaveBeenCalled()
  })
})
