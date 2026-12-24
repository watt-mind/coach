import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import type { Job } from 'bullmq'
import * as Sentry from '@sentry/node'
import {
  buildWebhookJob,
  claimPendingWebhookLogs,
  createWebhookClaimFailureTracker,
  drainClaimedWebhookLogs,
  formatMemoryUsage,
  handleMainTaskFailure,
  processMainTaskJob,
  processPolarWebhookJob,
  queueGarminAdminRetry,
  registerScheduledTasks,
  releaseClaimedWebhookLog,
  WEBHOOK_CLAIM_ESCALATION_THRESHOLD,
  WEBHOOK_POLL_BATCH_SIZE,
  type ClaimedWebhookLog
} from '../../../cli/worker/start'
import {
  ensureTaskHandlersRegistered,
  getLoadedTaskDefinitions,
  type LoadedTaskDefinition
} from '../../../cli/worker/task-handler-loader'
import {
  IntegrationAuthError,
  IntegrationProviderError
} from '../../../server/utils/integration-errors'
import { registerTaskHandler } from '../../../server/utils/task-registry'

const { dispatchTask, findIntegration, publishRunUpdate, updateWebhookStatus } = vi.hoisted(() => ({
  publishRunUpdate: vi.fn().mockResolvedValue(undefined),
  dispatchTask: vi.fn(),
  findIntegration: vi.fn(),
  updateWebhookStatus: vi.fn()
}))
vi.mock('../../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  dispatchTask
}))
vi.mock('../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: publishRunUpdate
}))
vi.mock('../../../server/utils/webhook-logger', () => ({
  logWebhookRequest: vi.fn(),
  updateWebhookStatus
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: { integration: { findFirst: findIntegration } }
}))
vi.mock('@sentry/node', () => ({ init: vi.fn(), captureException: vi.fn() }))

describe('Worker schedule registration', () => {
  it('upserts BullMQ job schedulers for scheduled tasks and removes stale ones', async () => {
    const mockTaskDefinitions: LoadedTaskDefinition[] = [
      {
        id: 'finalize-daily-nutrition-cron',
        schedule: { cron: '10 2 * * *', timezone: 'UTC' },
        maxDuration: 300
      },
      {
        id: 'poll-ultrahuman',
        schedule: { cron: '5 * * * *', timezone: 'UTC' },
        queue: { name: 'user-ingestion', concurrencyLimit: 5 }
      },
      {
        id: 'deduplicate-workouts',
        maxDuration: 300
      }
    ]

    const existingSchedulers = [
      { key: 'task-schedule:finalize-daily-nutrition-cron' },
      { key: 'task-schedule:obsolete-task-cron' },
      { key: 'other-prefix:some-key' }
    ]

    const removedKeys: string[] = []
    const upsertedSchedulers: Array<{
      id: string
      scheduler: { pattern: string; tz?: string }
      jobTemplate: any
    }> = []

    const mockQueue = {
      getJobSchedulers: vi.fn().mockResolvedValue(existingSchedulers),
      removeJobScheduler: vi.fn().mockImplementation(async (key: string) => {
        removedKeys.push(key)
      }),
      upsertJobScheduler: vi.fn().mockImplementation(async (id, scheduler, jobTemplate) => {
        upsertedSchedulers.push({ id, scheduler, jobTemplate })
      })
    }

    const count = await registerScheduledTasks(mockQueue, mockTaskDefinitions)

    expect(count).toBe(2)
    expect(mockQueue.getJobSchedulers).toHaveBeenCalledWith(0, -1, true)

    // Stale schedule starting with task-schedule: should be removed, while non-matching prefix is kept
    expect(removedKeys).toEqual(['task-schedule:obsolete-task-cron'])

    // Scheduled tasks should be upserted
    expect(upsertedSchedulers).toHaveLength(2)
    expect(upsertedSchedulers[0]).toEqual({
      id: 'task-schedule:finalize-daily-nutrition-cron',
      scheduler: { pattern: '10 2 * * *', tz: 'UTC' },
      jobTemplate: {
        name: 'finalize-daily-nutrition-cron',
        data: {
          schedule: {
            scheduleId: 'task-schedule:finalize-daily-nutrition-cron',
            timezone: 'UTC'
          },
          options: {
            queueName: undefined,
            concurrencyLimit: undefined,
            maxDuration: 300,
            tags: ['system:schedule']
          }
        },
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 }
        }
      }
    })

    expect(upsertedSchedulers[1]).toEqual({
      id: 'task-schedule:poll-ultrahuman',
      scheduler: { pattern: '5 * * * *', tz: 'UTC' },
      jobTemplate: {
        name: 'poll-ultrahuman',
        data: {
          schedule: {
            scheduleId: 'task-schedule:poll-ultrahuman',
            timezone: 'UTC'
          },
          options: {
            queueName: 'user-ingestion',
            concurrencyLimit: 5,
            maxDuration: undefined,
            tags: ['system:schedule']
          }
        },
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 }
        }
      }
    })
  })

  it('enqueues loaded scheduled tasks from task handler loader', async () => {
    await ensureTaskHandlersRegistered()
    const loadedDefinitions = getLoadedTaskDefinitions()
    const scheduledDefinitions = loadedDefinitions.filter((d) => d.schedule?.cron)

    expect(scheduledDefinitions.length).toBeGreaterThan(0)

    const upserted: string[] = []
    const mockQueue = {
      getJobSchedulers: vi.fn().mockResolvedValue([]),
      removeJobScheduler: vi.fn().mockResolvedValue(true),
      upsertJobScheduler: vi.fn().mockImplementation(async (id: string) => {
        upserted.push(id)
      })
    }

    const count = await registerScheduledTasks(mockQueue, loadedDefinitions)

    expect(count).toBe(scheduledDefinitions.length)
    expect(upserted).toEqual(scheduledDefinitions.map((d) => `task-schedule:${d.id}`))
  })
})

