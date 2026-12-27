import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { add, calculateWorkoutStress, findFirst, upsert, findUnique, findSession } = vi.hoisted(
  () => ({
    calculateWorkoutStress: vi.fn(),
    add: vi.fn(),
    findFirst: vi.fn(),
    upsert: vi.fn(),
    findUnique: vi.fn(),
    findSession: vi.fn()
  })
)
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    integration: { findFirst },
    workout: { upsert, findUnique, findFirst: findSession },
    $queryRaw: async () => [],
    $transaction: async (run: any) => run((await import('../../../../../server/utils/db')).prisma)
  }
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({ calculateWorkoutStress }))
// The real dispatcher runs, so these tests see the options the queue gets.
vi.mock('../../../../../server/utils/queue', () => ({
  mainTaskQueue: { add },
  getRedisConnection: () => ({
    set: async () => 'OK',
    zadd: async () => 1,
    zremrangebyrank: async () => 0,
    expire: async () => 1,
    sadd: async () => 1
  })
}))

const NOW = new Date('2026-03-10T12:00:00.000Z')
const TWO_MINUTES = 120_000

const buildPayload = (fields: Record<string, unknown> = {}) => ({
  event_type: 'workout_summary',
  webhook_token: 'test-key',
  user: { id: 60462 },
  workout_summary: {
    id: 1,
    duration_active_accum: '3600',
    workout: { id: 99, name: 'Posted ride', starts: '2026-03-10T10:00:00.000Z', minutes: 60 }
  },
  ...fields
})

describe('processWahooWebhookEvent', () => {
  let processEvent: (payload: any) => Promise<{ handled: boolean; message: string }>
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW })
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    add.mockReset().mockResolvedValue({ id: 'job-1' })
    upsert.mockReset().mockResolvedValue({ id: 'workout-1' })
    calculateWorkoutStress.mockReset()
    findSession.mockReset().mockResolvedValue(null)
    findFirst
      .mockReset()
      .mockImplementation(async ({ where }: any) =>
        where.externalUserId === '60462'
          ? { userId: 'user-1', ingestWorkouts: true, settings: null }
          : null
      )
    vi.resetModules()
    processEvent = (await import('../../../../../server/utils/services/wahooService'))
      .processWahooWebhookEvent
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  describe('without WAHOO_WEBHOOK_KEY', () => {
    beforeEach(() => {
      vi.stubEnv('WAHOO_WEBHOOK_KEY', '')
    })

    it('fetches the last 7 days from Wahoo and writes no posted value', async () => {
      expect(await processEvent(buildPayload())).toMatchObject({ handled: true })
      expect(upsert).not.toHaveBeenCalled()
      expect(add).toHaveBeenCalledTimes(1)
      expect(add.mock.calls[0]![0]).toBe('ingest-wahoo')
      expect(add.mock.calls[0]![1].payload).toEqual({
        userId: 'user-1',
        startDate: '2026-03-03T12:00:00.000Z',
        endDate: new Date(NOW.getTime() + TWO_MINUTES).toISOString()
      })
    })

    it('requests the day of a late upload separately without saving the posted workout', async () => {
      await processEvent(buildPayload())
      await processEvent(
        buildPayload({ workout_summary: { workout: { starts: '2025-11-09T15:00:00Z' } } })
      )
      expect(upsert).not.toHaveBeenCalled()
      expect(add.mock.calls[1]![1].payload).toMatchObject({
        startDate: '2025-11-09T00:00:00.000Z',
        endDate: '2025-11-09T23:59:59.999Z'
      })
      expect(add.mock.calls[1]![2].deduplication.id).not.toBe(
        add.mock.calls[0]![2].deduplication.id
      )
    })
    it('gives repeated events one key and starts the run when the key ends', async () => {
      await processEvent(buildPayload())
      vi.advanceTimersByTime(60_000)
      await processEvent(buildPayload({ workout_summary: { id: 2 } }))

      const [first, second] = add.mock.calls.map((call) => call[2])
      expect(first).toMatchObject({ delay: TWO_MINUTES, deduplication: { ttl: TWO_MINUTES } })
      expect(second.deduplication.id).toBe(first.deduplication.id)
    })

    it('does nothing for an unknown Wahoo user', async () => {
      expect(await processEvent(buildPayload({ user: { id: 1 } }))).toMatchObject({
        handled: false
      })
      expect(add).not.toHaveBeenCalled()
    })

    it('warns once, without the payload', async () => {
      await processEvent(buildPayload())
      await processEvent(buildPayload())
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]).toEqual([expect.stringContaining('WAHOO_WEBHOOK_KEY is not set')])
    })
  })

  describe('with WAHOO_WEBHOOK_KEY', () => {
    beforeEach(() => {
      vi.stubEnv('WAHOO_WEBHOOK_KEY', 'test-key')
    })

    it('saves the workout of a correct token directly', async () => {
      expect(await processEvent(buildPayload())).toMatchObject({ handled: true })
      expect(upsert).toHaveBeenCalledTimes(1)
      expect(upsert.mock.calls[0]![0].create).toMatchObject({
        userId: 'user-1',
        externalId: '99',
        title: 'Posted ride'
      })
      expect(calculateWorkoutStress).toHaveBeenCalledWith('workout-1', 'user-1')
      expect(add).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    })

    it('keeps the workout when its training load cannot be calculated', async () => {
      calculateWorkoutStress.mockRejectedValue(new Error('offline'))

      expect(await processEvent(buildPayload())).toMatchObject({ handled: true })
    })

    it('keeps what the summary does not have, such as details of the FIT file', async () => {
      await processEvent(buildPayload())

      const { create, update } = upsert.mock.calls[0]![0]
      expect(create.averageWatts).toBeNull()
      expect(update).not.toHaveProperty('averageWatts')
      expect(update.durationSec).toBe(3600)
    })

    it('keeps the sport of the FIT file when Wahoo names none', async () => {
      await processEvent(buildPayload())

      expect(upsert.mock.calls[0]![0].update).not.toHaveProperty('type')
    })

    it('leaves the totals of a multisport workout to its sessions', async () => {
      findSession.mockResolvedValue({ id: 'run' })

      await processEvent(buildPayload())

      expect(findSession.mock.calls[0]![0].where.externalId).toBe('99_session_2')
      const { update } = upsert.mock.calls[0]![0]
      expect(update).not.toHaveProperty('durationSec')
      expect(update.title).toBe('Posted ride')
    })

    it.each([undefined, 'wrong-key', 'test-kez'])('rejects the token %s', async (webhook_token) => {
      expect(await processEvent(buildPayload({ webhook_token }))).toEqual({
        handled: false,
        message: 'Invalid webhook token'
      })
      expect(findFirst).not.toHaveBeenCalled()
      expect(upsert).not.toHaveBeenCalled()
    })
  })

  it.each(['', 'test-key'])('respects disabled workout ingestion (key "%s")', async (key) => {
    vi.stubEnv('WAHOO_WEBHOOK_KEY', key)
    findFirst.mockResolvedValue({ userId: 'user-1', ingestWorkouts: false, settings: null })
    expect(await processEvent(buildPayload())).toMatchObject({ handled: true })
    expect(add).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })
})
