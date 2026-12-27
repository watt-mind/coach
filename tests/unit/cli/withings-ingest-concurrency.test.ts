import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import {
  createKeyedLimiter,
  FULL_QUEUE_DELAY_MS,
  FULL_USER_QUEUE_DELAY_MS,
  processMainTaskJob
} from '../../../cli/worker/start'
import {
  registerCanonicalTaskHandler,
  registerTaskHandler
} from '../../../server/utils/task-registry'

const { add, set } = vi.hoisted(() => ({ add: vi.fn(), set: vi.fn().mockResolvedValue('OK') }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getRequestHeaders', () => ({}))
vi.stubGlobal('prisma', {
  integration: {
    findFirst: async ({ where }: any) => ({ userId: `user-${where.externalUserId}` })
  }
})
vi.mock('../../../server/utils/webhook-logger', () => ({
  logWebhookRequest: vi.fn(async () => ({ id: 'log-1' })),
  updateWebhookStatus: vi.fn()
}))
vi.mock('../../../server/utils/queue', () => ({
  getRedisConnection: () => ({ status: 'connecting', set, eval: async () => 1 }),
  mainTaskQueue: { add },
  webhookQueue: {},
  pingQueue: {},
  streamsQueue: {}
}))
vi.mock('../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: vi.fn(async () => {})
}))