describe('Webhook poller atomic claim', () => {
  const makeClient = (rows: ClaimedWebhookLog[] = []) => {
    const queries: Prisma.Sql[] = []
    return {
      queries,
      client: {
        $queryRaw: vi.fn(async (query: Prisma.Sql) => {
          queries.push(query)
          return rows as any
        }),
        $executeRaw: vi.fn(async (query: Prisma.Sql) => {
          queries.push(query)
          return 1
        })
      }
    }
  }

  it('selects and marks PENDING rows QUEUED in a single locking statement', async () => {
    const { client, queries } = makeClient([
      {
        id: 'log-1',
        provider: 'strava',
        eventType: 'activity',
        payload: { a: 1 },
        headers: null,
        query: null,
        secretStatus: null
      }
    ])

    const claimed = await claimPendingWebhookLogs(client)

    expect(claimed).toHaveLength(1)
    expect(claimed[0]!.id).toBe('log-1')
    expect(client.$queryRaw).toHaveBeenCalledTimes(1)

    const sql = queries[0]!.sql.replace(/\s+/g, ' ')
    // One statement does both the selection and the status transition, so a
    // concurrently polling worker can never claim the same row twice.
    expect(sql).toContain('UPDATE "WebhookLog"')
    expect(sql).toContain(`SET "status" = 'QUEUED'`)
    expect(sql).toContain(`WHERE "status" = 'PENDING'`)
    expect(sql).toContain('ORDER BY "createdAt" ASC')
    expect(sql).toContain('FOR UPDATE SKIP LOCKED')
    expect(sql).toContain('RETURNING')
    expect(queries[0]!.values).toEqual([WEBHOOK_POLL_BATCH_SIZE])
  })

  // CW-502: the batch size reaches Postgres as `LIMIT $1`. Postgres rejects a
  // non-integer there, and a rejected claim halts webhook ingestion entirely.
  // Verified against real Postgres (Prisma 7.8.0 / @prisma/adapter-pg 7.8.0):
  // the driver wire-encodes a JS integer as pg `integer`, so the query is fine.
  // This guards the remaining way to break it — feeding LIMIT a non-integer.
  it('binds LIMIT as an integer, never a float or string', async () => {
    for (const limit of [WEBHOOK_POLL_BATCH_SIZE, 1, 2, 250]) {
      const { client, queries } = makeClient([])
      await claimPendingWebhookLogs(client, limit)

      const bound = queries[0]!.values[0]
      expect(typeof bound).toBe('number')
      expect(Number.isInteger(bound)).toBe(true)
      expect(bound as number).toBeGreaterThan(0)
    }
  })

  it('declares a batch size that is itself a positive integer', () => {
    expect(Number.isInteger(WEBHOOK_POLL_BATCH_SIZE)).toBe(true)
    expect(WEBHOOK_POLL_BATCH_SIZE).toBeGreaterThan(0)
  })

  it('returns an empty batch when nothing is pending', async () => {
    const { client } = makeClient([])
    await expect(claimPendingWebhookLogs(client, 10)).resolves.toEqual([])
  })

  it('releases a claimed row back to PENDING only while it is still QUEUED', async () => {
    const { client, queries } = makeClient()

    await releaseClaimedWebhookLog(client, 'log-9')

    const sql = queries[0]!.sql.replace(/\s+/g, ' ')
    expect(sql).toContain(`SET "status" = 'PENDING'`)
    expect(sql).toContain(`"status" = 'QUEUED'`)
    expect(queries[0]!.values).toEqual(['log-9'])
  })

  it('maps claimed logs onto the queue job name and payload', () => {
    expect(
      buildWebhookJob({
        id: 'log-1',
        provider: 'intervals',
        eventType: 'wellness',
        payload: { x: 1 },
        headers: { h: 1 },
        query: { q: 1 },
        secretStatus: null
      })
    ).toEqual({
      queueJobName: 'intervals-webhook-bulk',
      jobData: {
        provider: 'intervals-bulk',
        type: 'wellness',
        payload: { x: 1 },
        headers: { h: 1 },
        query: { q: 1 },
        logId: 'log-1',
        appName: 'unknown',
        secretMatched: false
      }
    })

    expect(
      buildWebhookJob({
        id: 'log-2',
        provider: 'oauth-generic',
        eventType: 'oauth:withings',
        payload: null,
        headers: null,
        query: null,
        secretStatus: 'SECRET_MATCHED'
      })
    ).toEqual({
      queueJobName: 'oauth-webhook',
      jobData: {
        provider: 'oauth-generic',
        type: 'oauth:withings',
        payload: null,
        headers: null,
        query: null,
        logId: 'log-2',
        appName: 'withings',
        secretMatched: true
      }
    })

    expect(
      buildWebhookJob({
        id: 'log-3',
        provider: 'resend',
        eventType: null,
        payload: { type: 'email.delivered', data: { id: 'e1' }, created_at: '2026-01-01' },
        headers: null,
        query: null,
        secretStatus: null
      })
    ).toEqual({
      queueJobName: 'resend-webhook',
      jobData: {
        provider: 'resend',
        type: 'email.delivered',
        data: { id: 'e1' },
        createdAt: '2026-01-01',
        logId: 'log-3'
      }
    })
  })
})

