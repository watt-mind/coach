import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useActivityRealtime } from '../../../app/composables/useActivityRealtime'
import { ingestStravaStreamsForWorkout } from '../../../trigger/utils/strava-stream-ingestion'

const { upsert, fetchStreams, sendToUser, subscribers } = vi.hoisted(() => ({
  upsert: vi.fn(),
  fetchStreams: vi.fn(),
  sendToUser: vi.fn(),
  subscribers: new Set<(message: any) => void>()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { upsert }
}))
vi.mock('../../../server/utils/strava', () => ({ fetchStravaActivityStreams: fetchStreams }))
vi.mock('../../../server/utils/ws-state', () => ({ sendToUser }))
vi.mock('#app/nuxt', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRuntimeConfig: () => ({ public: { realtimeBusEnabled: true } })
}))
vi.mock('../../../app/composables/useUserRuns', () => ({
  useRealtimeEvents: () => ({
    onEvent: (callback: (message: any) => void) => subscribers.add(callback)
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

  it('publishes nothing when storing the streams fails', async () => {
    upsert.mockRejectedValue(new Error('write failed'))

    await expect(ingestStravaStreamsForWorkout(payload)).rejects.toThrow('write failed')
    expect(sendToUser).not.toHaveBeenCalled()
  })
})