describe('Withings ingestion concurrency', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('caps webhook runs across users, not per user', async () => {
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    add.mockResolvedValue({ id: 'job-1' })
    const { default: webhook } =
      await import('../../../server/api/integrations/withings/webhook.post')

    for (let user = 1; user <= 6; user++) {
      await (webhook as any)({
        method: 'POST',
        body: { userid: String(user), startdate: '1773100800', enddate: '1773187200' }
      })
    }

    let active = 0
    let peak = 0
    registerCanonicalTaskHandler('ingest-withings', async () => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active--
    })
    const limiter = createKeyedLimiter()
    await Promise.all(
      add.mock.calls.map(([name, data], index) =>
        processMainTaskJob(
          { id: String(index), name, data, opts: {}, attemptsMade: 0, timestamp: 0 } as Job,
          limiter
        )
      )
    )

    expect(add).toHaveBeenCalledTimes(6)
    expect(peak).toBe(2)
  })

  it('defers a queued Withings sync when children hold both shared slots', async () => {
    const handler = vi.fn(async () => {})
    registerCanonicalTaskHandler('ingest-withings', handler)
    set.mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    const moveToDelayed = vi.fn()
    const job = {
      id: 'queued',
      name: 'ingest-withings',
      data: { payload: {}, options: { maxDuration: 900 } },
      opts: { attempts: 3 },
      attemptsMade: 0,
      moveToDelayed
    } as unknown as Job
    const limiter = createKeyedLimiter()
    await expect(processMainTaskJob(job, limiter, 'token', 1)).rejects.toMatchObject({
      name: 'DelayedError'
    })
    expect(moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'token')
    expect(set).toHaveBeenCalledTimes(2)
    expect(handler).not.toHaveBeenCalled()

    await processMainTaskJob(job, limiter, 'next-token', 1)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('distinguishes a retry waiting for a shared slot from retry backoff', async () => {
    set.mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    const updateData = vi.fn()
    const job = {
      id: 'retry',
      name: 'ingest-withings',
      data: { payload: {} },
      opts: { attempts: 3 },
      attemptsMade: 1,
      moveToDelayed: vi.fn(),
      updateData
    } as unknown as Job
    await expect(processMainTaskJob(job, createKeyedLimiter(), 'token', 1)).rejects.toMatchObject({
      name: 'DelayedError'
    })
    expect(updateData).toHaveBeenCalledWith({ payload: {}, slotWaitAttempt: 1 })
  })
  it('starts the queued deadline after acquiring the shared slot', async () => {
    vi.useFakeTimers()
    try {
      registerCanonicalTaskHandler('ingest-withings', async () => 'done')
      set.mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(901_000)
        return 'OK'
      })
      const job = {
        id: 'slow-lock',
        name: 'ingest-withings',
        data: { payload: {}, options: { maxDuration: 900 } },
        opts: {},
        attemptsMade: 0
      } as Job
      await expect(processMainTaskJob(job, createKeyedLimiter(), 'token')).resolves.toBe('done')
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts a job over the shared limit back to delayed instead of holding a worker slot', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let finish = () => {}
    const running = new Promise<void>((resolve) => (finish = resolve))
    const handler = vi.fn(() => running)
    registerTaskHandler('test-shared-limit', handler)
    const limiter = createKeyedLimiter()
    const start = (id: string, options: any = {}) => {
      const moveToDelayed = vi.fn(async (_timestamp: number, _token?: string) => {})
      const job = {
        id,
        name: 'test-shared-limit',
        data: { payload: {}, options: { queueName: 'shared', concurrencyLimit: 1, ...options } },
        opts: { attempts: 3 },
        attemptsMade: 0,
        timestamp: 0,
        moveToDelayed
      } as unknown as Job
      return { moveToDelayed, result: processMainTaskJob(job, limiter, `token-${id}`) }
    }

    const first = start('1')
    const before = Date.now()
    const second = start('2')
    await expect(second.result).rejects.toMatchObject({ name: 'DelayedError' })
    expect(second.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'token-2')
    expect(second.moveToDelayed.mock.calls[0]![0]).toBeGreaterThanOrEqual(
      before + FULL_QUEUE_DELAY_MS
    )
    expect(handler).toHaveBeenCalledTimes(1)

    finish()
    await first.result
    await start('3').result
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a named queue', 'user-analysis'],
    ['no queue', undefined]
  ])('frees the worker slot when one user is over the limit (%s)', async (_case, queueName) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let finish = () => {}
    const running = new Promise<void>((resolve) => (finish = resolve))
    const handler = vi.fn((payload: { userId: string }) =>
      payload.userId === 'busy' ? running : Promise.resolve()
    )
    const taskId = `test-user-limit-${queueName}`
    registerTaskHandler(taskId, handler)
    const limiter = createKeyedLimiter()
    const start = (id: string, userId: string) => {
      const moveToDelayed = vi.fn(async (_timestamp: number, _token?: string) => {})
      const job = {
        id,
        name: taskId,
        data: {
          payload: { userId },
          options: { queueName, concurrencyLimit: 1, concurrencyKey: userId }
        },
        opts: { attempts: 3 },
        attemptsMade: 0,
        timestamp: 0,
        moveToDelayed
      } as unknown as Job
      return { moveToDelayed, result: processMainTaskJob(job, limiter, `token-${id}`) }
    }

    const first = start('1', 'busy')
    const before = Date.now()
    const second = start('2', 'busy')
    await expect(second.result).rejects.toMatchObject({ name: 'DelayedError' })
    const retryAt = second.moveToDelayed.mock.calls[0]![0]
    expect(retryAt).toBeGreaterThanOrEqual(before + FULL_USER_QUEUE_DELAY_MS)
    expect(retryAt).toBeLessThan(before + FULL_QUEUE_DELAY_MS)

    await start('3', 'other').result
    expect(handler.mock.calls.map(([payload]) => payload.userId)).toEqual(['busy', 'other'])

    finish()
    await first.result
  })

  it('does not admit a run that arrives while a slot is being handed over', async () => {
    const limiter = createKeyedLimiter()
    let active = 0
    let peak = 0
    const work = async () => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 1))
      active--
    }
    let late: Promise<void> | undefined
    const first = limiter('queue', 1, work)
    const second = limiter('queue', 1, work)
    await first.then(() => (late = limiter('queue', 1, work)))
    await Promise.all([second, late])

    expect(peak).toBe(1)
  })
})