describe('Webhook claim failure escalation', () => {
  // CW-502: a permanently broken claim query halts every webhook while the
  // poller's only escalation path (isRedisConnectionError) stays silent about
  // it. A failure streak must become loud instead of looping on console.error.
  it('does not escalate a transient failure that recovers', () => {
    const onEscalate = vi.fn()
    const tracker = createWebhookClaimFailureTracker({ onEscalate })

    tracker.recordFailure(new Error('blip'))
    tracker.recordSuccess()
    tracker.recordFailure(new Error('blip'))
    tracker.recordSuccess()

    expect(onEscalate).not.toHaveBeenCalled()
    expect(tracker.consecutiveFailures).toBe(0)
    expect(tracker.hasEscalated).toBe(false)
  })

  it('escalates once the failure streak reaches the threshold', () => {
    const onEscalate = vi.fn()
    const tracker = createWebhookClaimFailureTracker({ onEscalate })
    const err = new Error('could not determine data type of parameter $1')

    for (let i = 1; i < WEBHOOK_CLAIM_ESCALATION_THRESHOLD; i++) {
      expect(tracker.recordFailure(err)).toBe(i)
      expect(onEscalate).not.toHaveBeenCalled()
    }

    expect(tracker.recordFailure(err)).toBe(WEBHOOK_CLAIM_ESCALATION_THRESHOLD)
    expect(onEscalate).toHaveBeenCalledTimes(1)
    expect(onEscalate).toHaveBeenCalledWith(err, WEBHOOK_CLAIM_ESCALATION_THRESHOLD)
    expect(tracker.hasEscalated).toBe(true)
  })

  it('escalates only once per streak, so a permanent failure does not spam', () => {
    const onEscalate = vi.fn()
    const tracker = createWebhookClaimFailureTracker({ onEscalate, threshold: 2 })

    // Simulate the 5s poll loop failing for a long time.
    for (let i = 0; i < 100; i++) tracker.recordFailure(new Error('broken'))

    expect(onEscalate).toHaveBeenCalledTimes(1)
    expect(tracker.consecutiveFailures).toBe(100)
  })

  it('re-arms after a recovery so a second outage escalates again', () => {
    const onEscalate = vi.fn()
    const tracker = createWebhookClaimFailureTracker({ onEscalate, threshold: 2 })

    tracker.recordFailure(new Error('a'))
    tracker.recordFailure(new Error('a'))
    expect(onEscalate).toHaveBeenCalledTimes(1)

    tracker.recordSuccess()
    expect(tracker.hasEscalated).toBe(false)

    tracker.recordFailure(new Error('b'))
    tracker.recordFailure(new Error('b'))
    expect(onEscalate).toHaveBeenCalledTimes(2)
  })

  it('uses a threshold that keeps the halt window short', () => {
    expect(WEBHOOK_CLAIM_ESCALATION_THRESHOLD).toBeGreaterThan(1)
    expect(WEBHOOK_CLAIM_ESCALATION_THRESHOLD).toBeLessThanOrEqual(5)
  })
})

