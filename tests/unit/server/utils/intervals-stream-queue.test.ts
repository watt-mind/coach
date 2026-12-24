import { beforeEach, describe, expect, it, vi } from 'vitest'
import { streamsQueue } from '../../../../server/utils/queue'
import { enqueueIntervalsStreamSync } from '../../../../server/utils/intervals-stream-queue'

vi.mock('../../../../server/utils/queue', () => ({
  streamsQueue: {
    add: vi.fn()
  }
}))

describe('intervals stream queue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lets BullMQ run one more job for an update during a running job', async () => {
    await enqueueIntervalsStreamSync({
      userId: 'user-1',
      workoutId: 'workout-1',
      activityId: 'i123'
    })

    // No job id: BullMQ would ignore the job while a finished one with that id is kept
    expect(streamsQueue.add).toHaveBeenCalledWith(
      'intervals-stream-sync',
      {
        provider: 'intervals-stream',
        userId: 'user-1',
        workoutId: 'workout-1',
        activityId: 'i123'
      },
      expect.objectContaining({
        deduplication: { id: 'intervals-stream-i123', keepLastIfActive: true }
      })
    )
  })

  it('tries again when Intervals.icu could not be read (CW-378)', async () => {
    await enqueueIntervalsStreamSync({
      userId: 'user-1',
      workoutId: 'workout-1',
      activityId: 'i123'
    })

    const options = vi.mocked(streamsQueue.add).mock.calls[0]![2]!
    expect(options.jobId).toBeUndefined()
    expect(options.attempts).toBeGreaterThan(1)
    expect(options.backoff).toEqual({ type: 'exponential', delay: 60_000 })
  })
})