describe('Webhook poller batch drain', () => {
  function makeLogs(n: number): ClaimedWebhookLog[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `log-${i}`,
      provider: 'strava',
      eventType: 'activity',
      payload: { i },
      headers: null,
      query: null,
      secretStatus: null
    }))
  }

  function makeReleaseClient() {
    const released: string[] = []
    return {
      released,
      client: {
        $queryRaw: vi.fn(async () => []),
        $executeRaw: vi.fn(async (query: Prisma.Sql) => {
          released.push(query.values[0] as string)
          return 1
        })
      }
    }
  }

  it('enqueues every claimed log when the queue is healthy', async () => {
    const { client, released } = makeReleaseClient()
    const queue = { add: vi.fn(async () => ({}) as never) }

    await drainClaimedWebhookLogs(client as any, queue, makeLogs(3))

    expect(queue.add).toHaveBeenCalledTimes(3)
    expect(released).toEqual([])
  })

  it('retries only Strava jobs, starting after 5 minutes', async () => {
    const { client } = makeReleaseClient()
    const queue = { add: vi.fn(async (..._args: unknown[]) => ({}) as never) }
    const [strava, other] = makeLogs(2)
    other!.provider = 'garmin'

    await drainClaimedWebhookLogs(client as any, queue, [strava!, other!])

    expect(queue.add.mock.calls[0]![2]).toEqual({
      attempts: 5,
      backoff: { type: 'exponential', delay: 300_000 }
    })
    expect(queue.add.mock.calls[1]![2]).toBeUndefined()
  })

  it('releases the failing row AND the whole unenqueued remainder', async () => {
    // Regression: the batch is already flipped to QUEUED by the claim, and we
    // abandon the loop on error. Releasing only the row that threw stranded
    // every later row in QUEUED with no job and no reaper to recover it.
    const { client, released } = makeReleaseClient()
    const queue = {
      add: vi.fn(async () => {
        if (queue.add.mock.calls.length === 3) throw new Error('redis down')
        return {} as never
      })
    }

    await expect(drainClaimedWebhookLogs(client as any, queue, makeLogs(6))).rejects.toThrow(
      'redis down'
    )

    // log-0..log-1 enqueued; log-2 threw; log-2..log-5 all handed back.
    expect(released).toEqual(['log-2', 'log-3', 'log-4', 'log-5'])
  })

  it('still releases the remainder when an individual release throws', async () => {
    const released: string[] = []
    const client = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async (query: Prisma.Sql) => {
        const id = query.values[0] as string
        if (id === 'log-1') throw new Error('db blip')
        released.push(id)
        return 1
      })
    }
    const queue = {
      add: vi.fn(async () => {
        throw new Error('redis down')
      })
    }

    await expect(drainClaimedWebhookLogs(client as any, queue, makeLogs(3))).rejects.toThrow(
      'redis down'
    )

    // log-1's release failed but must not abort the rest of the drain.
    expect(released).toEqual(['log-0', 'log-2'])
  })
})

describe('Polar webhook job', () => {
  const run = (type: string, payload: unknown) => {
    const { jobData } = buildWebhookJob({
      id: 'log-1',
      provider: 'polar',
      eventType: type,
      payload,
      headers: null,
      query: null,
      secretStatus: null
    })
    return processPolarWebhookJob({ id: 'job-1', data: jobData })
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    dispatchTask.mockReset().mockResolvedValue({ id: 'run-1' })
    updateWebhookStatus.mockReset()
    findIntegration
      .mockReset()
      .mockImplementation(async ({ where }: any) =>
        where.provider === 'polar' && where.externalUserId === '475' ? { userId: 'user-1' } : null
      )
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('syncs the athlete whose stored Polar id matches the numeric user_id', async () => {
    await run('EXERCISE', { event: 'EXERCISE', user_id: 475 })
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'ingest-polar',
      { userId: 'user-1' },
      { concurrencyKey: 'user-1', tags: ['user:user-1'] }
    )
    expect(updateWebhookStatus).toHaveBeenCalledExactlyOnceWith(
      'log-1',
      'PROCESSED',
      'Triggered sync'
    )
  })

  it.each([
    ['unknown', { event: 'SLEEP', user_id: 999 }, 'User not found'],
    ['missing', { event: 'SLEEP' }, 'Missing user_id']
  ])('ignores an event with an %s user', async (_case, payload, reason) => {
    await run('SLEEP', payload)
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(updateWebhookStatus).toHaveBeenCalledExactlyOnceWith('log-1', 'IGNORED', reason)
  })

  it('acknowledges a PING without a sync', async () => {
    await run('PING', { event: 'PING' })
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(updateWebhookStatus).toHaveBeenCalledExactlyOnceWith(
      'log-1',
      'PROCESSED',
      'Ping received'
    )
  })
})

describe('Main task worker failure reporting', () => {
  const capture = vi.mocked(Sentry.captureException)
  const integration = { provider: 'withings', integrationId: 'int-1', message: 'boom' }
  const makeJob = (attemptsMade: number, attempts?: number) =>
    ({ id: 'job-1', name: 'ingest-withings', attemptsMade, opts: { attempts } }) as unknown as Job

  beforeEach(() => {
    capture.mockClear()
    vi.stubEnv('SENTRY_DSN', 'https://key@sentry.example/1')
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('never captures an IntegrationAuthError', () => {
    for (const attemptsMade of [1, 3]) {
      handleMainTaskFailure(makeJob(attemptsMade, 3), new IntegrationAuthError(integration))
    }

    expect(capture).not.toHaveBeenCalled()
  })

  it('captures an IntegrationProviderError once, on the final attempt', () => {
    const error = new IntegrationProviderError(integration)

    handleMainTaskFailure(makeJob(1, 3), error)
    handleMainTaskFailure(makeJob(2, 3), error)
    expect(capture).not.toHaveBeenCalled()

    handleMainTaskFailure(makeJob(3, 3), error)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith(error, {
      tags: { worker: 'mainTaskWorker', taskId: 'ingest-withings' },
      extra: { jobId: 'job-1', attemptsMade: 3 }
    })
  })

  it('tags the Gemini error class', () => {
    const error = Object.assign(new Error('boom'), { geminiErrorType: 'timeout' })

    handleMainTaskFailure(makeJob(1, 3), error)

    expect(capture).toHaveBeenCalledWith(error, {
      tags: { worker: 'mainTaskWorker', taskId: 'ingest-withings', gemini_error_type: 'timeout' },
      extra: { jobId: 'job-1', attemptsMade: 1 }
    })
  })

  it('captures other errors on every attempt, without touching the job', () => {
    const job = makeJob(1, 3)
    const before = structuredClone(job)

    handleMainTaskFailure(job, new Error('boom'))
    handleMainTaskFailure(makeJob(1), new Error('boom'))
    handleMainTaskFailure(makeJob(1), new IntegrationProviderError(integration))
    handleMainTaskFailure(undefined, new Error('boom'))

    expect(capture).toHaveBeenCalledTimes(4)
    expect(job).toEqual(before)
  })
})

describe('Main task worker deadline', () => {
  const handler = vi.fn()
  registerTaskHandler('test-deadline', handler)

  const makeJob = (attemptsMade = 0, maxDuration: number | undefined = 2) =>
    ({
      id: 'job-1',
      name: 'test-deadline',
      timestamp: 0,
      attemptsMade,
      opts: { attempts: 2 },
      data: { payload: {}, options: { maxDuration, tags: ['user:user-1'] } }
    }) as unknown as Job
  const runNow = (_key: string | undefined, _limit: number, work: () => Promise<any>) => work()
  const publishedStatuses = () => publishRunUpdate.mock.calls.map((call) => call[3].status)
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  beforeEach(() => {
    vi.useFakeTimers()
    handler.mockReset()
    publishRunUpdate.mockClear()
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    [0, 'REATTEMPTING'],
    [1, 'FAILED']
  ])('reports attempt %i that ends after its deadline as %s', async (attemptsMade, status) => {
    handler.mockImplementation(async () => {
      await sleep(3_000)
      return 'late'
    })

    const run = processMainTaskJob(makeJob(attemptsMade), runNow)
    const failed = expect(run).rejects.toThrow('Task test-deadline exceeded its time limit of 2s')
    await vi.advanceTimersByTimeAsync(3_000)
    await failed

    expect(publishedStatuses()).toEqual(['EXECUTING', status])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('completes a task that ends in time and clears its timer', async () => {
    handler.mockResolvedValue('done')

    await expect(processMainTaskJob(makeJob(), runNow)).resolves.toBe('done')

    expect(publishedStatuses()).toEqual(['EXECUTING', 'COMPLETED'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the timer when the task fails', async () => {
    handler.mockRejectedValue(new Error('boom'))

    await expect(processMainTaskJob(makeJob(), runNow)).rejects.toThrow('boom')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not count the wait for a free slot', async () => {
    handler.mockResolvedValue('done')

    const run = processMainTaskJob(makeJob(), async (_key, _limit, work) => {
      await sleep(5_000)
      return work()
    })
    await vi.advanceTimersByTimeAsync(5_000)

    await expect(run).resolves.toBe('done')
  })
})

describe('Main task worker abort errors', () => {
  const handler = vi.fn()
  registerTaskHandler('test-abort', handler)

  const job = {
    id: 'job-1',
    name: 'test-abort',
    timestamp: 0,
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: { payload: {}, options: { tags: ['user:user-1'] } }
  } as unknown as Job
  const runNow = (_key: string | undefined, _limit: number, work: () => Promise<any>) => work()
  const failWith = async (error: Error) => {
    publishRunUpdate.mockClear()
    handler.mockRejectedValue(error)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    return await processMainTaskJob(job, runNow).catch((thrown) => thrown)
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('ends an aborted task at once with the error BullMQ does not retry', async () => {
    const error = Object.assign(new Error('nothing to do'), { name: 'AbortTaskRunError' })

    const thrown = await failWith(error)

    expect(thrown.name).toBe('UnrecoverableError')
    expect(thrown.message).toBe('nothing to do')
    expect(publishRunUpdate.mock.calls.at(-1)?.[3].status).toBe('FAILED')
  })

  it('keeps the retry budget for any other error', async () => {
    const error = new Error('rejected')

    expect(await failWith(error)).toBe(error)
    expect(publishRunUpdate.mock.calls.at(-1)?.[3].status).toBe('REATTEMPTING')
  })
})

describe('Garmin admin event retry', () => {
  const events = { deregistrations: [{ userId: 'garmin-1' }], userPermissionsChange: [] }

  it('queues the events alone, delayed and with backoff', async () => {
    const add = vi.fn()
    await queueGarminAdminRetry({ add }, events, 'log-1')

    expect(add).toHaveBeenCalledExactlyOnceWith(
      'garmin-webhook',
      { provider: 'garmin', payload: events, logId: 'log-1', adminRetry: true },
      { delay: 300_000, attempts: 4, backoff: { type: 'exponential', delay: 600_000 } }
    )
  })

  it('keeps the original job going when the queue is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const add = vi.fn().mockRejectedValue(new Error('down'))
    await expect(queueGarminAdminRetry({ add }, events)).resolves.toBeUndefined()
  })
})

describe('Worker memory line', () => {
  it('shows the used heap against its limit', () => {
    const mb = 1024 * 1024
    expect(
      formatMemoryUsage({ heapUsed: 300 * mb, external: 20 * mb, rss: 512 * mb }, 8192 * mb)
    ).toBe('heap 300/8192MB external 20MB rss 512MB')
  })
})
